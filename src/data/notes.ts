import { ctx, emitChange } from "./context";
import type { Folder, NoteMeta } from "./types";
import type { BitbucketRepoRef } from "@/lib/bitbucket";
import type { JiraBoardRef } from "@/lib/jira";
import { parseNote, stringifyNote } from "@/lib/frontmatter";
import { folderNotePath } from "@/lib/folderNote";
import { extractMentions, renameMentions, type MentionKind } from "@/lib/mentions";
import {
  ATTACHMENTS_DIR,
  TRASH_DIR,
  basename,
  dirname,
  isIgnoredPath,
  isIndexedPath,
  joinPath,
  relativePath,
  resolvePath,
  sanitizeName,
  stripMd,
  uniqueName,
} from "@/lib/paths";
import { newId, nowIso } from "@/lib/utils";

interface NoteRow {
  rid: number;
  id: string;
  path: string;
  title: string;
  folder_id: string | null;
  content: string;
  created_at: string;
  updated_at: string;
}

/** What `toMeta` reads: lists never need the note's text (it crossed the IPC and was dropped). */
const META_COLUMNS = "id, path, title, folder_id, created_at, updated_at";
const metaColumns = (table: string) => META_COLUMNS.split(", ").map((c) => `${table}.${c}`).join(", ");

type MetaRow = Pick<NoteRow, "id" | "path" | "title" | "folder_id" | "created_at" | "updated_at">;

