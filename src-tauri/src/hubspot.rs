//! Hubspot (plugin `hubspot`): HubSpot CMS projects on this computer and their
//! npm scripts, run in a real terminal (a pty; the page draws it with xterm).
//!
//! Safety: plugins share the main webview, so nothing here runs a command the
//! page names. A script runs only when it is in the `scripts` of a project
//! found in a folder the user picked in Rust's own dialog (`hubspot_pick_root`,
//! kept in app data, which the webview can't write). Account details are read
//! from the CLI's config files by name and id only: tokens never leave the file.
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use base64::Engine;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Webview};
use tauri_plugin_dialog::DialogExt;

const ROOTS_FILE: &str = "hubspot-roots.json";
/// What a session keeps of its output, so the terminal can be drawn again.
const KEEP_OUTPUT: usize = 1 << 20;

fn only_main(caller: &Webview) -> Result<(), String> {
    if caller.label() == "main" { Ok(()) } else { Err("Not allowed from this page.".into()) }
}

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

// ------------------------------------------------------------------ project folders

fn roots_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join(ROOTS_FILE))
}

fn read_roots(app: &AppHandle) -> Vec<PathBuf> {
    let Ok(path) = roots_path(app) else { return Vec::new() };
    let text = std::fs::read_to_string(path).unwrap_or_default();
    serde_json::from_str::<Vec<String>>(&text).unwrap_or_default().into_iter().map(PathBuf::from).collect()
}

fn write_roots(app: &AppHandle, roots: &[PathBuf]) -> Result<(), String> {
    let path = roots_path(app)?;
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let list: Vec<String> = roots.iter().map(|p| p.to_string_lossy().into_owned()).collect();
    std::fs::write(path, serde_json::to_string_pretty(&list).unwrap_or_default()).map_err(|e| e.to_string())
}

/// The folders projects are found in (each folder itself, and the folders directly in it).
#[tauri::command]
pub fn hubspot_roots(app: AppHandle, webview: Webview) -> Result<Vec<String>, String> {
    only_main(&webview)?;
    Ok(read_roots(&app).iter().map(|p| p.to_string_lossy().into_owned()).collect())
}

