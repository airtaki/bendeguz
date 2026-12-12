import SwiftUI

/// The "red eye" look: near-black, warm greys, one red. The design's
/// Michroma-like labels are the system font at its widest, so no font
/// files ship with the app.
enum Theme {
    static let background = Color(hex: 0x070707)
    static let glowGround = Color(hex: 0x161211)
    static let text = Color(hex: 0xD9D4CF)
    static let bright = Color(hex: 0xF1EBE6)
    static let heard = Color(hex: 0xC9C3BD)
    static let muted = Color(hex: 0x8F8983)
    static let faint = Color(hex: 0x5A5551)
    static let line = Color(hex: 0x3A3633)
    static let red = Color(hex: 0xFF5A40)
    static let deepRed = Color(hex: 0xFF3B1F)

    /// Wide capitals for labels and the name.
    static func label(_ size: CGFloat) -> Font { .system(size: size, weight: .regular).width(.expanded) }
    static func mono(_ size: CGFloat) -> Font { .system(size: size, design: .monospaced) }
    static func body(_ size: CGFloat) -> Font { .system(size: size) }
}

extension Color {
    init(hex: UInt32, opacity: Double = 1) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: opacity
        )
    }
}
