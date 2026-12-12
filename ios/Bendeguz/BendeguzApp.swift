import BendeguzKit
import SwiftUI

@main
struct BendeguzApp: App {
    @State private var store = SettingsStore()

    var body: some Scene {
        WindowGroup {
            RootView(store: store)
                .preferredColorScheme(.dark)
        }
    }
}

/// The conversation, or the settings while the server is not set. A saved
/// change starts a new conversation with the new server.
struct RootView: View {
    let store: SettingsStore

    @State private var conversation: Conversation?
    @State private var showsSettings = false

    var body: some View {
        Group {
            if let conversation {
                ConversationView(conversation: conversation) { showsSettings = true }
            } else {
                SettingsView(store: store, onDone: {})
            }
        }
        .sheet(isPresented: $showsSettings) {
            SettingsView(store: store, onForget: forget) { showsSettings = false }
                .presentationBackground(Theme.background)
        }
        .onChange(of: store.revision, initial: true) { connect() }
    }

    private func connect() {
        conversation?.cancel()
        guard let settings = store.settings else {
            conversation = nil
            return
        }
        conversation = Conversation(
            connector: VoiceConnector(api: ServerAPI(settings: settings)),
            audio: VoiceAudio()
        )
    }

    private func forget() {
        guard let conversation else { return }
        Task { await conversation.forget() }
    }
}