/// Adds a projects folder, picked in Rust's own dialog.
#[tauri::command]
pub async fn hubspot_pick_root(app: AppHandle, webview: Webview) -> Result<Option<String>, String> {
    only_main(&webview)?;
    let picked = app.dialog().file().set_title("Choose the folder with your HubSpot projects").blocking_pick_folder();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let mut roots = read_roots(&app);
    if !roots.iter().any(|r| r == &path) {
        roots.push(path.clone());
        write_roots(&app, &roots)?;
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

#[tauri::command]
pub fn hubspot_remove_root(app: AppHandle, webview: Webview, path: String) -> Result<(), String> {
    only_main(&webview)?;
    let mut roots = read_roots(&app);
    roots.retain(|r| r.to_string_lossy() != path);
    write_roots(&app, &roots)
}

// ------------------------------------------------------------------ projects

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Account {
    pub name: Option<String>,
    pub id: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    /// Its folder's full path (also its id).
    path: String,
    folder: String,
    /// "react" (a developer project: hsproject.json) or "hubl" (a theme uploaded with `hs watch`/`hs upload`).
    kind: &'static str,
    /// package.json's scripts: name → command.
    scripts: Vec<(String, String)>,
    /// The accounts its HubSpot CLI knows: the project's own hubspot.config.yml (HubL
    /// projects, with the CLI in node_modules) or the global ~/.hscli/config.yml.
    accounts: Vec<Account>,
    /// The account the CLI uses when a script doesn't name one (name or id, as written).
    default_account: Option<String>,
    accounts_from: &'static str,
    branch: Option<String>,
    /// React: the theme's folder (src/theme/<name>), relative to the project.
    theme_dir: Option<String>,
}

/// The few top-level keys of the CLI's config: account names and ids, the default.
/// Nothing else is read (the file also holds the personal access keys).
pub fn parse_cli_config(text: &str) -> (Vec<Account>, Option<String>) {
    let mut accounts = Vec::new();
    let mut default = None;
    let mut in_list = false;
    let mut current: Option<(Option<String>, Option<u64>)> = None;
    let flush = |current: &mut Option<(Option<String>, Option<u64>)>, accounts: &mut Vec<Account>| {
        if let Some((name, Some(id))) = current.take() {
            accounts.push(Account { name, id });
        }
    };
    for raw in text.lines() {
        let line = raw.trim_end();
        if line.trim().is_empty() || line.trim_start().starts_with('#') {
            continue;
        }
        let indent = line.len() - line.trim_start().len();
        let body = line.trim_start();
        if indent == 0 {
            flush(&mut current, &mut accounts);
            in_list = matches!(body, "portals:" | "accounts:");
            if let Some(v) = body.strip_prefix("defaultPortal:").or_else(|| body.strip_prefix("defaultAccount:")) {
                default = Some(unquote(v)).filter(|v| !v.is_empty());
            }
            continue;
        }
        if !in_list {
            continue;
        }
        let field = if let Some(rest) = body.strip_prefix("- ") {
            flush(&mut current, &mut accounts);
            current = Some((None, None));
            rest
        } else if current.is_some() && indent <= 4 {
            body
        } else {
            continue;
        };
        let Some(cur) = current.as_mut() else { continue };
        if let Some(v) = field.strip_prefix("name:") {
            cur.0 = Some(unquote(v)).filter(|v| !v.is_empty());
        } else if let Some(v) = field.strip_prefix("portalId:").or_else(|| field.strip_prefix("accountId:")) {
            cur.1 = unquote(v).parse().ok();
        }
    }
    flush(&mut current, &mut accounts);
    (accounts, default)
}

fn unquote(v: &str) -> String {
    v.trim().trim_matches(|c| c == '\'' || c == '"').to_string()
}

fn global_config() -> Option<PathBuf> {
    if let Some(p) = std::env::var_os("HUBSPOT_CONFIG_PATH").filter(|p| !p.is_empty()) {
        return Some(PathBuf::from(p));
    }
    home().map(|h| h.join(".hscli").join("config.yml"))
}

fn read_package_scripts(dir: &Path) -> Option<Vec<(String, String)>> {
    let text = std::fs::read_to_string(dir.join("package.json")).ok()?;
    let json: serde_json::Value = serde_json::from_str(&text).ok()?;
    let scripts = json.get("scripts").and_then(|s| s.as_object());
    Some(scripts.map(|s| s.iter().filter_map(|(k, v)| v.as_str().map(|v| (k.clone(), v.to_string()))).collect()).unwrap_or_default())
}

fn git_branch(dir: &Path) -> Option<String> {
    let head = std::fs::read_to_string(dir.join(".git").join("HEAD")).ok()?;
    head.trim().strip_prefix("ref: refs/heads/").map(str::to_string)
}

/// The theme folder of a React project (src/theme/<the folder with a package.json>).
fn react_theme_dir(dir: &Path) -> Option<String> {
    let themes = dir.join("src").join("theme");
    let mut found: Vec<String> = std::fs::read_dir(&themes)
        .ok()?
        .flatten()
        .filter(|e| e.path().join("package.json").is_file())
        .map(|e| format!("src/theme/{}", e.file_name().to_string_lossy()))
        .collect();
    found.sort();
    found.into_iter().next()
}

fn uses_hubspot_cli(scripts: &[(String, String)]) -> bool {
    scripts.iter().any(|(_, cmd)| cmd.split(['&', ';', '"', '|']).any(|part| {
        let part = part.trim();
        part.starts_with("hs ") || part.contains(" hs watch") || part.contains(" hs upload")
    }))
}

/// A HubSpot project in this folder, if it is one.
fn read_project(dir: &Path) -> Option<Project> {
    let scripts = read_package_scripts(dir)?;
    let react = dir.join("hsproject.json").is_file();
    let hubl = !react && (dir.join("hubspot.config.yml").is_file() || uses_hubspot_cli(&scripts));
    if !react && !hubl {
        return None;
    }
    let own = dir.join("hubspot.config.yml");
    let (config, from) = if hubl && own.is_file() { (Some(own), "project") } else { (global_config(), "global") };
    let (accounts, mut default_account) = config.and_then(|p| std::fs::read_to_string(p).ok()).map(|t| parse_cli_config(&t)).unwrap_or_default();
    // `hs account link` writes the project's own account there.
    if let Ok(linked) = std::fs::read_to_string(dir.join(".hsaccount")) {
        let linked = linked.trim();
        if !linked.is_empty() && linked.len() < 100 && !linked.contains(char::is_whitespace) {
            default_account = Some(linked.to_string());
        }
    }
    Some(Project {
        path: dir.to_string_lossy().into_owned(),
        folder: dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        kind: if react { "react" } else { "hubl" },
        scripts,
        accounts,
        default_account,
        accounts_from: from,
        branch: git_branch(dir),
        theme_dir: if react { react_theme_dir(dir) } else { None },
    })
}

fn scan(roots: &[PathBuf]) -> Vec<Project> {
    let mut out: Vec<Project> = Vec::new();
    for root in roots {
        if let Some(p) = read_project(root) {
            out.push(p);
            continue;
        }
        let Ok(entries) = std::fs::read_dir(root) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            let hidden = entry.file_name().to_string_lossy().starts_with('.');
            if hidden || !path.is_dir() || entry.file_name() == "node_modules" {
                continue;
            }
            if let Some(p) = read_project(&path) {
                out.push(p);
            }
        }
    }
    out.sort_by_key(|p| p.folder.to_lowercase());
    out.dedup_by(|a, b| a.path == b.path);
    out
}

#[tauri::command]
pub async fn hubspot_projects(app: AppHandle, webview: Webview) -> Result<Vec<Project>, String> {
    only_main(&webview)?;
    Ok(scan(&read_roots(&app)))
}

/// The project at `path`, only when it is one of the projects found in the user's folders.
fn known_project(app: &AppHandle, path: &str) -> Result<Project, String> {
    let dir = PathBuf::from(path);
    let inside = read_roots(app).iter().any(|root| dir == *root || dir.parent() == Some(root.as_path()));
    if !inside {
        return Err("That project isn't in one of your projects folders.".into());
    }
    read_project(&dir).ok_or_else(|| format!("{path} isn't a HubSpot project (anymore)."))
}

// ------------------------------------------------------------------ PATH

/// The login shell's PATH: a GUI app gets a bare one, and node/npm/hs usually
/// come from nvm, Homebrew or Volta, set up in the shell's startup files.
fn shell_path() -> &'static std::ffi::OsString {
    static PATH: OnceLock<std::ffi::OsString> = OnceLock::new();
    PATH.get_or_init(|| {
        let mut dirs: Vec<PathBuf> = Vec::new();
        if let Some(found) = ask_shell_path() {
            dirs.extend(std::env::split_paths(&found));
        }
        if let Some(h) = home() {
            dirs.push(h.join(".volta").join("bin"));
            dirs.push(h.join(".local").join("bin"));
            if let Some(nvm) = newest_nvm_bin(&h) {
                dirs.push(nvm);
            }
        }
        if !cfg!(windows) {
            dirs.push("/opt/homebrew/bin".into());
            dirs.push("/usr/local/bin".into());
        }
        if let Some(p) = std::env::var_os("PATH") {
            dirs.extend(std::env::split_paths(&p));
        }
        let mut seen = std::collections::HashSet::new();
        dirs.retain(|d| seen.insert(d.clone()));
        std::env::join_paths(dirs).unwrap_or_default()
    })
}

#[cfg(unix)]
fn ask_shell_path() -> Option<String> {
    use std::process::{Command, Stdio};
    let shell = std::env::var("SHELL").ok().filter(|s| !s.is_empty()).unwrap_or_else(|| "/bin/zsh".into());
    let mut child = Command::new(shell)
        .args(["-ilc", "printf '\\n__FORGOR_PATH__%s__FORGOR_PATH__\\n' \"$PATH\""])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    let mut out = child.stdout.take()?;
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut text = String::new();
        let _ = out.read_to_string(&mut text);
        let _ = tx.send(text);
    });
    // A shell whose startup files wait for something doesn't hold Forgor up.
    let text = rx.recv_timeout(std::time::Duration::from_secs(6)).ok();
    let _ = child.kill();
    let _ = child.wait();
    let text = text?;
    let start = text.find("__FORGOR_PATH__")? + "__FORGOR_PATH__".len();
    let end = start + text[start..].find("__FORGOR_PATH__")?;
    Some(text[start..end].to_string()).filter(|p| !p.is_empty())
}

