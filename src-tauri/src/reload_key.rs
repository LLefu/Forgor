//! ⌘R (Ctrl+R elsewhere) reloads a site's tab, like a browser. A child
//! webview has no menu item for it, so the key did nothing (HubSpot's tab
//! especially, where a preview often needs it). Used by the Slack, Gmail,
//! Calendar and HubSpot tabs; not T3 Code (its own ⌘R refreshes its preview)
//! or Meet (a reload would drop the call). Browser tabs have their own
//! (`browser_view.rs`). Left to the page when it takes the key itself.

/// Every frame: a frame (HubSpot's editor) asks the top page to reload.
pub const SCRIPT: &str = r#"
(() => {
  if (window.__forgorReloadKey) return;
  window.__forgorReloadKey = true;
  const top = window.top === window;
  const mac = /Mac/.test(navigator.platform);
  if (top) window.addEventListener("message", (e) => { if (e.data && e.data.forgorReload === true) location.reload(); });
  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.repeat) return;
    const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    if (!mod || e.altKey || e.code !== "KeyR") return;
    e.preventDefault();
    if (top) location.reload();
    else { try { window.top.postMessage({ forgorReload: true }, "*"); } catch (_) {} }
  });
})();
"#;
