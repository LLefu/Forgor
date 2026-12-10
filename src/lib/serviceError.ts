/**
 * Readable errors from the web services Forgor talks to through Rust (Jira,
 * Bitbucket, HubSpot's `hs api`, Gmail, Google Calendar). Rust answers a status
 * it has no wording for as "<Service> answered <status>: <body>", and a request
 * that never got there as "Couldn't reach <Service>: <detail>"; the body can be
 * a whole HTML error page (Jira's "Oops - an error has occurred"). The page
 * shows a short sentence per status instead, plus the service's own message
 * when it gave a short one in JSON; the raw body only goes to the console.
 */

export type Service = "Jira" | "Bitbucket" | "HubSpot" | "Gmail" | "Google Calendar" | "Google";

/** Longest service message shown as is. */
const MAX_MESSAGE = 300;

const looksLikeHtml = (text: string) => /<\s*(!doctype|html|head|body|title|div|p|h1|br)\b/i.test(text);

/** The service's own short message from a JSON body (Jira's `errorMessages`/`errors`, Bitbucket's/Google's `error.message`, HubSpot's `message`). */
export function serviceMessage(body: string): string | null {
  const text = body.trim();
  if (!text) return null;
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    // Plain text (Google's "why" after "Gmail answered 403: …", hs's stderr line) is fine when short and not a page.
    return looksLikeHtml(text) || text.length > MAX_MESSAGE || text.includes("\n") ? null : text;
  }
  if (!json || typeof json !== "object") return null;
  const v = json as Record<string, unknown>;
  const parts: string[] = [];
  const add = (x: unknown) => {
    if (typeof x === "string" && x.trim()) parts.push(x.trim());
  };
  if (Array.isArray(v.errorMessages)) v.errorMessages.forEach(add);
  if (v.errors && typeof v.errors === "object" && !Array.isArray(v.errors)) Object.values(v.errors).forEach(add);
  const error = v.error;
  if (error && typeof error === "object") {
    const e = error as Record<string, unknown>;
    add(e.message);
    if (typeof e.detail === "string" && e.detail !== e.message) add(e.detail);
  } else add(error);
  if (!parts.length) add(v.message);
  if (!parts.length) add(v.error_description);
  const message = [...new Set(parts)].join(" ");
  return message && message.length <= MAX_MESSAGE && !looksLikeHtml(message) ? message : null;
}

const withMessage = (sentence: string, message: string | null) => (message ? `${sentence} ${message.replace(/\s+/g, " ")}${/[.!?]$/.test(message) ? "" : "."}` : sentence);

/** A short sentence for an HTTP status from `service` (with its own message when it gave a short one). */
export function readableError(service: Service, status: number, body = ""): string {
  const message = serviceMessage(body);
  if (status === 400) return withMessage(`${service} refused this (400).`, message);
  if (status === 401) return `${service} didn't accept your sign-in (401). Connect again in the plugin's settings.`;
  if (status === 403) return withMessage(`${service} refused this: your account has no access to it, or the sign-in is missing a permission (403).`, message);
  if (status === 404) return `Not found in ${service} (404): deleted, or you have no access.`;
  if (status === 408) return `${service} didn't answer in time (408). Try again in a moment.`;
  if (status === 409) return withMessage(`${service} couldn't do this right now (409).`, message);
  if (status === 429) return `${service} is limiting requests right now (429). Try again in a minute.`;
  if (status >= 500 && status <= 599) return `${service} is having server trouble (${status}). Try again in a moment.`;
  return withMessage(`${service} answered with an error (${status}).`, message);
}

const ANSWERED = /^(.+?) answered (\d{3})(?::\s*([\s\S]*))?$/;
const UNREACHABLE = /^Couldn't reach ([^:]+?):\s*([\s\S]*)$/;

/**
 * An error as Rust (or anything else) threw it, made readable: "<X> answered 503: <html>" and
 * "Couldn't reach <X>: <detail>" become short sentences (the detail goes to the console); any
 * other error comes back as its text, unchanged (they're already written for people, and some
 * carry prefixes the pages read: `signed-out:`, `needs-calendar:`…). `service` names who it was
 * when the text says someone else (Calendar's requests go through Gmail's code in Rust). `log`
 * false: nothing to the console (for a component that reads an error kept in state on every render).
 */
export function readableServiceError(error: unknown, service?: Service, { log = true } = {}): string {
  const warn = (...args: unknown[]) => log && console.warn(...args);
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : String(error);
  const answered = ANSWERED.exec(text);
  if (answered) {
    const status = Number(answered[2]);
    const body = answered[3] ?? "";
    if (body && !serviceMessage(body)) warn(`${service ?? answered[1]} answered ${status}:`, body);
    return readableError(service ?? (answered[1] as Service), status, body);
  }
  const unreachable = UNREACHABLE.exec(text);
  if (unreachable) {
    warn(`Couldn't reach ${service ?? unreachable[1]}:`, unreachable[2]);
    return `Couldn't reach ${service ?? unreachable[1]}. Check your internet connection and try again.`;
  }
  if (looksLikeHtml(text)) {
    warn(`${service ?? "A service"} answered with a page:`, text);
    return `${service ?? "The service"} answered with an error page. Try again in a moment.`;
  }
  return text;
}

/** Runs `call` and rethrows its error made readable (as a string, like Tauri's own errors); other errors as they were. */
export async function withReadableErrors<T>(call: () => Promise<T>, service?: Service): Promise<T> {
  try {
    return await call();
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    const readable = readableServiceError(e, service);
    throw readable === text ? e : readable;
  }
}