#[cfg(not(unix))]
fn ask_shell_path() -> Option<String> {
    None
}

fn newest_nvm_bin(home: &Path) -> Option<PathBuf> {
    let versions = home.join(".nvm").join("versions").join("node");
    let mut found: Vec<(Vec<u64>, PathBuf)> = std::fs::read_dir(versions)
        .ok()?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().trim_start_matches('v').to_string();
            let version = name.split('.').map(|n| n.parse().unwrap_or(0)).collect();
            let bin = e.path().join("bin");
            bin.is_dir().then_some((version, bin))
        })
        .collect();
    found.sort();
    found.pop().map(|(_, bin)| bin)
}

fn find_program(name: &str) -> Option<PathBuf> {
    let names: Vec<String> = if cfg!(windows) { vec![format!("{name}.cmd"), format!("{name}.exe")] } else { vec![name.to_string()] };
    std::env::split_paths(shell_path()).flat_map(|dir| names.iter().map(move |n| dir.join(n))).find(|p| p.is_file())
}

// ------------------------------------------------------------------ terminal sessions

struct Session {
    path: String,
    script: String,
    running: bool,
    code: Option<i32>,
    started: u64,
    output: Vec<u8>,
    /// Keys for the script, written by a thread of its own (`input_thread`).
    input: std::sync::mpsc::Sender<Vec<u8>>,
    master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    pid: Option<u32>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    id: u32,
    path: String,
    script: String,
    running: bool,
    code: Option<i32>,
    started: u64,
}

#[derive(Serialize, Clone)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum TermEvent {
    Output { id: u32, data: String },
    Exit { id: u32, code: Option<i32> },
}

fn sessions() -> &'static Mutex<HashMap<u32, Session>> {
    static SESSIONS: OnceLock<Mutex<HashMap<u32, Session>>> = OnceLock::new();
    SESSIONS.get_or_init(Default::default)
}

fn lock() -> std::sync::MutexGuard<'static, HashMap<u32, Session>> {
    sessions().lock().unwrap_or_else(|e| e.into_inner())
}

fn info(id: u32, s: &Session) -> SessionInfo {
    SessionInfo { id, path: s.path.clone(), script: s.script.clone(), running: s.running, code: s.code, started: s.started }
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn emit(app: &AppHandle, event: TermEvent) {
    let _ = app.emit_to("main", "hubspot://term", event);
}

/// Writes what's typed into the pty on a thread of its own. Scripts like `npm run watch` never read their
/// input, so the pty's buffer fills up (~1 KB on macOS) and a write blocks until the script ends: done on the
/// main thread under the sessions lock (up to Dec 2026), a paste froze the whole app and Stop never got to kill.
fn input_thread(mut writer: Box<dyn Write + Send>) -> std::sync::mpsc::Sender<Vec<u8>> {
    let (input, queue) = std::sync::mpsc::channel::<Vec<u8>>();
    std::thread::spawn(move || {
        for data in queue {
            if writer.write_all(&data).and_then(|_| writer.flush()).is_err() {
                break;
            }
        }
    });
    input
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows: rows.clamp(2, 500), cols: cols.clamp(10, 1000), pixel_width: 0, pixel_height: 0 }
}

/// Runs one of a project's npm scripts in a terminal. A script that is still
/// running isn't started twice: its session is returned.
#[tauri::command]
pub async fn hubspot_run(app: AppHandle, webview: Webview, path: String, script: String, account: Option<u64>, cols: u16, rows: u16) -> Result<SessionInfo, String> {
    only_main(&webview)?;
    let project = known_project(&app, &path)?;
    if !project.scripts.iter().any(|(name, _)| name == &script) {
        return Err(format!("{} has no script “{script}”.", project.folder));
    }
    if let Some((id, s)) = lock().iter().find(|(_, s)| s.running && s.path == path && s.script == script) {
        return Ok(info(*id, s));
    }
    let npm = find_program("npm").ok_or("npm wasn't found. Is Node installed (nvm, Homebrew, Volta)?")?;
    let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;
    let mut cmd = CommandBuilder::new(npm);
    cmd.args(["run", &script]);
    // React projects' deploy (`hs project upload "$@"`) to a chosen environment: only an account id is passed on.
    if let Some(id) = account {
        cmd.args(["--".to_string(), format!("--account={id}")]);
    }
    cmd.cwd(&path);
    cmd.env("PATH", shell_path());
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("FORCE_COLOR", "1");
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| format!("Couldn't start npm: {e}"))?;
    drop(pair.slave);
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let input = input_thread(pair.master.take_writer().map_err(|e| e.to_string())?);
    let killer = child.clone_killer();
    let pid = child.process_id();
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
    let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let session = Session { path, script, running: true, code: None, started: now_ms(), output: Vec::new(), input, master: pair.master, killer, pid };
    let result = info(id, &session);
    lock().insert(id, session);

    let out_app = app.clone();
    std::thread::spawn(move || {
        let mut buf = [0u8; 16 * 1024];
        loop {
            match reader.read(&mut buf) {
                Ok(0) | Err(_) => break,
                Ok(n) => {
                    let chunk = &buf[..n];
                    if let Some(s) = lock().get_mut(&id) {
                        s.output.extend_from_slice(chunk);
                        if s.output.len() > KEEP_OUTPUT {
                            let cut = s.output.len() - KEEP_OUTPUT;
                            s.output.drain(..cut);
                        }
                    }
                    emit(&out_app, TermEvent::Output { id, data: base64::engine::general_purpose::STANDARD.encode(chunk) });
                }
            }
        }
    });
    let exit_app = app.clone();
    std::thread::spawn(move || {
        let code = child.wait().ok().map(|s| s.exit_code() as i32);
        if let Some(s) = lock().get_mut(&id) {
            s.running = false;
            s.code = code;
        }
        emit(&exit_app, TermEvent::Exit { id, code });
    });
    Ok(result)
}

