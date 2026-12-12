import AVFoundation
import BendeguzKit
import Synchronization

/// The app's audio for one question at a time: the microphone while the
/// question is spoken, the answer's speech after it, and how loud that
/// speech is, for the eye.
///
/// The output runs from `begin` to `end`, a whole turn, playing silence
/// when there is nothing to say: a running output keeps the app alive in
/// the background (the audio background mode), so a locked screen stops
/// neither the recording nor the answer, even while the server thinks. The
/// microphone has an engine of its own, open only while recording, so iOS
/// shows its dot only then.
@MainActor
final class VoiceAudio {
    /// The audio was taken away: a call, another app, a lost headset. The
    /// turn should end; `begin` takes it back for the next one.
    var onInterruption: (() -> Void)?

    private let output = AVAudioEngine()
    private let silence = AVAudioPlayerNode()
    private let speech = AVAudioPlayerNode()
    private var decoder: PCMDecoder?
    /// The rate the speech player is connected at, once it is.
    private var speechRate: Double?
    private var microphone: (engine: AVAudioEngine, recording: Recording)?
    private let level = SharedLevel()
    /// Speech buffers scheduled and not yet heard.
    private var pending = 0
    private var drained: [CheckedContinuation<Void, Never>] = []
    private var observers: [NSObjectProtocol] = []
    /// The output winding down after a turn; a new turn stops it.
    private var closing: Task<Void, Never>?

    init() {
        output.attach(silence)
        output.attach(speech)
    }

    static func requestPermission() async -> Bool {
        await AVAudioApplication.requestRecordPermission()
    }

    /// Takes the audio for a turn. Call it in the foreground: iOS lets an
    /// app start recording only there.
    func begin() throws {
        closing?.cancel()
        closing = nil
        output.mainMixerNode.outputVolume = 1
        // Still running from the last turn, winding down: kept as it is.
        guard !output.isRunning else { return }
        let session = AVAudioSession.sharedInstance()
        try session.setCategory(
            .playAndRecord,
            mode: .default,
            options: [.defaultToSpeaker, .allowBluetoothHFP, .allowBluetoothA2DP]
        )
        try session.setActive(true)
        try startOutput()
        observe()
    }

    /// Gives the audio back, at the end of a turn: the microphone and the
    /// speech stop at once, the output winds down softly (see windDown).
    func end() {
        stopRecording()
        stopSpeech()
        guard output.isRunning else {
            release()
            return
        }
        guard closing == nil else { return }
        closing = Task { [weak self] in await self?.windDown() }
    }

    /// An output stopped at once clicks in the speaker: the speech's last
    /// moments may still be in the hardware's buffers, and the speaker's
    /// amplifier switches off under a signal. So the output first lets them
    /// out, then fades to nothing, and only then stops and lets the audio go.
    private func windDown() async {
        let session = AVAudioSession.sharedInstance()
        let mixer = output.mainMixerNode
        do {
            try await Task.sleep(for: .seconds(session.outputLatency + session.ioBufferDuration + 0.25))
            for volume in stride(from: 0.8, through: 0, by: -0.2) {
                mixer.outputVolume = Float(volume)
                try await Task.sleep(for: .milliseconds(20))
            }
        } catch {
            // A new turn came: it has the output now.
            return
        }
        closing = nil
        release()
    }

