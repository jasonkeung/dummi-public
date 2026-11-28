// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "DummiMedia",
    platforms: [.macOS(.v14)],
    products: [.executable(name: "DummiMedia", targets: ["DummiMedia"])],
    targets: [.executableTarget(name: "DummiMedia", path: "App")]
)
