import AVFoundation

public enum SpeechConverterError: Error {
    /// The microphone's format cannot be turned into the server's.
    case unsupportedFormat(AVAudioFormat)
    case failed(Error?)
}

/// Turns the microphone's audio (48 kHz floats, often) into what the server
/// hears: 16-bit little-endian mono PCM at SpeechFormat.sampleRate. It is a
/// stream: the resampler keeps its state from one buffer to the next, so
/// one converter serves one recording, from one thread at a time.
public final class SpeechConverter: @unchecked Sendable {
    public static let outputFormat = AVAudioFormat(
        commonFormat: .pcmFormatInt16,
        sampleRate: Double(SpeechFormat.sampleRate),
        channels: 1,
        interleaved: true
    )!

    private let converter: AVAudioConverter

    public init(from input: AVAudioFormat) throws {
        guard let converter = AVAudioConverter(from: input, to: Self.outputFormat) else {
            throw SpeechConverterError.unsupportedFormat(input)
        }
        // Stereo (some headsets) is mixed down, not cut to one side.
        converter.downmix = true
        self.converter = converter
    }

    public func convert(_ buffer: AVAudioPCMBuffer) throws -> Data {
        let ratio = Self.outputFormat.sampleRate / buffer.format.sampleRate
        let frames = AVAudioFrameCount((Double(buffer.frameLength) * ratio).rounded(.up))
        return try run(OneBuffer(buffer, then: .noDataNow), capacity: frames + 64)
    }

    /// What the resampler's filter still holds, about 16 ms: the end of the
    /// recording. The converter is done after it.
    public func finish() throws -> Data {
        try run(OneBuffer(nil, then: .endOfStream), capacity: 1_024)
    }

    private func run(_ input: OneBuffer, capacity: AVAudioFrameCount) throws -> Data {
        guard let output = AVAudioPCMBuffer(pcmFormat: Self.outputFormat, frameCapacity: capacity) else {
            throw SpeechConverterError.failed(nil)
        }
        var error: NSError?
        let status = converter.convert(to: output, error: &error) { _, status in
            input.next(status)
        }
        guard status != .error else { throw SpeechConverterError.failed(error) }
        return Data(bytes: output.int16ChannelData![0], count: Int(output.frameLength) * 2)
    }
}

/// Hands the converter a buffer, if any, then says what comes after it: no
/// more for now (the converter keeps the rest of its filter for the next
/// call), or the end (it gives all of it).
private final class OneBuffer: @unchecked Sendable {
    private var buffer: AVAudioPCMBuffer?
    private let then: AVAudioConverterInputStatus

    init(_ buffer: AVAudioPCMBuffer?, then: AVAudioConverterInputStatus) {
        self.buffer = buffer
        self.then = then
    }

    func next(_ status: UnsafeMutablePointer<AVAudioConverterInputStatus>) -> AVAudioBuffer? {
        guard let buffer else {
            status.pointee = then
            return nil
        }
        self.buffer = nil
        status.pointee = .haveData
        return buffer
    }
}
