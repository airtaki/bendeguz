import Foundation
import Observation

/// The audio a conversation needs: the app's is AVFoundation, tests fake it.
@MainActor
public protocol TurnAudio: AnyObject {
    /// Called when the audio is taken away (a call, a lost headset).
    var onInterruption: (() -> Void)? { get set }
    var microphoneAllowed: Bool { get }
    func requestMicrophone() async -> Bool
    /// How loud the speech playing now is, 0…1.
    var speechLevel: Double { get }
    func begin() throws
    func end()
    func startRecording() throws -> AsyncStream<Data>
    func stopRecording()
    func startSpeech(sampleRate: Int)
    func play(_ pcm: Data)
    func speechFinished() async
    func stopSpeech()
}

/// Where a conversation is, for the screen.
public enum Phase: Equatable, Sendable {
    case idle
    /// Recording a question, started by holding or by a tap.
    case listening(Trigger)
    /// The question is out; the answer has not been heard yet.
    case thinking
    case speaking
}

public enum Trigger: Equatable, Sendable {
    case hold
    case toggle
}

/// Something to tell the user once a turn has ended, or failed to start.
public enum Notice: Equatable, Sendable {
    case microphoneDenied
    case nothingHeard
    /// The server had forgotten the conversation: it started over.
    case startedOver
    case unauthorized
    /// The server takes no spoken questions.
    case noVoice
    case unreachable(String)
    case connectionLost
    case interrupted
    /// The answer failed; the server's message.
    case failed(String)
}

/// One conversation by voice: a question recorded and sent, the answer's
/// text and speech as they come, one turn at a time. A new question may cut
/// into an answer. The voice socket stays open between turns, and is opened
/// again when it has closed (as it does with the app in the background).
@MainActor
@Observable
public final class Conversation {
    public private(set) var phase = Phase.idle
    /// What the server heard of the last question; nil while it is spoken.
    public private(set) var question: String?
    public private(set) var answer = ""
    public private(set) var notice: Notice?

    /// How loud the answer's speech is now, 0…1; not observed, read it as
    /// often as the screen draws.
    public var speechLevel: Double { audio.speechLevel }

    @ObservationIgnored private let connector: VoiceConnector
    @ObservationIgnored private let audio: TurnAudio
    @ObservationIgnored private var channel: VoiceChannel?
    @ObservationIgnored private var turn: Turn?
    /// A cancelled answer the server is still winding down: its events are
    /// not this turn's.
    @ObservationIgnored private var draining: Drain?
    /// The last send: every send waits for the one before it.
    @ObservationIgnored private var outbox: Task<Void, Error>?

    public init(connector: VoiceConnector, audio: TurnAudio) {
        self.connector = connector
        self.audio = audio
        audio.onInterruption = { [weak self] in self?.cancel(notice: .interrupted) }
    }

    /// Starts recording a question; one in progress is cut off. It must be
    /// called in the foreground, as iOS opens the microphone only there.
    public func startListening(_ trigger: Trigger) {
        if case .listening = phase { return }
        cancel()
        notice = nil
        guard audio.microphoneAllowed else {
            Task {
                // Asked once: the question is asked again after the answer.
                if await !audio.requestMicrophone() { notice = .microphoneDenied }
            }
            return
        }
        let recording: AsyncStream<Data>
        do {
            try audio.begin()
            recording = try audio.startRecording()
        } catch {
            audio.end()
            notice = .interrupted
            return
        }
        let turn = Turn()
        self.turn = turn
        question = nil
        answer = ""
        phase = .listening(trigger)
        Task { await send(recording, for: turn) }
    }

    /// The question is over: it goes to the server.
    public func stopListening() {
        guard case .listening = phase else { return }
        audio.stopRecording()
        phase = .thinking
    }

    /// Drops the question being recorded, or silences the answer.
    public func cancel() {
        cancel(notice: nil)
    }

    /// Ends the conversation on the server: its history is forgotten.
    public func forget() async {
        cancel()
        channel?.close()
        channel = nil
        await connector.end()
    }

    // MARK: Inside

    private final class Turn {
        /// speech_start went out, so a cancel has something to cancel.
        var started = false
        /// speech_end went out: the server answers.
        var asked = false
        /// The turn is over here, whatever the recording still sends.
        var over = false
        /// The answer comes with speech (audio_start came).
        var speaks = false
        /// The server has finished the turn, so a cancel finds nothing.
        var answered = false
    }

    /// A cancelled turn's events still arriving, until the one that ends it:
    /// `cancelled`, an error, the speech's end, or without speech `done`.
    private struct Drain {
        var speaks: Bool
    }