/// Whether something answers on the CMS dev server's port (hslocal.net:3000 is
/// this computer): a dev server Forgor didn't start (a terminal, another app).
#[tauri::command]
pub async fn hubspot_local_up(webview: Webview) -> Result<bool, String> {
    only_main(&webview)?;
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], 3000));
    Ok(tauri::async_runtime::spawn_blocking(move || std::net::TcpStream::connect_timeout(&addr, std::time::Duration::from_millis(400)).is_ok())
        .await
        .unwrap_or(false))
}

#[tauri::command]
pub fn hubspot_sessions(webview: Webview) -> Result<Vec<SessionInfo>, String> {
    only_main(&webview)?;
    let mut list: Vec<SessionInfo> = lock().iter().map(|(id, s)| info(*id, s)).collect();
    list.sort_by_key(|s| s.id);
    Ok(list)
}

/// What the session printed so far (base64; the last MB), to draw its terminal again.
#[tauri::command]
pub fn hubspot_output(webview: Webview, id: u32) -> Result<String, String> {
    only_main(&webview)?;
    let sessions = lock();
    let s = sessions.get(&id).ok_or("That terminal is gone.")?;
    Ok(base64::engine::general_purpose::STANDARD.encode(&s.output))
}

/// Keys typed in the terminal (answers to a script's questions, Ctrl+C…).
#[tauri::command]
pub fn hubspot_write(webview: Webview, id: u32, data: String) -> Result<(), String> {
    only_main(&webview)?;
    let mut sessions = lock();
    let s = sessions.get_mut(&id).ok_or("That terminal is gone.")?;
    if !s.running {
        return Ok(());
    }
    s.input.send(data.into_bytes()).map_err(|_| "That terminal doesn't take input anymore.".to_string())
}

#[tauri::command]
pub fn hubspot_resize(webview: Webview, id: u32, cols: u16, rows: u16) -> Result<(), String> {
    only_main(&webview)?;
    let sessions = lock();
    let s = sessions.get(&id).ok_or("That terminal is gone.")?;
    s.master.resize(size(cols, rows)).map_err(|e| e.to_string())
}

/// Stops a script the way a terminal does: Ctrl+C first (scripts clean up on
/// it: Conclusion's watch-theme resets its theme files), then harder.
#[tauri::command]
pub fn hubspot_stop(webview: Webview, id: u32) -> Result<(), String> {
    only_main(&webview)?;
    {
        let mut sessions = lock();
        let s = sessions.get_mut(&id).ok_or("That terminal is gone.")?;
        if !s.running {
            return Ok(());
        }
        // Queued: a script that never reads its input would block the write, and the kill below with it.
        let _ = s.input.send(b"\x03".to_vec());
    }
    std::thread::spawn(move || {
        for (wait, hard) in [(3, false), (3, true)] {
            std::thread::sleep(std::time::Duration::from_secs(wait));
            let mut sessions = lock();
            let Some(s) = sessions.get_mut(&id) else { return };
            if !s.running {
                return;
            }
            signal_group(s.pid, if hard { Signal::Kill } else { Signal::Term });
            if hard {
                let _ = s.killer.kill();
            }
        }
    });
    Ok(())
}

/// Removes a finished session (its terminal tab was closed).
#[tauri::command]
pub fn hubspot_forget(webview: Webview, id: u32) -> Result<(), String> {
    only_main(&webview)?;
    let mut sessions = lock();
    if sessions.get(&id).is_some_and(|s| !s.running) {
        sessions.remove(&id);
    }
    Ok(())
}

enum Signal {
    Hangup,
    Term,
    Kill,
}

/// The script and everything it started (npm → concurrently → webpack + hs):
/// the pty's process group, which the script leads.
#[cfg(unix)]
fn signal_group(pid: Option<u32>, signal: Signal) {
    let Some(pid) = pid else { return };
    let sig = match signal {
        Signal::Hangup => libc::SIGHUP,
        Signal::Term => libc::SIGTERM,
        Signal::Kill => libc::SIGKILL,
    };
    unsafe {
        libc::killpg(pid as libc::pid_t, sig);
    }
}

#[cfg(not(unix))]
fn signal_group(_pid: Option<u32>, _signal: Signal) {}

/// At exit: no dev server or watch outlives Forgor.
pub fn stop_all() {
    let mut sessions = lock();
    for s in sessions.values_mut().filter(|s| s.running) {
        signal_group(s.pid, Signal::Hangup);
        signal_group(s.pid, Signal::Term);
        let _ = s.killer.kill();
    }
}

// ------------------------------------------------------------------ accounts

/// The accounts the global HubSpot CLI knows (~/.hscli/config.yml): names and ids.
#[tauri::command]
pub fn hubspot_global_accounts(webview: Webview) -> Result<Vec<Account>, String> {
    only_main(&webview)?;
    let text = global_config().and_then(|p| std::fs::read_to_string(p).ok()).unwrap_or_default();
    Ok(parse_cli_config(&text).0)
}


#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AccountInfo {
    /// app.hubspot.com, app-eu1.hubspot.com…
    ui_domain: Option<String>,
    /// The domains its site pages may use, the primary one marked (the Site button picks one).
    domains: Vec<Domain>,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Domain {
    domain: String,
    primary: bool,
}

pub fn domains_from(json: &serde_json::Value) -> Vec<Domain> {
    json.get("results")
        .and_then(|r| r.as_array())
        .map(|list| {
            list.iter()
                .filter(|d| d.get("isUsedForSitePage").and_then(|v| v.as_bool()).unwrap_or(true))
                .filter_map(|d| {
                    let domain = d.get("domain")?.as_str()?.to_string();
                    let primary = d.get("isPrimarySitePage").and_then(|v| v.as_bool()).unwrap_or(false);
                    Some(Domain { domain, primary })
                })
                .collect()
        })
        .unwrap_or_default()
}

