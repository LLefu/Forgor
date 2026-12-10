//! The fill popup's channel into browser tabs (macOS): `browser_fill_page.js` runs in every frame
//! in a content world of its own ("ForgorFill", like an extension's content script), and talks to
//! Rust through a script message handler with replies that exists only in that world, so the
//! page's own scripts can't call it. Each message is answered by `passwords::answer` off the main
//! thread, for the frame WebKit says sent it (its security origin, never the page's word).
//! Browser pages still get no Tauri command.
//!
//! Passkeys: `browser_passkey_page.js` (the page's own world, top frame, before the page's
//! scripts) stands in for `navigator.credentials.get` and hands the request to the fill script by
//! a DOM event; the person picks a passkey in the fill popup and Rust signs (passwords.rs).

#[cfg(target_os = "macos")]
pub use mac::attach;

#[cfg(target_os = "macos")]
mod mac {
    use block2::{Block, RcBlock};
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, NSObject};
    use objc2::{class, define_class, msg_send, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_foundation::NSString;

    const WORLD: &str = "ForgorFill";
    const CHANNEL: &str = "forgorFill";
    const MARKER: &str = "window.__forgorFill";
    const SCRIPT: &str = include_str!("browser_fill_page.js");
    const PASSKEY_SCRIPT: &str = include_str!("browser_passkey_page.js");
    /// Passkey requests carry the site's challenge (Google's run to kilobytes).
    const MAX_MESSAGE: usize = 64_000;

    type Reply = RcBlock<dyn Fn(*mut AnyObject, *mut NSString)>;
    /// A WebKit reply handler carried to a worker thread and back: only ever called (and
    /// dropped) on the main thread.
    struct OnMain(Reply);
    // SAFETY: see above; the worker only moves it.
    unsafe impl Send for OnMain {}

    impl OnMain {
        fn answer(&self, text: &NSString) {
            // The reply's value reaches the page's promise as a string.
            self.0.call((text as *const NSString as *mut AnyObject, std::ptr::null_mut()));
        }
    }

    fn send(reply: OnMain, answer: String) {
        let Some(app) = crate::browser_page::app() else { return };
        let _ = app.run_on_main_thread(move || {
            reply.answer(&NSString::from_str(&answer));
        });
    }

    fn received(tab: &str, message: &AnyObject, reply: &Block<dyn Fn(*mut AnyObject, *mut NSString)>) {
        let reply = OnMain(reply.copy());
        // SAFETY: WKScriptMessage's public body / frameInfo, WKFrameInfo's securityOrigin,
        // NSString's length and description.
        let found = unsafe {
            let body: Option<Retained<AnyObject>> = msg_send![message, body];
            let frame: Option<Retained<AnyObject>> = msg_send![message, frameInfo];
            match (body, frame) {
                (Some(body), Some(frame)) => {
                    let is_text: bool = msg_send![&*body, isKindOfClass: class!(NSString)];
                    let length: usize = if is_text { msg_send![&*body, length] } else { usize::MAX };
                    let origin: Option<Retained<AnyObject>> = msg_send![&*frame, securityOrigin];
                    let main: bool = msg_send![&*frame, isMainFrame];
                    match origin {
                        Some(origin) if length <= MAX_MESSAGE => {
                            let text: Retained<NSString> = msg_send![&*body, description];
                            let scheme: Option<Retained<NSString>> = msg_send![&*origin, protocol];
                            let host: Option<Retained<NSString>> = msg_send![&*origin, host];
                            let port: isize = msg_send![&*origin, port];
                            let low = |s: Option<Retained<NSString>>| s.map(|s| s.to_string().to_ascii_lowercase()).unwrap_or_default();
                            Some((text.to_string(), crate::passwords::Frame { scheme: low(scheme), host: low(host), port: port.max(0) as u16, main }))
                        }
                        _ => None,
                    }
                }
                _ => None,
            }
        };
        let Some((text, frame)) = found else {
            send(reply, "{}".into());
            return;
        };
        let tab = tab.to_string();
        std::thread::spawn(move || {
            let answer = crate::passwords::answer(&tab, &text, &frame);
            send(reply, answer);
        });
    }

    pub struct Ivars {
        tab: String,
    }

    define_class!(
        /// Hears the fill script (WKScriptMessageHandlerWithReply).
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[name = "ForgorFillMessages"]
        #[ivars = Ivars]
        pub struct Messages;

        impl Messages {
            #[unsafe(method(userContentController:didReceiveScriptMessage:replyHandler:))]
            fn received(&self, _controller: &AnyObject, message: &AnyObject, reply: &Block<dyn Fn(*mut AnyObject, *mut NSString)>) {
                received(&self.ivars().tab, message, reply);
            }
        }
    );

    impl Messages {
        fn new(mtm: MainThreadMarker, tab: &str) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(Ivars { tab: tab.to_string() });
            // SAFETY: NSObject's init.
            unsafe { msg_send![super(this), init] }
        }
    }

    /// Puts the fill script and its channel into a browser tab's webview (main thread).
    pub fn attach(web: &AnyObject, tab: &str) {
        let Some(mtm) = MainThreadMarker::new() else { return };
        // SAFETY: WKWebView's configuration / userContentController, WKContentWorld's
        // worldWithName:, WKUserContentController's public message handler and user script
        // methods with a content world (macOS 11+), WKUserScript's initializer with a world
        // (0 = at document start: a page may ask for a passkey before it has loaded). A handler name added twice raises, so it's removed first; the
        // script goes in once per controller.
        unsafe {
            let config: Option<Retained<AnyObject>> = msg_send![web, configuration];
            let Some(config) = config else { return };
            let controller: Option<Retained<AnyObject>> = msg_send![&*config, userContentController];
            let Some(controller) = controller else { return };
            let world: Retained<AnyObject> = msg_send![class!(WKContentWorld), worldWithName: &*NSString::from_str(WORLD)];
            let name = NSString::from_str(CHANNEL);
            let can: bool = msg_send![&*controller, respondsToSelector: objc2::sel!(addScriptMessageHandlerWithReply:contentWorld:name:)];
            if !can {
                return;
            }
            let () = msg_send![&*controller, removeScriptMessageHandlerForName: &*name, contentWorld: &*world];
            let handler = Messages::new(mtm, tab);
            let () = msg_send![&*controller, addScriptMessageHandlerWithReply: &*handler, contentWorld: &*world, name: &*name];

            let marker = NSString::from_str(MARKER);
            let scripts: Retained<objc2_foundation::NSArray<AnyObject>> = msg_send![&*controller, userScripts];
            let has = scripts.iter().any(|s| {
                let text: Option<Retained<NSString>> = msg_send![&*s, source];
                text.is_some_and(|t| {
                    let has: bool = msg_send![&*t, containsString: &*marker];
                    has
                })
            });
            if !has {
                let source = NSString::from_str(SCRIPT);
                let script: objc2::rc::Allocated<AnyObject> = msg_send![class!(WKUserScript), alloc];
                let script: Retained<AnyObject> = msg_send![script, initWithSource: &*source, injectionTime: 0isize, forMainFrameOnly: false, inContentWorld: &*world];
                let () = msg_send![&*controller, addUserScript: &*script];
                // The page's own world (0 = at document start, before the page's scripts; top frame only).
                let source = NSString::from_str(PASSKEY_SCRIPT);
                let script: objc2::rc::Allocated<AnyObject> = msg_send![class!(WKUserScript), alloc];
                let script: Retained<AnyObject> = msg_send![script, initWithSource: &*source, injectionTime: 0isize, forMainFrameOnly: true];
                let () = msg_send![&*controller, addUserScript: &*script];
            }
        }
    }
}
