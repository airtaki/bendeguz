import Foundation
import Testing
@testable import BendeguzKit

@Suite struct ServerMessageTests {
    @Test(arguments: [
        (#"{"type":"text","text":"Jó estét."}"#, ServerMessage.text("Jó estét.")),
        (#"{"type":"tool_call","name":"weather","arguments":"{\"city\":\"Budapest\"}"}"#,
         .toolCall(name: "weather", arguments: #"{"city":"Budapest"}"#)),
        (#"{"type":"tool_result","name":"weather","result":"4 °C"}"#, .toolResult(name: "weather", result: "4 °C")),
        (#"{"type":"done","answer":"Holnap borús idő lesz."}"#, .done(answer: "Holnap borús idő lesz.")),
        (#"{"type":"transcript","text":""}"#, .transcript("")),
        (#"{"type":"audio_start","sampleRate":24000}"#, .audioStart(sampleRate: 24_000)),
        (#"{"type":"audio_end"}"#, .audioEnd),
        (#"{"type":"cancelled"}"#, .cancelled),
        (#"{"type":"error","message":"The answer failed."}"#, .error("The answer failed.")),
    ])
    func decodesEveryType(json: String, expected: ServerMessage) throws {
        #expect(try ServerMessage.decode(json) == expected)
    }

    @Test func leavesUnknownTypesForNewerServers() throws {
        #expect(try ServerMessage.decode(#"{"type":"thinking","text":"…"}"#) == nil)
    }

    @Test(arguments: ["not json", #"{"text":"no type"}"#, #"{"type":"text"}"#, #"{"type":"audio_start","sampleRate":"fast"}"#])
    func rejectsWhatIsNotAMessage(json: String) {
        #expect(throws: (any Error).self) { try ServerMessage.decode(json) }
    }
}

@Suite struct ClientMessageTests {
    @Test(arguments: [
        (ClientMessage.message("Milyen idő lesz holnap?"), #"{"text":"Milyen idő lesz holnap?","type":"message"}"#),
        (.cancel, #"{"type":"cancel"}"#),
        (.speechStart, #"{"sampleRate":16000,"type":"speech_start"}"#),
        (.speechEnd, #"{"type":"speech_end"}"#),
    ])
    func encodesWhatTheServerParses(message: ClientMessage, expected: String) {
        #expect(message.json == expected)
    }

    @Test func escapesTheQuestion() throws {
        let json = ClientMessage.message(#"Mondd: "szia"\"#).json
        let object = try JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: String]
        #expect(object?["text"] == #"Mondd: "szia"\"#)
    }
}
