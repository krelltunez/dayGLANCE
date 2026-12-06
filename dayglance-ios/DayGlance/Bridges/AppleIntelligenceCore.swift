import Foundation
#if canImport(FoundationModels) && !arch(x86_64)
import FoundationModels
#endif

/// Apple's on-device language model (the Foundation Models framework), as the
/// app's AI provider "Apple Intelligence" (docs/apple-intelligence.md).
///
/// ONE FILE, TWO PROGRAMS. This file is compiled into the iPhone app, behind
/// AppleIntelligenceMessageHandler, and into the Mac app's helper
/// (electron/native/intelligence-helper, by scripts/build-intelligence-helper.sh).
/// It imports Foundation and FoundationModels and nothing else: no UIKit, no
/// WebKit, no AppKit. electron/intelligencePackaging.test.ts holds it to that.
///
/// It is deliberately thin. It reports the framework's own words (the
/// availability case, the error's case name) as JSON, and every decision about
/// what they mean is made in the web layer (src/appleIntelligence.js), where
/// it is tested. The replies:
///   status    {"availability": "available", "contextSize": 4096}
///             {"availability": "modelNotReady" | "appleIntelligenceNotEnabled"
///                              | "deviceNotEligible" | "unsupported" | ...}
///   complete  {"text": "..."}
///             {"error": {"case": "...", "type": "...", "message": "..."}}
///
/// The app deploys to systems older than the framework (iOS 16, macOS 11), so
/// every use is behind an availability check and the framework is weak-linked;
/// on an older system `status` answers "unsupported" and nothing else is
/// reached. Built with an SDK that has no FoundationModels at all, the file
/// still compiles, to a program that always answers "unsupported". So does
/// every Intel build (an Intel Mac, the Intel simulator): no Intel machine
/// runs Apple Intelligence, and leaving the framework out there means the
/// Intel half of the Mac helper links against nothing it may not find.
enum AppleIntelligenceCore {

    /// The reply to `{op: "status"}`. Cheap enough to ask on every return to
    /// the app, but it talks to a system service: never on the main thread.
    static func status() -> String {
        #if canImport(FoundationModels) && !arch(x86_64)
        if #available(iOS 26.0, macOS 26.0, *) {
            return json(modelStatus())
        }
        #endif
        return json(["availability": "unsupported"])
    }

    /// The reply to `{op: "complete"}`: one answer, from a session made for
    /// this call and dropped after it. Nothing is remembered between calls.
    static func complete(instructions: String, prompt: String) async -> String {
        #if canImport(FoundationModels) && !arch(x86_64)
        if #available(iOS 26.0, macOS 26.0, *) {
            return await respond(instructions: instructions, prompt: prompt)
        }
        #endif
        return failure(named: "unavailable", message: "")
    }

    // MARK: - The framework

    #if canImport(FoundationModels) && !arch(x86_64)
    @available(iOS 26.0, macOS 26.0, *)
    private static func modelStatus() -> [String: Any] {
        let model = SystemLanguageModel.default
        switch model.availability {
        case .available:
            var reply: [String: Any] = ["availability": "available"]
            // The device's own window, where the SDK can ask for it (26.4,
            // which ships with Swift 6.3). Without it the web layer sizes by
            // the documented 4,096.
            #if compiler(>=6.3)
            reply["contextSize"] = model.contextSize
            #endif
            return reply
        case .unavailable(let reason):
            // The case's own name: deviceNotEligible, modelNotReady,
            // appleIntelligenceNotEnabled, or one a later system adds.
            return ["availability": String(describing: reason)]
        @unknown default:
            return ["availability": "unavailable"]
        }
    }

    @available(iOS 26.0, macOS 26.0, *)
    private static func respond(instructions: String, prompt: String) async -> String {
        guard case .available = SystemLanguageModel.default.availability else {
            return failure(named: "unavailable", message: "")
        }
        do {
            let session = LanguageModelSession(instructions: instructions.isEmpty ? nil : instructions)
            // The same temperature the hosted providers are called with.
            let response = try await session.respond(to: prompt, options: GenerationOptions(temperature: 0.3))
            return json(["text": response.content])
        } catch {
            return failure(for: error)
        }
    }
    #endif

    // MARK: - Replies

    /// An error as the framework names it. The framework's error types differ
    /// between systems (LanguageModelSession.GenerationError on 26,
    /// LanguageModelError on 27) and the newer one cannot be named when
    /// building with the older SDK, so the case is read by reflection: for
    /// an enum with a payload the mirror's only child is labelled with the
    /// case; for one without, the value describes itself as the case.
    static func failure(for error: Error) -> String {
        if error is CancellationError { return failure(named: "cancelled", message: "") }
        let name = Mirror(reflecting: error).children.first?.label ?? String(describing: error)
        return json(["error": [
            "case": name,
            "type": String(reflecting: type(of: error)),
            "message": error.localizedDescription,
        ]])
    }

    static func failure(named name: String, message: String) -> String {
        json(["error": ["case": name, "type": "", "message": message]])
    }

    static func json(_ object: [String: Any]) -> String {
        guard let data = try? JSONSerialization.data(withJSONObject: object),
              let text = String(data: data, encoding: .utf8) else {
            return "{\"error\":{\"case\":\"encoding\",\"type\":\"\",\"message\":\"\"}}"
        }
        return text
    }
}

/// The calls in flight, by the id the web layer gave them, so one can be
/// cancelled. Every call answers exactly once, cancelled or not.
final class AppleIntelligenceCalls: @unchecked Sendable {

    static let shared = AppleIntelligenceCalls()

    private var tasks: [String: Task<Void, Never>] = [:]
    private let lock = NSLock()

    func start(id: String, instructions: String, prompt: String, reply: @escaping @Sendable (String) -> Void) {
        // Held across creating the task: its own clean-up takes this lock, so
        // it cannot run before the task is in the table.
        lock.lock()
        tasks[id] = Task {
            let result = await AppleIntelligenceCore.complete(instructions: instructions, prompt: prompt)
            self.forget(id)
            reply(result)
        }
        lock.unlock()
    }

    func cancel(id: String) {
        lock.lock()
        let task = tasks.removeValue(forKey: id)
        lock.unlock()
        task?.cancel()
    }

    private func forget(_ id: String) {
        lock.lock()
        tasks[id] = nil
        lock.unlock()
    }
}
