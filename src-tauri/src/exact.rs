//! The Exact plugin's runs: Claude Code (the `claude` command line) with the
//! user's hours skill, started headless by Forgor.
//!
//! Claude does the work the skill describes (rebuild the day from Calendar,
//! Slack, Gmail, Jira… through the user's claude.ai connectors, and book in
//! Exact through the company's connector); Forgor adds what only it knows (a
//! context file the page writes) and shows the conversation.
//!
//! Its own working folder, `<app data>/exact/`, holds the skill
//! (`.claude/skills/<name>/`, imported by the user: it isn't in this repo), the
//! week files and Forgor's context. Runs read only that folder's settings
//! (`--setting-sources project`), so the user's own allow rules don't apply.
//!
//! Writing is guarded here, not by the prompt: connector tools that change
//! things (send, create, update…) are left out of every run (`--disallowedTools`
//! removes them from Claude's tool list), except Exact's "create time entry" in
//! a draft run (the page's "Save as draft") and "submit" in a submit run (its
//! "Submit"), each started only after the user confirms.
//! Tool names differ per connector, so they're read from Claude's first message
//! (`init`): a run that sees a writing tool not yet left out stops, remembers
//! it (`tools.json`) and starts again without it.

use crate::disclaim::{self, Process};
use serde::{Deserialize, Serialize};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use tauri::{ipc::Channel, AppHandle, Manager, Webview};

/// The run in progress (one at a time).
static RUNNING: Mutex<Option<Process>> = Mutex::new(None);
/// Set by `exact_cancel`, so the end of the run reads as stopped, not failed.
static CANCELLED: Mutex<bool> = Mutex::new(false);

const MAX_CONTEXT: usize = 300_000;
const MAX_SKILL_BYTES: usize = 1_000_000;

fn only_main(caller: &Webview) -> Result<(), String> {
    if caller.label() == "main" { Ok(()) } else { Err("Not allowed from this page.".into()) }
}

fn workspace(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join("exact");
    for sub in ["weeks", "forgor", ".claude/skills"] {
        std::fs::create_dir_all(dir.join(sub)).map_err(|e| format!("Couldn't create Exact's folder: {e}"))?;
    }
    Ok(dir)
}

fn skills_dir(ws: &Path) -> PathBuf {
    ws.join(".claude").join("skills")
}

/// The installed skill's name (the folder in `.claude/skills` with a SKILL.md).
fn installed_skill(ws: &Path) -> Option<String> {
    std::fs::read_dir(skills_dir(ws)).ok()?.flatten().find_map(|e| {
        let name = e.file_name().to_string_lossy().to_string();
        (valid_skill_name(&name) && e.path().join("SKILL.md").is_file()).then_some(name)
    })
}

fn valid_skill_name(name: &str) -> bool {
    !name.is_empty() && name.len() <= 64 && name.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// A file inside the skill: relative, plain names, markdown only.
fn valid_skill_file(rel: &str) -> bool {
    rel.ends_with(".md")
        && rel.len() <= 200
        && !rel.starts_with('/')
        && rel.split('/').all(|part| !part.is_empty() && !part.starts_with('.') && part.chars().all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c)))
}

fn home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

/// Where Claude Code's installers put `claude` (a GUI app doesn't get the shell's PATH).
fn claude_candidates() -> Vec<PathBuf> {
    let mut out = Vec::new();
    if let Some(p) = std::env::var_os("FORGOR_CLAUDE").filter(|p| !p.is_empty()) {
        out.push(PathBuf::from(p));
    }
    if let Some(h) = home() {
        if cfg!(windows) {
            out.push(h.join(".local").join("bin").join("claude.exe"));
        } else {
            for rel in [".local/bin/claude", ".claude/local/claude", ".npm-global/bin/claude", ".bun/bin/claude"] {
                out.push(h.join(rel));
            }
        }
    }
    if !cfg!(windows) {
        out.push(PathBuf::from("/opt/homebrew/bin/claude"));
        out.push(PathBuf::from("/usr/local/bin/claude"));
    }
    out
}

fn claude_path() -> Option<PathBuf> {
    claude_candidates().into_iter().find(|p| p.is_file())
}

