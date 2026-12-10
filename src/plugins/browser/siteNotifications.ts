/**
 * Site notifications (pure parts): which sites may notify, and what a site's
 * notification looks like in Forgor.
 */

export type NotifyChoice = "allow" | "block";

/** The sites with a notification choice, from the per-site permissions (what Rust is sent). */
export function notifyChoicesOf(permissions: Record<string, { notifications?: NotifyChoice } | undefined>): Record<string, NotifyChoice> {
  const out: Record<string, NotifyChoice> = {};
  for (const [site, p] of Object.entries(permissions)) {
    if (p?.notifications === "allow" || p?.notifications === "block") out[site] = p.notifications;
  }
  return out;
}

/** Sites with a choice, allowed ones first, then by name (the settings' list). */
export function notifySites(permissions: Record<string, { notifications?: NotifyChoice } | undefined>): { site: string; choice: NotifyChoice }[] {
  return Object.entries(notifyChoicesOf(permissions))
    .map(([site, choice]) => ({ site, choice }))
    .sort((a, b) => (a.choice === b.choice ? a.site.localeCompare(b.site) : a.choice === "allow" ? -1 : 1));
}

/**
 * A site's notification as Forgor shows it: the site's own title, and its site
 * named first in the text (a page can't pass for Forgor or for another site).
 */
export function siteNotification(site: string, title: string, body: string): { title: string; body: string } {
  const name = site.replace(/^www\./, "");
  const text = body.trim();
  return { title: title.trim() || name, body: text ? `${name} · ${text}` : name };
}
