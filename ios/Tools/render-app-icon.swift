// Draws the app icon, the "glow" design: a burning red eye on black, no
// bezel. It writes the 1024 × 1024 PNG the asset catalog takes; iOS rounds
// the corners itself. Run it from the repository's root after a change:
//
//   swift ios/Tools/render-app-icon.swift ios/Bendeguz/Assets.xcassets/AppIcon.appiconset/AppIcon.png

import AppKit
import SwiftUI

/// The design, drawn at 512 points and rendered twice that size.
struct Icon: View {
    var body: some View {
        ZStack {
            Color(hex: 0x030303)
            // The glow, wider than the icon, so it fades out at the edges.
            Circle()
                .fill(RadialGradient(
                    stops: [
                        .init(color: Color(red: 1, green: 0.235, blue: 0.098, opacity: 0.62), location: 0),
                        .init(color: Color(red: 1, green: 0.137, blue: 0.039, opacity: 0.26), location: 0.34),
                        .init(color: Color(red: 1, green: 0.078, blue: 0, opacity: 0.06), location: 0.56),
                        .init(color: .clear, location: 0.70),
                    ],
                    center: .center, startRadius: 0, endRadius: 390
                ))
                .frame(width: 552, height: 552)
            Circle().fill(Color(hex: 0x1D1B1A)).frame(width: 244, height: 244)
            Circle().fill(Color(hex: 0x050505)).frame(width: 240, height: 240)
            Circle()
                .fill(RadialGradient(
                    stops: [
                        .init(color: Color(hex: 0xFFF1C0), location: 0),
                        .init(color: Color(hex: 0xFFF1C0), location: 0.03),
                        .init(color: Color(hex: 0xFFB04A), location: 0.06),
                        .init(color: Color(hex: 0xFF4A1C), location: 0.14),
                        .init(color: Color(hex: 0xD81A08), location: 0.28),
                        .init(color: Color(hex: 0x7A0802), location: 0.50),
                        .init(color: Color(hex: 0x2A0100), location: 0.70),
                        .init(color: Color(hex: 0x0D0000), location: 0.80),
                    ],
                    center: .center, startRadius: 0, endRadius: 155.6
                ))
                .frame(width: 220, height: 220)
                .shadow(color: Color(red: 1, green: 0.235, blue: 0.098, opacity: 0.6), radius: 30)
                .shadow(color: Color(red: 1, green: 0.157, blue: 0.059, opacity: 0.35), radius: 60)
            Ellipse()
                .fill(RadialGradient(colors: [.white.opacity(0.3), .clear], center: .center, startRadius: 0, endRadius: 35))
                .frame(width: 86, height: 48)
                .rotationEffect(.degrees(-28))
                .offset(x: -37, y: -60)
        }
        .frame(width: 512, height: 512)
        .clipped()
    }
}

extension Color {
    init(hex: UInt32) {
        self.init(
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255
        )
    }
}

@MainActor
func render(to path: String) throws {
    let renderer = ImageRenderer(content: Icon())
    renderer.scale = 2
    guard let image = renderer.cgImage else { throw CocoaError(.fileWriteUnknown) }
    // An app icon may not have an alpha channel: redrawn without one.
    let side = 1024
    guard let context = CGContext(
        data: nil, width: side, height: side, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    ) else { throw CocoaError(.fileWriteUnknown) }
    context.draw(image, in: CGRect(x: 0, y: 0, width: side, height: side))
    guard let opaque = context.makeImage(),
          let png = NSBitmapImageRep(cgImage: opaque).representation(using: .png, properties: [:])
    else { throw CocoaError(.fileWriteUnknown) }
    try png.write(to: URL(fileURLWithPath: path))
}

guard CommandLine.arguments.count == 2 else {
    print("Usage: swift ios/Tools/render-app-icon.swift <output.png>")
    exit(1)
}
try MainActor.assumeIsolated { try render(to: CommandLine.arguments[1]) }
