import Foundation
import Testing
@testable import BendeguzKit

/// A socket the test plays the server on: it pushes frames and closes.
final class LiveSocket: WebSocketConnection, @unchecked Sendable {
    private let lock = NSLock()
    private var sentFrames: [SocketFrame] = []
    private let push: AsyncStream<Result<SocketFrame, SocketClosed>>.Continuation
    private var incoming: AsyncStream<Result<SocketFrame, SocketClosed>>.AsyncIterator

    init() {
        let (stream, push) = AsyncStream.makeStream(of: Result<SocketFrame, SocketClosed>.self)
        self.push = push
        incoming = stream.makeAsyncIterator()
    }

    var sent: [SocketFrame] { lock.withLock { sentFrames } }
    /// What was sent as JSON, by type, binary frames as "audio".
    var sentTypes: [String] {
        sent.map { frame in
            guard case .text(let json) = frame,
                  let object = try? JSONSerialization.jsonObject(with: Data(json.utf8)) as? [String: Any]
            else { return "audio" }
            return object["type"] as? String ?? "?"
        }
    }

    func open() async throws {}
    func send(_ frame: SocketFrame) async throws { lock.withLock { sentFrames.append(frame) } }
    func close() { push.finish() }

    // Only the channel's reader receives, one frame at a time.
    func receive() async throws -> SocketFrame {
        guard let next = await incoming.next() else { throw SocketClosed() }
        return try next.get()
    }

    func server(_ json: String) { push.yield(.success(.text(json))) }
    func serverSpeech(_ pcm: Data) { push.yield(.success(.binary(pcm))) }
    func serverCloses(code: Int) { push.yield(.failure(SocketClosed(code: code))) }
}

@MainActor
final class FakeAudio: TurnAudio {
    var onInterruption: (() -> Void)?
    var microphoneAllowed = true
    var speechLevel = 0.0
    private(set) var recording: AsyncStream<Data>.Continuation?
    private(set) var played: [Data] = []
    private(set) var speechRate: Int?
    private(set) var running = false

    func requestMicrophone() async -> Bool { microphoneAllowed }
    func begin() throws { running = true }
    func end() { running = false }

    func startRecording() throws -> AsyncStream<Data> {
        let (stream, continuation) = AsyncStream.makeStream(of: Data.self)
        recording = continuation
        return stream
    }

    func stopRecording() {
        recording?.finish()
        recording = nil
    }

    func startSpeech(sampleRate: Int) { speechRate = sampleRate }
    func play(_ pcm: Data) { played.append(pcm) }
    func speechFinished() async {}
    func stopSpeech() { speechRate = nil }

    /// The user says something.
    func say(_ pcm: Data) { recording?.yield(pcm) }
}

@MainActor
@Suite struct ConversationTests {
    private let sockets: [LiveSocket]
    private let transport: FakeTransport
    private let audio = FakeAudio()
    private let conversation: Conversation

