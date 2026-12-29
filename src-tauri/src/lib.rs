mod access;
mod code_view;
mod disclaim;
mod app_links;
mod default_browser;
mod downloads;
mod exact;
mod favicon;
#[cfg(test)]
mod chat_eval;
mod bitbucket;
mod chat;
mod jira;
mod language;
mod links;
mod meetings;
mod middle_click;
mod adblock;
mod browser_import;
mod browser_page;
mod reload_key;
mod models;
mod notify;
mod oauth;
mod outside;
mod page_dialogs;
mod plugin_model;
mod presence;
mod secrets;
mod slack_view;
mod snapshot;
mod holes;
mod dev_input;
mod gmail;
mod gmail_view;
#[cfg(target_os = "macos")]
mod geolocation;
mod gcal;
mod browser_view;
mod calendar_view;
mod proton_view;
mod keeper_view;
mod passwords;
mod browser_fill;
mod hubspot;
mod hubspot_view;
mod inspector;
mod sound;
mod writing;
mod storage;
mod swipe;
mod windows;

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, Wry, WindowEvent,
};

/// Bring the main window to the front (restoring it if hidden or minimised).
/// `get_window`, never `get_webview_window`: that finds nothing once a child
/// webview (Slack, T3, a browser tab…) lives in the window.
pub(crate) fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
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
    let record = MenuItem::with_id(app, "record", if recording { "Stop recording" } else { "Start recording" }, true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    if recording || state.is_available() {
        Menu::with_items(app, &[&open, &record, &sep, &quit])
    } else {
        Menu::with_items(app, &[&open, &sep, &quit])
    }
}