const toMeta = (r: MetaRow): NoteMeta => ({
  id: r.id,
  path: r.path,
  title: r.title,
  folderId: r.folder_id,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

// ---------------------------------------------------------------- queries

export async function listFolders(): Promise<Folder[]> {
  const rows = await ctx().sql.select<Folder & { jira_board: string | null; bitbucket_repos: string | null }>(
    `SELECT id, path, color, jira_board, bitbucket_repos, icon FROM folders ORDER BY path COLLATE NOCASE`,
  );
  return rows.map(({ jira_board, bitbucket_repos, ...f }) => ({ ...f, jiraBoards: parseBoards(jira_board), bitbucketRepos: parseList<BitbucketRepoRef>(bitbucket_repos) }));
}

function parseList<T>(json: string | null): T[] {
  try {
    const v = json ? (JSON.parse(json) as unknown) : null;
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

/** `jira_board` holds a list of boards; 0.5.0 stored a single one (an object). */
function parseBoards(json: string | null): JiraBoardRef[] {
  try {
    const v = json ? (JSON.parse(json) as JiraBoardRef | JiraBoardRef[] | null) : null;
    return Array.isArray(v) ? v : v ? [v] : [];
  } catch {
    return [];
  }
}

/** Set or remove (null) a folder's icon (a PNG data URL, see lib/folderIcon.ts). */
export async function setFolderIcon(id: string, icon: string | null): Promise<void> {
  await ctx().sql.execute(`UPDATE folders SET icon = ? WHERE id = ?`, [icon, id]);
  emitChange("folders");
}

/** The Bitbucket repositories linked to a folder (empty unlinks all). */
export async function setFolderBitbucketRepos(id: string, repos: BitbucketRepoRef[]): Promise<void> {
  await ctx().sql.execute(`UPDATE folders SET bitbucket_repos = ? WHERE id = ?`, [repos.length ? JSON.stringify(repos) : null, id]);
  emitChange("folders");
}

/** The Jira boards linked to a folder (empty unlinks all). */
export async function setFolderJiraBoards(id: string, boards: JiraBoardRef[]): Promise<void> {
  await ctx().sql.execute(`UPDATE folders SET jira_board = ? WHERE id = ?`, [boards.length ? JSON.stringify(boards) : null, id]);
  emitChange("folders");
}

export async function setFolderColor(id: string, color: string | null): Promise<void> {
  await ctx().sql.execute(`UPDATE folders SET color = ? WHERE id = ?`, [color, id]);
  emitChange("folders", "todos");
}

export async function listNotes(): Promise<NoteMeta[]> {
  const rows = await ctx().sql.select<MetaRow>(`SELECT ${META_COLUMNS} FROM notes ORDER BY path COLLATE NOCASE`);
  return rows.map(toMeta);
}

export async function getNoteMeta(id: string): Promise<NoteMeta | null> {
  const rows = await ctx().sql.select<MetaRow>(`SELECT ${META_COLUMNS} FROM notes WHERE id = ?`, [id]);
  return rows[0] ? toMeta(rows[0]) : null;
}

export async function folderIdForPath(path: string): Promise<string | null> {
  if (!path) return null;
  const rows = await ctx().sql.select<{ id: string }>(`SELECT id FROM folders WHERE path = ?`, [path]);
  return rows[0]?.id ?? null;
}

export async function folderPathForId(id: string | null): Promise<string> {
  if (!id) return "";
  const rows = await ctx().sql.select<{ path: string }>(`SELECT path FROM folders WHERE id = ?`, [id]);
  return rows[0]?.path ?? "";
}

// ---------------------------------------------------------------- index helpers

async function ensureFolderRow(path: string): Promise<string | null> {
  // Hidden folders (.meetings) hold notes but are not folders in the app.
  if (!path || isIgnoredPath(path)) return null;
  const existing = await folderIdForPath(path);
  if (existing) return existing;
  // Make sure parents exist too.
  await ensureFolderRow(dirname(path));
  const id = newId();
  await ctx().sql.execute(`INSERT INTO folders (id, path) VALUES (?, ?)`, [id, path]);
  return id;
}

async function writeIndex(row: Omit<NoteRow, "rid">): Promise<void> {
  const { sql } = ctx();
  await sql.execute(
    `INSERT INTO notes (id, path, title, folder_id, content, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET path = excluded.path, title = excluded.title, folder_id = excluded.folder_id,
       content = excluded.content, updated_at = excluded.updated_at`,
    [row.id, row.path, row.title, row.folder_id, row.content, row.created_at, row.updated_at],
  );
  const [{ rid }] = await sql.select<{ rid: number }>(`SELECT rid FROM notes WHERE id = ?`, [row.id]);
  await sql.execute(`DELETE FROM notes_fts WHERE docid = ?`, [rid]);
  await sql.execute(`INSERT INTO notes_fts (docid, title, content) VALUES (?, ?, ?)`, [rid, row.title, row.content]);
  await sql.execute(`DELETE FROM note_links WHERE source_id = ?`, [row.id]);
  // "@" note links are stored by id ("id:<noteId>").
  const targets = [
    ...extractMentions(row.content)
      .filter((m) => m.kind === "note" || m.kind === "embed")
      .map((m) => `id:${m.id}`),
  ];
  for (const target of targets) {
    await sql.execute(`INSERT OR IGNORE INTO note_links (source_id, target) VALUES (?, ?)`, [row.id, target]);
  }
}

async function dropIndex(id: string): Promise<void> {
  const { sql } = ctx();
  const rows = await sql.select<{ rid: number }>(`SELECT rid FROM notes WHERE id = ?`, [id]);
  if (rows[0]) await sql.execute(`DELETE FROM notes_fts WHERE docid = ?`, [rows[0].rid]);
  await sql.execute(`DELETE FROM notes WHERE id = ?`, [id]);
  await sql.execute(`DELETE FROM note_links WHERE source_id = ?`, [id]);
}

// ---------------------------------------------------------------- sync

let syncing: Promise<void> | null = null;
let syncAgain = false;

/**
 * Bring the SQLite index in line with the files on disk. Safe to call often:
 * concurrent calls are coalesced. Files without a frontmatter `id` get one.
 */
export function syncVault(): Promise<void> {
  if (syncing) {
    syncAgain = true;
    return syncing;
  }
  syncing = (async () => {
    try {
      do {
        syncAgain = false;
        await doSync();
      } while (syncAgain);
    } finally {
      syncing = null;
    }
  })();
  return syncing;
}

async function doSync(): Promise<void> {
  const { sql, vault } = ctx();
  const entries = (await vault.list()).filter((e) => (e.isDir ? !isIgnoredPath(e.path) : isIndexedPath(e.path)));
  let changed = false;

  // Folders
  const diskDirs = new Set(entries.filter((e) => e.isDir).map((e) => e.path));
  const dbFolders = await listFolders();
  for (const f of dbFolders) {
    if (!diskDirs.has(f.path)) {
      await sql.execute(`DELETE FROM folders WHERE id = ?`, [f.id]);
      await sql.execute(`UPDATE todos SET folder_id = NULL WHERE folder_id = ?`, [f.id]);
      changed = true;
    }
  }
  const known = new Set(dbFolders.map((f) => f.path));
  for (const d of [...diskDirs].sort()) {
    if (!known.has(d)) {
      await ensureFolderRow(d);
      changed = true;
    }
  }

  // Notes
  const dbNotes = await sql.select<NoteRow>(`SELECT * FROM notes`);
  const byId = new Map(dbNotes.map((n) => [n.id, n]));
  const seen = new Set<string>();
  const mdFiles = entries.filter((e) => !e.isDir && e.path.toLowerCase().endsWith(".md"));

  for (const file of mdFiles) {
    let text: string;
    try {
      text = await vault.readText(file.path);
    } catch {
      continue; // file vanished mid-sync
    }
    const parsed = parseNote(text);
    let id = typeof parsed.data.id === "string" ? parsed.data.id : null;

    // Missing or duplicate id (e.g. a copied file): assign a fresh one and write it back.
    if (!id || seen.has(id)) {
      id = newId();
      const data = { id, created: typeof parsed.data.created === "string" ? parsed.data.created : nowIso(), ...withoutId(parsed.data) };
      await vault.writeText(file.path, stringifyNote(data, parsed.body));
    }
    seen.add(id);

    const existing = byId.get(id);
    const title = stripMd(basename(file.path));
    const folderId = await ensureFolderRow(dirname(file.path));
    if (existing && existing.path === file.path && existing.content === parsed.body && existing.folder_id === folderId) continue;

    await writeIndex({
      id,
      path: file.path,
      title,
      folder_id: folderId,
      content: parsed.body,
      created_at: existing?.created_at ?? (typeof parsed.data.created === "string" ? parsed.data.created : nowIso()),
      updated_at: existing && existing.content === parsed.body ? existing.updated_at : nowIso(),
    });
    changed = true;
  }

  for (const n of dbNotes) {
    if (!seen.has(n.id)) {
      await dropIndex(n.id);
      changed = true;
    }
  }

  if (changed) emitChange("notes", "folders", "todos");
}

function withoutId(data: Record<string, unknown>) {
  const { id: _id, created: _created, ...rest } = data;
  return rest;
}

// ---------------------------------------------------------------- note CRUD

export interface OpenedNote {
  meta: NoteMeta;
  data: Record<string, unknown>;
  body: string;
}

export async function readNote(id: string): Promise<OpenedNote | null> {
  const meta = await getNoteMeta(id);
  if (!meta) return null;
  let text: string;
  try {
    text = await ctx().vault.readText(meta.path);
  } catch {
    return null; // moved/deleted on disk and the index hasn't caught up yet
  }
  const { data, body } = parseNote(text);
  return { meta, data, body };
}

export async function createNote(folderPath: string, title = "Untitled", body = ""): Promise<NoteMeta> {
  const { vault } = ctx();
  const path = await uniqueName(folderPath, sanitizeName(title), ".md", (p) => vault.exists(p));
  const id = newId();
  const created = nowIso();
  await vault.writeText(path, stringifyNote({ id, created }, body));
  await writeIndex({
    id,
    path,
    title: stripMd(basename(path)),
    folder_id: await ensureFolderRow(folderPath),
    content: body,
    created_at: created,
    updated_at: created,
  });
  emitChange("notes", "folders");
  return (await getNoteMeta(id))!;
}

/**
 * Persist a note body. Frontmatter is preserved. Returns the updated meta.
 * Callers that need inline-todo syncing should use `saveNote` in inlineSync.ts.
 */
export function writeNoteBody(id: string, body: string): Promise<NoteMeta | null> {
  return oneWriteAtATime(id, () => writeBody(id, body));
}

/**
 * Read-modify-write of one note's file, queued per note: writeNoteBody and
 * writeNoteData both read the file first, so running them at the same time
 * would let one undo the other.
 */
const noteWrites = new Map<string, Promise<unknown>>();
function oneWriteAtATime<T>(id: string, write: () => Promise<T>): Promise<T> {
  const run = (noteWrites.get(id) ?? Promise.resolve()).then(write, write);
  const done = run.catch(() => {});
  noteWrites.set(id, done);
  void done.then(() => {
    if (noteWrites.get(id) === done) noteWrites.delete(id);
  });
  return run;
}

/** Frontmatter keys the app manages: writeNoteData refuses them. */
const PROTECTED_KEYS = ["id", "created"];

/**
 * Change a note's frontmatter without touching its body (for plugins: `cover:`,
 * `icon:`…). Works like JSON Merge Patch: keys in `patch` are set, `null`
 * removes one, other keys stay. Returns the frontmatter as written.
 */
export function writeNoteData(id: string, patch: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) throw new Error("writeNoteData: the patch must be an object");
  const refused = Object.keys(patch).filter((k) => PROTECTED_KEYS.includes(k));
  if (refused.length) throw new Error(`writeNoteData: Forgor manages ${refused.map((k) => `“${k}”`).join(" and ")}; it can't be changed`);
  return oneWriteAtATime(id, async () => {
    const meta = await getNoteMeta(id);
    if (!meta) throw new Error("Note not found");
    const { vault } = ctx();
    const { data, body } = parseNote(await vault.readText(meta.path));
    const next: Record<string, unknown> = { ...data };
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === undefined) delete next[key];
      else next[key] = value;
    }
    next.id = id;
    await vault.writeText(meta.path, stringifyNote(next, body));
    emitChange("notes");
    return next;
  });
}

async function writeBody(id: string, body: string): Promise<NoteMeta | null> {
  const { vault, sql } = ctx();
  const rows = await sql.select<NoteRow>(`SELECT * FROM notes WHERE id = ?`, [id]);
  const row = rows[0];
  if (!row) return null;
  let data: Record<string, unknown> = { id, created: row.created_at };
  try {
    data = { ...parseNote(await vault.readText(row.path)).data, id };
  } catch {
    // file missing: recreate with minimal frontmatter
  }
  await vault.writeText(row.path, stringifyNote(data, body));
  await writeIndex({ ...row, content: body, updated_at: nowIso() });
  emitChange("notes");
  return getNoteMeta(id);
}

export async function renameNote(id: string, newTitle: string): Promise<NoteMeta | null> {
  const meta = await getNoteMeta(id);
  if (!meta) return null;
  const { vault } = ctx();
  const name = sanitizeName(newTitle);
  if (name === meta.title) return meta;
  const dir = dirname(meta.path);
  const target =
    name.toLowerCase() === meta.title.toLowerCase()
      ? joinPath(dir, name + ".md") // case-only rename
      : await uniqueName(dir, name, ".md", (p) => vault.exists(p));
  await vault.rename(meta.path, target);
  await updateNotePath(id, target);
  // Keep "@" links to this note in sync: they show the new title.
  const title = stripMd(basename(target));
  await rewriteNotes(`forgor://`, (md) => renameMentions(md, ["note", "embed"], id, title), id);
  emitChange("notes");
  return getNoteMeta(id);
}

/** Update the text of "@" links to a renamed todo or folder in every note. */
export async function renameMentionsEverywhere(kinds: MentionKind[], id: string, title: string): Promise<void> {
  await rewriteNotes(`/${id})`, (md) => renameMentions(md, kinds, id, title));
}

/** Apply `transform` to every note whose content contains `needle` (null = leave unchanged). */
async function rewriteNotes(needle: string, transform: (md: string) => string | null, skipId?: string) {
  const rows = await ctx().sql.select<{ id: string }>(`SELECT id FROM notes WHERE instr(content, ?) > 0`, [needle]);
  for (const { id } of rows) {
    if (id === skipId) continue;
    const note = await readNote(id);
    const next = note && transform(note.body);
    if (next !== null && next !== undefined) await writeNoteBody(id, next);
  }
}

export async function moveNote(id: string, folderPath: string): Promise<NoteMeta | null> {
  const meta = await getNoteMeta(id);
  if (!meta || dirname(meta.path) === folderPath) return meta;
  const { vault } = ctx();
  const target = await uniqueName(folderPath, meta.title, ".md", (p) => vault.exists(p));
  await vault.rename(meta.path, target);
  await updateNotePath(id, target);
  await relocateAttachments(id, dirname(meta.path), folderPath);
  emitChange("notes", "folders");
  return getNoteMeta(id);
}

const LINK_RE = /(!?\[[^\]]*\]\()([^)\s]+)(\))/g;