/// One `hs api <endpoint>` call (a fixed read-only path) for an account, with
/// the CLI's own login: a project's hubspot.config.yml, or (None) the global
/// config. Forgor never sees the key.
fn hs_api_with(dir: &str, config: Option<&Path>, account: u64, endpoint: &str) -> Result<serde_json::Value, String> {
    let hs = find_program("hs").ok_or("The HubSpot CLI (hs) wasn't found. Install it: npm install -g @hubspot/cli")?;
    let mut cmd = std::process::Command::new(hs);
    cmd.args(["api", endpoint, "--json", "-a", &account.to_string()]);
    if let Some(config) = config {
        cmd.arg("-c").arg(config);
    }
    cmd.current_dir(dir).env("PATH", shell_path()).stdin(std::process::Stdio::null());
    let out = cmd.output().map_err(|e| format!("Couldn't run hs: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let json: serde_json::Value = text.find('{').and_then(|i| serde_json::from_str(&text[i..]).ok()).ok_or_else(|| {
        let err = String::from_utf8_lossy(&out.stderr);
        let line = err.lines().chain(text.lines()).find(|l| !l.trim().is_empty()).unwrap_or("no answer").trim().to_string();
        format!("hs api {endpoint}: {}", line.chars().take(300).collect::<String>())
    })?;
    if json.get("status").and_then(|s| s.as_str()) == Some("error") {
        return Err(json.get("message").and_then(|m| m.as_str()).unwrap_or("HubSpot refused it.").to_string());
    }
    Ok(json)
}

/// `hs api` with every login Forgor knows for the account, until one works:
/// the global CLI's, then the project's own config, then other projects' that
/// list the account. Projects' configs often hold old keys with fewer scopes
/// (several answered "unauthorized" for the content API where the global
/// login worked).
fn hs_api_any(app: &AppHandle, project: &Project, account: u64, endpoint: &str) -> Result<serde_json::Value, String> {
    let has = |p: &Project| p.accounts_from == "project" && p.accounts.iter().any(|a| a.id == account);
    // Only logins that list the account: for one it doesn't know, `hs api -a <id>` quietly
    // answers with the default account's data (HubDB tables, domains of the sandbox).
    let global = global_config().and_then(|p| std::fs::read_to_string(p).ok()).unwrap_or_default();
    let mut configs: Vec<Option<PathBuf>> = if parse_cli_config(&global).0.iter().any(|a| a.id == account) { vec![None] } else { vec![] };
    if has(project) {
        configs.push(Some(Path::new(&project.path).join("hubspot.config.yml")));
    }
    for other in scan(&read_roots(app)) {
        let config = Some(Path::new(&other.path).join("hubspot.config.yml"));
        if has(&other) && !configs.contains(&config) {
            configs.push(config);
        }
    }
    let mut first_error = None;
    for config in configs.iter().take(8) {
        match hs_api_with(&project.path, config.as_deref(), account, endpoint) {
            Ok(json) => return Ok(json),
            // The login worked and HubSpot has no such thing: another login won't find it either.
            Err(e) if is_not_found(&e) => return Err(e),
            Err(e) => {
                first_error.get_or_insert(e);
            }
        }
    }
    Err(first_error.unwrap_or_else(|| format!("No HubSpot CLI login has account {account}: add it with `hs account auth`.")))
}

/// HubSpot's "there's no such object" ("Unable to find model with id …", OBJECT_NOT_FOUND, 404).
fn is_not_found(error: &str) -> bool {
    let e = error.to_ascii_lowercase();
    e.contains("unable to find") || e.contains("not found") || e.contains("object_not_found") || e.contains(" 404") || e.contains("(404")
}

