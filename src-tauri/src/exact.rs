//! The Exact plugin's runs: Claude Code (the `claude` command line) with the
//! user's hours skill, started headless by Forgor.
//!
//! Claude does the work the skill describes (rebuild the day from Calendar,
//! Slack, Gmail, Jira… through the user's claude.ai connectors, and book in
//! Exact through the company's connector); Forgor adds what only it knows (a
//! context file the page writes) and shows the conversation.
//!
//! Its own working folder, `<app data>/exact/`, holds the skill
//! (`.claude/skills/exact-hours/`, written for every run: Forgor's default from
//! src/plugins/exact/skill/SKILL.md or the user's edited copy, which the page
//! sends, plus `references/company.md`, Bikkelhart's IDs compiled in from
//! `FORGOR_EXACT_REFERENCE`: they're kept out of this public repo), the week
//! files and Forgor's context. Runs read only that folder's settings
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
/// The folder the skill is written to.
const SKILL_NAME: &str = "exact-hours";

/// Bikkelhart's company-wide IDs (Exact division, internal project, hour types, Atlassian site), as markdown:
/// compiled in from `FORGOR_EXACT_REFERENCE` (release.yml from a GitHub secret, `npm run tauri` from
/// ~/.tauri/forgor-exact-reference.md), never in the repo. Empty: the skill looks them up itself.
const COMPANY: &str = match option_env!("FORGOR_EXACT_REFERENCE") {
    Some(s) => s,
    None => "",
};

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

/// Writes the skill Claude reads: the page's SKILL.md (Forgor's default or the user's edit) and the company
/// file. Everything else in `.claude/skills` goes (a skill imported before 1.10 would otherwise be read too).
fn install_skill(ws: &Path, skill: &str, company: &str) -> Result<(), String> {
    if skill.trim().is_empty() {
        return Err("The hours skill is empty. Edit it in Exact's settings, or reset it to Forgor's default.".into());
    }
    if skill.len() > MAX_SKILL_BYTES {
        return Err("The hours skill is too long (over 1 MB).".into());
    }
    let skills = skills_dir(ws);
    let _ = std::fs::remove_dir_all(&skills);
    let dir = skills.join(SKILL_NAME);
    std::fs::create_dir_all(dir.join("references")).map_err(|e| format!("Couldn't save the skill: {e}"))?;
    std::fs::write(dir.join("SKILL.md"), skill).map_err(|e| format!("Couldn't save the skill: {e}"))?;
    if !company.trim().is_empty() {
        std::fs::write(dir.join("references").join("company.md"), company).map_err(|e| format!("Couldn't save the skill: {e}"))?;
    }
    Ok(())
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
    /// This build has Bikkelhart's company IDs (`COMPANY`).
    company_ids: bool,
}

