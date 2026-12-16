//! Plugins' calls to the local language model (`api.models.language.complete`):
//! short answers, optionally held to a list of choices. The app runs them one
//! at a time with the other AI tasks (src/app/aiTasks.ts) and shows them in
//! the AI activity list, where they can be stopped.

use crate::models::llm;
use serde::Deserialize;
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::AppHandle;

/// Requests with an id up to this one are stopped (like chat_cancel).
static CANCELLED: AtomicU64 = AtomicU64::new(0);

/// About 12k tokens: enough for a long mail thread, small enough to stay quick.
const MAX_PROMPT_CHARS: usize = 48_000;
const MAX_TOKENS: usize = 1024;
const DEFAULT_TOKENS: usize = 256;
const MAX_CHOICES: usize = 50;

const SYSTEM: &str = "You are a helpful assistant inside a notes app. Answer briefly and only with what was asked.";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompleteRequest {
    id: u64,
    prompt: String,
    system: Option<String>,
    max_tokens: Option<usize>,
    temperature: Option<f32>,
    choices: Option<Vec<String>>,
}

/// The request with its limits applied, or why it can't run.
fn checked(r: &CompleteRequest) -> Result<(String, Option<Vec<String>>, usize, f32), String> {
    if r.prompt.trim().is_empty() {
        return Err("The prompt is empty".into());
    }
    if r.prompt.len() + r.system.as_ref().map_or(0, String::len) > MAX_PROMPT_CHARS {
        return Err(format!("The prompt is too long (at most {MAX_PROMPT_CHARS} characters with the system text): shorten it"));
    }
    let choices = match &r.choices {
        None => None,
        Some(list) => {
            let list: Vec<String> = list.iter().map(|c| c.trim().to_string()).collect();
            if list.len() < 2 || list.len() > MAX_CHOICES {
                return Err(format!("choices needs 2 to {MAX_CHOICES} options"));
            }
            if list.iter().any(|c| c.is_empty() || c.len() > 200) {
                return Err("Each choice must be 1 to 200 characters".into());
            }
            if (1..list.len()).any(|i| list[..i].contains(&list[i])) {
                return Err("The choices must differ".into());
            }
            Some(list)
        }
    };
    let max_tokens = r.max_tokens.unwrap_or(DEFAULT_TOKENS).clamp(1, MAX_TOKENS);
    let temperature = r.temperature.unwrap_or(0.2).clamp(0.0, 1.5);
    let mut system = r.system.clone().filter(|s| !s.trim().is_empty()).unwrap_or_else(|| SYSTEM.to_string());
    if let Some(list) = &choices {
        system += &format!("\nAnswer with exactly one of these, nothing else: {}", list.join(" | "));
    }
    Ok((llm::chat(&system, &r.prompt), choices, max_tokens, temperature))
}

#[tauri::command]
pub async fn model_complete(app: AppHandle, request: CompleteRequest) -> Result<String, String> {
    let (prompt, choices, max_tokens, temperature) = checked(&request)?;
    let id = request.id;
    tauri::async_runtime::spawn_blocking(move || {
        let model = llm::load(&app)?;
        let mut go_on = |_: &str| CANCELLED.load(Ordering::SeqCst) < id;
        let out = match &choices {
            Some(list) => llm::choose(&model, &prompt, list, &mut go_on)?,
            None => llm::generate(&model, &prompt, &llm::Generation { max_output: max_tokens, temperature, seed: 1 }, &mut go_on)?.trim().to_string(),
        };
        if CANCELLED.load(Ordering::SeqCst) >= id {
            return Err("Stopped".into());
        }
        Ok(out)
    })
    .await
    .map_err(|e| format!("The language model crashed: {e}"))?
}

#[tauri::command]
pub fn model_cancel(id: u64) {
    CANCELLED.fetch_max(id, Ordering::SeqCst);
}

