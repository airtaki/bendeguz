import BendeguzKit
import SwiftUI

/// The one screen: the eye, what was heard and answered, and the buttons.
/// The big one is held while speaking; the small one starts on a tap and
/// stops on the next.
struct ConversationView: View {
    let conversation: Conversation
    var onSettings: () -> Void

    @GestureState private var holding = false

    var body: some View {
        VStack(spacing: 20) {
            HStack {
                Text("BENDEGÚZ")
                    .font(Theme.label(12))
                    .tracking(3.8)
                    .foregroundStyle(Theme.muted)
                Spacer()
                Text(status)
                    .font(Theme.mono(11))
                    .tracking(1.5)
                    .foregroundStyle(Theme.red)
            }

            RedEye(phase: conversation.phase) { conversation.speechLevel }
                .frame(maxHeight: .infinity)

            transcript
                .frame(height: 190)

            HStack {
                toggleButton
                Spacer()
                holdButton
                Spacer()
                sideButton
            }
            .padding(.horizontal, 8)

            Text(hint)
                .font(Theme.mono(11))
                .tracking(0.9)
                .foregroundStyle(conversation.notice == nil ? Theme.muted : Theme.red)
                .multilineTextAlignment(.center)
                .frame(minHeight: 30, alignment: .top)
        }
        .padding(.horizontal, 24)
        .padding(.top, 12)
        .padding(.bottom, 8)
        .background(
            RadialGradient(
                stops: [.init(color: Theme.glowGround, location: 0), .init(color: Theme.background, location: 0.62)],
                center: UnitPoint(x: 0.5, y: 0.34), startRadius: 0, endRadius: 560
            )
            .ignoresSafeArea()
        )
    }

    // MARK: Text

    private var transcript: some View {
        ScrollViewReader { scroll in
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("TE")
                            .font(Theme.mono(10))
                            .tracking(2)
                            .foregroundStyle(Theme.muted)
                        Text(heardText)
                            .font(Theme.body(15))
                            .foregroundStyle(conversation.question == nil ? Theme.muted : Theme.heard)
                    }
                    VStack(alignment: .leading, spacing: 6) {
                        Text("BENDEGÚZ")
                            .font(Theme.mono(10))
                            .tracking(2)
                            .foregroundStyle(Theme.red)
                        Text(conversation.answer.isEmpty ? "Jó estét. Miben segíthetek?" : conversation.answer)
                            .font(Theme.body(17))
                            .foregroundStyle(Theme.bright)
                            .id("answer")
                    }
                }
                .lineSpacing(3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
            }
            .scrollIndicators(.hidden)
            .onChange(of: conversation.answer) {
                scroll.scrollTo("answer", anchor: .bottom)
            }
        }
    }

    private var heardText: String {
        if let question = conversation.question { return question }
        return switch conversation.phase {
        case .listening: "Hallgatlak…"
        case .thinking: "…"
        default: "Itt jelenik meg, amit mondasz."
        }
    }

    private var status: String {
        switch conversation.phase {
        case .idle: "KÉSZENLÉT"
        case .listening: "FIGYELEK"
        case .thinking: "GONDOLKODOM"
        case .speaking: "VÁLASZOL"
        }
    }

    private var hint: String {
        if let notice = conversation.notice { return Self.text(for: notice) }
        return switch conversation.phase {
        case .listening(.toggle): "Koppints újra, ha befejezted"
        case .listening(.hold): "Engedd el, ha befejezted"
        case .thinking, .speaking: "A négyzettel megszakíthatod"
        case .idle: "Tartsd nyomva, és beszélj"
        }
    }

    static func text(for notice: Notice) -> String {
        switch notice {
        case .microphoneDenied: "A mikrofont a Beállítások › Bendegúz alatt engedélyezheted."
        case .nothingHeard: "Nem hallottam kérdést."
        case .startedOver: "Az előző beszélgetés lejárt, újat kezdtem."
        case .unauthorized: "Hibás token: írd be újra a beállításokban."
        case .noVoice: "A szerver nem fogad hangos kérdést."
        case .unreachable(let reason): "A szerver nem érhető el. \(reason)"
        case .connectionLost: "Megszakadt a kapcsolat."
        case .interrupted: "A hangot elvette egy hívás vagy egy másik app."
        case .failed(let message): message.isEmpty ? "A válasz nem sikerült." : message
        }
    }

    // MARK: Buttons

    private var toggled: Bool { conversation.phase == .listening(.toggle) }
    private var held: Bool { conversation.phase == .listening(.hold) }

    private var toggleButton: some View {
        Button {
            if toggled { conversation.stopListening() } else { conversation.startListening(.toggle) }
        } label: {
            Image(systemName: "mic")
                .font(.system(size: 20, weight: .light))
                .frame(width: 56, height: 56)
                .foregroundStyle(toggled ? Theme.background : Theme.text)
                .background(Circle().fill(toggled ? Theme.deepRed : .clear))
                .overlay(Circle().stroke(toggled ? Theme.deepRed : Theme.line, lineWidth: 1))
        }
        .disabled(held)
        .accessibilityLabel(toggled ? "Kérdés vége" : "Mikrofon bekapcsolása")
    }

    /// Held, it listens; let go, or the press cut off (a call, the screen
    /// locking), the question is over.
    private var holdButton: some View {
        VStack(spacing: 8) {
            Image(systemName: "mic")
                .font(.system(size: 28, weight: .light))
            Text("TARTSD")
                .font(Theme.label(9))
                .tracking(2.2)
        }
        .foregroundStyle(Color(hex: 0xFF6A50))
        .frame(width: 112, height: 112)
        .background(Circle().fill(RadialGradient(
            colors: [Color(hex: 0x2B0B07), Color(hex: 0x110302)],
            center: UnitPoint(x: 0.5, y: 0.38), startRadius: 0, endRadius: 64
        )))
        .overlay(Circle().stroke(held ? Color(hex: 0xFF6A50) : Color(red: 1, green: 0.24, blue: 0.16, opacity: 0.5), lineWidth: 1))
        .background(Circle().stroke(Color(red: 1, green: 0.2, blue: 0.12, opacity: held ? 0.16 : 0.06), lineWidth: held ? 20 : 16))
        .shadow(color: Color(red: 1, green: 0.16, blue: 0.08, opacity: held ? 0.4 : 0), radius: 22)
        .contentShape(Circle())
        .gesture(DragGesture(minimumDistance: 0).updating($holding) { _, state, _ in state = true })
        .onChange(of: holding) { _, now in
            if now {
                conversation.startListening(.hold)
            } else if held {
                conversation.stopListening()
            }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: held)
        .accessibilityElement()
        .accessibilityLabel("Tartsd nyomva, és beszélj")
        .accessibilityAddTraits(.isButton)
    }

    @ViewBuilder
    private var sideButton: some View {
        if conversation.phase == .idle {
            Button(action: onSettings) {
                Image(systemName: "slider.horizontal.3")
                    .font(.system(size: 18, weight: .light))
                    .frame(width: 56, height: 56)
                    .foregroundStyle(Theme.muted)
                    .overlay(Circle().stroke(Theme.line, lineWidth: 1))
            }
            .accessibilityLabel("Beállítások")
        } else {
            Button(action: conversation.cancel) {
                Image(systemName: "stop")
                    .font(.system(size: 18, weight: .light))
                    .frame(width: 56, height: 56)
                    .foregroundStyle(Theme.red)
                    .overlay(Circle().stroke(Theme.red, lineWidth: 1))
            }
            .accessibilityLabel("Megszakítás")
        }
    }
}