/// Makes `account` the CLI's default (the environment switch): HubL projects
/// with their own config through their own CLI (`npx hs accounts use`, CLI 5),
/// everything else with the global CLI (`hs account use`, CLI 8). Only an
/// account that config lists. Returns the project read again.
#[tauri::command]
pub async fn hubspot_use_account(app: AppHandle, webview: Webview, path: String, account: u64) -> Result<Project, String> {
    only_main(&webview)?;
    let project = known_project(&app, &path)?;
    let found = project.accounts.iter().find(|a| a.id == account).ok_or_else(|| {
        let config = if project.accounts_from == "project" { "this project's hubspot.config.yml" } else { "the HubSpot CLI's config (~/.hscli)" };
        format!("Account {account} isn't in {config}. Add it with hs account auth first.")
    })?;
    let key = found.name.clone().unwrap_or_else(|| account.to_string());
    tauri::async_runtime::spawn_blocking(move || {
        let dir = Path::new(&project.path);
        let mut cmd = if project.accounts_from == "project" {
            let npx = find_program("npx").ok_or("npx wasn't found. Is Node installed (nvm, Homebrew, Volta)?")?;
            let mut c = std::process::Command::new(npx);
            c.args(["--no-install", "hs", "accounts", "use"]).arg(format!("--account={key}"));
            c
        } else {
            let hs = find_program("hs").ok_or("The HubSpot CLI (hs) wasn't found. Install it: npm install -g @hubspot/cli")?;
            let mut c = std::process::Command::new(hs);
            c.args(["account", "use", &key]);
            c
        };
        cmd.current_dir(dir).env("PATH", shell_path()).env("NO_COLOR", "1").stdin(std::process::Stdio::null());
        let out = cmd.output().map_err(|e| format!("Couldn't run the HubSpot CLI: {e}"))?;
        if !out.status.success() {
            let text = format!("{}\n{}", String::from_utf8_lossy(&out.stderr), String::from_utf8_lossy(&out.stdout));
            let line = text.lines().map(str::trim).find(|l| !l.is_empty()).unwrap_or("it failed").chars().take(300).collect::<String>();
            return Err(format!("Couldn't switch the HubSpot CLI to {key}: {line}"));
        }
        read_project(dir).ok_or_else(|| "The project is gone.".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// An account's app domain and site domains (for the environment switch).
#[tauri::command]
pub async fn hubspot_account_info(app: AppHandle, webview: Webview, path: String, account: u64) -> Result<AccountInfo, String> {
    only_main(&webview)?;
    let project = known_project(&app, &path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let details = hs_api_any(&app, &project, account, "/account-info/v3/details")?;
        let domains = hs_api_any(&app, &project, account, "/cms/v3/domains?limit=100").map(|d| domains_from(&d)).unwrap_or_default();
        Ok(AccountInfo { ui_domain: details.get("uiDomain").and_then(|v| v.as_str()).map(str::to_string), domains })
    })
    .await
    .map_err(|e| e.to_string())?
}

// ------------------------------------------------------------------ HubDB

#[derive(Serialize, Debug, PartialEq)]
pub struct HubdbTable {
    id: String,
    /// What HubSpot shows (the table's label), else its name.
    label: String,
    name: String,
}

/// From `/cms/v3/hubdb/tables`: id, label and name, sorted by label.
pub fn hubdb_tables_from(json: &serde_json::Value) -> Vec<HubdbTable> {
    let mut tables: Vec<HubdbTable> = json
        .get("results")
        .and_then(|r| r.as_array())
        .into_iter()
        .flatten()
        .filter_map(|t| {
            let id = match t.get("id")? {
                serde_json::Value::String(s) if s.chars().all(|c| c.is_ascii_digit()) && !s.is_empty() => s.clone(),
                serde_json::Value::Number(n) => n.as_u64()?.to_string(),
                _ => return None,
            };
            let text = |k: &str| t.get(k).and_then(|v| v.as_str()).filter(|v| !v.is_empty()).map(str::to_string);
            let name = text("name").unwrap_or_else(|| id.clone());
            Some(HubdbTable { label: text("label").unwrap_or_else(|| name.clone()), name, id })
        })
        .collect();
    tables.sort_by_key(|t| t.label.to_lowercase());
    tables
}

/// The account's HubDB tables (drafts included, so a new table shows before it's published).
#[tauri::command]
pub async fn hubspot_hubdb_tables(app: AppHandle, webview: Webview, path: String, account: u64) -> Result<Vec<HubdbTable>, String> {
    only_main(&webview)?;
    let project = known_project(&app, &path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let json = hs_api_any(&app, &project, account, "/cms/v3/hubdb/tables/draft?limit=1000").or_else(|_| hs_api_any(&app, &project, account, "/cms/v3/hubdb/tables?limit=1000"))?;
        Ok(hubdb_tables_from(&json))
    })
    .await
    .map_err(|e| e.to_string())?
}

// ------------------------------------------------------------------ pages

/// A page (or blog post) as HubSpot keeps it: its address, the preview of
/// its latest draft, and whether it's live.
#[derive(Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PageDetails {
    name: Option<String>,
    /// The published address (also set for a page that isn't published yet).
    url: Option<String>,
    /// `<url>?hs_preview=<key>-<id>`: the draft as the editor shows it.
    preview_url: Option<String>,
    published: bool,
    /// A blog's listing page (its address is the blog's root): HubSpot gives no preview key for it.
    listing: bool,
}

/// From the v2 content API's answer (the v3 pages API has no preview key).
pub fn page_details_from(json: &serde_json::Value, id: u64) -> PageDetails {
    let text = |k: &str| json.get(k).and_then(|v| v.as_str()).filter(|v| !v.is_empty()).map(str::to_string);
    let url = text("absolute_url")
        .or_else(|| text("absoluteUrl"))
        .or_else(|| text("url"))
        .or_else(|| text("root_url"))
        .filter(|u| u.starts_with("https://") || u.starts_with("http://"));
    let key = text("preview_key").filter(|k| k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-'));
    let preview_url = match (&url, key) {
        (Some(u), Some(k)) => Some(format!("{u}{}hs_preview={k}-{id}", if u.contains('?') { '&' } else { '?' })),
        _ => None,
    };
    let published = json.get("currently_published").or_else(|| json.get("is_published")).and_then(|v| v.as_bool()).unwrap_or(false);
    PageDetails { name: text("name"), url, preview_url, published, listing: false }
}

/// A blog (the v2 content API's `blogs/<id>`, or the v3 blog settings), as its listing page:
/// the blog's own address, live while it has one, no preview.
pub fn blog_listing_from(json: &serde_json::Value) -> PageDetails {
    let text = |k: &str| json.get(k).and_then(|v| v.as_str()).filter(|v| !v.is_empty()).map(str::to_string);
    let url = text("absolute_url")
        .or_else(|| text("absoluteUrl"))
        .or_else(|| text("root_url"))
        .or_else(|| text("rootUrl"))
        .filter(|u| u.starts_with("https://") || u.starts_with("http://"));
    let name = text("public_title").or_else(|| text("publicTitle")).or_else(|| text("name"));
    PageDetails { name, published: url.is_some(), url, preview_url: None, listing: true }
}

/// A page's address, preview and published state, read with the CLI's login. In the blog
/// editor the id can also be a blog listing page's: the blog-posts API doesn't know it ("Unable
/// to find model with id …"), so a blog id is tried next (`listing`: the editor's address said
/// so, try that first), then a page.
#[tauri::command]
pub async fn hubspot_page_details(app: AppHandle, webview: Webview, path: String, account: u64, id: u64, blog: bool, listing: Option<bool>) -> Result<PageDetails, String> {
    only_main(&webview)?;
    let project = known_project(&app, &path)?;
    tauri::async_runtime::spawn_blocking(move || {
        let page = |kind: &str| hs_api_any(&app, &project, account, &format!("/content/api/v2/{kind}/{id}")).map(|json| page_details_from(&json, id));
        let blog_listing = || {
            hs_api_any(&app, &project, account, &format!("/content/api/v2/blogs/{id}"))
                .or_else(|_| hs_api_any(&app, &project, account, &format!("/cms/v3/blog-settings/settings/{id}")))
                .map(|json| blog_listing_from(&json))
        };
        if !blog {
            // A live blog listing page may name the blog as its content.
            return match page("pages") {
                Err(e) if is_not_found(&e) => blog_listing().map_err(|_| e),
                other => other,
            };
        }
        if listing == Some(true) {
            return blog_listing().or_else(|_| page("blog-posts")).or_else(|_| page("pages"));
        }
        match page("blog-posts") {
            Ok(details) => Ok(details),
            Err(e) if is_not_found(&e) => blog_listing().or_else(|_| page("pages")).map_err(|_| format!("HubSpot has no blog post, blog or page with id {id}.")),
            Err(e) => Err(e),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PageInfo {
    portal_id: Option<u64>,
    content_id: Option<u64>,
    /// SITE_PAGE, LANDING_PAGE, BLOG_POST… (HubSpot's own words), when it says.
    content_type: Option<String>,
}

/// The number after `key` in hsVars (`portal_id: 123,`).
fn number_after(text: &str, key: &str) -> Option<u64> {
    let at = text.find(key)? + key.len();
    let rest = text[at..].trim_start_matches([' ', ':', '"', '\'']);
    let digits: String = rest.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok().filter(|n| *n > 0)
}

pub fn page_info_from(headers: &reqwest::header::HeaderMap, body: &str) -> PageInfo {
    let header = |name: &str| headers.get(name).and_then(|v| v.to_str().ok()).map(str::to_string);
    let num = |name: &str| header(name).and_then(|v| v.trim().parse().ok());
    let content_type = header("x-hs-cfworker-meta")
        .and_then(|m| serde_json::from_str::<serde_json::Value>(&m).ok())
        .and_then(|m| m.get("contentType").and_then(|v| v.as_str()).map(str::to_string));
    let vars = body.find("hsVars").map(|i| &body[i..body.len().min(i + 4000)]).unwrap_or("");
    PageInfo {
        portal_id: num("x-hs-portal-id").or_else(|| num("x-hs-hub-id")).or_else(|| number_after(vars, "portal_id")),
        content_id: num("x-hs-content-id").or_else(|| number_after(vars, "page_id")),
        content_type: content_type.or_else(|| {
            let kind = vars.find("analytics_page_type").map(|i| &vars[i..])?;
            if kind.contains("blog-post") {
                Some("BLOG_POST".into())
            } else if kind.contains("blog-listing") || kind.contains("listing-page") {
                Some("BLOG_LISTING".into())
            } else if kind.contains("landing-page") {
                Some("LANDING_PAGE".into())
            } else {
                None
            }
        }),
    }
}

/// Which HubSpot page a public URL is (portal, page id, kind), from its headers
/// or its `hsVars`: what "Edit this page" needs.
#[tauri::command]
pub async fn hubspot_page_info(webview: Webview, url: String) -> Result<PageInfo, String> {
    only_main(&webview)?;
    let parsed: url::Url = url.parse().map_err(|_| "Not an address.")?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Not a web page.".into());
    }
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    let client = match CLIENT.get() {
        Some(c) => c.clone(),
        None => {
            let made = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().map_err(|e| e.to_string())?;
            CLIENT.get_or_init(|| made).clone()
        }
    };
    let res = client.get(parsed).header("accept", "text/html").send().await.map_err(|e| e.to_string())?;
    let headers = res.headers().clone();
    Ok(page_info_from(&headers, &read_head(res, PAGE_HEAD).await))
}

/// How much of a page `hubspot_page_info` reads: the headers and `hsVars` are near the top.
const PAGE_HEAD: usize = 400_000;

/// A page's first `max` bytes as text, without downloading the rest (any address the tab shows: a large file too).
async fn read_head(mut res: reqwest::Response, max: usize) -> String {
    let mut bytes = Vec::new();
    while bytes.len() < max {
        match res.chunk().await {
            Ok(Some(chunk)) => bytes.extend_from_slice(&chunk),
            _ => break,
        }
    }
    head_text(bytes, max)
}

/// Cut by bytes, read leniently: cutting the text itself panicked inside a multi-byte character (up to Dec 2026),
/// and the page's call never answered.
fn head_text(mut bytes: Vec<u8>, max: usize) -> String {
    bytes.truncate(max);
    String::from_utf8_lossy(&bytes).into_owned()
}

#[cfg(test)]
mod tests {
    /// Typing into a script that never reads its input doesn't block (it froze the app up to Dec 2026).
    #[test]
    #[ignore]
    fn input_to_a_script_that_never_reads() {
        let pair = super::native_pty_system().openpty(super::size(80, 24)).unwrap();
        let mut cmd = super::CommandBuilder::new("sleep");
        cmd.arg("5");
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        let input = super::input_thread(pair.master.take_writer().unwrap());
        let started = std::time::Instant::now();
        for _ in 0..4 {
            input.send(vec![b'x'; 1024]).unwrap();
        }
        input.send(b"\x03".to_vec()).unwrap();
        assert!(started.elapsed() < std::time::Duration::from_millis(100));
        let _ = child.kill();
    }

    #[test]
    fn page_head_cut_inside_a_character() {
        let mut page = "a".repeat(PAGE_HEAD - 1).into_bytes();
        page.extend_from_slice("ë and more".as_bytes());
        let head = head_text(page, PAGE_HEAD);
        assert!(head.starts_with("aaa"));
        assert_eq!(head.chars().count(), PAGE_HEAD);
        assert_eq!(head_text(b"short".to_vec(), PAGE_HEAD), "short");
    }

    #[test]
    fn hubdb_tables() {
        let json = serde_json::json!({ "results": [
            { "id": "5001", "name": "team", "label": "Team members" },
            { "id": 5002, "name": "faq" },
            { "id": "../x", "name": "bad" },
            { "name": "no id" }
        ] });
        let tables = hubdb_tables_from(&json);
        assert_eq!(tables.iter().map(|t| (t.id.as_str(), t.label.as_str())).collect::<Vec<_>>(), vec![("5002", "faq"), ("5001", "Team members")]);
        assert!(hubdb_tables_from(&serde_json::json!({})).is_empty());
    }
    use super::*;

    #[test]
    fn reads_account_names_and_ids_only() {
        let text = "defaultPortal: flynth\nportals:\n  - name: sandbox\n    portalId: 145818607\n    env: prod\n    auth:\n      tokenInfo:\n        accessToken: >-\n          SECRET\n        portalId: 1\n    personalAccessKey: >-\n      SECRET\n  - name: flynth\n    portalId: '25187927'\n  - portalId: 146996649\n    env: prod\n";
        let (accounts, default) = parse_cli_config(text);
        assert_eq!(default.as_deref(), Some("flynth"));
        assert_eq!(
            accounts,
            vec![
                Account { name: Some("sandbox".into()), id: 145818607 },
                Account { name: Some("flynth".into()), id: 25187927 },
                Account { name: None, id: 146996649 },
            ]
        );
    }

    #[test]
    fn reads_the_global_config() {
        let text = "defaultAccount: 145818607\naccounts:\n  - name: lucanet\n    accountId: 26940024\n    authType: personalaccesskey\n";
        let (accounts, default) = parse_cli_config(text);
        assert_eq!(default.as_deref(), Some("145818607"));
        assert_eq!(accounts, vec![Account { name: Some("lucanet".into()), id: 26940024 }]);
    }

    /// npm found through the login shell's PATH and run in a pty, as the page does:
    /// `cargo test --lib hubspot::tests::pty_runs_npm -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn pty_runs_npm() {
        let npm = find_program("npm").expect("npm on the login shell's PATH");
        let pair = native_pty_system().openpty(size(80, 24)).unwrap();
        let mut cmd = CommandBuilder::new(npm);
        cmd.arg("--version");
        cmd.env("PATH", shell_path());
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        // Read while it runs, as the app does (macOS drops what's unread once the child ends).
        let mut reader = pair.master.try_clone_reader().unwrap();
        let read = std::thread::spawn(move || {
            let mut out = Vec::new();
            let mut buf = [0u8; 4096];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 || out.len() > 1000 {
                    break;
                }
                out.extend_from_slice(&buf[..n]);
                if out.contains(&b'\n') {
                    break;
                }
            }
            String::from_utf8_lossy(&out).into_owned()
        });
        let status = child.wait().unwrap();
        let out = read.join().unwrap();
        println!("npm --version in a pty: {:?} ({status:?})", out.trim());
        assert!(status.success());
        assert!(out.trim().chars().next().is_some_and(|c| c.is_ascii_digit()));
    }

    /// Which projects a folder holds: `FORGOR_PROJECTS=<dir> cargo test --lib hubspot::tests::scan_folder -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn scan_folder() {
        let dir = std::env::var("FORGOR_PROJECTS").expect("FORGOR_PROJECTS");
        for p in scan(&[PathBuf::from(dir)]) {
            let accounts: Vec<String> = p.accounts.iter().map(|a| a.name.clone().unwrap_or_else(|| a.id.to_string())).collect();
            let scripts: Vec<&str> = p.scripts.iter().map(|(n, _)| n.as_str()).collect();
            println!("{} [{}] branch={:?} theme={:?} default={:?} ({}) accounts={accounts:?}\n  scripts={scripts:?}", p.folder, p.kind, p.branch, p.theme_dir, p.default_account, p.accounts_from);
        }
    }

    #[test]
    fn site_domains_only() {
        let json = serde_json::json!({ "results": [
            { "domain": "www.acme.com", "isPrimarySitePage": true, "isUsedForSitePage": true },
            { "domain": "e.acme.com", "isPrimarySitePage": false, "isUsedForSitePage": false },
            { "domain": "acme.com" },
        ]});
        assert_eq!(domains_from(&json), vec![Domain { domain: "www.acme.com".into(), primary: true }, Domain { domain: "acme.com".into(), primary: false }]);
    }

    #[test]
    fn page_from_headers_or_hsvars() {
        let mut h = reqwest::header::HeaderMap::new();
        h.insert("x-hs-portal-id", "26940024".parse().unwrap());
        h.insert("x-hs-content-id", "1234".parse().unwrap());
        h.insert("x-hs-cfworker-meta", r#"{"contentType":"SITE_PAGE"}"#.parse().unwrap());
        assert_eq!(page_info_from(&h, ""), PageInfo { portal_id: Some(26940024), content_id: Some(1234), content_type: Some("SITE_PAGE".into()) });
        let body = r#"<script>var hsVars = { render_id: "x", ticks: 1, page_id: 987, content_group_id: 55, portal_id: 42, analytics_page_type: "blog-post" }</script>"#;
        let empty = reqwest::header::HeaderMap::new();
        assert_eq!(page_info_from(&empty, body), PageInfo { portal_id: Some(42), content_id: Some(987), content_type: Some("BLOG_POST".into()) });
    }

    #[test]
    fn page_details_make_the_preview_address() {
        let json = serde_json::json!({ "name": "Conclusion", "absolute_url": "https://1.hs-sites-eu1.com/conclusion", "preview_key": "gHlkRcbK", "currently_published": true });
        let d = page_details_from(&json, 42);
        assert_eq!(d.preview_url.as_deref(), Some("https://1.hs-sites-eu1.com/conclusion?hs_preview=gHlkRcbK-42"));
        assert!(d.published);
        let draft = page_details_from(&serde_json::json!({ "absolute_url": "javascript:x", "preview_key": "a b" }), 1);
        assert_eq!(draft, PageDetails::default());
    }

    #[test]
    fn a_blog_as_its_listing_page() {
        let v2 = serde_json::json!({ "id": 534181892331u64, "name": "Nieuws", "public_title": "Nieuws", "absolute_url": "https://www.example.nl/nieuws", "root_url": "https://www.example.nl/nieuws" });
        assert_eq!(blog_listing_from(&v2), PageDetails { name: Some("Nieuws".into()), url: Some("https://www.example.nl/nieuws".into()), preview_url: None, published: true, listing: true });
        let v3 = serde_json::json!({ "absoluteUrl": "https://www.example.nl/blog", "publicTitle": "Blog" });
        assert_eq!(blog_listing_from(&v3).url.as_deref(), Some("https://www.example.nl/blog"));
        assert!(!blog_listing_from(&serde_json::json!({ "root_url": "javascript:x" })).published);
    }

    #[test]
    fn not_found_errors() {
        assert!(is_not_found("Unable to find model with id 534181892331"));
        assert!(is_not_found("hs api /x: [ERROR] 404 Not Found"));
        assert!(!is_not_found("This access key doesn't have the content scope: unauthorized"));
    }
}