/**
 * After a note moves to another folder, move the attachments it references
 * (files in the old folder's _attachments) along and rewrite the links.
 */
async function relocateAttachments(noteId: string, fromDir: string, toDir: string) {
  const { vault } = ctx();
  const opened = await readNote(noteId);
  if (!opened) return;
  const replacements = new Map<string, string>();
  for (const m of opened.body.matchAll(LINK_RE)) {
    const url = m[2];
    if (/^[a-z]+:/i.test(url) || replacements.has(url)) continue;
    const oldPath = resolvePath(fromDir, url);
    if (!oldPath.split("/").includes(ATTACHMENTS_DIR) || !(await vault.exists(oldPath))) continue;
    const name = basename(oldPath);
    const dot = name.lastIndexOf(".");
    const newPath = await uniqueName(joinPath(toDir, ATTACHMENTS_DIR), dot > 0 ? name.slice(0, dot) : name, dot > 0 ? name.slice(dot) : "", (p) =>
      vault.exists(p),
    );
    await vault.rename(oldPath, newPath);
    replacements.set(url, encodeURI(relativePath(toDir, newPath)));
  }
  if (!replacements.size) return;
  const body = opened.body.replace(LINK_RE, (all, pre: string, url: string, post: string) =>
    replacements.has(url) ? pre + replacements.get(url) + post : all,
  );
  await writeNoteBody(noteId, body);
}

