import WebKit

/// The web layer's way to Apple's on-device model (src/appleIntelligence.js):
/// `window.webkit.messageHandlers.dgAppleIntelligence.postMessage(message)`
/// resolves with a JSON string.
///
///   {op: "status"}                              → AppleIntelligenceCore.status()
///   {op: "complete", id, instructions, prompt, schema?}  → AppleIntelligenceCore.complete()
///   {op: "cancel", id}                          → {"ok": true}
///
/// A message handler with a reply, like NativeHttpMessageHandler and for the
/// same reasons: an answer takes many seconds and must never hold a thread of
/// the page (the dgbridge:// shim is a synchronous XHR), and the prompt is the
/// user's own text, which the shim would put in a URL that WebKit logs.
///
/// The handler is registered on every system. On one older than the framework
/// it answers "unsupported" and the web layer does not offer the provider.
///
/// Only the app's own page may use it: the main frame, from the dg:// origin.
final class AppleIntelligenceMessageHandler: NSObject, WKScriptMessageHandlerWithReply {

    static let name = "dgAppleIntelligence"

    func userContentController(
        _ userContentController: WKUserContentController,
        didReceive message: WKScriptMessage,
        replyHandler: @escaping (Any?, String?) -> Void
    ) {
        guard message.frameInfo.isMainFrame,
              message.frameInfo.securityOrigin.protocol == "dg" else {
            replyHandler(nil, "not allowed")
            return
        }
        guard let body = message.body as? [String: Any],
              let op = body["op"] as? String else {
            replyHandler(nil, "missing op")
            return
        }
        // WebKit requires exactly one reply, on the main thread.
        let answer = MainThreadReply(replyHandler)

        switch op {
        case "status":
            DispatchQueue.global(qos: .userInitiated).async {
                answer.send(AppleIntelligenceCore.status())
            }
        case "complete":
            guard let id = body["id"] as? String,
                  let prompt = body["prompt"] as? String else {
                replyHandler(nil, "missing args")
                return
            }
            let instructions = body["instructions"] as? String ?? ""
            // The answer's shape, as a JSON string, passed to the core unread.
            let schema = body["schema"] as? String
            AppleIntelligenceCalls.shared.start(id: id, instructions: instructions, prompt: prompt, schema: schema) { result in
                answer.send(result)
            }
        case "cancel":
            if let id = body["id"] as? String {
                AppleIntelligenceCalls.shared.cancel(id: id)
            }
            replyHandler("{\"ok\":true}", nil)
        default:
            replyHandler(nil, "unknown op")
        }
    }
}

/// WebKit's reply handler, callable from any thread: the reply is delivered on
/// the main one.
private final class MainThreadReply: @unchecked Sendable {

    private let handler: (Any?, String?) -> Void

    init(_ handler: @escaping (Any?, String?) -> Void) {
        self.handler = handler
    }

    func send(_ json: String) {
        let handler = self.handler
        DispatchQueue.main.async { handler(json, nil) }
    }
}
