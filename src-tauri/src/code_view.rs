//! The Code page: T3 Code (a local GUI for coding agents, https://t3.codes)
//! shown inside the main window as a child webview (Tauri's multiwebview,
//! the `unstable` feature).
//!
//! Safety:
//! - The child webview loads T3's own server on 127.0.0.1. That's a different
//!   origin than the app's (`is_local_url` in Tauri), so it is "remote" and gets
//!   none of the capabilities: T3's page can't call Forgor's commands.
//! - The main page can't script it either (separate page and origin), so the
//!   community plugins in the main page can't read or drive it.
//! - Every command here only answers the main webview, never returns a secret
//!   (the pairing token goes straight from `t3 pair` into the child webview's
//!   URL), and only ever points the webview at a loopback address.
//!
//! The server: T3's desktop app writes a launcher (`~/.t3/bin/t3`) and, while a
//! server runs, `~/.t3/userdata/server-runtime.json` with its address. When no
//! server runs, we start `t3 serve` ourselves and stop it when Forgor quits.

use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Command, Stdio};

use crate::disclaim::{self, Process};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewBuilder, WebviewUrl};
use crate::access::only_main;

const LABEL: &str = "code";
const DEFAULT_PORT: u16 = 3773;

/// The `t3 serve` we started (none when T3's own app runs the server).
#[derive(Default)]
pub struct CodeState(Mutex<Option<Process>>);

fn t3_home(app: &AppHandle) -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("T3CODE_HOME").filter(|d| !d.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    app.path().home_dir().ok().map(|h| h.join(".t3"))
}

/// T3's command-line launcher, written by its desktop app on first start.
fn launcher(app: &AppHandle) -> Option<PathBuf> {
    let bin = t3_home(app)?.join("bin");
    let names: &[&str] = if cfg!(windows) { &["t3.exe", "t3.cmd", "t3.bat"] } else { &["t3"] };
    names.iter().map(|n| bin.join(n)).find(|p| p.is_file())
}

/// A version's numbers, for comparing ("0.1.15-nightly.20261207.5851" → [0, 1, 15]).
fn version_key(v: &str) -> Vec<u64> {
    v.trim().trim_start_matches('v').split(['-', '+']).next().unwrap_or("").split('.').map(|n| n.parse().unwrap_or(0)).collect()
}

/// The version of T3's desktop app the launcher runs (its Info.plist), when it can be read.
fn launcher_app_version(launcher: &std::path::Path) -> Option<String> {
    let text = std::fs::read_to_string(launcher).ok()?;
    let app = text.lines().find_map(|l| l.trim().strip_prefix("app='")?.split(".app/").next().map(|a| format!("{a}.app")))?;
    let plist = std::fs::read_to_string(std::path::Path::new(&app).join("Contents").join("Info.plist")).ok()?;
    let after = plist.split("<key>CFBundleShortVersionString</key>").nth(1)?;
    Some(after.split("<string>").nth(1)?.split("</string>").next()?.trim().to_string())
}

/// The newest complete version `t3 update` installed (`<t3 home>/runtime/versions/<v>/t3`,
/// marked by `.install-complete`), when it's newer than what the launcher runs. The
/// launcher written by T3's desktop app always runs the app's own bundled server, and
/// `t3 update` doesn't change that: it downloads a standalone `t3` here, so without
/// this Forgor kept starting the old version after every update.
fn updated_runtime(app: &AppHandle, launcher: Option<&std::path::Path>) -> Option<PathBuf> {
    let dir = t3_home(app)?.join("runtime").join("versions");
    let name = if cfg!(windows) { "t3.exe" } else { "t3" };
    let (version, path) = std::fs::read_dir(dir)
        .ok()?
        .flatten()
        .filter_map(|e| {
            let path = e.path().join(name);
            (e.path().join(".install-complete").is_file() && path.is_file()).then(|| (e.file_name().to_string_lossy().into_owned(), path))
        })
        .max_by(|a, b| version_key(&a.0).cmp(&version_key(&b.0)))?;
    match launcher.and_then(launcher_app_version) {
        Some(bundled) if version_key(&bundled) >= version_key(&version) => None,
        _ => Some(path),
    }
}

fn t3_command(app: &AppHandle) -> Result<Command, String> {
    let launcher = launcher(app);
    let path = updated_runtime(app, launcher.as_deref())
        .or(launcher)
        .ok_or("T3 Code isn't installed (or hasn't been opened once yet).")?;
    Ok(command_at(app, &path))
}

/// The `t3` matching the running server's version (`serverVersion` in its runtime
/// file), for commands that use its data (`pair`, `auth`): another version's CLI
/// refuses ("would change its database schema"), e.g. Forgor's updated runtime while
/// T3's own app runs its older bundled server. Falls back to `t3_command`.
fn server_t3_command(app: &AppHandle) -> Result<Command, String> {
    let running = (|| {
        let text = std::fs::read_to_string(t3_home(app)?.join("userdata").join("server-runtime.json")).ok()?;
        let json: serde_json::Value = serde_json::from_str(&text).ok()?;
        json.get("serverVersion")?.as_str().map(str::to_string)
    })();
    let Some(version) = running else { return t3_command(app) };
    let name = if cfg!(windows) { "t3.exe" } else { "t3" };
    if let Some(dir) = t3_home(app).map(|h| h.join("runtime").join("versions").join(&version)) {
        if dir.join(".install-complete").is_file() && dir.join(name).is_file() {
            return Ok(command_at(app, &dir.join(name)));
        }
    }
    if let Some(launcher) = launcher(app) {
        if launcher_app_version(&launcher).is_some_and(|v| version_key(&v) == version_key(&version)) {
            return Ok(command_at(app, &launcher));
        }
    }
    t3_command(app)
}

fn command_at(app: &AppHandle, path: &std::path::Path) -> Command {
    #[cfg(windows)]
    let mut cmd = {
        use std::os::windows::process::CommandExt;
        let ext = path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
        let mut cmd = if ext == "exe" {
            Command::new(&path)
        } else {
            let mut c = Command::new("cmd");
            c.arg("/C").arg(&path);
            c
        };
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console flashing up
        cmd
    };
    #[cfg(not(windows))]
    let mut cmd = Command::new(path);
    if let Some(home) = app.path().home_dir().ok() {
        cmd.current_dir(home);
    }
    cmd.stdin(Stdio::null());
    cmd
}

