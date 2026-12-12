import SwiftUI

/// The server's address and token; also starts the conversation over.
struct SettingsView: View {
    let store: SettingsStore
    /// Nil while there is no conversation yet.
    var onForget: (() -> Void)?
    var onDone: () -> Void

    @State private var address = ""
    @State private var token = ""
    @State private var invalid = false

    var body: some View {
        VStack(alignment: .leading, spacing: 28) {
            HStack {
                Text("BEÁLLÍTÁSOK")
                    .font(Theme.label(12))
                    .tracking(3.8)
                    .foregroundStyle(Theme.muted)
                Spacer()
                if store.settings != nil {
                    Button("Bezár", action: onDone)
                        .font(Theme.mono(13))
                        .foregroundStyle(Theme.text)
                }
            }

            field("SZERVER CÍME") {
                TextField("", text: $address, prompt: Text("https://gep.tailnet.ts.net").foregroundStyle(Theme.faint))
                    .textContentType(.URL)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }
            field("TOKEN") {
                SecureField("", text: $token, prompt: Text(store.hasToken ? "Változatlan" : "A szerver API_TOKEN-je").foregroundStyle(Theme.faint))
                    .textContentType(.password)
            }

            if invalid {
                Text("Ez nem szervercím. Például: https://gep.tailnet.ts.net")
                    .font(Theme.mono(12))
                    .foregroundStyle(Theme.red)
            }

            Button {
                invalid = !store.save(address: address, token: token)
                if !invalid {
                    token = ""
                    onDone()
                }
            } label: {
                Text("MENTÉS")
                    .font(Theme.label(12))
                    .tracking(3)
                    .frame(maxWidth: .infinity, minHeight: 52)
                    .background(Capsule().stroke(Theme.red.opacity(0.7)))
                    .foregroundStyle(Theme.red)
            }
            .disabled(address.isEmpty || (!store.hasToken && token.isEmpty))

            if let onForget {
                Button {
                    onForget()
                    onDone()
                } label: {
                    Text("Új beszélgetés: Bendegúz elfelejti, amit eddig mondtál.")
                        .font(Theme.mono(12))
                        .foregroundStyle(Theme.muted)
                        .multilineTextAlignment(.leading)
                }
            }
            Spacer()
        }
        .padding(.horizontal, 24)
        .padding(.top, 32)
        .background(Theme.background.ignoresSafeArea())
        .onAppear { address = store.address }
    }

    private func field(_ label: String, @ViewBuilder input: () -> some View) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(label)
                .font(Theme.mono(10))
                .tracking(2)
                .foregroundStyle(Theme.muted)
            input()
                .font(Theme.mono(15))
                .foregroundStyle(Theme.text)
                .padding(.vertical, 12)
                .overlay(alignment: .bottom) { Rectangle().fill(Theme.line).frame(height: 1) }
        }
    }
}
