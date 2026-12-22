//! Forgor's own macOS notifications: a banner while Forgor is the app in front (macOS hides
//! it unless the app says to show it) and clicks, neither of which tauri-plugin-notification
//! does. The same system API that plugin's library uses (NSUserNotification), directly:
//! that library can only report a click by keeping a thread and a timer per notification until
//! it's gone, and a notification can sit in Notification Center for days.
//!
//! What a click opens travels in the notification itself (`userInfo`, text only the page
//! reads), so a notification from before a restart still knows. A click brings Forgor to the
//! front, is queued, and the page is told (`notification://clicked`) and takes it
//! (`notification_clicks`).
//!
//! `notification_show` answers false where this can't be used (Windows, Linux, `tauri dev`:
//! macOS only shows a bundled app's); the caller then uses the plugin.

use std::sync::Mutex;

use tauri::{AppHandle, Webview};

use crate::access::only_main;

/// Clicks waiting for the page.
static CLICKED: Mutex<Vec<String>> = Mutex::new(Vec::new());

/// Shows a notification without a sound (Forgor plays its own). `in_front`: its banner also
/// shows while Forgor is the app in front. `click`: handed back when it's clicked.
/// A plain command, so it runs on the main thread, which the system API wants.
#[tauri::command]
pub fn notification_show(app: AppHandle, webview: Webview, title: String, body: String, in_front: bool, click: String) -> Result<bool, String> {
    only_main(&webview)?;
    Ok(show(&app, &title, &body, in_front, &click))
}

/// The clicked notifications' `click` texts, oldest first.
#[tauri::command]
pub fn notification_clicks(webview: Webview) -> Result<Vec<String>, String> {
    only_main(&webview)?;
    Ok(std::mem::take(&mut *CLICKED.lock().unwrap_or_else(|e| e.into_inner())))
}

/// A notification from Rust itself (any thread); a click only brings Forgor to the front.
/// Never the plugin directly on macOS: its library would take over the clicks.
pub fn send(app: &AppHandle, title: &'static str, body: &'static str) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if !show(&handle, title, body, false, "") {
            use tauri_plugin_notification::NotificationExt;
            let _ = handle.notification().builder().title(title).body(body).show();
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn show(_app: &AppHandle, _title: &str, _body: &str, _in_front: bool, _click: &str) -> bool {
    false
}

#[cfg(target_os = "macos")]
pub use mac::start;
#[cfg(target_os = "macos")]
use mac::show;

#[cfg(target_os = "macos")]
// Deprecated for UserNotifications; tauri-plugin-notification's library uses this API too.
#[allow(deprecated)]
mod mac {
    use std::cell::RefCell;

    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, NSObject, NSObjectProtocol, ProtocolObject};
    use objc2::{class, define_class, msg_send, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_foundation::{
        ns_string, NSDictionary, NSString, NSUserNotification, NSUserNotificationActivationType, NSUserNotificationCenter, NSUserNotificationCenterDelegate,
    };
    use tauri::{AppHandle, Emitter, Manager};

    thread_local! {
        /// The center doesn't keep its delegate.
        static DELEGATE: RefCell<Option<Retained<Delegate>>> = const { RefCell::new(None) };
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "ForgorNotificationDelegate"]
        #[ivars = AppHandle]
        struct Delegate;

        unsafe impl NSObjectProtocol for Delegate {}

        unsafe impl NSUserNotificationCenterDelegate for Delegate {
            #[unsafe(method(userNotificationCenter:shouldPresentNotification:))]
            fn should_present(&self, _center: &NSUserNotificationCenter, notification: &NSUserNotification) -> bool {
                info(notification, ns_string!("inFront")).is_some()
            }

            #[unsafe(method(userNotificationCenter:didActivateNotification:))]
            fn activated(&self, center: &NSUserNotificationCenter, notification: &NSUserNotification) {
                if notification.activationType() == NSUserNotificationActivationType::None {
                    return;
                }
                center.removeDeliveredNotification(notification);
                let app = self.ivars();
                // Hidden in the tray or behind other apps: macOS activates Forgor but doesn't bring a
                // hidden window back. With a window in use already, the page picks the window.
                if !app.windows().values().any(|w| w.is_focused().unwrap_or(false)) {
                    crate::show_main(app);
                }
                // Without it: a notification from an older Forgor, which only comes to the front.
                if let Some(click) = info(notification, ns_string!("click")).filter(|c| !c.is_empty()) {
                    super::CLICKED.lock().unwrap_or_else(|e| e.into_inner()).push(click);
                    let _ = app.emit_to("main", "notification://clicked", ());
                }
            }
        }
    );

    fn info(notification: &NSUserNotification, key: &NSString) -> Option<String> {
        let value = notification.userInfo()?.objectForKey(key)?;
        value.downcast_ref::<NSString>().map(|s| s.to_string())
    }

    /// The notification center; none for an app that isn't bundled. In `tauri dev` the plugin
    /// sends as Terminal instead.
    fn center() -> Option<Retained<NSUserNotificationCenter>> {
        if tauri::is_dev() {
            return None;
        }
        // SAFETY: a class method without arguments; it answers nil outside a bundle (the
        // generated binding says it never does).
        unsafe { msg_send![class!(NSUserNotificationCenter), defaultUserNotificationCenter] }
    }

    /// Listens for clicks. At startup, so a click on a notification from an earlier run counts too.
    pub fn start(app: &AppHandle) {
        let (Some(mtm), Some(center)) = (MainThreadMarker::new(), center()) else { return };
        DELEGATE.with(|d| {
            let mut d = d.borrow_mut();
            let delegate = d.get_or_insert_with(|| {
                let this = Delegate::alloc(mtm).set_ivars(app.clone());
                // SAFETY: NSObject's init.
                unsafe { msg_send![super(this), init] }
            });
            // Again each time: the plugin's library puts its own there when it's used.
            // SAFETY: kept alive in DELEGATE for as long as Forgor runs.
            unsafe { center.setDelegate(Some(ProtocolObject::from_ref(&**delegate))) };
        });
    }

    pub fn show(app: &AppHandle, title: &str, body: &str, in_front: bool, click: &str) -> bool {
        if MainThreadMarker::new().is_none() {
            return false;
        }
        let Some(center) = center() else { return false };
        start(app);
        let n = NSUserNotification::init(NSUserNotification::alloc());
        n.setTitle(Some(&NSString::from_str(title)));
        n.setInformativeText(Some(&NSString::from_str(body)));
        n.setHasActionButton(false);
        let click = NSString::from_str(click);
        let yes = NSString::from_str("yes");
        let mut keys: Vec<&NSString> = vec![ns_string!("click")];
        let mut values: Vec<&AnyObject> = vec![&click];
        if in_front {
            keys.push(ns_string!("inFront"));
            values.push(&yes);
        }
        let info = NSDictionary::<NSString, AnyObject>::from_slices(&keys, &values);
        // SAFETY: text only, as a property list wants.
        unsafe { n.setUserInfo(Some(&info)) };
        center.deliverNotification(&n);
        true
    }
}