/// Where the running server listens, from its runtime file. Only loopback
/// http addresses are accepted, so the webview never goes anywhere else.
fn server_origin(app: &AppHandle) -> Option<Url> {
    let file = t3_home(app)?.join("userdata").join("server-runtime.json");
    let text = std::fs::read_to_string(file).ok()?;
    let json: serde_json::Value = serde_json::from_str(&text).ok()?;
    let port = json.get("port").and_then(|p| p.as_u64()).and_then(|p| u16::try_from(p).ok())?;
    Url::parse(&format!("http://127.0.0.1:{port}/")).ok()
}

fn listening(origin: &Url) -> bool {
    let port = origin.port().unwrap_or(DEFAULT_PORT);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&addr, Duration::from_millis(400)).is_ok()
}

fn running_origin(app: &AppHandle) -> Option<Url> {
    server_origin(app).filter(listening)
}

#[derive(Serialize)]
pub struct CodeStatus {
    /// T3 Code's launcher exists.
    installed: bool,
    /// A T3 server answers.
    running: bool,
    /// That server is the one Forgor started.
    managed: bool,
    /// Another T3 server holds T3's data: T3's own app (open, or left running
    /// in the background after its window closed), answering or not.
    external: bool,
}

/// `light`: for the page's reconnect check every few seconds, which only needs `external` while no
/// server answers: the lookup behind it starts a process (`ps`), so it's skipped while one does
/// (`external` is then false).
#[tauri::command]
pub async fn code_status(app: AppHandle, webview: Webview, light: Option<bool>) -> Result<CodeStatus, String> {
    only_main(&webview)?;
    let managed = {
        let state = app.state::<CodeState>();
        let mut child = state.0.lock().unwrap();
        // Forget a server that has exited.
        if child.as_mut().is_some_and(|c| !matches!(c.try_wait(), Ok(None))) {
            *child = None;
        }
        child.is_some()
    };
    let running = running_origin(&app).is_some();
    let external = !managed && !(light == Some(true) && running) && external_server_pid(&app).is_some();
    Ok(CodeStatus { installed: launcher(&app).is_some() || updated_runtime(&app, None).is_some(), running, managed, external })
}

/// Starts `t3 serve` when no T3 server runs, and waits until it answers.
#[tauri::command]
pub async fn code_start(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    ensure_started(&app).await
}

async fn ensure_started(app: &AppHandle) -> Result<(), String> {
    let app = app.clone();
    if running_origin(&app).is_some() {
        return Ok(());
    }
    {
        let state = app.state::<CodeState>();
        let mut child = state.0.lock().unwrap();
        let alive = child.as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None)));
        if !alive {
            let log = app.path().app_log_dir().ok().and_then(|dir| {
                std::fs::create_dir_all(&dir).ok()?;
                std::fs::File::create(dir.join("t3-serve.log")).ok()
            });
            let mut cmd = t3_command(&app)?;
            cmd.args(["serve", "--no-browser", "--host", "127.0.0.1"]);
            let (out, err) = log.and_then(|f| f.try_clone().ok().map(|g| (f, g))).unzip();
            // Disclaimed: T3's server and the agents it runs count as T3 Code for macOS, not Forgor.
            *child = Some(disclaim::spawn(&mut cmd, out, err).map_err(|e| format!("Couldn't start T3 Code: {e}"))?);
        }
    }
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(30) {
        if running_origin(&app).is_some() {
            return Ok(());
        }
        let exited = app.state::<CodeState>().0.lock().unwrap().as_mut().and_then(|c| c.try_wait().ok().flatten());
        if let Some(status) = exited {
            *app.state::<CodeState>().0.lock().unwrap() = None;
            let log = app.path().app_log_dir().ok().and_then(|d| std::fs::read_to_string(d.join("t3-serve.log")).ok()).unwrap_or_default();
            // T3's app keeps its server running after its window closes, holding T3's data without answering.
            if log.contains("ServerAlreadyRunningError") {
                return Err("T3 Code's own app is still running (also when its window is closed, it keeps going in the background), and only one can use T3's data at a time.".into());
            }
            return Err(format!("T3 Code stopped right away ({status}). Its log: Forgor's log folder, t3-serve.log."));
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    Err("T3 Code didn't start within 30 seconds.".into())
}

/// The installed T3 version (`t3 --version` → "t3 v0.1.13" → "0.1.13").
#[tauri::command]
pub async fn code_version(app: AppHandle, webview: Webview) -> Result<String, String> {
    only_main(&webview)?;
    let out = disclaim::output(t3_command(&app)?.arg("--version")).map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout);
    text.split_whitespace()
        .find_map(|w| w.strip_prefix('v').filter(|v| v.chars().next().is_some_and(|c| c.is_ascii_digit())))
        .map(str::to_string)
        .ok_or_else(|| "Couldn't read T3 Code's version.".into())
}

#[derive(Serialize)]
pub struct CodeUpdate {
    /// What `t3 update` said (its last line).
    message: String,
    /// The server Forgor started was restarted on the new version.
    restarted: bool,
    /// T3's own app runs the server: it keeps the old version until that app restarts.
    external: bool,
}

/// Updates T3 (`t3 update`, its stable channel) and restarts the server Forgor
/// started, so the new version is used. Running agents in it stop.
#[tauri::command]
pub async fn code_update(app: AppHandle, webview: Webview) -> Result<CodeUpdate, String> {
    only_main(&webview)?;
    let mut cmd = t3_command(&app)?;
    cmd.args(["update", "--yes"]);
    let out = tauri::async_runtime::spawn_blocking(move || disclaim::output(&mut cmd))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("Couldn't run the update: {e}"))?;
    let text = format!("{}{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    let message = text.lines().map(str::trim).filter(|l| !l.is_empty()).last().unwrap_or("").to_string();
    if !out.status.success() {
        return Err(if message.is_empty() { "The update failed.".into() } else { message });
    }
    let managed = {
        let state = app.state::<CodeState>();
        let child = state.0.lock().unwrap();
        child.is_some()
    };
    let running = running_origin(&app).is_some();
    if managed {
        stop(&app);
        ensure_started(&app).await?;
    }
    Ok(CodeUpdate { message, restarted: managed, external: running && !managed })
}

