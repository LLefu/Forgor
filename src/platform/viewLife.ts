/**
 * Start/stop of a plugin's child webview (Slack, Gmail, Calendar, HubSpot).
 *
 * Tauri runs async commands on their own threads, so a quick stop + start (a
 * remount, React's StrictMode running every start twice) could land as start +
 * stop and leave the view closed while its plugin is on; and each needless
 * close + make cost a whole page load (Slack, Gmail…) and, before
 * `windows::close_webview`, a WebKit process that never went away. So calls run
 * one after another in the order they were made, and a stop waits `STOP_GRACE`:
 * a start within that time cancels it and the view just keeps running.
 */
export const STOP_GRACE = 1500;

export function viewLife(start: () => Promise<unknown>, stop: () => Promise<unknown>) {
  let chain: Promise<unknown> = Promise.resolve();
  let pending: { timer: ReturnType<typeof setTimeout>; done: () => void } | null = null;
  const run = (f: () => Promise<unknown>) => {
    const next = chain.catch(() => {}).then(f);
    chain = next;
    return next;
  };
  const cancelStop = () => {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.done();
    pending = null;
  };
  return {
    start: async () => {
      cancelStop();
      await run(start);
    },
    stop: () =>
      new Promise<void>((resolve, reject) => {
        cancelStop();
        pending = {
          done: resolve,
          timer: setTimeout(() => {
            pending = null;
            run(stop).then(() => resolve(), reject);
          }, STOP_GRACE),
        };
      }),
  };
}
