import BendeguzKit
import SwiftUI

/// Bendegúz's eye: a red lens in a dark bezel. At rest it glows faintly and
/// breathes; listening, a dashed ring turns and a ripple spreads, barely
/// seen; thinking, it breathes faster; speaking, it pulses with the speech
/// as it is heard.
struct RedEye: View {
    let phase: Phase
    /// How loud the speech is now, 0…1, read every frame.
    let level: () -> Double

    @State private var glow = Glow()

    var body: some View {
        TimelineView(.animation(minimumInterval: phase == .speaking ? nil : 1.0 / 30)) { context in
            let time = context.date.timeIntervalSinceReferenceDate
            let look = Look(phase: phase, time: time, level: glow.follow(phase == .speaking ? level() : 0, at: time))
            ZStack {
                halo.opacity(look.halo).scaleEffect(look.haloScale)
                if case .listening = phase { rings(time) }
                bezel
                lens.brightness(look.lens)
            }
            .frame(width: 300, height: 300)
        }
        .accessibilityElement()
        .accessibilityLabel("Bendegúz szeme")
        .accessibilityValue(Self.state(phase))
    }

    private var halo: some View {
        Circle().fill(RadialGradient(
            stops: [
                .init(color: Color(red: 1, green: 0.18, blue: 0.08, opacity: 0.5), location: 0),
                .init(color: Color(red: 1, green: 0.12, blue: 0.04, opacity: 0.14), location: 0.42),
                .init(color: .clear, location: 0.68),
            ],
            center: .center, startRadius: 0, endRadius: 212
        ))
    }

    private func rings(_ time: Double) -> some View {
        let ripple = time.truncatingRemainder(dividingBy: 3.6) / 3.6
        let eased = 1 - (1 - ripple) * (1 - ripple)
        return ZStack {
            Circle()
                .stroke(Color(red: 1, green: 0.31, blue: 0.24, opacity: 0.45), lineWidth: 1)
                .frame(width: 208, height: 208)
                .scaleEffect(0.85 + 0.45 * eased)
                .opacity(0.4 * (1 - eased))
            Circle()
                .stroke(Color(red: 1, green: 0.35, blue: 0.27, opacity: 0.24), style: StrokeStyle(lineWidth: 1, dash: [3, 4]))
                .frame(width: 252, height: 252)
                .rotationEffect(.degrees(time * 360 / 48))
        }
    }

    private var bezel: some View {
        Circle()
            .fill(RadialGradient(
                stops: [.init(color: Color(hex: 0x2C2C2C), location: 0), .init(color: Color(hex: 0x0B0B0B), location: 0.72)],
                center: UnitPoint(x: 0.5, y: 0.3), startRadius: 0, endRadius: 172
            ))
            .overlay(Circle().stroke(Color(hex: 0x343130), lineWidth: 1))
            .shadow(color: .black.opacity(0.85), radius: 20, y: 14)
            .frame(width: 200, height: 200)
    }

    private var lens: some View {
        ZStack {
            Circle().fill(Color(hex: 0x2A2826)).frame(width: 150, height: 150)
            Circle().fill(Color(hex: 0x050505)).frame(width: 148, height: 148)
            Circle()
                .fill(RadialGradient(
                    stops: [
                        .init(color: Color(hex: 0xFFE08A), location: 0),
                        .init(color: Color(hex: 0xFFE08A), location: 0.02),
                        .init(color: Color(hex: 0xFF5A2A), location: 0.05),
                        .init(color: Color(hex: 0xE0200C), location: 0.14),
                        .init(color: Color(hex: 0x8F0A02), location: 0.32),
                        .init(color: Color(hex: 0x3A0200), location: 0.55),
                        .init(color: Color(hex: 0x0D0000), location: 0.76),
                    ],
                    center: .center, startRadius: 0, endRadius: 96
                ))
                .frame(width: 136, height: 136)
            Ellipse()
                .fill(RadialGradient(colors: [.white.opacity(0.24), .clear], center: .center, startRadius: 0, endRadius: 27))
                .frame(width: 54, height: 30)
                .rotationEffect(.degrees(-28))
                .offset(x: -19, y: -35)
        }
    }

    private static func state(_ phase: Phase) -> String {
        switch phase {
        case .idle: "pihen"
        case .listening: "figyel"
        case .thinking: "gondolkodik"
        case .speaking: "beszél"
        }
    }
}

/// How bright each part is at a moment.
private struct Look {
    var halo: Double
    var haloScale = 1.0
    /// Added to the lens's brightness: below zero dims it.
    var lens: Double

    init(phase: Phase, time: Double, level: Double) {
        func breathe(_ period: Double) -> Double { 0.5 - 0.5 * cos(2 * .pi * time / period) }
        switch phase {
        case .idle:
            halo = 0.3 + 0.2 * breathe(6)
            lens = -0.3
        case .listening:
            halo = 0.8
            lens = -0.12
        case .thinking:
            halo = 0.45 + 0.25 * breathe(1.6)
            lens = -0.2 + 0.06 * breathe(1.6)
        case .speaking:
            halo = 0.5 + 0.5 * level
            haloScale = 1 + 0.06 * level
            lens = -0.12 + 0.32 * level
        }
    }
}

/// The speech level, smoothed from frame to frame.
@MainActor
private final class Glow {
    private var meter = LevelMeter()
    private var last: Double?

    func follow(_ level: Double, at time: Double) -> Double {
        // A long gap (the app was away) is not a slow fade.
        let elapsed = last.map { min(max(time - $0, 0), 0.1) } ?? 0
        last = time
        return meter.follow(level, for: elapsed)
    }
}