/// The pid of a T3 server Forgor didn't start, from T3's runtime file, when that
/// process is alive and is the server of T3's own app.
fn external_server_pid(app: &AppHandle) -> Option<u32> {
    let file = t3_home(app)?.join("userdata").join("server-runtime.json");
    let json: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()?;
    let pid = u32::try_from(json.get("pid")?.as_u64()?).ok()?;
    let ours = app.state::<CodeState>().0.lock().unwrap().as_ref().map(|c| c.id());
    if ours == Some(pid) {
        return None;
    }
    #[cfg(unix)]
    {
        let out = Command::new("ps").args(["-o", "args=", "-p", &pid.to_string()]).output().ok()?;
        let args = String::from_utf8_lossy(&out.stdout);
        // T3's app starts its server with `--bootstrap-fd`; a `t3 serve` left by an
        // earlier Forgor run (a dev rebuild, a crash) is Forgor's own and fine to use.
        (args.contains("apps/server/dist/bin.mjs") && args.contains("--bootstrap-fd")).then_some(pid)
    }
    #[cfg(not(unix))]
    {
        // No cheap check of another process's command line here: trust the runtime file only while its port answers.
        running_origin(app).map(|_| pid)
    }
}

/// Quits T3's own app and its server (which stays running in the background
/// after the app's window closes), so Forgor can run T3 itself. Agents working
/// in that server stop. Then starts Forgor's own server.
#[tauri::command]
pub async fn code_take_over(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    #[cfg(target_os = "macos")]
    if let Some(name) = launcher(&app).and_then(|p| std::fs::read_to_string(p).ok()).and_then(|text| {
        // The launcher names the app: app='/Applications/T3 Code (Beta).app/Contents/MacOS/…'
        let start = text.find("app='")? + 5;
        let path = &text[start..start + text[start..].find('\'')?];
        let bundle = &path[..path.find(".app/")? + 4];
        std::path::Path::new(bundle).file_stem().map(|s| s.to_string_lossy().to_string())
    }) {
        let _ = Command::new("osascript").args(["-e", &format!("tell application \"{}\" to quit", name.replace('"', ""))]).output();
    }
    let started = Instant::now();
    while let Some(pid) = external_server_pid(&app) {
        if started.elapsed() > Duration::from_secs(10) {
            return Err("T3 Code didn't quit. Quit it from the Dock (right-click → Quit) and try again.".into());
        }
        #[cfg(unix)]
        let _ = Command::new("kill").arg(pid.to_string()).output();
        #[cfg(windows)]
        let _ = Command::new("taskkill").args(["/PID", &pid.to_string()]).output();
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    ensure_started(&app).await
}

/// Stops the server Forgor started (at quit). T3's own app's server is left alone.
pub fn stop(app: &AppHandle) {
    if let Some(state) = app.try_state::<CodeState>() {
        if let Some(mut child) = state.0.lock().unwrap().take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/// How long `t3 pair` may take (it once never came back).
const PAIR_LIMIT: Duration = Duration::from_secs(30);

/// A one-time pairing URL from `t3 pair` (the token never leaves Rust).
fn pairing_url(app: &AppHandle, origin: &Url) -> Result<Url, String> {
    let out = disclaim::output_within(server_t3_command(app)?.args(["pair", "--label", "Forgor", "--ttl", "2m"]), PAIR_LIMIT).map_err(|e| {
        if e.kind() == std::io::ErrorKind::TimedOut {
            format!("T3 Code didn't answer the pairing request within {} seconds.", PAIR_LIMIT.as_secs())
        } else {
            format!("Couldn't pair with T3 Code: {e}")
        }
    })?;
    let text = String::from_utf8_lossy(&out.stdout);
    let token = text
        .lines()
        .find_map(|l| l.trim().strip_prefix("Token:"))
        .map(str::trim)
        .filter(|t| !t.is_empty() && t.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_'))
        .ok_or("T3 Code didn't give a pairing token.")?;
    let mut url = origin.join("pair").map_err(|e| e.to_string())?;
    url.set_fragment(Some(&format!("token={token}")));
    Ok(url)
}

/// Which server the webview's page was loaded from (pid + start time from T3's
/// runtime file). When the server changes (T3's app quit, Forgor started its
/// own), the page is loaded again, or it keeps showing a dead connection.
static LOADED_FROM: Mutex<Option<String>> = Mutex::new(None);

fn server_identity(app: &AppHandle) -> Option<String> {
    let file = t3_home(app)?.join("userdata").join("server-runtime.json");
    let json: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(file).ok()?).ok()?;
    Some(format!("{}|{}|{}", json.get("pid")?, json.get("startedAt")?, json.get("port")?))
}

/// One client for T3's local server (polled every few seconds): a clone shares its connection pool.
fn client() -> Result<reqwest::Client, String> {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(c) = CLIENT.get() {
        return Ok(c.clone());
    }
    let made = reqwest::Client::builder().timeout(Duration::from_secs(5)).build().map_err(|e| e.to_string())?;
    Ok(CLIENT.get_or_init(|| made).clone())
}

/// Whether this server accepts the webview's session cookie. T3 names the cookie
/// per server (`t3_session_<port>_<id>`), so one from another server (T3's app
/// on another port) doesn't count. None: couldn't ask.
async fn session_valid(view: &Webview, origin: &Url) -> Option<bool> {
    let cookies = view.cookies_for_url(origin.clone()).ok()?;
    if cookies.is_empty() {
        return Some(false);
    }
    let header = cookies.iter().map(|c| format!("{}={}", c.name(), c.value())).collect::<Vec<_>>().join("; ");
    let client = client().ok()?;
    let res = client.get(origin.join("api/auth/session").ok()?).header("Cookie", header).send().await.ok()?;
    let json: serde_json::Value = res.json().await.ok()?;
    json.get("authenticated").and_then(|a| a.as_bool())
}

/// Held while the page loads (and pairs): opening a thread waits for it, or the load's
/// navigation replaced the thread's.
static LOADING: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// Loads T3's page from the running server, pairing first when the server
/// doesn't accept the webview's session (the token never leaves Rust).
async fn load(app: &AppHandle, view: &Webview) -> Result<(), String> {
    load_at(app, view, None).await
}

/// `load`, at `place` (an address the page showed: the thread open before a reload) when it's on
/// the running server and no pairing is needed; else at the server's start page.
async fn load_at(app: &AppHandle, view: &Webview, place: Option<Url>) -> Result<(), String> {
    let _loading = LOADING.lock().await;
    let origin = running_origin(app).ok_or("T3 Code isn't running.")?;
    let url = if session_valid(view, &origin).await == Some(false) {
        let (app, origin) = (app.clone(), origin.clone());
        tauri::async_runtime::spawn_blocking(move || pairing_url(&app, &origin)).await.map_err(|e| e.to_string())??
    } else {
        place.filter(|p| same_place(p, &origin)).unwrap_or(origin)
    };
    *LOADED_FROM.lock().unwrap() = server_identity(app);
    view.navigate(url).map_err(|e| e.to_string())
}

/// `load` without holding up the caller: a place waited for the session check (up to 5 s) and
/// `t3 pair`, and every later place or hide of the page waited behind it in its queue, so T3 stayed
/// drawn over the next tab (Dec 2026). A failure goes to the page (`code://load-failed`, its
/// "didn't start" notice) and is forgotten, so the page's next place loads it again.
fn load_soon(app: &AppHandle, view: &Webview) {
    let (app, view) = (app.clone(), view.clone());
    tauri::async_runtime::spawn(async move {
        if let Err(e) = load(&app, &view).await {
            *LOADED_FROM.lock().unwrap() = None;
            let _ = app.emit_to("main", "code://load-failed", e);
        }
    });
}

/// Forgor shortcuts T3 doesn't use itself (checked against its keybindings.json):
/// pressed inside T3's page, they go to Forgor. Everything else stays T3's.
/// The page has no Tauri access, so it signals by navigating to
/// `forgor-shortcut://<id>`, which `navigation_allowed` cancels and forwards.
/// ⌘W is taken from T3 (its "close the right panel") for Forgor's Close tab,
/// except while T3's terminal has focus (there it closes the terminal).
/// Back/forward (⌃- on macOS, Alt+arrows elsewhere) and the sidebar (⌘B, T3's
/// own sidebar) are left out, so are ⌘1–8 (T3's). The keys are fixed here:
/// changes in Forgor's settings don't reach T3's page.
const SHORTCUT_SCRIPT: &str = r#"
(() => {
  if (window.top !== window || !/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) return;
  const mac = /Mac/.test(navigator.platform);
  window.addEventListener("keydown", (e) => {
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const plainMod = mod && !e.altKey && !e.shiftKey;
    // ⌃⌘ on macOS, Ctrl+Alt elsewhere (move a tab between split views).
    const moveMods = mac ? e.metaKey && e.ctrlKey && !e.altKey && !e.shiftKey : e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey;
    // ⌥⌘ on macOS (next/previous tab).
    const tabMods = mac && e.metaKey && e.altKey && !e.ctrlKey && !e.shiftKey;
    // ⌃ + digit on macOS, Alt + digit elsewhere (tab n): T3 uses ⌘/Ctrl + digit.
    const digitMods = mac ? e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey : e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey;
    let id = null;
    // ⌘W / Ctrl+W: Forgor's tab, except in T3's terminal (T3's "close terminal").
    // From the event's own path: it also sees through shadow roots.
    const inTerminal = e.composedPath().some((n) => n && n.classList && n.classList.contains("xterm"));
    if (plainMod && e.code === "KeyW" && !inTerminal) id = "close-tab";
    else if (e.ctrlKey && !e.metaKey && !e.altKey && e.key === "Tab") id = e.shiftKey ? "previous-tab" : "next-tab";
    else if (!mac && e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey && (e.key === "PageDown" || e.key === "PageUp")) id = e.key === "PageDown" ? "next-tab" : "previous-tab";
    else if (tabMods && (e.key === "ArrowRight" || e.key === "ArrowLeft")) id = e.key === "ArrowRight" ? "next-tab" : "previous-tab";
    else if (moveMods && (e.key === "ArrowRight" || e.key === "ArrowLeft")) id = e.key === "ArrowRight" ? "move-tab-next-split" : "move-tab-previous-split";
    else if (digitMods && /^Digit[0-9]$/.test(e.code)) id = "tab-" + e.code.slice(5);
    else if (plainMod && e.code === "Backslash") id = "split-right";
    else if (mod && e.shiftKey && !e.altKey && e.code === "KeyF") id = "search";
    else if (plainMod && e.code === "Comma") id = "go-settings";
    if (!id) return;
    // Immediate: T3's own key listener sits on window too, and a plain
    // stopPropagation let it act on the same key (⌘W closed Forgor's tab
    // and asked to close T3's terminal).
    e.preventDefault();
    e.stopImmediatePropagation();
    location.href = "forgor-shortcut://" + id;
  }, true);
})();
"#;

/// Shortcut ids the page may send (anything else is ignored).
const PASSED_SHORTCUTS: &[&str] = &[
    "search",
    // Trackpad swipes (swipe.rs).
    "back",
    "forward",
    "close-tab",
    "next-tab",
    "previous-tab",
    "move-tab-next-split",
    "move-tab-previous-split",
    "split-right",
    "go-settings",
    "tab-0",
    "tab-1",
    "tab-2",
    "tab-3",
    "tab-4",
    "tab-5",
    "tab-6",
    "tab-7",
    "tab-8",
    "tab-9",
];

/// The Code webview may only show T3's own (loopback) pages: a shortcut is
/// forwarded to the main page, and other web addresses open in the browser.
fn navigation_allowed(app: &AppHandle, url: &Url) -> bool {
    if crate::middle_click::handle(app, LABEL, url) {
        return false;
    }
    match url.scheme() {
        "forgor-shortcut" => {
            let id = url.host_str().unwrap_or_default();
            if PASSED_SHORTCUTS.contains(&id) {
                let _ = app.emit_to("main", "code://shortcut", id);
            }
            false
        }
        "http" | "https" if matches!(url.host_str(), Some("127.0.0.1" | "localhost")) => true,
        "about" | "blob" | "data" => true,
        _ => {
            crate::app_links::elsewhere(app, LABEL, None, url);
            false
        }
    }
}


/// Shows the Code webview at this rectangle (logical pixels of the page;
/// `viewport` is the page's height in the same pixels),
/// creating it when needed, and loading it again when the server changed.
#[tauri::command]
pub async fn code_view_place(app: AppHandle, webview: Webview, x: f64, y: f64, width: f64, height: f64, viewport: f64, window: Option<String>) -> Result<(), String> {
    only_main(&webview)?;
    let window = crate::windows::host(&app, window.as_deref())?;
    let position = LogicalPosition::new(x, y + crate::windows::window_top_offset(&window, viewport));
    let size = LogicalSize::new(width.max(1.0), height.max(1.0));
    if let Some(view) = app.get_webview(LABEL) {
        crate::windows::place(&view, &window, x, y, width, height, viewport)?;
        // Another server than the page came from: load it again (and pair when needed).
        // Claimed under the lock: placements come in bursts (resizes), and each
        // one pairing on its own left several sessions in T3's list.
        let current = server_identity(&app);
        let changed = {
            let mut loaded = LOADED_FROM.lock().unwrap();
            let changed = current.is_some() && *loaded != current;
            if changed {
                *loaded = current;
            }
            changed
        };
        if changed {
            load_soon(&app, &view);
        }
        return Ok(());
    }
    running_origin(&app).ok_or("T3 Code isn't running.")?;
    let blank: Url = "about:blank".parse().map_err(|e: url::ParseError| e.to_string())?;
    let nav_app = app.clone();
    let popup_app = app.clone();
    let builder = WebviewBuilder::new(LABEL, WebviewUrl::External(blank))
        // Web Inspector: only the HubSpot tab has it in release builds (Cargo feature `devtools`).
        .devtools(cfg!(debug_assertions))
        // Same as the main window: let the page handle HTML5 drag and drop itself.
        .disable_drag_drop_handler()
        .initialization_script(SHORTCUT_SCRIPT)
        .initialization_script_for_all_frames(&crate::middle_click::script(true))
        // Trackpad swipes: back / forward in Forgor (swipe.rs).
        .initialization_script(&crate::swipe::to_forgor(r#"location.href = "forgor-shortcut://" + id;"#))
        .on_navigation(move |url| navigation_allowed(&nav_app, url))
        .on_download(crate::downloads::handler(app.clone(), "T3 Code"))
        // The page's own alert/confirm/prompt (Tauri's dialog plugin answered confirm with yes).
        .initialization_script(crate::page_dialogs::NATIVE_DIALOGS_SCRIPT)
        // Forgor's theme: T3 keeps it in its page's storage, so after the first
        // load it starts in it; this catches changes made while it wasn't loaded.
        .on_page_load(|view, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                apply_theme(&view);
            }
        })
        // Links that open a new window (target=_blank): the system browser.
        .on_new_window(move |url, _| {
            crate::app_links::elsewhere(&popup_app, LABEL, None, &url);
            tauri::webview::NewWindowResponse::Deny
        });
    let view = window.add_child(builder, position, size).map_err(|e| e.to_string())?;
    crate::page_dialogs::attach(&view, "T3 Code");
    crate::windows::round_bottom_corners(&view);
    *LOADED_FROM.lock().unwrap() = server_identity(&app);
    load_soon(&app, &view);
    Ok(())
}

/// Hides a child webview (T3 Code, Slack) and moves it out of the window: on
/// macOS a hidden one still took the page's HTML5 drags where it lay (tab
/// drags showed no drop zones while Slack, hidden at the window's size, ran
/// in the background). Its size stays, so the page keeps its layout.
pub(crate) fn park(view: &Webview) -> Result<(), String> {
    crate::windows::parked(view);
    if crate::windows::fullscreen(view) != crate::windows::Fullscreen::No {
        return Ok(());
    }
    view.hide().map_err(|e| e.to_string())?;
    view.set_position(LogicalPosition::new(-100_000.0, -100_000.0)).map_err(|e| e.to_string())?;
    crate::inspector::fit(view, None);
    Ok(())
}

/// Hides the Code webview (it keeps running, so the chat stays where it was).
#[tauri::command]
pub async fn code_view_hide(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        park(&view)?;
        // Keys would otherwise keep going to the hidden webview.
        crate::windows::focus_page(&app, &view);
    }
    Ok(())
}

/// Loads T3's page again in a new page process, pairing when the server doesn't accept the
/// session. It stays on the thread it showed: T3 keeps half-typed messages itself (localStorage
/// `t3code:composer-drafts:v1`, saved 300 ms after a change and on `beforeunload`).
#[tauri::command]
pub async fn code_view_reload(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(view) = app.get_webview(LABEL) {
        let place = {
            let view = view.clone();
            tauri::async_runtime::spawn_blocking(move || crate::windows::url_of(&view)).await.map_err(|e| e.to_string())?
        };
        end_page_process(&view).await;
        load_at(&app, &view, place).await?;
    }
    Ok(())
}

/// Ends the webview's page process, so the next load starts a new one. A plain reload of the same
/// address keeps WebKit's process, and with it the memory the page grew to: T3's page stayed at
/// 1.6 GB after a reload (Dec 2026). T3 is first asked to save its drafts (its own `beforeunload`
/// listener), since an ended process never fires that event. Tauri's default reload after a page
/// process ends may load the page once more; harmless. Private WKWebView selectors, each checked
/// with `respondsToSelector:` first (an unknown one throws, which ends the app).
#[cfg(target_os = "macos")]
async fn end_page_process(view: &Webview) {
    let _ = view.eval("window.dispatchEvent(new Event('beforeunload'))");
    tokio::time::sleep(Duration::from_millis(400)).await;
    let _ = crate::windows::with_webview(&view, |wv| {
        use objc2::runtime::{AnyObject, Bool};
        use objc2::{msg_send, sel};
        // SAFETY: on macOS `inner()` is the WKWebView; this runs on the main thread, and each
        // selector is only sent once the view says it has it.
        unsafe {
            let web = &*(wv.inner() as *const AnyObject);
            let reset: Bool = msg_send![web, respondsToSelector: sel!(_killWebContentProcessAndResetState)];
            if reset.as_bool() {
                let _: () = msg_send![web, _killWebContentProcessAndResetState];
                return;
            }
            let kill: Bool = msg_send![web, respondsToSelector: sel!(_killWebContentProcess)];
            if kill.as_bool() {
                let _: () = msg_send![web, _killWebContentProcess];
            }
        }
    });
    // The process ends asynchronously; let WebKit notice before the next load.
    tokio::time::sleep(Duration::from_millis(200)).await;
}

#[cfg(not(target_os = "macos"))]
async fn end_page_process(_view: &Webview) {}

/// Whether `place` is a page of T3's server at `origin` worth going back to (not its pairing page).
fn same_place(place: &Url, origin: &Url) -> bool {
    place.scheme() == origin.scheme() && place.host_str() == origin.host_str() && place.port_or_known_default() == origin.port_or_known_default() && place.path() != "/pair"
}

// ------------------------------------------------------------------ memory

/// How much memory T3's page uses: its WebKit page process's footprint (Activity Monitor's
/// "Memory"), in bytes. After days T3's page grew to ~1.6 GB (Dec 2026) and a reload in a new process frees it,
/// so the page offers one (and does it by itself while nobody looks; plugins/code/memory.ts).
/// None: no T3 webview yet, or not macOS (the feature is then off).
#[tauri::command]
pub async fn code_view_memory(app: AppHandle, webview: Webview) -> Result<Option<u64>, String> {
    only_main(&webview)?;
    let Some(view) = app.get_webview(LABEL) else { return Ok(None) };
    tauri::async_runtime::spawn_blocking(move || page_pid(&view).and_then(footprint)).await.map_err(|e| e.to_string())
}

/// The webview's WebKit page process (private `_webProcessIdentifier`, asked only after
/// `respondsToSelector:`: an unknown selector throws, which ends the app). Blocks up to 2 s
/// for the main thread: call it off the main thread.
#[cfg(target_os = "macos")]
fn page_pid(view: &Webview) -> Option<i32> {
    let (tx, rx) = std::sync::mpsc::channel();
    crate::windows::with_webview(&view, move |wv| {
        use objc2::runtime::{AnyObject, Bool};
        use objc2::{msg_send, sel};
        // SAFETY: on macOS `inner()` is the WKWebView; this runs on the main thread, and the
        // selector is only sent once the view says it has it.
        let pid = unsafe {
            let web = &*(wv.inner() as *const AnyObject);
            let has: Bool = msg_send![web, respondsToSelector: sel!(_webProcessIdentifier)];
            if has.as_bool() {
                let pid: i32 = msg_send![web, _webProcessIdentifier];
                Some(pid)
            } else {
                None
            }
        };
        let _ = tx.send(pid);
    })
    .ok()?;
    rx.recv_timeout(Duration::from_secs(2)).ok().flatten().filter(|&pid| pid > 0)
}

#[cfg(not(target_os = "macos"))]
fn page_pid(_view: &Webview) -> Option<i32> {
    None
}

/// A process's footprint in bytes (`proc_pid_rusage` → `ri_phys_footprint`, what Activity Monitor shows).
#[cfg(target_os = "macos")]
fn footprint(pid: i32) -> Option<u64> {
    let mut info: libc::rusage_info_v2 = unsafe { std::mem::zeroed() };
    // SAFETY: `info` is a rusage_info_v2, the struct the V2 flavor fills.
    let done = unsafe { libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V2, &mut info as *mut _ as *mut libc::rusage_info_t) };
    (done == 0 && info.ri_phys_footprint > 0).then_some(info.ri_phys_footprint)
}

#[cfg(not(target_os = "macos"))]
fn footprint(_pid: i32) -> Option<u64> {
    None
}

/// Pairs the webview again (when T3 asks for a pairing token).
#[tauri::command]
pub async fn code_view_pair(app: AppHandle, webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    let view = app.get_webview(LABEL).ok_or("The Code page isn't open.")?;
    let origin = running_origin(&app).ok_or("T3 Code isn't running.")?;
    let url = pairing_url(&app, &origin)?;
    *LOADED_FROM.lock().unwrap() = server_identity(&app);
    view.navigate(url).map_err(|e| e.to_string())
}

// ------------------------------------------------------------------ theme

/// Forgor's theme for T3's page: None = never told (leave T3 alone),
/// Some(None) = matching is off (put T3's own choice back once),
/// Some(Some(theme)) = T3's theme JSON, built here from checked parts.
static THEME: Mutex<Option<Option<serde_json::Value>>> = Mutex::new(None);

/// Writes the theme into T3's own storage (as a custom theme "Forgor", selected)
/// and fires a `storage` event, which T3 listens to, so it changes at once.
/// T3's choice from before is kept in `forgor:t3-theme-before` and put back
/// when matching is switched off. These keys are T3's internals: when they
/// change, this does nothing visible.
const THEME_SCRIPT: &str = r#"
((theme, theme_id) => {
  if (window.top !== window || !/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) return;
  const ls = window.localStorage;
  const THEMES = "t3code:themes:v1", SAVED = "forgor:t3-theme-before";
  const KEYS = ["t3code:theme", "t3code:theme-appearance-mode", "t3code:theme-follow-system", "t3code:theme-halves:v1"];
  let themes = [];
  try { const t = JSON.parse(ls.getItem(THEMES) || "[]"); if (Array.isArray(t)) themes = t; } catch {}
  const others = themes.filter((t) => !(t && t.id === theme_id));
  const before = JSON.stringify(Object.fromEntries([THEMES, ...KEYS].map((k) => [k, ls.getItem(k)])));
  const set = (k, v) => (v === null || v === undefined ? ls.removeItem(k) : ls.setItem(k, v));
  if (theme) {
    if (ls.getItem(SAVED) === null) ls.setItem(SAVED, JSON.stringify(Object.fromEntries(KEYS.map((k) => [k, ls.getItem(k)]))));
    ls.setItem(THEMES, JSON.stringify([...others, theme]));
    ls.setItem("t3code:theme", theme.id);
    ls.setItem("t3code:theme-appearance-mode", theme.appearance);
    ls.setItem("t3code:theme-follow-system", "false");
    ls.removeItem("t3code:theme-halves:v1");
  } else {
    const saved = ls.getItem(SAVED);
    if (saved === null && ls.getItem("t3code:theme") !== theme_id && others.length === themes.length) return;
    let old = {};
    try { old = JSON.parse(saved || "{}") || {}; } catch {}
    for (const k of KEYS) set(k, old[k]);
    if (ls.getItem("t3code:theme") === theme_id) ls.removeItem("t3code:theme");
    if (others.length) ls.setItem(THEMES, JSON.stringify(others)); else ls.removeItem(THEMES);
    ls.removeItem(SAVED);
  }
  const after = JSON.stringify(Object.fromEntries([THEMES, ...KEYS].map((k) => [k, ls.getItem(k)])));
  if (after !== before) window.dispatchEvent(new StorageEvent("storage", { key: null }));
})
"#;

const THEME_ID: &str = "forgor";

/// T3's color slots Forgor may set (T3 fills the rest with its defaults).
fn valid_slot(name: &str) -> bool {
    !name.is_empty() && name.len() <= 40 && name.chars().all(|c| c.is_ascii_alphanumeric())
}

fn valid_color(value: &str) -> bool {
    crate::access::hex_color(value, false).is_some()
}

/// T3's theme from what the page sent: only `#rrggbb` colors under plain slot names.
fn build_theme(appearance: &str, colors: &std::collections::HashMap<String, String>) -> Result<serde_json::Value, String> {
    if !matches!(appearance, "light" | "dark") {
        return Err("Unknown appearance.".into());
    }
    if colors.is_empty() || colors.len() > 100 || !colors.iter().all(|(k, v)| valid_slot(k) && valid_color(v)) {
        return Err("Not a theme.".into());
    }
    Ok(serde_json::json!({ "id": THEME_ID, "label": "Forgor", "appearance": appearance, "colors": colors }))
}

fn apply_theme(view: &Webview) {
    let theme = THEME.lock().unwrap().clone();
    let Some(theme) = theme else { return };
    let payload = theme.unwrap_or(serde_json::Value::Null);
    let script = format!("{}({payload}, {:?})", THEME_SCRIPT.trim(), THEME_ID);
    let _ = view.eval(script);
}

/// Forgor's current theme for T3 (`appearance` "light"/"dark" and T3's color
/// slots as `#rrggbb`), or none to give T3 its own theme back.
#[tauri::command]
pub async fn code_view_theme(
    app: AppHandle,
    webview: Webview,
    appearance: Option<String>,
    colors: Option<std::collections::HashMap<String, String>>,
) -> Result<(), String> {
    only_main(&webview)?;
    let theme = match (appearance, colors) {
        (Some(a), Some(c)) => Some(build_theme(&a, &c)?),
        _ => None,
    };
    *THEME.lock().unwrap() = Some(theme);
    if let Some(view) = app.get_webview(LABEL) {
        apply_theme(&view);
    }
    Ok(())
}

// ------------------------------------------------------------------ agent activity

/// Keychain name of Forgor's read-only T3 session (Rust only: the `secret_*`
/// commands refuse anything but `store:` names).
const SESSION_SECRET: &str = "t3:session";

/// A read-only bearer session (`orchestration:read`): Forgor can see what the
/// agents do, nothing more. Issued once by `t3 auth session issue`, kept in the keychain.
fn issue_session(app: &AppHandle) -> Result<String, String> {
    let out = disclaim::output(server_t3_command(app)?.args(["auth", "session", "issue", "--scope", "orchestration:read", "--ttl", "365d", "--label", "Forgor", "--json"]))
        .map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&out.stdout);
    let json = text.find('{').zip(text.rfind('}')).map(|(a, b)| &text[a..=b]).ok_or("T3 Code didn't issue a session.")?;
    let token = serde_json::from_str::<serde_json::Value>(json)
        .ok()
        .and_then(|v| v.get("token").and_then(|t| t.as_str()).map(str::to_string))
        .ok_or("T3 Code didn't issue a session.")?;
    crate::secrets::write(SESSION_SECRET.into(), token.clone())?;
    Ok(token)
}