    /// A conversation over a server that answers every ticket request; each
    /// connection takes the next socket.
    init() {
        sockets = [LiveSocket(), LiveSocket()]
        transport = FakeTransport([
            "POST /v1/sessions": [(201, #"{"sessionId":"s1"}"#), (201, #"{"sessionId":"s2"}"#)],
            "POST /v1/sessions/s1/voice": [(201, #"{"ticket":"t1","listen":true}"#)],
            "POST /v1/sessions/s2/voice": [(201, #"{"ticket":"t2","listen":true}"#)],
        ])
        let queue = SocketQueue(sockets)
        let connector = VoiceConnector(api: ServerAPI(settings: testSettings, transport: transport)) { _ in queue.next() }
        conversation = Conversation(connector: connector, audio: audio)
    }

    private var socket: LiveSocket { sockets[0] }

    /// Asks a spoken question and waits until it is out.
    private func ask(on socket: LiveSocket? = nil, trigger: Trigger = .hold) async {
        let socket = socket ?? self.socket
        let before = socket.sentTypes.filter { $0 == "speech_end" }.count
        conversation.startListening(trigger)
        audio.say(Data([1, 0, 2, 0]))
        await eventually { socket.sentTypes.contains("audio") }
        conversation.stopListening()
        await eventually { socket.sentTypes.filter { $0 == "speech_end" }.count > before }
    }

    @Test func asksBySpeechAndPlaysTheAnswer() async {
        await ask()

        #expect(socket.sentTypes == ["speech_start", "audio", "speech_end"])
        #expect(conversation.phase == .thinking)
        #expect(audio.recording == nil)

        socket.server(#"{"type":"transcript","text":"Milyen idő lesz holnap?"}"#)
        socket.server(#"{"type":"audio_start","sampleRate":24000}"#)
        socket.server(#"{"type":"text","text":"Megnézem. "}"#)
        socket.serverSpeech(Data([9, 9]))
        await eventually { conversation.phase == .speaking }
        socket.server(#"{"type":"done","answer":"Holnap borús idő lesz."}"#)
        socket.server(#"{"type":"audio_end"}"#)
        await eventually { conversation.phase == .idle }

        #expect(conversation.question == "Milyen idő lesz holnap?")
        #expect(conversation.answer == "Holnap borús idő lesz.")
        #expect(audio.played == [Data([9, 9])])
        #expect(!audio.running)
        #expect(conversation.notice == nil)
    }

    @Test func aTapStartsAndAnotherEnds() async {
        await ask(trigger: .toggle)
        #expect(socket.sentTypes == ["speech_start", "audio", "speech_end"])
    }

    @Test func showsTheTextWhenTheServerHasNoSpeech() async {
        await ask()
        socket.server(#"{"type":"transcript","text":"Szia!"}"#)
        socket.server(#"{"type":"text","text":"Szia"}"#)
        await eventually { conversation.phase == .speaking }
        socket.server(#"{"type":"done","answer":"Szia, Gábor!"}"#)
        await eventually { conversation.phase == .idle }

        #expect(conversation.answer == "Szia, Gábor!")
    }

    @Test func saysWhenNothingWasHeard() async {
        await ask()
        socket.server(#"{"type":"transcript","text":""}"#)
        await eventually { conversation.phase == .idle }

        #expect(conversation.notice == .nothingHeard)
    }

    @Test func cancellingARecordingAsksNothing() async {
        conversation.startListening(.hold)
        audio.say(Data([1, 0]))
        await eventually { socket.sentTypes.contains("audio") }
        conversation.cancel()
        await eventually { socket.sentTypes.last == "cancel" }

        #expect(conversation.phase == .idle)
        #expect(!socket.sentTypes.contains("speech_end"))

        // Nothing to wind down: the next question is answered at once.
        await ask()
        socket.server(#"{"type":"transcript","text":"Szia!"}"#)
        await eventually { conversation.question == "Szia!" }
    }

    @Test func aNewQuestionCutsIntoTheAnswer() async {
        await ask()
        socket.server(#"{"type":"audio_start","sampleRate":24000}"#)
        socket.serverSpeech(Data([1, 1]))
        await eventually { conversation.phase == .speaking }

        await ask()
        #expect(socket.sentTypes.suffix(4) == ["cancel", "speech_start", "audio", "speech_end"])
        // The old answer winds down: its speech is not played.
        socket.serverSpeech(Data([2, 2]))
        socket.server(#"{"type":"cancelled"}"#)
        socket.server(#"{"type":"transcript","text":"Állj!"}"#)
        await eventually { conversation.question == "Állj!" }

        #expect(audio.played == [Data([1, 1])])
        #expect(conversation.phase == .thinking)
    }

    @Test func startsOverWhenTheSessionHasEnded() async {
        await ask()
        socket.server(#"{"type":"transcript","text":""}"#)
        await eventually { conversation.phase == .idle }
        socket.serverCloses(code: VoiceCloseCode.sessionEnded)
        await Task.yield()
        try? await Task.sleep(for: .milliseconds(20))

        await ask(on: sockets[1])

        let paths = transport.requests.compactMap { $0.url?.path() }
        #expect(conversation.notice == .startedOver)
        #expect(paths.contains("/v1/sessions/s2/voice"))
    }

    @Test func aLostConnectionEndsTheTurn() async {
        await ask()
        socket.serverCloses(code: 1006)
        await eventually { conversation.phase == .idle }

        #expect(conversation.notice == .connectionLost)
    }

    @Test func aCallInterruptsTheAnswer() async {
        await ask()
        audio.onInterruption?()

        #expect(conversation.phase == .idle)
        #expect(conversation.notice == .interrupted)
        await eventually { socket.sentTypes.last == "cancel" }
    }

    @Test func asksForTheMicrophoneFirst() async {
        audio.microphoneAllowed = false
        conversation.startListening(.hold)

        await eventually { conversation.notice == .microphoneDenied }
        #expect(conversation.phase == .idle)
        #expect(socket.sent.isEmpty)
    }

    @Test func aWrongTokenIsTold() async {
        let transport = FakeTransport(["POST /v1/sessions": [(401, #"{"error":"Unauthorized"}"#)]])
        let conversation = Conversation(
            connector: VoiceConnector(api: ServerAPI(settings: testSettings, transport: transport)) { _ in LiveSocket() },
            audio: audio
        )
        conversation.startListening(.hold)

        await eventually { conversation.notice == .unauthorized }
        #expect(conversation.phase == .idle)
        #expect(!audio.running)
    }
}

/// Hands out sockets in order, for the connections a test expects.
private final class SocketQueue: @unchecked Sendable {
    private let lock = NSLock()
    private var sockets: [LiveSocket]

    init(_ sockets: [LiveSocket]) {
        self.sockets = sockets
    }

    func next() -> LiveSocket {
        lock.withLock { sockets.isEmpty ? LiveSocket() : sockets.removeFirst() }
    }
}

/// Waits, briefly, for something the conversation does in its own time.
@MainActor
func eventually(
    _ condition: () -> Bool,
    sourceLocation: SourceLocation = #_sourceLocation
) async {
    for _ in 0..<500 {
        if condition() { return }
        try? await Task.sleep(for: .milliseconds(2))
    }
    Issue.record("Timed out waiting", sourceLocation: sourceLocation)
}