/// The app icon cut to its visible square for the tray: an app icon keeps a margin around its
/// rounded square (macOS's icon grid, about 10% a side), which made the menu bar icon small (Dec 2026).
pub(crate) fn tray_icon(base: &tauri::image::Image<'_>) -> tauri::image::Image<'static> {
    let (w, h) = (base.width() as usize, base.height() as usize);
    let rgba = base.rgba();
    let opaque = |x: usize, y: usize| rgba[(y * w + x) * 4 + 3] > 20;
    let (mut left, mut top, mut right, mut bottom) = (w, h, 0, 0);
    for y in 0..h {
        for x in 0..w {
            if opaque(x, y) {
                left = left.min(x);
                right = right.max(x + 1);
                top = top.min(y);
                bottom = bottom.max(y + 1);
            }
        }
    }
    if left >= right || top >= bottom {
        return tauri::image::Image::new_owned(rgba.to_vec(), w as u32, h as u32);
    }
    // A square around the visible part, so the icon isn't stretched.
    let side = (right - left).max(bottom - top);
    let (x0, y0) = ((left + right).saturating_sub(side) / 2, (top + bottom).saturating_sub(side) / 2);
    let mut out = vec![0u8; side * side * 4];
    for y in 0..side {
        for x in 0..side {
            let (sx, sy) = (x0 + x, y0 + y);
            if sx < w && sy < h {
                let (from, to) = ((sy * w + sx) * 4, (y * side + x) * 4);
                out[to..to + 4].copy_from_slice(&rgba[from..from + 4]);
            }
        }
    }
    tauri::image::Image::new_owned(out, side as u32, side as u32)
}

/// Update the tray to the recording state: menu, red icon and tooltip.
pub(crate) fn refresh_tray(app: &AppHandle) {
    let Some(tray) = app.tray_by_id("main-tray") else { return };
    let recording = app.state::<meetings::MeetingsState>().is_recording();
    if let Ok(menu) = tray_menu(app) {
        let _ = tray.set_menu(Some(menu));
    }
    if let Some(icon) = app.default_window_icon().map(tray_icon) {
        let _ = tray.set_icon(Some(if recording { meetings::recording_icon(&icon) } else { icon }));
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
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            show_main(app);
            // Windows/Linux: a link opened with Forgor starts a second instance with it as an argument.
            default_browser::receive(app, args.into_iter().skip(1));
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(slack_view::plugin())
        .plugin(gmail_view::plugin())
        .plugin(calendar_view::plugin())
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
            snapshot::webview_has_focus,
            snapshot::webview_focus_back,
            holes::webview_holes,
            holes::webview_focus_page,
            dev_input::dev_window_shot,
            dev_input::dev_input,
            dev_input::dev_keep_drawing,
            plugin_model::model_complete,
            plugin_model::model_cancel,
            presence::work_presence,
            windows::app_window_prepare,
            windows::app_window_close,
            windows::app_window_focus,
            windows::app_window_drag,
            windows::app_window_toggle_zoom,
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
            bitbucket::bitbucket_pipeline_rerun,
            sound::play_sound,
            notify::notification_show,
            notify::notification_clicks,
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
            code_view::code_view_memory,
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
            slack_view::slack_view_link,
            slack_view::slack_view_saved,
            slack_view::slack_view_saved_mark,
            slack_view::slack_view_react,
            gmail::gmail_connect,
            gmail::gmail_disconnect,
            gmail::gmail_profile,
            gmail::gmail_history,
            gmail::gmail_message,
            gmail::gmail_thread_labels,
            gmail::gmail_labels,
            gmail::gmail_labelled,
            gmail::gmail_unread,
            gmail::gmail_thread,
            gmail::google_scopes,
            gcal::gcal_events,
            calendar_view::calendar_view_start,
            calendar_view::calendar_view_stop,
            calendar_view::calendar_view_place,
            calendar_view::calendar_view_hide,
            calendar_view::calendar_view_reload,
            calendar_view::calendar_view_theme,
            calendar_view::calendar_view_open,
            calendar_view::meet_view_open,
            calendar_view::meet_view_place,
            calendar_view::meet_view_hide,
            calendar_view::meet_view_close,
            gmail::gmail_thread_label,
            gmail_view::gmail_view_start,
            gmail_view::gmail_view_stop,
            gmail_view::gmail_view_place,
            gmail_view::gmail_view_hide,
            gmail_view::gmail_view_reload,
            gmail_view::gmail_view_open,
            gmail_view::gmail_view_link,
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
            hubspot::hubspot_local_up,
            downloads::download_reveal,
            downloads::download_open,
            downloads::download_file_url,
            downloads::downloads_list,
            downloads::downloads_forget,
            links::open_links_window,
            app_links::app_link_answer,
            app_links::app_link_pending,
            default_browser::default_browser_status,
            default_browser::default_browser_set,
            default_browser::default_browser_take,
            default_browser::default_browser_open_elsewhere,
            hubspot::hubspot_output,
            hubspot::hubspot_write,
            hubspot::hubspot_resize,
            hubspot::hubspot_stop,
            hubspot::hubspot_forget,
            hubspot::hubspot_page_info,
            hubspot::hubspot_global_accounts,
            hubspot::hubspot_account_info,
            hubspot::hubspot_page_details,
            hubspot::hubspot_hubdb_tables,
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
            hubspot_view::hubspot_scrollbar_width,
            browser_view::browser_view_place,
            browser_view::browser_view_hide,
            browser_view::browser_view_close,
            browser_view::browser_view_close_others,
            browser_view::browser_view_open,
            browser_view::browser_view_go,
            browser_view::browser_view_focus,
            browser_view::browser_view_zoom,
            browser_view::browser_view_mute,
            browser_view::browser_popup_choices,
            browser_view::browser_view_find,
            browser_view::browser_view_devtools,
            browser_view::browser_view_answer,
            browser_view::browser_view_asks,
            browser_view::browser_view_try_close,
            browser_view::browser_view_trust,
            browser_view::browser_view_history,
            browser_view::browser_view_go_to,
            browser_view::browser_data_own,
            browser_view::browser_data_clear,
            browser_view::browser_data_clear_site,
            browser_view::browser_notify_permissions,
            proton_view::proton_view_place,
            proton_view::proton_view_hide,
            proton_view::proton_view_search,
            passwords::passwords_proton_set,
            passwords::passwords_proton_status,
            passwords::passwords_proton_sign_in,
            passwords::passwords_proton_sign_out,
            passwords::passwords_proton_refresh,
            proton_view::proton_view_reload,
            proton_view::proton_view_close,
            keeper_view::keeper_view_place,
            keeper_view::keeper_view_search,
            keeper_view::keeper_view_hide,
            keeper_view::keeper_view_reload,
            keeper_view::keeper_view_close,
            keeper_view::keeper_view_forget,
            adblock::browser_adblock_set,
            adblock::browser_adblock_update,
            adblock::browser_adblock_status,
            browser_import::browser_import_sources,
            browser_import::browser_import,
            browser_import::browser_import_open_access,
        ])
        .setup(|app| {
            windows::main_window(app)?;
            // Dev builds keep secrets in a file, not the keychain (secrets.rs).
            #[cfg(debug_assertions)]
            if let Ok(dir) = app.path().app_data_dir() {
                secrets::use_dev_file(dir);
            }
            #[cfg(debug_assertions)]
            gmail_view::dev_scripts(app.handle());
            #[cfg(target_os = "macos")]
            notify::start(app.handle());
            models::migrate_folders(app.handle());
            TrayIconBuilder::with_id("main-tray")
                .icon(tray_icon(app.default_window_icon().unwrap()))
                .tooltip("Forgor")
                .menu(&tray_menu(app.handle())?)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main(app),
                    "record" => {
                        // Off the main thread: opening the audio devices can take seconds.
                        let app = app.clone();
                        std::thread::spawn(move || {
                            let recording = app.state::<meetings::MeetingsState>().is_recording();
                            let result = if recording { meetings::stop(&app).map(|_| ()) } else { meetings::start(&app).map(|_| ()) };
                            if let Err(e) = result {
                                // The main window shows it as an error toast.
                                show_main(&app);
                                let _ = app.emit("wn://meetings-error", e);
                            }
                        });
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
            // so background checks and notifications keep running. Quit from the tray menu.
            WindowEvent::CloseRequested { api, .. } if window.label() == "main" => {
                api.prevent_close();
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
            // Running requests hold their own clone: stop them first and wait for them (briefly).
            chat::cancel_all();
            writing::cancel_all();
            plugin_model::cancel_all();
            let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
            models::llm::unload_at_exit(deadline);
            models::embed::unload_at_exit(deadline);
            // The T3 Code server Forgor started for the Code page (not T3's own app's).
            code_view::stop(app);
            exact::stop();
            // Dev servers and watches started from the Hubspot page.
            hubspot::stop_all();
        }
        // macOS: links from other apps while Forgor is the default browser.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Opened { urls } = &event {
            default_browser::receive(app, urls.iter().map(|u| u.to_string()));
        }
        // macOS: clicking the dock icon re-opens the hidden main window.
        #[cfg(target_os = "macos")]
        if let tauri::RunEvent::Reopen { .. } = event {
            show_main(app);
        }
    });
}