/// T3's own sidebar data (every project and thread). This is T3's internal API
/// (the protocol header is what its app sends): callers must fail soft.
async fn shell_snapshot(app: &AppHandle, origin: &Url) -> Result<serde_json::Value, String> {
    let client = client()?;
    let url = origin.join("api/orchestration/shell").map_err(|e| e.to_string())?;
    let mut token = match crate::secrets::read(SESSION_SECRET.into())? {
        Some(t) => t,
        None => {
            let app = app.clone();
            tauri::async_runtime::spawn_blocking(move || issue_session(&app)).await.map_err(|e| e.to_string())??
        }
    };
    for attempt in 0..2 {
        let res = client
            .get(url.clone())
            .bearer_auth(&token)
            .header("x-t3-orchestration-protocol", "2")
            .send()
            .await
            .map_err(|e| e.to_string())?;
        if res.status() == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
            // Revoked or expired: issue a new one, once.
            let app = app.clone();
            token = tauri::async_runtime::spawn_blocking(move || issue_session(&app)).await.map_err(|e| e.to_string())??;
            continue;
        }
        if !res.status().is_success() {
            return Err(format!("T3 Code answered {}", res.status()));
        }
        return res.json().await.map_err(|e| e.to_string());
    }
    Err("T3 Code refused Forgor's session.".into())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    id: String,
    title: String,
    project: String,
    /// The project's folder on disk (T3's `workspaceRoot`), when T3 says it.
    project_path: Option<String>,
    /// "working", "needsYou", "done", "failed", "stopped" or "idle".
    state: &'static str,
    /// When the current (or last) run started (ISO).
    started_at: Option<String>,
    /// Changes with every run (and every question), for "seen" bookkeeping.
    run: String,
    error: Option<String>,
}

