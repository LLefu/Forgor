/**
 * The sidebar's pages in the user's order (`settings.sidebarOrder`). Keys the
 * saved order doesn't know (a plugin switched on later) keep their default
 * place: right after the item that comes before them by default.
 */
export function orderKeys(defaults: string[], saved: string[]): string[] {
  const out = saved.filter((k, i) => defaults.includes(k) && saved.indexOf(k) === i);
  defaults.forEach((key, i) => {
    if (out.includes(key)) return;
    const before = defaults.slice(0, i).reverse().find((k) => out.includes(k));
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, key);
  });
  return out;
}

/** `order` with `key` moved in front of `before` (null: to the end). */
export function moveKey(order: string[], key: string, before: string | null): string[] {
  if (key === before) return order;
  const rest = order.filter((k) => k !== key);
  const at = before === null ? rest.length : rest.indexOf(before);
  if (at < 0) return order;
  return [...rest.slice(0, at), key, ...rest.slice(at)];
}
