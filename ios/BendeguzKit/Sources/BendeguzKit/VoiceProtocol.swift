import Foundation

// The voice socket's messages, as the server's src/api/voice.ts defines
// them. Besides these JSON text frames, binary frames carry audio: the
// question's recording up, the answer's speech down, both 16-bit mono PCM.

/// A spoken question's audio, as the server expects it.
public enum SpeechFormat {
    public static let sampleRate = 16_000
    /// The longest question the server takes; it closes the socket past it.
    public static let maxSeconds = 30
}

/// What the server sends as JSON: the agent's events, as in the SSE stream,
/// the speech's bounds, what was heard of a spoken question, and how a turn
/// ended if not with `done`.
public enum ServerMessage: Equatable, Sendable {
    /// A piece of the answer's text, as the model writes it.
    case text(String)
    case toolCall(name: String, arguments: String)
    case toolResult(name: String, result: String)
    /// The turn's text is over; speech may still follow until `audioEnd`.
    case done(answer: String)
    /// What was heard of a spoken question; empty if nothing was.
    case transcript(String)
    /// The speech's binary frames follow, at this rate.
    case audioStart(sampleRate: Int)
    case audioEnd
    case cancelled
    /// The turn failed; the message is safe to show.
    case error(String)

    /// Reads a text frame. A message of a type this client does not know is
    /// nil, so a newer server can add types; one that is not a message at
    /// all throws.
    public static func decode(_ text: String) throws -> ServerMessage? {
        let data = Data(text.utf8)
        let decoder = JSONDecoder()
        let kind = try decoder.decode(Kind.self, from: data).type
        func fields<T: Decodable>(_: T.Type) throws -> T {
            try decoder.decode(T.self, from: data)
        }
        switch kind {
        case "text": return .text(try fields(Text.self).text)
        case "tool_call":
            let call = try fields(ToolCall.self)
            return .toolCall(name: call.name, arguments: call.arguments)
        case "tool_result":
            let result = try fields(ToolResult.self)
            return .toolResult(name: result.name, result: result.result)
        case "done": return .done(answer: try fields(Done.self).answer)
        case "transcript": return .transcript(try fields(Text.self).text)
        case "audio_start": return .audioStart(sampleRate: try fields(AudioStart.self).sampleRate)
        case "audio_end": return .audioEnd
        case "cancelled": return .cancelled
        case "error": return .error(try fields(Failure.self).message)
        default: return nil
        }
    }

    private struct Kind: Decodable { let type: String }
    private struct Text: Decodable { let text: String }
    private struct ToolCall: Decodable { let name: String; let arguments: String }
    private struct ToolResult: Decodable { let name: String; let result: String }
    private struct Done: Decodable { let answer: String }
    private struct AudioStart: Decodable { let sampleRate: Int }
    private struct Failure: Decodable { let message: String }
}

/// What the client sends as JSON. A spoken question is `speechStart`, the
/// recording in binary frames, then `speechEnd`.
public enum ClientMessage: Equatable, Sendable {
    /// A typed question.
    case message(String)
    /// Cancels the answer, or drops a recording in progress.
    case cancel
    case speechStart
    case speechEnd

    public var json: String {
        let object: [String: Any] = switch self {
        case .message(let text): ["type": "message", "text": text]
        case .cancel: ["type": "cancel"]
        case .speechStart: ["type": "speech_start", "sampleRate": SpeechFormat.sampleRate]
        case .speechEnd: ["type": "speech_end"]
        }
        // Valid JSON objects of strings and numbers: this cannot fail.
        let data = try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
        return String(decoding: data, as: UTF8.self)
    }
}

/// Close codes the server uses on the voice socket.
public enum VoiceCloseCode {
    /// A message against the protocol.
    public static let policyViolation = 1008
    /// The session has ended, like HTTP's 404: open a new one.
    public static let sessionEnded = 4404
}
