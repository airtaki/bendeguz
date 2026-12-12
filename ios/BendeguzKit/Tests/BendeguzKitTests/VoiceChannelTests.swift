import Foundation
import Testing
@testable import BendeguzKit

@Suite struct VoiceChannelTests {
    @Test func passesOnMessagesAndSpeechInOrder() async {
        let speech = Data([0x01, 0x00, 0xFF, 0x7F])
        let socket = FakeSocket(
            url: URL(string: "wss://example.com")!,
            frames: [
                .text(#"{"type":"audio_start","sampleRate":24000}"#),
                .text(#"{"type":"text","text":"Szia!"}"#),
                .binary(speech),
                .text(#"{"type":"future_event"}"#),
                .text(#"{"type":"done","answer":"Szia!"}"#),
                .text(#"{"type":"audio_end"}"#),
            ],
            ending: SocketClosed(code: 1000)
        )

        let events = await VoiceChannel(connection: socket, listens: true).allEvents()

        #expect(events == [
            .message(.audioStart(sampleRate: 24_000)),
            .message(.text("Szia!")),
            .audio(speech),
            .message(.done(answer: "Szia!")),
            .message(.audioEnd),
            .closed(SocketClosed(code: 1000)),
        ])
    }

    @Test func tellsWhenTheSessionHasEnded() async {
        let socket = FakeSocket(
            url: URL(string: "wss://example.com")!,
            ending: SocketClosed(code: 4404, reason: "Session not found")
        )

        let events = await VoiceChannel(connection: socket, listens: true).allEvents()

        #expect(events.count == 1)
        guard case .closed(let closed) = events.first else { Issue.record("Not closed"); return }
        #expect(closed.sessionEnded)
    }

    @Test func closesOnAFrameThatIsNotAMessage() async {
        let socket = FakeSocket(url: URL(string: "wss://example.com")!, frames: [.text("garbage")])

        let events = await VoiceChannel(connection: socket, listens: true).allEvents()

        guard case .closed(let closed) = events.last else { Issue.record("Not closed"); return }
        #expect(closed.code == nil)
        #expect(socket.isClosed)
    }

    @Test func sendsASpokenQuestion() async throws {
        let socket = FakeSocket(url: URL(string: "wss://example.com")!)
        let channel = VoiceChannel(connection: socket, listens: true)
        let pcm = Data(repeating: 0, count: 640)

        try await channel.send(.speechStart)
        try await channel.sendAudio(pcm)
        try await channel.send(.speechEnd)
        channel.close()

        #expect(socket.sent == [
            .text(#"{"sampleRate":16000,"type":"speech_start"}"#),
            .binary(pcm),
            .text(#"{"type":"speech_end"}"#),
        ])
        #expect(await channel.allEvents() == [.closed(SocketClosed())])
        #expect(socket.isClosed)
    }
}

@Suite struct VoiceConnectorTests {
    /// A connector over scripted replies, and the sockets it opened.
    private func connector(_ replies: [String: [FakeTransport.Reply]]) -> (VoiceConnector, FakeTransport, @Sendable () -> [FakeSocket]) {
        let transport = FakeTransport(replies)
        let opened = OpenedSockets()
        let connector = VoiceConnector(api: ServerAPI(settings: testSettings, transport: transport)) { url in
            opened.add(FakeSocket(url: url))
        }
        return (connector, transport, { opened.all })
    }

    @Test func startsASessionAndOpensItsSocket() async throws {
        let (connector, transport, sockets) = connector([
            "POST /v1/sessions": [(201, #"{"sessionId":"s1"}"#)],
            "POST /v1/sessions/s1/voice": [(201, #"{"ticket":"t1","listen":true}"#)],
        ])

        let (channel, startedOver) = try await connector.connect()

        #expect(!startedOver)
        #expect(channel.listens)
        #expect(sockets().map(\.url.absoluteString) == ["wss://mac.example.ts.net/v1/voice?ticket=t1"])
        // The session is kept for the next question.
        _ = try await connector.connect()
        #expect(transport.requests.filter { $0.url?.path() == "/v1/sessions" }.count == 1)
    }

    @Test func startsOverWhenTheSessionHasEndedMeanwhile() async throws {
        let (connector, _, sockets) = connector([
            "POST /v1/sessions": [(201, #"{"sessionId":"s1"}"#), (201, #"{"sessionId":"s2"}"#)],
            "POST /v1/sessions/s1/voice": [(201, #"{"ticket":"t1","listen":true}"#), (404, #"{"error":"Session not found"}"#)],
            "POST /v1/sessions/s2/voice": [(201, #"{"ticket":"t2","listen":true}"#)],
        ])

        #expect(try await connector.connect().startedOver == false)
        #expect(try await connector.connect().startedOver == true)
        #expect(sockets().map(\.url.absoluteString).last == "wss://mac.example.ts.net/v1/voice?ticket=t2")
    }

    @Test func startsOverAfterTheSocketSaidTheSessionEnded() async throws {
        let (connector, _, _) = connector([
            "POST /v1/sessions": [(201, #"{"sessionId":"s1"}"#), (201, #"{"sessionId":"s2"}"#)],
            "POST /v1/sessions/s1/voice": [(201, #"{"ticket":"t1","listen":true}"#)],
            "POST /v1/sessions/s2/voice": [(201, #"{"ticket":"t2","listen":false}"#)],
        ])

        _ = try await connector.connect()
        await connector.sessionEnded()
        let (channel, startedOver) = try await connector.connect()

        #expect(startedOver)
        #expect(!channel.listens)
    }

    @Test func aWrongTokenFailsTheConnection() async {
        let (connector, _, sockets) = connector(["POST /v1/sessions": [(401, #"{"error":"Unauthorized"}"#)]])

        await #expect(throws: ServerError.unauthorized) { try await connector.connect() }
        #expect(sockets().isEmpty)
    }

    @Test func endsTheSessionOnTheServer() async throws {
        let (connector, transport, _) = connector([
            "POST /v1/sessions": [(201, #"{"sessionId":"s1"}"#)],
            "POST /v1/sessions/s1/voice": [(201, #"{"ticket":"t1","listen":true}"#)],
            "DELETE /v1/sessions/s1": [(204, "")],
        ])

        _ = try await connector.connect()
        await connector.end()

        #expect(transport.requests.last?.httpMethod == "DELETE")
    }
}

/// The sockets a connector opened, in order.
private final class OpenedSockets: @unchecked Sendable {
    private let lock = NSLock()
    private var sockets: [FakeSocket] = []

    var all: [FakeSocket] { lock.withLock { sockets } }

    func add(_ socket: FakeSocket) -> FakeSocket {
        lock.withLock { sockets.append(socket) }
        return socket
    }
}