async function updateNotePath(id: string, path: string) {
  const { sql } = ctx();
  const folderId = await ensureFolderRow(dirname(path));
  await sql.execute(`UPDATE notes SET path = ?, title = ?, folder_id = ? WHERE id = ?`, [path, stripMd(basename(path)), folderId, id]);
  const [{ rid, content }] = await sql.select<{ rid: number; content: string }>(`SELECT rid, content FROM notes WHERE id = ?`, [id]);
  await sql.execute(`DELETE FROM notes_fts WHERE docid = ?`, [rid]);
  await sql.execute(`INSERT INTO notes_fts (docid, title, content) VALUES (?, ?, ?)`, [rid, stripMd(basename(path)), content]);
}

// ---------------------------------------------------------------- folder CRUD

export async function createFolder(parentPath: string, name = "New folder"): Promise<Folder> {
  const { vault } = ctx();
  const path = await uniqueName(parentPath, sanitizeName(name), "", (p) => vault.exists(p));
  await vault.mkdir(path);
  const id = (await ensureFolderRow(path))!;
  emitChange("folders");
  return { id, path };
}

/** Rename or move a folder. `newPath` is the full new vault-relative path. */
export async function relocateFolder(id: string, newPath: string): Promise<Folder | null> {
  const { vault, sql } = ctx();
  const oldPath = await folderPathForId(id);
  if (!oldPath || oldPath === newPath) return oldPath ? { id, path: oldPath } : null;
  if (newPath === oldPath || newPath.startsWith(oldPath + "/")) throw new Error("Cannot move a folder into itself");
  const caseOnly = newPath.toLowerCase() === oldPath.toLowerCase();
  const target = caseOnly ? newPath : await uniqueName(dirname(newPath), basename(newPath), "", (p) => vault.exists(p));
  await vault.rename(oldPath, target);

  // Re-point folder rows and note rows under the old prefix; ids stay stable.
  const folders = await listFolders();
  for (const f of folders) {
    if (f.path === oldPath || f.path.startsWith(oldPath + "/")) {
      await sql.execute(`UPDATE folders SET path = ? WHERE id = ?`, [target + f.path.slice(oldPath.length), f.id]);
    }
  }
  await ensureFolderRow(dirname(target));
  const notes = await sql.select<{ id: string; path: string }>(`SELECT id, path FROM notes WHERE path LIKE ? ESCAPE '\\'`, [
    likePrefix(oldPath) + "/%",
  ]);
  for (const n of notes) await sql.execute(`UPDATE notes SET path = ? WHERE id = ?`, [target + n.path.slice(oldPath.length), n.id]);
  if (basename(target) !== basename(oldPath)) await renameMentionsEverywhere(["folder"], id, basename(target));
  // The folder's note (Acme/Acme.md) goes along with a new name, while folder notes are in use.
  if (folderNotesInUse() && basename(target) !== basename(oldPath)) {
    const [note] = await sql.select<{ id: string }>(`SELECT id FROM notes WHERE path = ?`, [joinPath(target, `${basename(oldPath)}.md`)]);
    if (note && !(await vault.exists(folderNotePath(target)!))) await renameNote(note.id, basename(target));
  }
  emitChange("folders", "notes");
  return { id, path: target };
}