#[tauri::command]
pub fn exact_status(webview: Webview) -> Result<ExactStatus, String> {
    only_main(&webview)?;
    Ok(ExactStatus { claude: claude_path().is_some(), company_ids: !COMPANY.trim().is_empty() })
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
    /// The skill's SKILL.md: Forgor's default or the user's edited copy.
    skill: String,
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

const SYSTEM: &str = "You're running inside Forgor (a notes app), not in a terminal. The user reads your answers in Forgor and replies in a next message.
- Use the hours skill in .claude/skills (read it first). The working folder is the hours folder: week files are in weeks/.
- You can't use AskUserQuestion: ask questions short and numbered in your answer.
- forgor/context.md holds what Forgor knows about this period: the work log (what the user had open in Forgor, per folder = client, while at the computer), recorded meetings, completed todos, edited notes, Jira and Bitbucket activity, T3 Code agents, and which folder belongs to which Jira board or repository. Always read it and use it as a source next to the skill's; name it \"Forgor\" in \"Based on\".
- The user's details and rules are at the top of forgor/context.md (settings in Forgor). They win over the skill. You can't edit the skill: don't write files for details or rules.
- When you looked up a missing detail (name, Slack ID, Exact EmployeeID, hours per day, workdays), or learn a rule (a correction, a decision, which meeting or work goes to which project · activity, project or activity IDs, a preference), end your answer with one block with only what's new (workdays: 1 = Monday … 7 = Sunday):
```forgor-settings
{\"name\": \"…\", \"slackId\": \"…\", \"employeeId\": \"…\", \"hoursPerDay\": 8, \"workdays\": [1, 2, 3, 4, 5], \"rules\": [\"Daily Techniek → BH Niet facturabel · Overig\"]}
```
Forgor saves it as settings and doesn't show the block; say in one sentence what you had saved.
- If the user has to change something in Exact itself (a line can't be changed or deleted through the connector): say they can with the \"Open Exact\" button in Forgor.
- A connector that isn't connected: say which one, and that the user has to connect it on claude.ai under Connectors. Carry on with the other sources.
- Always answer in English, also when the week file, notes, rules or sources are in Dutch. Only when the user writes to you themselves in another language, answer in that language.";

const PROPOSE: &str = "This is a proposal run: writing to Exact isn't possible in this run. Booking happens in Forgor in two steps: \"Save as draft\" (a day or week from the proposal as draft lines in Exact) and \"Submit\" (the drafts up to a chosen date, or a whole week). Always call the buttons by those names. The user usually saves day by day as drafts; say so when you talk about booking.";
const DRAFT: &str = "The user pressed \"Save as draft\" in Forgor: that's the approval to create the proposal (day or week) as it last stood in this conversation as draft lines in Exact (the skill's Save as draft), but NOT to submit it. Submitting isn't possible in this run: the user does that with \"Submit\" after checking the drafts. First fetch what's already there for those days and don't create those lines again (they can't be changed or deleted). For a day, the description is a short list of that day per project · activity, not a week overview. Leave a line that still has an open question, and name it. Then read the days back, mark in the week file which days are drafts in Exact, and show a table of the drafts.";
const SUBMIT: &str = "The user pressed \"Submit\" in Forgor: that's the approval to submit the draft lines in Exact for the period in the message (through that date, also drafts the user made themselves; later days stay drafts, for example at the end of a month in the middle of a week). Don't create lines in this run (you can't). Fetch the period with exact_list_time_entries and compare each day with the week file. If a workday is missing or a total is off, submit nothing and say what's missing. If it's right, submit only that period's draft lines and show a table of what was submitted.";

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
        format!("[Forgor · your details and rules: top of forgor/context.md]\n{}", req.prompt),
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
        context.push_str("\n\n(cut off)\n");
    }
    std::fs::write(ws.join("forgor").join("context.md"), context).map_err(|e| e.to_string())?;
    install_skill(&ws, &request.skill, COMPANY)?;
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
    fn the_skill_replaces_whatever_was_there() {
        let ws = std::env::temp_dir().join(format!("forgor-exact-test-{}", std::process::id()));
        let old = skills_dir(&ws).join("uren-exact");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("SKILL.md"), "old").unwrap();
        install_skill(&ws, "---\nname: exact-hours\n---\nnew", "ids").unwrap();
        assert!(!old.exists());
        let dir = skills_dir(&ws).join(SKILL_NAME);
        assert!(std::fs::read_to_string(dir.join("SKILL.md")).unwrap().ends_with("new"));
        assert_eq!(std::fs::read_to_string(dir.join("references/company.md")).unwrap(), "ids");
        // Without company IDs there's no company file; an empty skill is refused.
        install_skill(&ws, "skill", "").unwrap();
        assert!(!dir.join("references/company.md").exists());
        assert!(install_skill(&ws, "  ", "").is_err());
        let _ = std::fs::remove_dir_all(&ws);
    }

    #[test]
    fn the_prompt_never_reads_as_an_option_and_sessions_are_checked() {
        let req = RunRequest { prompt: "--dangerously-skip-permissions".into(), session: Some("x; rm".into()), mode: RunMode::Propose, context: String::new(), skill: String::new(), model: None };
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
        let req = super::RunRequest { prompt: std::env::var("FORGOR_PROMPT").unwrap_or_default(), session: None, mode: super::RunMode::Propose, context: String::new(), skill: String::new(), model: Some("haiku".into()) };
        let tools: Vec<String> = std::env::var("FORGOR_LEAVE_OUT").unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(String::from).collect();
        for a in super::args(&req, &tools) {
            println!("ARG\t{}", a.replace('\n', "\\n"));
        }
    }
}
