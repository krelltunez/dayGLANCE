import Foundation

// dayglance-intelligence-helper
//
// Apple's on-device language model for the Mac app, as the AI provider
// "Apple Intelligence" (docs/apple-intelligence.md). Electron cannot call the
// Foundation Models framework, so the main process (electron/intelligence.ts)
// spawns this helper and talks to it over stdin/stdout, like the calendar and
// speech helpers.
//
// The model calls themselves are NOT here. They are in
// dayglance-ios/DayGlance/Bridges/AppleIntelligenceCore.swift, the same file
// the iPhone app compiles, so there is one copy of them
// (scripts/build-intelligence-helper.sh compiles both files into this binary).
// This file is only the pipe.
//
// Newline-delimited JSON, both ways. Every request carries an id and gets
// exactly one line back with the same id:
//   in   {"id":"1","op":"status"}
//        {"id":"2","op":"complete","instructions":"...","prompt":"...","schema":"<JSON>"?}
//        {"id":"3","op":"cancel","target":"2"}
//   out  {"id":"1","reply":"<JSON from AppleIntelligenceCore>"}
// `reply` is a JSON document inside a string: the core's answer is passed
// through as it is, never taken apart here.
//
// The helper exits when stdin closes, so a main process that has died cannot
// leave it behind.

let outputLock = NSLock()

func emit(id: String, reply: String) {
    guard let data = try? JSONSerialization.data(withJSONObject: ["id": id, "reply": reply]) else { return }
    outputLock.lock()
    FileHandle.standardOutput.write(data)
    FileHandle.standardOutput.write(Data([0x0A]))
    outputLock.unlock()
}

func handle(_ line: String) {
    guard let data = line.data(using: .utf8),
          let message = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
          let id = message["id"] as? String,
          let op = message["op"] as? String else { return }

    switch op {
    case "status":
        DispatchQueue.global(qos: .userInitiated).async {
            emit(id: id, reply: AppleIntelligenceCore.status())
        }
    case "complete":
        guard let prompt = message["prompt"] as? String else {
            emit(id: id, reply: AppleIntelligenceCore.failure(named: "badRequest", message: "missing prompt"))
            return
        }
        let instructions = message["instructions"] as? String ?? ""
        // The answer's shape, when the caller wants the model held to one:
        // a JSON string, passed through to the core unread.
        let schema = message["schema"] as? String
        AppleIntelligenceCalls.shared.start(id: id, instructions: instructions, prompt: prompt, schema: schema) { result in
            emit(id: id, reply: result)
        }
    case "cancel":
        if let target = message["target"] as? String {
            AppleIntelligenceCalls.shared.cancel(id: target)
        }
        emit(id: id, reply: "{\"ok\":true}")
    default:
        emit(id: id, reply: AppleIntelligenceCore.failure(named: "badRequest", message: "unknown op"))
    }
}

// stdin is read on its own thread, and the main thread runs its run loop.
// A command-line tool that blocks the main thread in readLine() leaves the
// main queue unserved for as long as it lives; the framework is free to
// deliver its work there (the speech helper's recogniser does), and a call
// that waits for it would never return. So the main thread stays free.
let reader = Thread {
    while let line = readLine(strippingNewline: true) {
        if !line.isEmpty { handle(line) }
    }
    // EOF: the parent is gone. Nothing to report to; leave quietly.
    exit(0)
}
reader.stackSize = 1 << 20
reader.start()

// A run loop with nothing attached returns at once, and the tool would fall
// off the end of this file. The timer is only there to be attached.
let keepAlive = Timer(timeInterval: 3600, repeats: true) { _ in }
RunLoop.main.add(keepAlive, forMode: .common)
RunLoop.main.run()