    private func send(_ recording: AsyncStream<Data>, for turn: Turn) async {
        do {
            let channel = try await openChannel()
            guard !turn.over else { return }
            turn.started = true
            try await post(.message(.speechStart), on: channel).value
            for await pcm in recording {
                try await post(.audio(pcm), on: channel).value
            }
            guard !turn.over else {
                try await post(.message(.cancel), on: channel).value
                return
            }
            // The recording ended, by the user or at the time limit: the
            // microphone goes (this turn's, as the turn is still on).
            if case .listening = phase { stopListening() }
            turn.asked = true
            try await post(.message(.speechEnd), on: channel).value
        } catch {
            guard self.turn === turn else { return }
            end(notice: Self.notice(for: error))
        }
    }

    private func openChannel() async throws -> VoiceChannel {
        if let channel { return channel }
        let (channel, startedOver) = try await connector.connect()
        guard channel.listens else {
            channel.close()
            throw ServerError.noVoice
        }
        if startedOver { notice = .startedOver }
        self.channel = channel
        Task { [weak self] in
            for await event in channel.events { self?.handle(event, from: channel) }
        }
        return channel
    }

    private func handle(_ event: VoiceEvent, from channel: VoiceChannel) {
        guard channel === self.channel else { return }
        switch event {
        case .closed(let closed):
            self.channel = nil
            draining = nil
            if closed.sessionEnded { Task { await connector.sessionEnded() } }
            if let turn, !turn.answered { end(notice: .connectionLost) }
        case .audio(let pcm):
            guard draining == nil, let turn, turn.speaks else { return }
            audio.play(pcm)
            if phase == .thinking { phase = .speaking }
        case .message(let message):
            if draining != nil {
                drain(message)
            } else if let turn {
                handle(message, in: turn)
            }
        }
    }

    private func handle(_ message: ServerMessage, in turn: Turn) {
        switch message {
        case .transcript(let text):
            if text.isEmpty {
                turn.answered = true
                end(notice: .nothingHeard)
            } else {
                question = text
            }
        case .audioStart(let sampleRate):
            turn.speaks = true
            audio.startSpeech(sampleRate: sampleRate)
        case .text(let text):
            answer += text
            if !turn.speaks { phase = .speaking }
        case .toolCall, .toolResult:
            break
        case .done(let final):
            // The streamed text may hold what was said before a tool call;
            // the answer is the last message.
            answer = final
            if !turn.speaks {
                turn.answered = true
                end(notice: nil)
            }
        case .audioEnd:
            turn.answered = true
            Task {
                await audio.speechFinished()
                if self.turn === turn { end(notice: nil) }
            }
        case .cancelled:
            turn.answered = true
            end(notice: nil)
        case .error(let message):
            turn.answered = true
            end(notice: .failed(message))
        }
    }

    private func drain(_ message: ServerMessage) {
        switch message {
        case .audioStart: draining?.speaks = true
        case .done: if draining?.speaks == false { draining = nil }
        case .audioEnd, .cancelled, .error: draining = nil
        case .transcript(let text): if text.isEmpty { draining = nil }
        case .text, .toolCall, .toolResult: break
        }
    }

    private func cancel(notice: Notice?) {
        guard let turn else { return }
        if turn.asked, !turn.answered, let channel {
            draining = Drain(speaks: turn.speaks)
            post(.message(.cancel), on: channel)
        }
        end(notice: notice)
    }

    /// Ends the turn here: the microphone and the speech stop, the audio is
    /// let go. A recording still on its way is cancelled, not asked.
    private func end(notice: Notice?) {
        guard let turn else { return }
        turn.over = true
        self.turn = nil
        audio.stopRecording()
        audio.stopSpeech()
        audio.end()
        phase = .idle
        if let notice { self.notice = notice }
    }

    private enum Outgoing {
        case message(ClientMessage)
        case audio(Data)
    }

    /// Sends after everything sent before: a cancel must reach the server
    /// before the next question starts, or it would drop that question.
    /// The order is the order of the calls, as they come on the main actor.
    @discardableResult
    private func post(_ outgoing: Outgoing, on channel: VoiceChannel) -> Task<Void, Error> {
        let previous = outbox
        let next = Task {
            _ = await previous?.result
            switch outgoing {
            case .message(let message): try await channel.send(message)
            case .audio(let pcm): try await channel.sendAudio(pcm)
            }
        }
        outbox = next
        return next
    }

    private static func notice(for error: Error) -> Notice {
        switch error {
        case ServerError.unauthorized: .unauthorized
        case ServerError.noVoice: .noVoice
        case ServerError.http(_, let message): .failed(message ?? "")
        case is SocketClosed: .connectionLost
        default: .unreachable(error.localizedDescription)
        }
    }
}