let folderNotesInUse: () => boolean = () => false;
/** Whether a plugin uses folder notes now (lib/folderNote.ts); the plugin registry tells. */
export function setFolderNotesLookup(fn: () => boolean) {
  folderNotesInUse = fn;
}

/** The folder's own note (Acme/Acme.md), if there is one. */
export async function getFolderNote(folderId: string): Promise<NoteMeta | null> {
  const path = folderNotePath(await folderPathForId(folderId));
  if (!path) return null;
  const [row] = await ctx().sql.select<{ id: string }>(`SELECT id FROM notes WHERE path = ?`, [path]);
  return row ? getNoteMeta(row.id) : null;
}

/** The folder's own note, made (empty) when it isn't there yet. Calls at the same time share one. */
export function ensureFolderNote(folderId: string): Promise<NoteMeta> {
  const busy = ensuring.get(folderId);
  if (busy) return busy;
  const run = (async () => {
    const existing = await getFolderNote(folderId);
    if (existing) return existing;
    const folderPath = await folderPathForId(folderId);
    if (!folderPath) throw new Error("A folder note needs a folder (not the top level)");
    return createNote(folderPath, basename(folderPath));
  })().finally(() => ensuring.delete(folderId));
  ensuring.set(folderId, run);
  return run;
}
const ensuring = new Map<string, Promise<NoteMeta>>();