fn agent_state(thread: &serde_json::Value) -> &'static str {
    let str_of = |k: &str| thread.get(k).and_then(|v| v.as_str()).unwrap_or("");
    let pending = thread.get("pendingRuntimeRequest").filter(|p| !p.is_null());
    let blocking = pending.is_some_and(|p| p.get("blocking").and_then(|b| b.as_bool()).unwrap_or(true));
    if blocking || str_of("status") == "waiting" || str_of("activityRunStatus") == "waiting" {
        return "needsYou";
    }
    match str_of("status") {
        "preparing" | "queued" | "starting" | "running" => "working",
        "completed" => "done",
        "failed" => "failed",
        "interrupted" | "cancelled" | "rolled_back" => "stopped",
        _ if matches!(str_of("activityRunStatus"), "preparing" | "starting" | "running") => "working",
        _ => "idle",
    }
}

/// What every T3 agent is doing (empty when T3 isn't running or doesn't answer as expected).
#[tauri::command]
pub async fn code_agents(app: AppHandle, webview: Webview) -> Result<Vec<Agent>, String> {
    only_main(&webview)?;
    // Polled every few seconds: the connect check (up to 400 ms) runs off the async workers.
    let probe = app.clone();
    let Some(origin) = tauri::async_runtime::spawn_blocking(move || running_origin(&probe)).await.map_err(|e| e.to_string())? else {
        return Ok(vec![]);
    };
    let snapshot = shell_snapshot(&app, &origin).await?;
    let projects: std::collections::HashMap<String, (String, Option<String>)> = snapshot
        .get("projects")
        .and_then(|p| p.as_array())
        .into_iter()
        .flatten()
        .filter_map(|p| {
            let root = p.get("workspaceRoot").and_then(|r| r.as_str()).map(str::to_string);
            Some((p.get("id")?.as_str()?.to_string(), (p.get("title")?.as_str()?.to_string(), root)))
        })
        .collect();
    let threads = snapshot.get("threads").and_then(|t| t.as_array()).cloned().unwrap_or_default();
    Ok(threads
        .iter()
        .filter_map(|t| {
            let s = |k: &str| t.get(k).and_then(|v| v.as_str()).map(str::to_string);
            let id = s("id")?;
            let state = agent_state(t);
            let pending = t.get("pendingRuntimeRequest").and_then(|p| p.get("id")).and_then(|v| v.as_str()).unwrap_or("");
            let project = s("projectId").and_then(|p| projects.get(&p).cloned());
            Some(Agent {
                title: s("title").unwrap_or_else(|| "Untitled thread".into()),
                project_path: project.as_ref().and_then(|p| p.1.clone()),
                project: project.map(|p| p.0).unwrap_or_default(),
                state,
                started_at: s("activityRunStartedAt").or_else(|| s("latestRunStartedAt")),
                run: format!("{}|{}", s("latestRunId").unwrap_or_default(), pending),
                error: s("lastError"),
                id,
            })
        })
        .collect())
}