/// At exit: stops every running request, so the language model can be freed (models::llm::unload_at_exit).
pub fn cancel_all() {
    CANCELLED.store(u64::MAX, Ordering::SeqCst);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn req(prompt: &str, choices: Option<&[&str]>, max_tokens: Option<usize>) -> CompleteRequest {
        CompleteRequest {
            id: 1,
            prompt: prompt.into(),
            system: None,
            max_tokens,
            temperature: None,
            choices: choices.map(|c| c.iter().map(|s| s.to_string()).collect()),
        }
    }

    #[test]
    fn limits_are_applied() {
        assert!(checked(&req(" ", None, None)).is_err());
        assert!(checked(&req(&"x".repeat(MAX_PROMPT_CHARS + 1), None, None)).is_err());
        let (prompt, choices, max, _) = checked(&req("Hi", None, Some(100_000))).unwrap();
        assert_eq!(max, MAX_TOKENS);
        assert!(choices.is_none());
        assert!(prompt.contains("<|turn>user\nHi<turn|>"));
    }

    #[test]
    fn choices_are_checked_and_named_in_the_prompt() {
        assert!(checked(&req("Spam?", Some(&["yes"]), None)).is_err());
        assert!(checked(&req("Spam?", Some(&["yes", "yes "]), None)).is_err());
        assert!(checked(&req("Spam?", Some(&["yes", ""]), None)).is_err());
        let (prompt, choices, _, _) = checked(&req("Spam?", Some(&["yes", " no"]), None)).unwrap();
        assert_eq!(choices.unwrap(), vec!["yes", "no"]);
        assert!(prompt.contains("exactly one of these, nothing else: yes | no"));
    }

    /// Real model: `FORGOR_MODELS=<dir with language/> cargo test --release --lib plugin_model_real -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn plugin_model_real() {
        let dir = std::path::PathBuf::from(std::env::var("FORGOR_MODELS").expect("FORGOR_MODELS"));
        let file = std::fs::read_dir(dir.join("language")).unwrap().filter_map(Result::ok).find(|e| e.path().extension().is_some_and(|x| x == "gguf")).unwrap().path();
        let model = llm::shared(&file).unwrap();
        let cases: [(&str, &[&str], &str); 4] = [
            ("Does this mail ask me a question I should answer?\n\nFrom: Sanne\nHi Tommy, which day works for you for the kickoff: Tuesday or Thursday?", &["yes", "no"], "yes"),
            ("Does this mail need a reply from me?\n\nFrom: newsletter@shop.com\n50% off all shoes this weekend!", &["yes", "no"], "no"),
            ("Which client is this about?\n\nHi, the Lucanet dashboard is down again since this morning.", &["Acme", "Lucanet", "Internal"], "Lucanet"),
            ("Is dit een vraag of een mededeling?\n\nDe vergadering van morgen gaat niet door.", &["vraag", "mededeling"], "mededeling"),
        ];
        for (prompt, choices, expect) in cases {
            let (p, list, _, _) = checked(&req(prompt, Some(choices), None)).unwrap();
            let t = std::time::Instant::now();
            let got = llm::choose(&model, &p, &list.unwrap(), &mut |_| true).unwrap();
            println!("{got:>12} ({:?}) ← {}", t.elapsed(), prompt.lines().last().unwrap());
            let free = llm::generate(&model, &p, &llm::Generation { max_output: 40, temperature: 0.0, seed: 1 }, &mut |_| true).unwrap();
            println!("   free: {free:?}");
            assert_eq!(got, expect);
        }
        let (p, _, max, temp) = checked(&req("Give one first small step for: clean up my garage. One sentence.", None, Some(60))).unwrap();
        let out = llm::generate(&model, &p, &llm::Generation { max_output: max, temperature: temp, seed: 1 }, &mut |_| true).unwrap();
        println!("free answer: {}", out.trim());
        assert!(!out.trim().is_empty());
        llm::unload(); // before exit, or llama.cpp's Metal code aborts
    }
}