function likePrefix(s: string) {
  return s.replace(/[\\%_]/g, (c) => "\\" + c);
}

// ---------------------------------------------------------------- trash

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, "-");
}

export async function trashNote(id: string): Promise<void> {
  const meta = await getNoteMeta(id);
  if (!meta) return;
  const { vault, sql } = ctx();
  const trashPath = joinPath(TRASH_DIR, `${stamp()}-${id}`, basename(meta.path));
  await vault.rename(meta.path, trashPath);
  await sql.execute(`INSERT INTO trash (id, kind, title, original_path, trash_path, deleted_at) VALUES (?, 'note', ?, ?, ?, ?)`, [
    newId(),
    meta.title,
    meta.path,
    trashPath,
    nowIso(),
  ]);
  await dropIndex(id);
  emitChange("notes", "trash", "todos");
}

export async function trashFolder(id: string): Promise<void> {
  const path = await folderPathForId(id);
  if (!path) return;
  const { vault, sql } = ctx();
  const trashPath = joinPath(TRASH_DIR, `${stamp()}-${id}`, basename(path));
  await vault.rename(path, trashPath);
  await sql.execute(`INSERT INTO trash (id, kind, title, original_path, trash_path, deleted_at) VALUES (?, 'folder', ?, ?, ?, ?)`, [
    newId(),
    basename(path),
    path,
    trashPath,
    nowIso(),
  ]);
  await syncVault();
  emitChange("folders", "notes", "trash", "todos");
}

// ---------------------------------------------------------------- attachments

