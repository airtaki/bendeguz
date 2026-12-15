import BendeguzKit
import Foundation
import Observation
import Security

/// Where the server is (in the app's defaults) and its token (in the
/// Keychain, on this device only), kept between launches.
@MainActor
@Observable
final class SettingsStore {
    private(set) var address: String
    private(set) var hasToken: Bool
    /// Goes up with every save, so a conversation can start afresh.
    private(set) var revision = 0

    private static let addressKey = "serverAddress"

    init() {
        address = UserDefaults.standard.string(forKey: Self.addressKey) ?? ""
        hasToken = TokenKeychain.read() != nil
    }

    /// Both set and the address readable; nil sends the user to settings.
    var settings: ServerSettings? {
        guard let url = Self.url(from: address), let token = TokenKeychain.read() else { return nil }
        return ServerSettings(baseURL: url, token: token)
    }

    /// Saves the address, and the token unless it is left empty (kept).
    /// False if the address is not one.
    func save(address: String, token: String) -> Bool {
        guard let url = Self.url(from: address) else { return false }
        let token = token.trimmingCharacters(in: .whitespacesAndNewlines)
        if !token.isEmpty { TokenKeychain.save(token) }
        self.address = url.absoluteString
        UserDefaults.standard.set(self.address, forKey: Self.addressKey)
        hasToken = TokenKeychain.read() != nil
        revision += 1
        return true
    }

    /// An address as typed: https:// is assumed when none is given.
    static func url(from text: String) -> URL? {
        var text = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        if !text.contains("://") { text = "https://" + text }
        guard let url = URL(string: text), ["http", "https"].contains(url.scheme), url.host() != nil else { return nil }
        return url
    }
}

/// The token, as a generic password of this app, readable once the phone
/// has been unlocked after a restart, and never backed up to another one.
enum TokenKeychain {
    private static var base: [CFString: Any] {
        [
            kSecClass: kSecClassGenericPassword,
            kSecAttrService: "bendeguz",
            kSecAttrAccount: "api-token",
        ]
    }

    static func read() -> String? {
        var query = base
        query[kSecReturnData] = true
        query[kSecMatchLimit] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &item) == errSecSuccess, let data = item as? Data else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }

    static func save(_ token: String) {
        SecItemDelete(base as CFDictionary)
        var item = base
        item[kSecValueData] = Data(token.utf8)
        item[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(item as CFDictionary, nil)
    }
}
