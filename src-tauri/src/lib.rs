mod access;
mod code_view;
mod disclaim;
mod exact;
mod favicon;
#[cfg(test)]
mod chat_eval;
mod bitbucket;
mod chat;
mod jira;
mod language;
mod meetings;
mod models;
mod oauth;
mod plugin_model;
mod presence;
mod secrets;
mod slack_view;
mod snapshot;
mod gmail;
mod gmail_view;
mod hubspot;
mod hubspot_view;
mod sound;
mod writing;
mod storage;
mod windows;

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Wry, WindowEvent,
};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

/// Bring the main window to the front (restoring it if hidden or minimised).
pub(crate) fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

/// Show the quick popup (New note / New todo / Search) centred on screen.
fn show_popup(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("popup") {
        let _ = w.center();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = w.emit("wn://popup-shown", ());
    }
}

/// (Re)register the global shortcut that opens the popup. Called by the UI at
/// startup and when the user changes it in Settings. Owning it on the Rust side
/// means it keeps working across webview reloads and while the window is hidden.
#[tauri::command]
fn set_hotkey(app: AppHandle, combo: String) -> Result<(), String> {
    let gs = app.global_shortcut();
    let shortcut: Shortcut = combo.parse().map_err(|e| format!("Invalid shortcut \"{combo}\": {e}"))?;
    gs.unregister_all().map_err(|e| e.to_string())?;
    gs.on_shortcut(shortcut, |app, _shortcut, event| {
        if event.state == ShortcutState::Pressed {
            show_popup(app);
        }
    })
    .map_err(|e| format!("Could not register \"{combo}\" (is another app using it?): {e}"))
}

