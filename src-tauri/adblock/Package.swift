// swift-tools-version:5.6
// Forgor's ad blocker helper (macOS): AdGuard's own SafariConverterLib (GPL-3.0)
// converts AdGuard filter lists for WebKit's content blocker and looks up the
// "advanced" rules (scriptlets, scripts, CSS) for a page. Run by
// src-tauri/src/adblock.rs as a separate process, one JSON line per request.
import PackageDescription

let package = Package(
    name: "ForgorAdblock",
    platforms: [.macOS(.v12)],
    dependencies: [
        .package(url: "https://github.com/AdguardTeam/SafariConverterLib.git", exact: "4.3.4"),
    ],
    targets: [
        .executableTarget(
            name: "ForgorAdblock",
            dependencies: [
                .product(name: "ContentBlockerConverter", package: "SafariConverterLib"),
            ]
        ),
    ]
)
