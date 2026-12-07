fn main() {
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
