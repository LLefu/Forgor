/**
 * The browser's favourites, kept pure: one flat list (its order is the order
 * shown) where each entry names its parent: the favourites bar ("bar"),
 * "Other favourites" ("other") or a folder's id. A folder is an entry without
 * a url. Saved in plugin storage `favourites`.
 */

export const BAR = "bar";
export const OTHER = "other";
export const ROOTS = [BAR, OTHER] as const;

export interface Favourite {
  id: string;
  parent: string;
  title: string;
  /** Missing: a folder. */
  url?: string;
}

/** A favourite or folder as another browser had it (an import). */
export interface ImportedNode {
  title: string;
  url?: string;
  children?: ImportedNode[];
}

export const isFolder = (f: Favourite) => f.url === undefined;

export const childrenOf = (list: Favourite[], parent: string) => list.filter((f) => f.parent === parent);

/** The folder and everything inside it (ids). */
export function descendants(list: Favourite[], id: string): Set<string> {
  const out = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of list) {
      if (out.has(f.id) || !out.has(f.parent)) continue;
      out.add(f.id);
      grew = true;
    }
  }
  return out;
}

/** The same page for the star: ignores a lone "/" at the end and the #part. */
export const samePage = (a: string, b: string) => {
  const norm = (u: string) => u.replace(/#.*$/, "").replace(/\/$/, "");
  return norm(a) === norm(b);
};

export const findByUrl = (list: Favourite[], url: string) => (url ? list.find((f) => f.url !== undefined && samePage(f.url, url)) : undefined);

/** `fav` put into its parent at `index` among the parent's children (default: the end). */
export function insert(list: Favourite[], fav: Favourite, index?: number): Favourite[] {
  const without = list.filter((f) => f.id !== fav.id);
  const siblings = childrenOf(without, fav.parent);
  if (index === undefined || index >= siblings.length) {
    const last = siblings[siblings.length - 1];
    if (!last) return [...without, fav];
    const at = without.indexOf(last) + 1;
    return [...without.slice(0, at), fav, ...without.slice(at)];
  }
  const at = without.indexOf(siblings[Math.max(0, index)]);
  return [...without.slice(0, at), fav, ...without.slice(at)];
}

export const update = (list: Favourite[], id: string, change: Partial<Omit<Favourite, "id">>) => list.map((f) => (f.id === id ? { ...f, ...change } : f));

/** A favourite, or a folder with everything in it. */
export function remove(list: Favourite[], id: string): Favourite[] {
  const gone = descendants(list, id);
  return list.filter((f) => !gone.has(f.id));
}

/** Moves an entry into `parent` at `index`; a folder never into itself or a folder inside it (unchanged then). */
export function move(list: Favourite[], id: string, parent: string, index?: number): Favourite[] {
  const fav = list.find((f) => f.id === id);
  if (!fav) return list;
  if (descendants(list, id).has(parent)) return list;
  return insert(list, { ...fav, parent }, index);
}

/** The pages directly in a folder (what "Open all in tabs" opens). */
export const linksIn = (list: Favourite[], folder: string) => childrenOf(list, folder).filter((f) => f.url !== undefined) as (Favourite & { url: string })[];

/** Where a folder is: "Favourites bar › Work › Clients". */
export function pathOf(list: Favourite[], id: string): string[] {
  const names: string[] = [];
  let at: string | undefined = id;
  for (let i = 0; at && i < 50; i++) {
    if (at === BAR) return ["Favourites bar", ...names];
    if (at === OTHER) return ["Other favourites", ...names];
    const f = list.find((x) => x.id === at);
    if (!f) break;
    names.unshift(f.title);
    at = f.parent;
  }
  return names;
}

/** Every folder with its path, for a folder picker (the roots first). */
export function folderChoices(list: Favourite[]): { id: string; label: string; depth: number }[] {
  const out: { id: string; label: string; depth: number }[] = [];
  const walk = (parent: string, depth: number) => {
    for (const f of childrenOf(list, parent)) {
      if (!isFolder(f)) continue;
      out.push({ id: f.id, label: f.title, depth });
      walk(f.id, depth + 1);
    }
  };
  out.push({ id: BAR, label: "Favourites bar", depth: 0 });
  walk(BAR, 1);
  out.push({ id: OTHER, label: "Other favourites", depth: 0 });
  walk(OTHER, 1);
  return out;
}

/**
 * Another browser's favourites added: its bar onto Forgor's bar when that's
 * still empty, else everything in a folder named after the browser under
 * Other favourites. Pages already in the favourites are skipped. Returns the
 * new list and how many pages were added.
 */
export function addImported(list: Favourite[], from: { bar: ImportedNode[]; other: ImportedNode[] }, browser: string, newId: () => string): { list: Favourite[]; added: number } {
  const known = new Set(list.flatMap((f) => (f.url ? [f.url.replace(/#.*$/, "").replace(/\/$/, "")] : [])));
  const out = [...list];
  let added = 0;
  const addAll = (nodes: ImportedNode[], parent: string, depth: number) => {
    for (const n of nodes) {
      if (n.url !== undefined) {
        if (!/^https?:\/\//i.test(n.url)) continue;
        const key = n.url.replace(/#.*$/, "").replace(/\/$/, "");
        if (known.has(key)) continue;
        known.add(key);
        out.push({ id: newId(), parent, title: n.title.trim() || n.url, url: n.url });
        added++;
      } else if (n.children && depth < 20) {
        const id = newId();
        const start = out.length;
        out.push({ id, parent, title: n.title.trim() || "Folder" });
        addAll(n.children, id, depth + 1);
        // A folder that brought nothing new isn't kept.
        if (out.length === start + 1) out.pop();
      }
    }
  };
  if (!childrenOf(list, BAR).length && from.bar.length) {
    addAll(from.bar, BAR, 0);
    if (from.other.length) addAll([{ title: browser, children: from.other }], OTHER, 0);
  } else {
    const nodes = [...(from.bar.length ? [{ title: "Favourites bar", children: from.bar }] : []), ...from.other];
    addAll([{ title: browser, children: nodes }], OTHER, 0);
  }
  return { list: out, added };
}

/** A saved list made sane: known shape, parents that exist (else Other favourites). */
export function readFavourites(raw: unknown): Favourite[] {
  if (!Array.isArray(raw)) return [];
  const list = raw.filter(
    (f): f is Favourite =>
      !!f && typeof f.id === "string" && typeof f.parent === "string" && typeof f.title === "string" && (f.url === undefined || (typeof f.url === "string" && /^https?:\/\//i.test(f.url))),
  );
  const ids = new Set(list.map((f) => f.id));
  return list.map((f) => (f.parent === BAR || f.parent === OTHER || (ids.has(f.parent) && f.parent !== f.id) ? f : { ...f, parent: OTHER }));
}
