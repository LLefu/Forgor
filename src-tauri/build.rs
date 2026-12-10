fn main() {
    // macOS: the Browser's ad blocker (AdGuard's code): its JS bundles (included by
    // src/adblock.rs) and the Swift helper in adblock/out (bundled as a resource,
    // tauri.macos.conf.json). Before tauri-build, which checks that resources exist.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        for path in ["adblock/Package.swift", "adblock/Package.resolved", "adblock/Sources", "adblock/js", "../scripts/adblock.mjs"] {
            println!("cargo:rerun-if-changed={path}");
        }
        // The helper is built for the Mac the app is built for (releases: Apple Silicon only).
        let arch = if std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("x86_64") { "x86_64" } else { "arm64" };
        let args = ["../scripts/adblock.mjs", "--arch", arch];
        let ok = std::process::Command::new("node").args(&args).status().map(|s| s.success()).unwrap_or(false);
        assert!(ok, "building the ad blocker failed (node scripts/adblock.mjs): needs node, npm ci and Xcode's swift");
    }

    // `slack-page` / `gmail-page` / `hubspot-page`: the one command Slack's /
    // Gmail's / HubSpot's page may call (src/slack_view.rs, gmail_view.rs,
    // hubspot_view.rs; granted in capabilities/slack.json, gmail.json, hubspot.json; calendar_view.rs, calendar.json). Inline plugins, because declaring
    // app commands would make every app command need a permission.
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .plugin("slack-page", tauri_build::InlinedPlugin::new().commands(&["signal"]))
            .plugin("gmail-page", tauri_build::InlinedPlugin::new().commands(&["signal"]))
            .plugin("hubspot-page", tauri_build::InlinedPlugin::new().commands(&["signal"]))
            .plugin("calendar-page", tauri_build::InlinedPlugin::new().commands(&["signal"])),
    )
    .expect("failed to run tauri-build");

    // macOS: llama.cpp's Metal code uses `@available(macOS 15, …)` checks. With
    // our deployment target (12.0) clang turns those into calls to
    // `__isPlatformVersionAtLeast` from its runtime library, which Rust doesn't
    // link by default ("Undefined symbols … ___isPlatformVersionAtLeast" in
    // release builds). Link clang's macOS runtime explicitly.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        let resource_dir = std::process::Command::new("xcrun")
            .args(["clang", "--print-resource-dir"])
            .output()
            .ok()
            .filter(|o| o.status.success())
            .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string());
        match resource_dir {
            Some(dir) => {
                println!("cargo:rustc-link-search=native={dir}/lib/darwin");
                println!("cargo:rustc-link-lib=static=clang_rt.osx");
            }
            None => println!("cargo:warning=could not find clang's runtime library (xcrun clang --print-resource-dir)"),
        }
    }
}
