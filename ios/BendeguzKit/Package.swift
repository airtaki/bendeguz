// swift-tools-version: 6.2

import PackageDescription

// What the iOS client knows of the server, apart from its screens and
// audio: the API, the voice socket's protocol and the connection to it.
// It builds on macOS too, so `swift test` runs without a simulator.
let package = Package(
    name: "BendeguzKit",
    platforms: [.iOS(.v26), .macOS(.v26)],
    products: [
        .library(name: "BendeguzKit", targets: ["BendeguzKit"]),
    ],
    targets: [
        .target(name: "BendeguzKit"),
        .testTarget(name: "BendeguzKitTests", dependencies: ["BendeguzKit"]),
    ]
)
