import { useEffect, useRef } from "react";
import { Terminal as XTerm, type ITheme } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { isDarkTheme, readThemeColors, watchTheme } from "@/app/themeColors";
import { termOutput, termResize, termWrite } from "@/platform/hubspot";
import { attachOutput, decodeBase64, termSize } from "./state";

/** xterm's colors from Forgor's theme (ANSI colors stay xterm's, a little softer in light mode). */
function themeNow(): ITheme {
  const c = readThemeColors(["background", "foreground", "muted", "primary", "muted-foreground"]);
  const dark = isDarkTheme();
  return {
    background: c.background,
    foreground: c.foreground,
    cursor: c.primary,
    cursorAccent: c.background,
    selectionBackground: c["muted-foreground"] ? `${c["muted-foreground"]}55` : undefined,
    ...(dark
      ? {}
      : { black: "#1f2328", red: "#cf222e", green: "#116329", yellow: "#9a6700", blue: "#0969da", magenta: "#8250df", cyan: "#1b7c83", white: "#6e7781", brightBlack: "#57606a", brightWhite: "#8c959f" }),
  };
}

/**
 * One script's terminal: what it printed so far, then live output; keys go to
 * the script (answers to its questions, Ctrl+C). It's a real pty
 * (src-tauri/src/hubspot.rs), so colors, progress bars and prompts work.
 */
export function Terminal({ id, focus }: { id: number; focus?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const term = new XTerm({
      fontFamily: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
      fontSize: 12,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 10_000,
      convertEol: false,
      allowProposedApi: false,
      theme: themeNow(),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(el);
    let disposed = false;
    // Output that arrives while the history loads is kept and written after it.
    const early: Uint8Array[] = [];
    let ready = false;
    const detach = attachOutput(id, (bytes) => (ready ? term.write(bytes) : early.push(bytes)));
    void termOutput(id)
      .then((data) => {
        if (disposed) return;
        term.write(decodeBase64(data));
        early.forEach((b) => term.write(b));
        ready = true;
      })
      .catch(() => (ready = true));
    const input = term.onData((data) => void termWrite(id, data).catch(() => {}));
    const resize = () => {
      if (disposed || !el.offsetWidth || !el.offsetHeight) return;
      try {
        fit.fit();
      } catch {
        return;
      }
      termSize.cols = term.cols;
      termSize.rows = term.rows;
      void termResize(id, term.cols, term.rows).catch(() => {});
    };
    const observer = new ResizeObserver(() => requestAnimationFrame(resize));
    observer.observe(el);
    resize();
    if (focus) term.focus();
    const stopTheme = watchTheme(() => (term.options.theme = themeNow()));
    return () => {
      disposed = true;
      detach();
      input.dispose();
      observer.disconnect();
      stopTheme();
      term.dispose();
    };
  }, [id, focus]);
  return <div ref={host} className="h-full min-h-0 w-full overflow-hidden bg-background px-2 pt-1" data-testid="hubspot-terminal" data-session={id} />;
}