/// PATH for Claude and the commands it runs: the usual install folders first.
fn child_path() -> std::ffi::OsString {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(h) = home() {
        dirs.push(h.join(".local").join("bin"));
    }
    if !cfg!(windows) {
        dirs.push("/opt/homebrew/bin".into());
        dirs.push("/usr/local/bin".into());
    }
    if let Some(p) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&p));
    }
    std::env::join_paths(dirs).unwrap_or_default()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExactStatus {
    /// Claude Code's command line was found.
    claude: bool,
    /// The installed skill's name.
    skill: Option<String>,
}

#[tauri::command]
pub fn exact_status(app: AppHandle, webview: Webview) -> Result<ExactStatus, String> {
    only_main(&webview)?;
    let ws = workspace(&app)?;
    Ok(ExactStatus { claude: claude_path().is_some(), skill: installed_skill(&ws) })
}

#[derive(Serialize)]
pub struct PickedFile {
    name: String,
    bytes: Vec<u8>,
}

/// Asks for the skill file (a `.skill`/`.zip`, or a SKILL.md); the page unpacks it.
#[tauri::command]
pub async fn exact_pick_skill(app: AppHandle, webview: Webview) -> Result<Option<PickedFile>, String> {
    only_main(&webview)?;
    use tauri_plugin_dialog::DialogExt;
    let picked = app.dialog().file().set_title("Choose your hours skill").add_filter("Skill", &["skill", "zip", "md"]).blocking_pick_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else { return Ok(None) };
    let meta = std::fs::metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > 5_000_000 {
        return Err("That file is too big for a skill.".into());
    }
    let bytes = std::fs::read(&path).map_err(|e| e.to_string())?;
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    Ok(Some(PickedFile { name, bytes }))
}

/// Replaces the installed skill (only one at a time) with these markdown files.
#[tauri::command]
pub fn exact_install_skill(app: AppHandle, webview: Webview, name: String, files: std::collections::HashMap<String, String>) -> Result<(), String> {
    only_main(&webview)?;
    if !valid_skill_name(&name) {
        return Err(format!("\"{name}\" isn't a valid skill name."));
    }
    if !files.contains_key("SKILL.md") {
        return Err("The skill has no SKILL.md.".into());
    }
    if files.keys().any(|k| !valid_skill_file(k)) || files.values().map(|v| v.len()).sum::<usize>() > MAX_SKILL_BYTES {
        return Err("The skill has files Forgor doesn't accept (only markdown, up to 1 MB).".into());
    }
    let ws = workspace(&app)?;
    let skills = skills_dir(&ws);
    let _ = std::fs::remove_dir_all(&skills);
    let dir = skills.join(&name);
    for (rel, text) in &files {
        let path = dir.join(rel);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(&path, text).map_err(|e| format!("Couldn't save the skill: {e}"))?;
    }
    Ok(())
}


#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub enum RunMode {
    /// Proposals and answers: nothing is written to Exact.
    Propose,
    /// After the user pressed "Save as draft": only Exact's "create time entry" is allowed.
    Draft,
    /// After the user pressed "Submit": only Exact's "submit time entries" is allowed.
    Submit,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunRequest {
    /// The user's message (or the page's request, like "day proposal for …").
    prompt: String,
    /// Continue this conversation (Claude's session id).
    session: Option<String>,
    mode: RunMode,
    /// What Forgor knows about the period (markdown), saved as forgor/context.md.
    context: String,
    /// Claude model alias or id; empty = the user's default.
    model: Option<String>,
}

/// Connectors whose tools a run may use without asking (writing ones are still left out).
const CONNECTORS: [&str; 9] = [
    "mcp__claude_ai_Bikkelhart_Finance_Power",
    "mcp__claude_ai_Slack",
    "mcp__claude_ai_Gmail",
    "mcp__claude_ai_Google_Calendar",
    "mcp__claude_ai_Google_Drive",
    "mcp__claude_ai_Atlassian",
    "mcp__claude_ai_Atlassian_MCP",
    "mcp__claude_ai_Atlassian_Custom_V2",
    "mcp__claude_ai_Meetings",
];