/// The macOS menu bar: Tauri's default without "Close Window". Its ⌘W
/// beat the page, so ⌘W hid Forgor (to the tray) instead of closing the tab;
/// without it ⌘W reaches the page, where it is Forgor's Close tab
/// (app/shortcuts.ts; Slack's and T3's pages pass or keep it themselves).
/// The window's own close button still hides it.
#[cfg(target_os = "macos")]
fn app_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    use tauri::menu::{AboutMetadata, Submenu};
    let info = app.package_info();
    let about = AboutMetadata { name: Some(info.name.clone()), version: Some(info.version.to_string()), ..Default::default() };
    Menu::with_items(
        app,
        &[
            &Submenu::with_items(
                app,
                info.name.clone(),
                true,
                &[
                    &PredefinedMenuItem::about(app, None, Some(about))?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::services(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::hide(app, None)?,
                    &PredefinedMenuItem::hide_others(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::quit(app, None)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    &PredefinedMenuItem::undo(app, None)?,
                    &PredefinedMenuItem::redo(app, None)?,
                    &PredefinedMenuItem::separator(app)?,
                    &PredefinedMenuItem::cut(app, None)?,
                    &PredefinedMenuItem::copy(app, None)?,
                    &PredefinedMenuItem::paste(app, None)?,
                    &PredefinedMenuItem::select_all(app, None)?,
                ],
            )?,
            &Submenu::with_items(app, "View", true, &[&PredefinedMenuItem::fullscreen(app, None)?])?,
            &Submenu::with_items(app, "Window", true, &[&PredefinedMenuItem::minimize(app, None)?, &PredefinedMenuItem::maximize(app, None)?])?,
        ],
    )
}

/// The tray menu. "Start/Stop recording" only appears when meeting recordings
/// are set up (or a recording is running).
fn tray_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let state = app.state::<meetings::MeetingsState>();
    let recording = state.is_recording();
    let open = MenuItem::with_id(app, "open", "Open Forgor", true, None::<&str>)?;
    let quick = MenuItem::with_id(app, "quick", "Quick menu…", true, None::<&str>)?;
    let record = MenuItem::with_id(app, "record", if recording { "Stop recording" } else { "Start recording" }, true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    if recording || state.is_available() {
        Menu::with_items(app, &[&open, &quick, &record, &sep, &quit])
    } else {
        Menu::with_items(app, &[&open, &quick, &sep, &quit])
    }
}

/// Update the tray to the recording state: menu, red icon and tooltip.
pub(crate) fn refresh_tray(app: &AppHandle) {
    let Some(tray) = app.tray_by_id("main-tray") else { return };
    let recording = app.state::<meetings::MeetingsState>().is_recording();
    if let Ok(menu) = tray_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
    if let Some(icon) = app.default_window_icon() {
        let _ = tray.set_icon(Some(if recording { meetings::recording_icon(icon) } else { icon.clone() }));
    }
    let _ = tray.set_tooltip(Some(if recording { "Forgor: recording" } else { "Forgor" }));
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(app_menu);
    let app = builder
        // A second launch focuses the running instance instead of opening another.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(slack_view::plugin())
        .plugin(gmail_view::plugin())
        .plugin(hubspot_view::plugin())
        // The main page loaded (again): windows it drew into before are left empty.
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && matches!(payload.event(), tauri::webview::PageLoadEvent::Started) {
                windows::close_all(webview.app_handle());
            }
        })
        .register_uri_scheme_protocol(snapshot::SCHEME, |_ctx, request| snapshot::serve(request))
        .manage(meetings::MeetingsState::default())
        .manage(models::Downloads::default())
        .manage(code_view::CodeState::default())
        .invoke_handler(tauri::generate_handler![
            favicon::favicon_fetch,
            snapshot::webview_snapshot,
            snapshot::webview_snapshot_forget,
            snapshot::webview_shown,
            plugin_model::model_complete,
            plugin_model::model_cancel,
            set_hotkey,
            presence::work_presence,
            windows::app_window_prepare,
            windows::app_window_close,
            windows::app_window_focus,
            windows::app_window_zoom,
            windows::app_window_pointer_outside,
            windows::app_window_watch_drag,
            access::vault_pick,
            access::vault_open,
            access::open_path,
            access::plugin_project_create,
            meetings::meetings_start,
            meetings::meetings_stop,
            meetings::meetings_state,
            meetings::meetings_levels,
            meetings::meetings_configure,
            meetings::meetings_input_devices,
            meetings::meetings_recordings,
            meetings::meetings_discard,
            meetings::meetings_process,
            meetings::meetings_summarize,
            models::models_list,
            models::models_download,
            models::models_cancel_download,
            models::models_delete,
            models::embed::search_embed,
            chat::chat_run,
            chat::chat_cancel,
            writing::writing_run,
            jira::jira_connect,
            jira::jira_disconnect,
            jira::jira_get,
            jira::jira_send,
            jira::jira_attachment,
            bitbucket::bitbucket_connect,
            bitbucket::bitbucket_disconnect,
            bitbucket::bitbucket_get,
            bitbucket::bitbucket_text,
            bitbucket::bitbucket_send,
            sound::play_sound,
            secrets::secret_get,
            secrets::secret_set,
            secrets::secret_delete,
            oauth::oauth_token,
            oauth::oauth_cancel,
            oauth::oauth_sign_out,
            writing::writing_cancel,
            storage::storage_usage,
            code_view::code_view_place,
            code_view::code_view_hide,
            code_view::code_view_reload,
            code_view::code_view_pair,
            code_view::code_view_theme,
            slack_view::slack_view_theme,
            code_view::code_status,
            code_view::code_start,
            code_view::code_version,
            code_view::code_update,
            code_view::code_agents,
            code_view::code_take_over,
            code_view::code_view_open_thread,
            code_view::code_view_thread,
            slack_view::slack_view_start,
            slack_view::slack_view_stop,
            slack_view::slack_view_place,
            slack_view::slack_view_hide,
            slack_view::slack_view_reload,
            slack_view::slack_view_click,
            gmail::gmail_connect,
            gmail::gmail_disconnect,
            gmail::gmail_profile,
            gmail::gmail_history,
            gmail::gmail_message,
            gmail::gmail_thread_labels,
            gmail_view::gmail_view_start,
            gmail_view::gmail_view_stop,
            gmail_view::gmail_view_place,
            gmail_view::gmail_view_hide,
            gmail_view::gmail_view_reload,
            gmail_view::gmail_view_open,
            gmail_view::gmail_view_probe,
            gmail_view::gmail_view_theme,
            exact::exact_status,
            exact::exact_run,
            exact::exact_cancel,
            hubspot::hubspot_roots,
            hubspot::hubspot_pick_root,
            hubspot::hubspot_remove_root,
            hubspot::hubspot_projects,
            hubspot::hubspot_run,
            hubspot::hubspot_sessions,
            hubspot::hubspot_output,
            hubspot::hubspot_write,
            hubspot::hubspot_resize,
            hubspot::hubspot_stop,
            hubspot::hubspot_forget,
            hubspot::hubspot_page_info,
            hubspot::hubspot_global_accounts,
            hubspot::hubspot_account_info,
            hubspot::hubspot_page_details,
            hubspot::hubspot_use_account,
            hubspot_view::hubspot_view_start,
            hubspot_view::hubspot_view_stop,
            hubspot_view::hubspot_view_place,
            hubspot_view::hubspot_view_hide,
            hubspot_view::hubspot_view_open,
            hubspot_view::hubspot_view_url,
            hubspot_view::hubspot_view_go,
            hubspot_view::hubspot_view_find,
            hubspot_view::hubspot_view_focus,
            hubspot_view::hubspot_view_devtools,
        ])
        .setup(|app| {
            windows::main_window(app)?;
            #[cfg(debug_assertions)]
            gmail_view::dev_scripts(app.handle());
            models::migrate_folders(app.handle());
            TrayIconBuilder::with_id("main-tray")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Forgor")
                .menu(&tray_menu(app.handle())?)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main(app),
                    "quick" => show_popup(app),
                    "record" => {
                        let recording = app.state::<meetings::MeetingsState>().is_recording();
                        let result = if recording { meetings::stop(app).map(|_| ()) } else { meetings::start(app).map(|_| ()) };
                        if let Err(e) = result {
                            // The main window shows it as an error toast.
                            show_main(app);
                            let _ = app.emit("wn://meetings-error", e);
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            windows::on_event(window, event);
            match event {
            // Closing the main window keeps the app running in the tray,
            // so the global shortcut keeps working. Quit from the tray menu.
            WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                api.prevent_close();
                let _ = window.hide();
            }
            // The popup disappears as soon as it loses focus.
            WindowEvent::Focused(false) if window.label() == "popup" => {
                let _ = window.hide();
            }
            _ => {}
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(|app, event| {
        // Quitting while recording: finish the audio files (processed on the next start).
        if let tauri::RunEvent::Exit = event {
            meetings::finish_for_quit(app);
            // A language model still loaded at exit makes llama.cpp's Metal code abort ("quit unexpectedly").
            models::llm::unload();
            models::embed::unload();
            // The T3 Code server Forgor started for the Code page (not T3's own app's).
            code_view::stop(app);
            exact::stop();
            // Dev servers and watches started from the Hubspot page.
            hubspot::stop_all();
        }
        // macOS: clicking the dock icon re-opens the hidden main window.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            show_main(app);
        }
    });
}
