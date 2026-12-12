import AVFoundation

/// Turns the answer's speech, 16-bit little-endian mono PCM in frames of any
/// size, into buffers to play. A frame may end inside a sample: its odd byte
/// waits for the next frame.
public struct PCMDecoder {
    public let format: AVAudioFormat
    private var carry: UInt8?

    /// For speech at the rate `audioStart` gave.
    public init(sampleRate: Int) {
        format = AVAudioFormat(standardFormatWithSampleRate: Double(sampleRate), channels: 1)!
    }

    /// The whole samples in `pcm` and any byte carried over; nil if there
    /// is not one whole sample yet.
    public mutating func buffer(from pcm: Data) -> AVAudioPCMBuffer? {
        var bytes = pcm
        if let carry {
            bytes.insert(carry, at: bytes.startIndex)
            self.carry = nil
        }
        if bytes.count % 2 == 1 { carry = bytes.removeLast() }
        let count = bytes.count / 2
        guard count > 0, let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(count)) else {
            return nil
        }
        buffer.frameLength = AVAudioFrameCount(count)
        let samples = buffer.floatChannelData![0]
        bytes.withUnsafeBytes { raw in
            for i in 0..<count {
                let sample = Int16(littleEndian: raw.loadUnaligned(fromByteOffset: i * 2, as: Int16.self))
                samples[i] = Float(sample) / 32_768
            }
        }
        return buffer
    }
}

/// How loud the speech is, 0…1, for the eye's glow: the RMS level between
/// a floor (silence, 0) and loud speech (1), on a decibel scale as the ear
/// hears it. `follow` smooths it: it rises fast and falls slowly, so
/// syllables read as pulses and pauses as a fade.
public struct LevelMeter: Sendable {
    public static let floorDB: Float = -50
    public static let loudDB: Float = -12

    /// Seconds to get most of the way to a louder or a quieter level.
    public var attack: Double
    public var release: Double
    public private(set) var value: Double = 0

    public init(attack: Double = 0.04, release: Double = 0.25) {
        self.attack = attack
        self.release = release
    }

    /// The level of some samples, 0…1.
    public static func level(of samples: UnsafeBufferPointer<Float>) -> Double {
        guard !samples.isEmpty else { return 0 }
        var sum: Float = 0
        for sample in samples { sum += sample * sample }
        let rms = (sum / Float(samples.count)).squareRoot()
        guard rms > 0 else { return 0 }
        let db = 20 * log10(rms)
        return Double(min(max((db - floorDB) / (loudDB - floorDB), 0), 1))
    }

    public static func level(of samples: [Float]) -> Double {
        samples.withUnsafeBufferPointer { level(of: $0) }
    }

    /// Moves towards `target` for `seconds`, and returns where it got.
    @discardableResult
    public mutating func follow(_ target: Double, for seconds: Double) -> Double {
        let time = target > value ? attack : release
        value += (target - value) * (1 - exp(-seconds / time))
        return value
    }

    public mutating func reset() {
        value = 0
    }
}

/// Keeps a spoken question within the server's limit: past it the server
/// closes the socket, so the rest is dropped and the question ends there.
public struct SpeechLimit: Sendable {
    public static let maxBytes = SpeechFormat.maxSeconds * SpeechFormat.sampleRate * 2
    public private(set) var bytes = 0

    public init() {}

    /// The part of `pcm` that still fits, and whether the limit is reached.
    public mutating func take(_ pcm: Data) -> (pcm: Data, full: Bool) {
        let room = Self.maxBytes - bytes
        // Whole samples only, so a cut cannot split one.
        let fits = pcm.count <= room ? pcm : pcm.prefix(room - room % 2)
        bytes += fits.count
        return (fits, bytes >= Self.maxBytes - 1)
    }
}