/// Words in a connector tool's name that mean it changes something.
const WRITE_WORDS: &[&str] = &[
    "create", "update", "delete", "edit", "send", "post", "add", "remove", "transition", "reply", "schedule", "draft", "upload", "move", "share",
    "unshare", "set", "submit", "cancel", "write", "apply", "deploy", "merge", "rebase", "reset", "pause", "restore", "certify", "uncertify",
    "publish", "invite", "archive", "label", "react", "mark", "comment", "assign", "rename", "copy", "import", "execute", "approve", "decline",
    "accept", "patch", "trigger", "respond", "rsvp", "save", "insert", "modify", "clear", "replace", "append", "resolve", "complete", "close",
    "enable", "disable", "link", "unlink", "star", "trash", "purge", "grant", "revoke", "put", "invoke", "run", "start", "stop", "kill", "buy",
    // Undoing things changes them too; forwarding sends mail; asking for access messages the owner.
    "forward", "request", "unlabel", "unmark", "untrash", "unarchive", "unstar", "unsend",
];

/// First words of a tool name that mean it only reads.
const READ_WORDS: &[&str] = &["get", "list", "search", "read", "fetch", "find", "lookup", "query", "describe", "view", "show", "follow"];

/// A tool name's words: split at `_`, `-` and lower→upper case changes ("addWorklogToJiraIssue" → add, worklog, to…).
fn words(name: &str) -> Vec<String> {
    let mut out = vec![String::new()];
    let mut prev_lower = false;
    for c in name.chars() {
        if !c.is_ascii_alphanumeric() {
            out.push(String::new());
            prev_lower = false;
            continue;
        }
        if c.is_ascii_uppercase() && prev_lower {
            out.push(String::new());
        }
        prev_lower = c.is_ascii_lowercase() || c.is_ascii_digit();
        out.last_mut().unwrap().push(c.to_ascii_lowercase());
    }
    out.retain(|w| !w.is_empty());
    out
}

/// Exact's tools a booking run may use.
/// The one Exact writer a mode may keep.
fn allowed_writer(mode: RunMode) -> Option<&'static str> {
    match mode {
        RunMode::Propose => None,
        RunMode::Draft => Some("exact_create_time_entry"),
        RunMode::Submit => Some("exact_submit_time_entries"),
    }
}

/// Whether a connector tool (`mcp__server__tool`) must be left out of a run in this mode.
fn must_leave_out(tool: &str, mode: RunMode) -> bool {
    let Some(name) = tool.strip_prefix("mcp__").and_then(|t| t.rsplit_once("__")).map(|(_, n)| n) else { return false };
    if allowed_writer(mode) == Some(name) {
        return false;
    }
    let words = words(name);
    // "getIssueLinkTypes", "list_labels": reading, whatever comes after (the server's prefix, like exact_ or slack_, aside).
    let first = words.iter().find(|w| !matches!(w.as_str(), "exact" | "slack" | "gmail" | "gcal" | "drive"));
    if first.is_some_and(|w| READ_WORDS.contains(&w.as_str())) {
        return false;
    }
    words.iter().any(|w| WRITE_WORDS.contains(&w.as_str()))
}

