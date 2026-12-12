import Foundation
import Testing
@testable import BendeguzKit

@Suite struct ServerAPITests {
    @Test func createsASessionWithTheToken() async throws {
        let transport = FakeTransport(["POST /v1/sessions": [(201, #"{"sessionId":"s1"}"#)]])
        let api = ServerAPI(settings: testSettings, transport: transport)

        #expect(try await api.createSession() == "s1")
        let request = try #require(transport.requests.first)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.absoluteString == "https://mac.example.ts.net/v1/sessions")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret")
    }

    @Test func keepsAPathInTheServerAddress() async throws {
        let settings = ServerSettings(baseURL: URL(string: "https://example.com/bendeguz/")!, token: "secret")
        let transport = FakeTransport(["POST /bendeguz/v1/sessions": [(201, #"{"sessionId":"s1"}"#)]])

        #expect(try await ServerAPI(settings: settings, transport: transport).createSession() == "s1")
    }

    @Test func issuesAVoiceTicket() async throws {
        let transport = FakeTransport(["POST /v1/sessions/s1/voice": [(201, #"{"ticket":"t1","listen":true}"#)]])
        let api = ServerAPI(settings: testSettings, transport: transport)

        #expect(try await api.voiceTicket(for: "s1") == VoiceTicket(ticket: "t1", listens: true))
    }

    @Test(arguments: [
        (401, #"{"error":"Unauthorized"}"#, ServerError.unauthorized),
        (404, #"{"error":"Session not found"}"#, .sessionNotFound),
        (404, #"{"error":"Not found"}"#, .noVoice),
        (503, #"{"error":"Too many sessions"}"#, .http(status: 503, message: "Too many sessions")),
        (502, "Bad gateway", .http(status: 502, message: nil)),
        (201, #"{"ticket":"t1"}"#, .invalidResponse),
    ])
    func tellsWhyATicketFailed(status: Int, body: String, expected: ServerError) async {
        let transport = FakeTransport(["POST /v1/sessions/s1/voice": [(status, body)]])
        let api = ServerAPI(settings: testSettings, transport: transport)

        await #expect(throws: expected) { try await api.voiceTicket(for: "s1") }
    }

    @Test func endingAnEndedSessionIsNoError() async throws {
        let transport = FakeTransport(["DELETE /v1/sessions/s1": [(404, #"{"error":"Session not found"}"#)]])

        try await ServerAPI(settings: testSettings, transport: transport).endSession("s1")
        #expect(transport.requests.count == 1)
    }

    @Test(arguments: [
        ("https://mac.example.ts.net", "wss://mac.example.ts.net/v1/voice?ticket=a%2Bb"),
        ("http://localhost:8787", "ws://localhost:8787/v1/voice?ticket=a%2Bb"),
        ("https://example.com/bendeguz", "wss://example.com/bendeguz/v1/voice?ticket=a%2Bb"),
    ])
    func addressesTheVoiceSocket(base: String, expected: String) {
        let api = ServerAPI(settings: ServerSettings(baseURL: URL(string: base)!, token: "secret"))
        // A "+" in a query is a space to many servers: it must be escaped.
        #expect(api.voiceSocketURL(ticket: "a+b").absoluteString == expected)
    }
}
