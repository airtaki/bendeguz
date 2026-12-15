import AVFoundation
import Testing
@testable import BendeguzKit

@Suite struct PCMDecoderTests {
    private func samples(_ buffer: AVAudioPCMBuffer?) -> [Float] {
        guard let buffer else { return [] }
        return Array(UnsafeBufferPointer(start: buffer.floatChannelData![0], count: Int(buffer.frameLength)))
    }

    @Test func readsLittleEndianSamples() {
        var decoder = PCMDecoder(sampleRate: 24_000)
        // 0, 16384 (half), -32768 (full negative), 32767
        let buffer = decoder.buffer(from: Data([0x00, 0x00, 0x00, 0x40, 0x00, 0x80, 0xFF, 0x7F]))

        #expect(buffer?.format.sampleRate == 24_000)
        #expect(samples(buffer) == [0, 0.5, -1, Float(32_767) / 32_768])
    }

    @Test func carriesAnOddByteToTheNextFrame() {
        var decoder = PCMDecoder(sampleRate: 22_050)

        #expect(samples(decoder.buffer(from: Data([0x00, 0x00, 0x00]))) == [0])
        #expect(decoder.buffer(from: Data()) == nil)
        #expect(samples(decoder.buffer(from: Data([0x40]))) == [0.5])
    }

    @Test func waitsForAWholeSample() {
        var decoder = PCMDecoder(sampleRate: 24_000)

        #expect(decoder.buffer(from: Data([0x00])) == nil)
        #expect(samples(decoder.buffer(from: Data([0xC0]))) == [-0.5])
    }
}

@Suite struct LevelMeterTests {
    private func sine(amplitude: Float, count: Int = 4_800) -> [Float] {
        (0..<count).map { amplitude * sin(2 * .pi * 440 * Float($0) / 48_000) }
    }

    @Test func silenceIsDark() {
        #expect(LevelMeter.level(of: [Float](repeating: 0, count: 480)) == 0)
        #expect(LevelMeter.level(of: []) == 0)
        // -60 dBFS: below the floor.
        #expect(LevelMeter.level(of: sine(amplitude: 0.0014)) == 0)
    }

    @Test func loudSpeechIsFull() {
        #expect(LevelMeter.level(of: sine(amplitude: 0.9)) == 1)
    }

    @Test func goesByDecibels() {
        // A sine's RMS is its amplitude / √2: -31 dBFS is halfway.
        let halfway = pow(10, Float(-31) / 20) * Float(2).squareRoot()
        #expect(abs(LevelMeter.level(of: sine(amplitude: halfway)) - 0.5) < 0.01)
    }

    @Test func risesFastAndFallsSlowly() {
        var meter = LevelMeter()
        let risen = meter.follow(1, for: 0.05)
        let after = meter.follow(0, for: 0.05)

        // Most of the way up in 50 ms, most of the glow left 50 ms later.
        #expect(risen > 0.7)
        #expect(after > risen * 0.75)
        #expect(after < risen)
    }
}

@Suite struct SpeechLimitTests {
    @Test func takesUpToThirtySeconds() {
        var limit = SpeechLimit()
        let second = Data(count: SpeechFormat.sampleRate * 2)

        for _ in 0..<29 { #expect(limit.take(second).full == false) }
        let last = limit.take(second + second)

        #expect(last.pcm.count == second.count)
        #expect(last.full)
        #expect(limit.take(second).pcm.isEmpty)
    }

    @Test func neverSplitsASample() {
        var limit = SpeechLimit()
        _ = limit.take(Data(count: SpeechLimit.maxBytes - 3))
        let rest = limit.take(Data(count: 10))

        #expect(rest.pcm.count == 2)
        #expect(rest.full)
    }
}

@Suite struct SpeechConverterTests {
    /// One second of a 440 Hz sine at 48 kHz, in buffers as a tap gives them.
    private func microphone(channels: AVAudioChannelCount, amplitude: Float = 0.5) -> [AVAudioPCMBuffer] {
        let format = AVAudioFormat(standardFormatWithSampleRate: 48_000, channels: channels)!
        return (0..<10).map { chunk in
            let buffer = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 4_800)!
            buffer.frameLength = 4_800
            for channel in 0..<Int(channels) {
                for i in 0..<4_800 {
                    let t = Float(chunk * 4_800 + i) / 48_000
                    buffer.floatChannelData![channel][i] = amplitude * sin(2 * .pi * 440 * t)
                }
            }
            return buffer
        }
    }

    private func convert(_ buffers: [AVAudioPCMBuffer]) throws -> [Int16] {
        let converter = try SpeechConverter(from: buffers[0].format)
        var pcm = try buffers.reduce(into: Data()) { $0 += try converter.convert($1) }
        pcm += try converter.finish()
        return pcm.withUnsafeBytes { raw in
            (0..<pcm.count / 2).map { Int16(littleEndian: raw.loadUnaligned(fromByteOffset: $0 * 2, as: Int16.self)) }
        }
    }

    @Test func resamplesToSixteenKilohertz() throws {
        let samples = try convert(microphone(channels: 1))

        // One second, the resampler's tail included.
        #expect(abs(samples.count - 16_000) <= 16)
        let peak = samples.map { abs(Int($0)) }.max() ?? 0
        #expect(abs(peak - 16_384) < 600)
    }

    @Test func mixesStereoDown() throws {
        let samples = try convert(microphone(channels: 2))

        #expect(abs(samples.count - 16_000) <= 16)
        #expect((samples.map { abs(Int($0)) }.max() ?? 0) > 10_000)
    }
}