/// The writing tools seen so far (all modes), so later runs leave them out from the start.
fn known_writers(ws: &Path) -> Vec<String> {
    std::fs::read_to_string(ws.join("forgor").join("tools.json")).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save_writers(ws: &Path, tools: &[String]) {
    if let Ok(text) = serde_json::to_string_pretty(tools) {
        let _ = std::fs::write(ws.join("forgor").join("tools.json"), text);
    }
}

const SYSTEM: &str = "Je draait in Forgor (een notitie-app), niet in een terminal. De gebruiker leest je antwoorden in Forgor en antwoordt in een volgend bericht.
- Gebruik de urenskill in .claude/skills (lees die eerst). De werkmap is de urenmap: weekbestanden staan in weeks/.
- Je kunt geen AskUserQuestion gebruiken: stel vragen kort en genummerd in je antwoord.
- forgor/context.md bevat wat Forgor van deze periode weet (opnames van meetings, afgevinkte todos, bewerkte notities, Jira- en Bitbucket-activiteit, T3 Code-agents, welke map bij welk Jira-board of welke repo hoort). Lees het altijd en gebruik het als extra bron naast de bronnen uit de skill; noem het in \"Waarop gebaseerd\" als \"Forgor\".
- De gegevens en Eigen regels van de gebruiker staan bovenaan forgor/context.md (instellingen in Forgor). Die gaan voor de sectie Eigen regels in de SKILL.md, die je niet kunt wijzigen. Schrijf geen bestanden voor gegevens of regels.
- Heb je een ontbrekend gegeven opgezocht (naam, Slack-ID, Exact EmployeeID, uren per dag, werkdagen), of leer je een regel (een correctie, een besluit, welke afspraak of welk werk bij welk project · activiteit hoort, een voorkeur), zet dan aan het eind van je antwoord één blok met alleen wat nieuw is (werkdagen: 1 = maandag … 7 = zondag):
```forgor-instellingen
{\"naam\": \"…\", \"slackId\": \"…\", \"employeeId\": \"…\", \"urenPerDag\": 8, \"werkdagen\": [1, 2, 3, 4, 5], \"regels\": [\"Daily Techniek → BH Niet facturabel · Overig\"]}
```
Forgor slaat het op als instellingen en laat het blok niet zien; zeg in één zin wat je hebt laten opslaan.
- Moet de gebruiker iets in Exact zelf aanpassen (een regel kan via de connector niet gewijzigd of verwijderd worden): zeg dat dat kan met de knop \"Open Exact\" in Forgor.
- Een connector die niet verbonden is: zeg welke, en dat de gebruiker die op claude.ai bij Connectors moet verbinden. Ga door met de andere bronnen.";

const PROPOSE: &str = "Dit is een voorstel-run: schrijven naar Exact is in deze run niet mogelijk. Boeken gaat in Forgor in twee stappen: \"Save as draft\" (een dag of week uit het voorstel als conceptregels in Exact) en \"Submit\" (de concepten tot en met een gekozen datum, of een hele week). Noem de knoppen altijd bij die Engelse namen, ook in een Nederlands antwoord. De gebruiker zet dagen meestal per dag als concept: dat gaat voor de regel in de skill om pas aan het eind van de week te boeken. Zeg dat zo als je het over boeken hebt.";
const DRAFT: &str = "De gebruiker heeft in Forgor op \"Save as draft\" gedrukt: dat is het akkoord om het voorstel (dag of week) zoals het laatst in dit gesprek stond als conceptregels in Exact aan te maken (stap 4 van de skill), maar NIET in te dienen. Dat gaat voor de regel in de skill om pas aan het eind van de week te boeken. Indienen kan in deze run niet: dat doet de gebruiker met \"Submit\" nadat die de concepten heeft nagekeken. Haal eerst op wat er voor die dagen al staat en maak die regels niet opnieuw aan (ze kunnen niet gewijzigd of verwijderd worden). Bij een dag is de omschrijving een korte opsomming van die dag per project/activiteit, geen weekoverzicht. Een regel waarover nog een vraag openstaat laat je liggen; noem die. Lees de dagen daarna terug, zet in het weekbestand welke dagen als concept in Exact staan en laat een tabel zien van de concepten.";
const SUBMIT: &str = "De gebruiker heeft in Forgor op \"Submit\" gedrukt: dat is het akkoord om de conceptregels in Exact in te dienen van de periode in het bericht (tot en met die datum, ook concepten die de gebruiker zelf heeft gemaakt; latere dagen blijven concept, bijvoorbeeld bij het einde van een maand midden in de week). Maak in deze run geen regels aan (dat kan niet). Haal de periode op met exact_list_time_entries en vergelijk per dag met het weekbestand. Ontbreekt een werkdag of klopt een totaal niet, dien dan niets in en zeg wat er mist. Klopt het, dien dan alleen de conceptregels van die periode in en laat een tabel zien van wat er is ingediend.";

fn valid_session(s: &str) -> bool {
    !s.is_empty() && s.len() <= 64 && s.chars().all(|c| c.is_ascii_hexdigit() || c == '-')
}

fn valid_model(m: &str) -> bool {
    m.len() <= 64 && m.chars().all(|c| c.is_ascii_alphanumeric() || "-._[]".contains(c))
}

fn args(req: &RunRequest, leave_out: &[String]) -> Vec<String> {
    let mut a: Vec<String> = vec![
        "-p".into(),
        // Never starts with "-" (it would be read as an option).
        // Repeated every turn: a conversation from before the settings existed kept writing to SKILL.md.
        format!("[Forgor · jouw gegevens en regels: bovenaan forgor/context.md]\n{}", req.prompt),
        "--output-format".into(),
        "stream-json".into(),
        "--verbose".into(),
        "--setting-sources".into(),
        "project".into(),
        "--permission-mode".into(),
        "acceptEdits".into(),
        "--append-system-prompt".into(),
        format!("{SYSTEM}\n{}", match req.mode {
            RunMode::Propose => PROPOSE,
            RunMode::Draft => DRAFT,
            RunMode::Submit => SUBMIT,
        }),
        "--allowedTools".into(),
    ];
    a.extend(["Skill", "Read", "Glob", "Grep", "TodoWrite", "Bash(sleep:*)"].map(String::from));
    a.extend(CONNECTORS.map(String::from));
    if !leave_out.is_empty() {
        a.push("--disallowedTools".into());
        a.extend(leave_out.iter().cloned());
    }
    if let Some(s) = req.session.as_deref().filter(|s| valid_session(s)) {
        a.push("--resume".into());
        a.push(s.into());
    }
    if let Some(m) = req.model.as_deref().filter(|m| !m.is_empty() && valid_model(m)) {
        a.push("--model".into());
        a.push(m.into());
    }
    a
}

enum Outcome {
    Done,
    /// It saw writing tools that weren't left out: start again without them.
    Again,
}

fn send_error(ch: &Channel<String>, message: &str) {
    let _ = ch.send(serde_json::json!({ "type": "forgor_error", "message": message }).to_string());
}

fn run_once(claude: &Path, ws: &Path, log: Option<&Path>, req: &RunRequest, leave_out: &[String], ch: &Channel<String>) -> Result<Outcome, String> {
    let mut cmd = Command::new(claude);
    cmd.args(args(req, leave_out)).current_dir(ws).env("PATH", child_path());
    let err = log.and_then(|p| std::fs::File::create(p).ok());
    let (process, out) = disclaim::spawn_reading(&mut cmd, err).map_err(|e| format!("Couldn't start Claude Code: {e}"))?;
    *RUNNING.lock().unwrap() = Some(process);
    let mut again = false;
    for line in BufReader::new(out).lines() {
        let Ok(line) = line else { break };
        let Ok(event) = serde_json::from_str::<serde_json::Value>(&line) else { continue };
        if event.get("type").and_then(|t| t.as_str()) == Some("system") && event.get("subtype").and_then(|t| t.as_str()) == Some("init") {
            let tools: Vec<String> = event.get("tools").and_then(|t| t.as_array()).map(|t| t.iter().filter_map(|v| v.as_str().map(String::from)).collect()).unwrap_or_default();
            let mut writers: Vec<String> = known_writers(ws);
            let mut changed = false;
            for t in &tools {
                // Every writing tool is remembered, also the booking ones a booking run may use.
                if must_leave_out(t, RunMode::Propose) && !writers.contains(t) {
                    writers.push(t.clone());
                    changed = true;
                }
            }
            if changed {
                save_writers(ws, &writers);
            }
            if tools.iter().any(|t| must_leave_out(t, req.mode)) {
                // Stop before Claude does anything; the next start leaves them out.
                again = true;
                if let Some(p) = RUNNING.lock().unwrap().as_mut() {
                    let _ = p.kill();
                }
                break;
            }
        }
        if line.len() <= 2_000_000 {
            let _ = ch.send(line);
        }
    }
    let status = RUNNING.lock().unwrap().take().map(|mut p| p.wait());
    if again {
        return Ok(Outcome::Again);
    }
    if std::mem::take(&mut *CANCELLED.lock().unwrap()) {
        send_error(ch, "Stopped.");
        return Ok(Outcome::Done);
    }
    match status {
        Some(Ok(s)) if !s.success() => {
            let tail = log.and_then(|p| std::fs::read_to_string(p).ok()).map(|t| t.lines().rev().take(8).collect::<Vec<_>>().into_iter().rev().collect::<Vec<_>>().join("\n")).unwrap_or_default();
            send_error(ch, &format!("Claude Code stopped with an error.{}", if tail.trim().is_empty() { String::new() } else { format!("\n{tail}") }));
        }
        _ => {}
    }
    Ok(Outcome::Done)
}

/// Runs Claude once (a proposal, an answer, or the booking) and streams its
/// stream-json lines to the page; resolves when it's done.
#[tauri::command]
pub async fn exact_run(app: AppHandle, webview: Webview, request: RunRequest, on_event: Channel<String>) -> Result<(), String> {
    only_main(&webview)?;
    let claude = claude_path().ok_or("Claude Code isn't installed (no `claude` command found).")?;
    let ws = workspace(&app)?;
    if installed_skill(&ws).is_none() {
        return Err("Import your hours skill first.".into());
    }
    // A run still going belongs to a page that reloaded (the page itself never starts two):
    // nobody gets its output any more, so it makes way for this one.
    if let Some(p) = RUNNING.lock().unwrap().as_mut() {
        let _ = p.kill();
    }
    for _ in 0..50 {
        if RUNNING.lock().unwrap().is_none() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    if RUNNING.lock().unwrap().is_some() {
        return Err("The previous request is still stopping. Try again in a moment.".into());
    }
    let mut context = request.context.clone();
    if context.len() > MAX_CONTEXT {
        let mut cut = MAX_CONTEXT;
        while !context.is_char_boundary(cut) {
            cut -= 1;
        }
        context.truncate(cut);
        context.push_str("\n\n(afgekapt)\n");
    }
    std::fs::write(ws.join("forgor").join("context.md"), context).map_err(|e| e.to_string())?;
    let log = app.path().app_log_dir().ok().map(|d| {
        let _ = std::fs::create_dir_all(&d);
        d.join("claude-exact.log")
    });
    *CANCELLED.lock().unwrap() = false;
    tauri::async_runtime::spawn_blocking(move || {
        for _ in 0..3 {
            let leave_out: Vec<String> = known_writers(&ws).into_iter().filter(|t| must_leave_out(t, request.mode)).collect();
            match run_once(&claude, &ws, log.as_deref(), &request, &leave_out, &on_event)? {
                Outcome::Done => return Ok(()),
                Outcome::Again => continue,
            }
        }
        Err("Claude Code kept offering tools Forgor doesn't allow here.".to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn exact_cancel(webview: Webview) -> Result<(), String> {
    only_main(&webview)?;
    if let Some(p) = RUNNING.lock().unwrap().as_mut() {
        *CANCELLED.lock().unwrap() = true;
        let _ = p.kill();
    }
    Ok(())
}

/// At exit: don't leave a run behind.
pub fn stop() {
    if let Ok(mut running) = RUNNING.lock() {
        if let Some(p) = running.as_mut() {
            let _ = p.kill();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writing_connector_tools_are_left_out() {
        for t in [
            "mcp__claude_ai_Slack__slack_send_message",
            "mcp__claude_ai_Gmail__create_draft",
            "mcp__claude_ai_Atlassian__addWorklogToJiraIssue",
            "mcp__claude_ai_Atlassian__transitionJiraIssue",
            "mcp__claude_ai_Google_Calendar__respond_to_event",
            "mcp__claude_ai_Gmail__forward",
            "mcp__claude_ai_Gmail__untrash_thread",
            "mcp__claude_ai_Gmail__unlabel_message",
            "mcp__claude_ai_Google_Drive__request_access",
            "mcp__claude_ai_Slack__slack_add_reaction",
            "mcp__claude_ai_Bikkelhart_Finance_Power__exact_update_resource",
            "mcp__claude_ai_Bikkelhart_Finance_Power__exact_delete_resource",
            "mcp__claude_ai_Bikkelhart_Finance_Power__exact_create_time_entry",
            "mcp__claude_ai_Bikkelhart_Finance_Power_-_Staging__exact_submit_time_entries",
        ] {
            assert!(must_leave_out(t, RunMode::Propose), "{t}");
        }
    }

    #[test]
    fn reading_tools_and_builtins_stay() {
        for t in [
            "mcp__claude_ai_Slack__slack_search_public_and_private",
            "mcp__claude_ai_Slack__slack_read_thread",
            "mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql",
            "mcp__claude_ai_Atlassian__getJiraIssue",
            "mcp__claude_ai_Google_Calendar__list_events",
            "mcp__claude_ai_Bikkelhart_Finance_Power__exact_list_time_entries",
            "mcp__claude_ai_Bikkelhart_Finance_Power__exact_me",
            "mcp__claude_ai_Bikkelhart_Finance_Power__exact_read_resource",
            "mcp__claude_ai_Gmail__search_threads",
            "mcp__claude_ai_Gmail__download_gmail_attachment",
            "mcp__claude_ai_Google_Drive__read_file_content",
            "mcp__claude_ai_Slack__slack_search_users",
            "mcp__claude_ai_Atlassian__getIssueLinkTypes",
            "mcp__claude_ai_Atlassian__getConfluenceCommentChildren",
            "Read",
            "Edit",
        ] {
            assert!(!must_leave_out(t, RunMode::Propose), "{t}");
        }
    }

    #[test]
    fn a_draft_run_only_creates_and_a_submit_run_only_submits() {
        let create = "mcp__claude_ai_Bikkelhart_Finance_Power__exact_create_time_entry";
        let submit = "mcp__claude_ai_Bikkelhart_Finance_Power__exact_submit_time_entries";
        assert!(must_leave_out(create, RunMode::Propose) && must_leave_out(submit, RunMode::Propose));
        assert!(!must_leave_out(create, RunMode::Draft) && must_leave_out(submit, RunMode::Draft));
        assert!(must_leave_out(create, RunMode::Submit) && !must_leave_out(submit, RunMode::Submit));
        // Other writing stays out while booking.
        for mode in [RunMode::Draft, RunMode::Submit] {
            assert!(must_leave_out("mcp__claude_ai_Slack__slack_send_message", mode));
            assert!(must_leave_out("mcp__claude_ai_Bikkelhart_Finance_Power__exact_delete_resource", mode));
        }
    }

    #[test]
    fn skill_files_stay_inside_the_skill() {
        assert!(valid_skill_file("SKILL.md") && valid_skill_file("references/bikkelhart.md"));
        for bad in ["../x.md", "/etc/x.md", "a/../b.md", ".hidden.md", "run.sh", "a//b.md"] {
            assert!(!valid_skill_file(bad), "{bad}");
        }
        assert!(valid_skill_name("uren-exact") && !valid_skill_name("../x") && !valid_skill_name("Uren"));
    }

    #[test]
    fn the_prompt_never_reads_as_an_option_and_sessions_are_checked() {
        let req = RunRequest { prompt: "--dangerously-skip-permissions".into(), session: Some("x; rm".into()), mode: RunMode::Propose, context: String::new(), model: None };
        let a = args(&req, &["mcp__a__send".into()]);
        assert!(a[1].starts_with("[Forgor") && a[1].ends_with("]\n--dangerously-skip-permissions"));
        assert!(!a.contains(&"--resume".to_string()));
        let i = a.iter().position(|x| x == "--disallowedTools").unwrap();
        assert_eq!(a[i + 1], "mcp__a__send");
    }
}

#[cfg(test)]
mod print_args {
    /// `cargo test --lib exact::print_args -- --ignored --nocapture`: the arguments, one per line (for trying them by hand).
    #[test]
    #[ignore]
    fn print() {
        let req = super::RunRequest { prompt: std::env::var("FORGOR_PROMPT").unwrap_or_default(), session: None, mode: super::RunMode::Propose, context: String::new(), model: Some("haiku".into()) };
        let tools: Vec<String> = std::env::var("FORGOR_LEAVE_OUT").unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(String::from).collect();
        for a in super::args(&req, &tools) {
            println!("ARG\t{}", a.replace('\n', "\\n"));
        }
    }
}
