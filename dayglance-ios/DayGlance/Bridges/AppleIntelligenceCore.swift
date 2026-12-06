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
/// A `complete` may carry a schema: the shape of the answer, as a JSON string
/// in the web layer's own small notation (see `dynamicSchema`). The model is
/// then held to it while it writes (guided generation), and `text` is the
/// answer as JSON. Asked for JSON in plain words this model closes a list
/// with the wrong bracket often enough to matter; held to a schema it cannot.
/// A schema this file cannot build is answered with the case "badSchema",
/// and the web layer asks again without one.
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
    static func complete(instructions: String, prompt: String, schema: String? = nil) async -> String {
        #if canImport(FoundationModels) && !arch(x86_64)
        if #available(iOS 26.0, macOS 26.0, *) {
            return await respond(instructions: instructions, prompt: prompt, schema: schema)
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
    private static func respond(instructions: String, prompt: String, schema: String?) async -> String {
        guard case .available = SystemLanguageModel.default.availability else {
            return failure(named: "unavailable", message: "")
        }
        // Built before the session: a schema that cannot be built is the
        // caller's mistake, and is told apart from anything the model says.
        var shape: GenerationSchema?
        if let schema, !schema.isEmpty {
            do {
                shape = try generationSchema(from: schema)
            } catch {
                return failure(named: "badSchema", message: String(describing: error))
            }
        }
        do {
            let session = LanguageModelSession(instructions: instructions.isEmpty ? nil : instructions)
            // The same temperature the hosted providers are called with.
            let options = GenerationOptions(temperature: 0.3)
            if let shape {
                // The instructions already describe the shape, in the words
                // every provider gets, so the schema is not put in the prompt
                // a second time: the window is small and the answer is held
                // to the schema either way.
                let response = try await session.respond(to: prompt, schema: shape, includeSchemaInPrompt: false, options: options)
                return json(["text": response.content.jsonString, "guided": true])
            }
            let response = try await session.respond(to: prompt, options: options)
            return json(["text": response.content])
        } catch {
            return failure(for: error)
        }
    }

    // MARK: - The answer's shape

    private struct SchemaProblem: Error, CustomStringConvertible {
        let description: String
    }

    /// The web layer's schema, as the framework's. The notation is the web
    /// layer's own (src/appleIntelligence.js), small on purpose:
    ///   {"kind": "object", "properties": [{"name", "description"?, "optional"?, "value": <schema>}]}
    ///   {"kind": "array", "items": <schema>, "min"?, "max"?}
    ///   {"kind": "string", "anyOf"?: [..]}
    ///   {"kind": "integer", "min"?, "max"?}   {"kind": "number"}   {"kind": "boolean"}
    /// Properties are a list, not a dictionary: the model writes them in the
    /// order given, and a dictionary would lose it on the way here.
    @available(iOS 26.0, macOS 26.0, *)
    private static func generationSchema(from text: String) throws -> GenerationSchema {
        guard let data = text.data(using: .utf8),
              let node = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw SchemaProblem(description: "the schema is not a JSON object")
        }
        guard node["kind"] as? String == "object" else {
            throw SchemaProblem(description: "the schema's root is not an object")
        }
        // Every object but the root is a dependency the others refer to by
        // name, which is how the framework resolves a nested type.
        var dependencies: [DynamicGenerationSchema] = []
        let root = try objectSchema(node, name: "Answer", dependencies: &dependencies)
        return try GenerationSchema(root: root, dependencies: dependencies)
    }

    @available(iOS 26.0, macOS 26.0, *)
    private static func objectSchema(_ node: [String: Any], name: String, dependencies: inout [DynamicGenerationSchema]) throws -> DynamicGenerationSchema {
        guard let listed = node["properties"] as? [[String: Any]], !listed.isEmpty else {
            throw SchemaProblem(description: "\(name) has no properties")
        }
        var properties: [DynamicGenerationSchema.Property] = []
        for entry in listed {
            guard let key = entry["name"] as? String, !key.isEmpty, let value = entry["value"] as? [String: Any] else {
                throw SchemaProblem(description: "\(name) has a property without a name or a value")
            }
            properties.append(DynamicGenerationSchema.Property(
                name: key,
                description: entry["description"] as? String,
                schema: try dynamicSchema(value, name: "\(name)_\(key)", dependencies: &dependencies),
                isOptional: entry["optional"] as? Bool ?? false
            ))
        }
        return DynamicGenerationSchema(name: name, description: node["description"] as? String, properties: properties)
    }

    /// `name` is where this node sits in the schema, and is the type name of
    /// an object found there: unique by construction, as the framework needs.
    @available(iOS 26.0, macOS 26.0, *)
    private static func dynamicSchema(_ node: [String: Any], name: String, dependencies: inout [DynamicGenerationSchema]) throws -> DynamicGenerationSchema {
        switch node["kind"] as? String {
        case "object":
            let object = try objectSchema(node, name: name, dependencies: &dependencies)
            dependencies.append(object)
            return DynamicGenerationSchema(referenceTo: name)
        case "array":
            guard let items = node["items"] as? [String: Any] else {
                throw SchemaProblem(description: "\(name) is a list of nothing")
            }
            return DynamicGenerationSchema(
                arrayOf: try dynamicSchema(items, name: "\(name)_item", dependencies: &dependencies),
                minimumElements: node["min"] as? Int,
                maximumElements: node["max"] as? Int
            )
        case "string":
            if let choices = node["anyOf"] as? [String], !choices.isEmpty {
                return DynamicGenerationSchema(type: String.self, guides: [.anyOf(choices)])
            }
            return DynamicGenerationSchema(type: String.self)
        case "integer":
            var guides: [GenerationGuide<Int>] = []
            if let least = node["min"] as? Int { guides.append(.minimum(least)) }
            if let most = node["max"] as? Int { guides.append(.maximum(most)) }
            return DynamicGenerationSchema(type: Int.self, guides: guides)
        case "number":
            return DynamicGenerationSchema(type: Double.self)
        case "boolean":
            return DynamicGenerationSchema(type: Bool.self)
        default:
            throw SchemaProblem(description: "\(name) is of a kind this build does not know")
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

    func start(id: String, instructions: String, prompt: String, schema: String? = nil, reply: @escaping @Sendable (String) -> Void) {
        // Held across creating the task: its own clean-up takes this lock, so
        // it cannot run before the task is in the table.
        lock.lock()
        tasks[id] = Task {
            let result = await AppleIntelligenceCore.complete(instructions: instructions, prompt: prompt, schema: schema)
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
