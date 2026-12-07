/**
 * "Sync now" for the Overview's refresh button: built-in plugins whose data comes from their own polling (Gmail's
 * mailbox check, Slack's saved list) register it here, so a click doesn't wait for their next timer. Only built-in
 * plugins use it (not public API); a failing one only warns.
 */
const syncs = new Map<string, () => Promise<unknown>>();

export function onRefresh(id: string, sync: () => Promise<unknown>): () => void {
  syncs.set(id, sync);
  return () => {
    if (syncs.get(id) === sync) syncs.delete(id);
  };
}

/** Runs every registered sync (together) and waits for them. */
export async function refreshAll(): Promise<void> {
  await Promise.all(
    [...syncs].map(([id, sync]) =>
      sync().catch((e) => {
        console.warn(`Refreshing ${id} failed`, e);
      }),
    ),
  );
}