/// Opens one thread in the Code webview (from the activity list or a notification).
#[tauri::command]
pub async fn code_view_open_thread(app: AppHandle, webview: Webview, thread: String) -> Result<(), String> {
    only_main(&webview)?;
    if thread.is_empty() || !thread.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.')) {
        return Err("Not a thread id.".into());
    }
    let view = app.get_webview(LABEL).ok_or("The Code page isn't open.")?;
    // A load still going (the webview was just made) would navigate over the thread.
    drop(LOADING.lock().await);
    let origin = running_origin(&app).ok_or("T3 Code isn't running.")?;
    let env = environment_id(&app).ok_or("Couldn't find T3 Code's environment.")?;
    let mut url = origin.clone();
    url.path_segments_mut().map_err(|_| "Bad address.")?.extend(["threads", env.as_str(), thread.as_str()]);
    view.navigate(url).map_err(|e| e.to_string())
}

/// T3's environment id (part of its thread addresses).
fn environment_id(app: &AppHandle) -> Option<String> {
    t3_home(app)
        .and_then(|h| std::fs::read_to_string(h.join("userdata").join("environment-id")).ok())
        .map(|s| s.trim().to_string())
        .filter(|e| !e.is_empty() && e.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
}

/// The thread a T3 address shows, if any: `/<environment>/<thread>` (T3's own route), or the older
/// `/threads/<environment>/<thread>` that T3's links and `code_view_open_thread` use.
fn thread_of(url: &url::Url, env: &str) -> Option<String> {
    let parts: Vec<&str> = url.path_segments()?.collect();
    let thread = match parts.as_slice() {
        ["threads", e, thread, ..] | [e, thread, ..] if *e == env => *thread,
        _ => return None,
    };
    (!thread.is_empty() && thread.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).then(|| thread.to_string())
}

/// The thread open in the Code webview, for the work log (T3 moves between threads without loading pages).
#[tauri::command]
pub async fn code_view_thread(app: AppHandle, webview: Webview) -> Result<Option<String>, String> {
    only_main(&webview)?;
    let Some(env) = environment_id(&app) else { return Ok(None) };
    Ok(app.get_webview(LABEL).and_then(|v| crate::windows::url_of(&v)).and_then(|u| thread_of(&u, &env)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn compares_t3_versions_by_their_numbers() {
        assert!(version_key("0.1.14") > version_key("0.1.13"));
        assert!(version_key("v0.1.15-nightly.20261207.5851") > version_key("0.1.14"));
        assert!(version_key("0.1.13") >= version_key("0.1.13"));
        assert!(version_key("0.2.0") > version_key("0.1.99"));
    }

    #[test]
    fn reads_the_desktop_apps_version_through_its_launcher() {
        let dir = std::env::temp_dir().join(format!("forgor-t3-{}", std::process::id()));
        let contents = dir.join("T3 Code (Beta).app").join("Contents");
        std::fs::create_dir_all(&contents).unwrap();
        std::fs::write(contents.join("Info.plist"), "<dict>\n\t<key>CFBundleShortVersionString</key>\n\t<string>0.1.13</string>\n</dict>").unwrap();
        let launcher = dir.join("t3");
        std::fs::write(&launcher, format!("#!/bin/sh\napp='{}/T3 Code (Beta).app/Contents/MacOS/T3 Code (Beta)'\nexec \"$app\"\n", dir.display())).unwrap();
        assert_eq!(launcher_app_version(&launcher).as_deref(), Some("0.1.13"));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn thread_from_address() {
        let at = |s: &str| thread_of(&url::Url::parse(s).unwrap(), "env-1");
        assert_eq!(at("http://127.0.0.1:3773/env-1/abc-123"), Some("abc-123".into()));
        assert_eq!(at("http://127.0.0.1:3773/threads/env-1/abc-123"), Some("abc-123".into()));
        assert_eq!(at("http://127.0.0.1:3773/threads/env-1/abc-123/diff"), Some("abc-123".into()));
        assert_eq!(at("http://127.0.0.1:3773/other-env/abc-123"), None);
        assert_eq!(at("http://127.0.0.1:3773/settings/general"), None);
        assert_eq!(at("http://127.0.0.1:3773/"), None);
        assert_eq!(at("http://127.0.0.1:3773/pair"), None);
    }

    #[test]
    fn reload_keeps_only_t3s_own_pages() {
        let origin = Url::parse("http://127.0.0.1:3773/").unwrap();
        let at = |s: &str| same_place(&Url::parse(s).unwrap(), &origin);
        assert!(at("http://127.0.0.1:3773/env-1/abc-123"));
        assert!(at("http://127.0.0.1:3773/"));
        assert!(!at("http://127.0.0.1:3774/env-1/abc-123"));
        assert!(!at("http://localhost:3773/env-1/abc-123"));
        assert!(!at("http://127.0.0.1:3773/pair"));
        assert!(!at("about:blank"));
    }

    /// The footprint call works on WebKit's page processes (any running one, e.g. Safari's or
    /// Forgor's): `cargo test --lib code_view::tests::real_footprint -- --ignored --nocapture`.
    #[cfg(target_os = "macos")]
    #[test]
    #[ignore]
    fn real_footprint() {
        let out = std::process::Command::new("pgrep").args(["-f", "com.apple.WebKit.WebContent"]).output().unwrap();
        let pids: Vec<i32> = String::from_utf8_lossy(&out.stdout).lines().filter_map(|l| l.trim().parse().ok()).collect();
        assert!(!pids.is_empty(), "no WebKit page process runs");
        let mut read = 0;
        for pid in pids {
            if let Some(bytes) = footprint(pid) {
                read += 1;
                println!("pid {pid}: {:.0} MB", bytes as f64 / 1_048_576.0);
            }
        }
        assert!(read > 0, "couldn't read any page process's footprint");
    }

    fn colors(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn theme_takes_only_plain_colors() {
        let theme = build_theme("dark", &colors(&[("canvas", "#131316"), ("accent", "#6366F1")])).unwrap();
        assert_eq!(theme["id"], "forgor");
        assert_eq!(theme["appearance"], "dark");
        assert_eq!(theme["colors"]["canvas"], "#131316");
        assert!(build_theme("sepia", &colors(&[("canvas", "#131316")])).is_err());
        assert!(build_theme("dark", &colors(&[])).is_err());
        assert!(build_theme("dark", &colors(&[("canvas", "red")])).is_err());
        assert!(build_theme("dark", &colors(&[("canvas", "#fff\");alert(1)//")])).is_err());
        assert!(build_theme("dark", &colors(&[("can-vas", "#131316")])).is_err());
    }
}