    private func release() {
        silence.stop()
        output.stop()
        output.mainMixerNode.outputVolume = 1
        observers.forEach(NotificationCenter.default.removeObserver)
        observers = []
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    // MARK: Recording

    /// Opens the microphone. The question comes as 16 kHz PCM pieces, at
    /// most SpeechFormat.maxSeconds of them; the stream ends when the
    /// recording stops, or at that limit.
    func startRecording() throws -> AsyncStream<Data> {
        stopRecording()
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.outputFormat(forBus: 0)
        let (stream, continuation) = AsyncStream.makeStream(of: Data.self)
        let recording = Recording(converter: try SpeechConverter(from: format), into: continuation)
        input.installTap(onBus: 0, bufferSize: 4_096, format: format, block: Self.recordingTap(recording))
        do {
            try engine.start()
        } catch {
            input.removeTap(onBus: 0)
            throw error
        }
        microphone = (engine, recording)
        return stream
    }

    /// Closes the microphone: the recording's stream ends with what the
    /// microphone still had.
    func stopRecording() {
        guard let (engine, recording) = microphone else { return }
        microphone = nil
        engine.inputNode.removeTap(onBus: 0)
        engine.stop()
        recording.finish()
    }

    // MARK: Speech

    /// Prepares for an answer's speech at the server's rate.
    func startSpeech(sampleRate: Int) {
        stopSpeech()
        let decoder = PCMDecoder(sampleRate: sampleRate)
        if speechRate != decoder.format.sampleRate {
            if speechRate != nil { speech.removeTap(onBus: 0) }
            // A mixer input may be connected while the engine runs.
            output.connect(speech, to: output.mainMixerNode, format: decoder.format)
            speech.installTap(onBus: 0, bufferSize: 1_024, format: decoder.format, block: Self.levelTap(level))
            speechRate = decoder.format.sampleRate
        }
        self.decoder = decoder
        speech.play()
    }

    /// A piece of the answer's speech, played after the ones before it.
    func play(_ pcm: Data) {
        guard let buffer = decoder?.buffer(from: pcm) else { return }
        pending += 1
        speech.scheduleBuffer(buffer, completionCallbackType: .dataPlayedBack) { [weak self] _ in
            Task { @MainActor in self?.heard() }
        }
    }

    /// Returns once every piece of speech so far has been heard.
    func speechFinished() async {
        guard pending > 0 else { return }
        await withCheckedContinuation { drained.append($0) }
    }

    /// Silences the answer at once.
    func stopSpeech() {
        speech.stop()
        decoder = nil
        pending = 0
        level.set(0)
        resumeDrained()
    }

    /// How loud the speech playing now is, 0…1, as last measured.
    var speechLevel: Double { level.get() }

    // MARK: Inside

    private func startOutput() throws {
        let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: 1)!
        let quiet = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 4_800)!
        quiet.frameLength = quiet.frameCapacity
        memset(quiet.floatChannelData![0], 0, Int(quiet.frameLength) * MemoryLayout<Float>.size)
        output.connect(silence, to: output.mainMixerNode, format: format)
        try output.start()
        silence.scheduleBuffer(quiet, at: nil, options: .loops)
        silence.play()
    }

    private func heard() {
        // Speech stopped meanwhile: its buffers report in, already counted out.
        guard pending > 0 else { return }
        pending -= 1
        if pending == 0 {
            level.set(0)
            resumeDrained()
        }
    }

    private func resumeDrained() {
        let waiting = drained
        drained = []
        waiting.forEach { $0.resume() }
    }

    private func observe() {
        let center = NotificationCenter.default
        let lost: @Sendable (Notification) -> Void = { [weak self] notification in
            if notification.name == AVAudioSession.interruptionNotification {
                let type = notification.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
                guard type == AVAudioSession.InterruptionType.began.rawValue else { return }
            }
            Task { @MainActor in
                guard let self else { return }
                self.end()
                self.onInterruption?()
            }
        }
        observers = [
            center.addObserver(forName: AVAudioSession.interruptionNotification, object: nil, queue: nil, using: lost),
            // The engine stops itself when the hardware changes under it.
            center.addObserver(forName: .AVAudioEngineConfigurationChange, object: output, queue: nil, using: lost),
        ]
    }

    // The taps run on audio threads: their blocks must not inherit the main
    // actor from the methods that install them.

    private nonisolated static func recordingTap(_ recording: Recording) -> AVAudioNodeTapBlock {
        { buffer, _ in recording.add(buffer) }
    }

    private nonisolated static func levelTap(_ level: SharedLevel) -> AVAudioNodeTapBlock {
        { buffer, _ in
            let samples = UnsafeBufferPointer(start: buffer.floatChannelData![0], count: Int(buffer.frameLength))
            level.set(LevelMeter.level(of: samples))
        }
    }
}

/// A question being recorded: the microphone's buffers in, 16 kHz pieces
/// out, up to the server's limit. The tap adds on an audio thread, the main
/// actor finishes; a lock keeps a buffer still on its way from meeting the
/// end, as the converter takes one thread at a time.
private final class Recording: Sendable {
    private struct State {
        let converter: SpeechConverter
        var limit = SpeechLimit()
        var finished = false
    }

    private let state: Mutex<State>
    private let stream: AsyncStream<Data>.Continuation

    init(converter: SpeechConverter, into stream: AsyncStream<Data>.Continuation) {
        state = Mutex(State(converter: converter))
        self.stream = stream
    }

    func add(_ buffer: AVAudioPCMBuffer) {
        state.withLock { state in
            guard !state.finished, let pcm = try? state.converter.convert(buffer) else { return }
            send(pcm, &state)
        }
    }

    /// Sends what the converter still holds, and ends the stream.
    func finish() {
        state.withLock { state in
            guard !state.finished else { return }
            if let tail = try? state.converter.finish() { send(tail, &state) }
            state.finished = true
            stream.finish()
        }
    }

    private func send(_ pcm: Data, _ state: inout State) {
        let (fits, full) = state.limit.take(pcm)
        if !fits.isEmpty { stream.yield(fits) }
        if full {
            state.finished = true
            stream.finish()
        }
    }
}

/// The speech level, written by the tap and read by the screen.
private final class SharedLevel: Sendable {
    private let value = Mutex(0.0)

    func get() -> Double { value.withLock { $0 } }
    func set(_ level: Double) { value.withLock { $0 = level } }
}

extension VoiceAudio: TurnAudio {
    var microphoneAllowed: Bool { AVAudioApplication.shared.recordPermission == .granted }

    func requestMicrophone() async -> Bool { await Self.requestPermission() }
}