/** Save a pasted/dropped file next to the note and return a relative markdown link target. */
export async function saveAttachment(noteId: string, fileName: string, data: Uint8Array): Promise<{ rel: string; path: string }> {
  const meta = await getNoteMeta(noteId);
  if (!meta) throw new Error("Note not found");
  const { vault } = ctx();
  const dir = dirname(meta.path);
  const dot = fileName.lastIndexOf(".");
  const base = sanitizeName(dot > 0 ? fileName.slice(0, dot) : fileName);
  const ext = dot > 0 ? fileName.slice(dot).toLowerCase() : "";
  const path = await uniqueName(joinPath(dir, ATTACHMENTS_DIR), base, ext, (p) => vault.exists(p));
  await vault.writeBinary(path, data);
  emitChange("files");
  return { rel: encodeURI(relativePath(dir, path)), path };
}

/** Image types a note may show as a picture from its own folder (no SVG: it can carry script). */
const SHOWN_IMAGES = ["png", "jpg", "jpeg", "gif", "webp", "avif"];

/**
 * An address the page can show an image at, for a link relative to a note
 * (`_attachments/cover.jpg`, a markdown image's target, `cover:` in the front
 * matter). Null for anything else: web addresses, absolute paths, paths that
 * leave the notes folder or go into a dot-folder, files that aren't one of
 * these images, and files that don't exist.
 */
export async function attachmentUrl(noteId: string, rel: string): Promise<string | null> {
  if (typeof rel !== "string" || !rel.trim()) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(rel) || rel.startsWith("/") || rel.includes("\\") || rel.includes("\0")) return null;
  const meta = await getNoteMeta(noteId);
  if (!meta) return null;
  let decoded: string;
  try {
    decoded = decodeURI(rel.trim());
  } catch {
    return null;
  }
  const out = dirname(meta.path) ? dirname(meta.path).split("/") : [];
  for (const seg of decoded.split("/")) {
    if (seg === "..") {
      if (!out.length) return null; // above the notes folder
      out.pop();
    } else if (seg.startsWith(".")) {
      if (seg !== ".") return null; // .trash, .git…
    } else if (seg) out.push(seg);
  }
  const path = out.join("/");
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (!path || !SHOWN_IMAGES.includes(ext)) return null;
  const { vault } = ctx();
  if (!(await vault.exists(path))) return null;
  return vault.fileUrl(path) || null;
}

/** Files in a folder's _attachments folder (vault paths), sorted by name. */
export async function listAttachments(folderPath: string): Promise<string[]> {
  const dir = joinPath(folderPath, ATTACHMENTS_DIR);
  return (await ctx().vault.list())
    .filter((e) => !e.isDir && dirname(e.path) === dir)
    .map((e) => e.path)
    .sort((a, b) => basename(a).localeCompare(basename(b), undefined, { numeric: true }));
}

/** Notes that link to an attachment (by its file name). */
export async function notesUsingFile(path: string): Promise<NoteMeta[]> {
  const name = basename(path);
  const rows = await ctx().sql.select<MetaRow>(`SELECT ${META_COLUMNS} FROM notes WHERE instr(content, ?) > 0 OR instr(content, ?) > 0`, [name, encodeURI(name)]);
  return rows.map(toMeta);
}

/** Move an attachment to the trash (restorable from Trash). */
export async function trashFile(path: string): Promise<void> {
  const { vault, sql } = ctx();
  const trashPath = joinPath(TRASH_DIR, `${stamp()}-${newId()}`, basename(path));
  await vault.rename(path, trashPath);
  await sql.execute(`INSERT INTO trash (id, kind, title, original_path, trash_path, deleted_at) VALUES (?, 'file', ?, ?, ?, ?)`, [
    newId(),
    basename(path),
    path,
    trashPath,
    nowIso(),
  ]);
  emitChange("files", "trash");
}

// ---------------------------------------------------------------- backlinks

export async function backlinks(noteId: string): Promise<NoteMeta[]> {
  const rows = await ctx().sql.select<MetaRow>(
    `SELECT DISTINCT ${metaColumns("n")} FROM note_links l JOIN notes n ON n.id = l.source_id
     WHERE n.id != ? AND l.target = ?
     ORDER BY n.title COLLATE NOCASE`,
    [noteId, `id:${noteId}`],
  );
  return rows.map(toMeta);
}
