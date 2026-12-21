import type { SqlDriver } from "@/platform/types";

/**
 * Ordered list of migrations. Each entry runs once; progress is tracked in
 * the `meta` table. Append new migrations; never edit old ones.
 *
 * Full-text search uses FTS4 (available in both the desktop SQLite and sql.js).
 */
export const MIGRATIONS: string[][] = [
  [
    `CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
    `CREATE TABLE folders (id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE)`,
    `CREATE TABLE notes (
      rid INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      path TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      folder_id TEXT,
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )`,
    `CREATE VIRTUAL TABLE notes_fts USING fts4(title, content, tokenize=unicode61)`,
    `CREATE TABLE note_links (source_id TEXT NOT NULL, target TEXT NOT NULL, PRIMARY KEY (source_id, target))`,
    `CREATE TABLE todos (
      rid INTEGER PRIMARY KEY AUTOINCREMENT,
      id TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      priority INTEGER NOT NULL DEFAULT 4,
      due_date TEXT,
      due_time TEXT,
      start_date TEXT,
      estimate_min INTEGER,
      rrule TEXT,
      recur_from_completion INTEGER NOT NULL DEFAULT 0,
      parent_id TEXT,
      folder_id TEXT,
      sort_order REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT,
      archived_at TEXT,
      deleted_at TEXT,
      source_note_id TEXT
    )`,
    `CREATE INDEX todos_parent ON todos(parent_id)`,
    `CREATE INDEX todos_folder ON todos(folder_id)`,
    `CREATE INDEX todos_due ON todos(due_date)`,
    `CREATE VIRTUAL TABLE todos_fts USING fts4(title, description, tokenize=unicode61)`,
    `CREATE TABLE checklist_items (
      id TEXT PRIMARY KEY,
      todo_id TEXT NOT NULL,
      text TEXT NOT NULL,
      done INTEGER NOT NULL DEFAULT 0,
      sort_order REAL NOT NULL DEFAULT 0
    )`,
    `CREATE INDEX checklist_todo ON checklist_items(todo_id)`,
    `CREATE TABLE todo_note_links (todo_id TEXT NOT NULL, note_id TEXT NOT NULL, PRIMARY KEY (todo_id, note_id))`,
    `CREATE INDEX links_note ON todo_note_links(note_id)`,
    `CREATE TABLE note_versions (id TEXT PRIMARY KEY, note_id TEXT NOT NULL, content TEXT NOT NULL, created_at TEXT NOT NULL)`,
    `CREATE INDEX versions_note ON note_versions(note_id, created_at)`,
    `CREATE TABLE trash (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      original_path TEXT,
      trash_path TEXT,
      payload TEXT,
      deleted_at TEXT NOT NULL
    )`,
  ],
  // v2: checklists merged into subtasks (existing items become subtasks of their todo)
  [
    `INSERT INTO todos (id, title, description, status, priority, parent_id, folder_id, sort_order, created_at, updated_at, completed_at)
     SELECT c.id, c.text, '', CASE WHEN c.done THEN 'done' ELSE 'todo' END, 4, c.todo_id, t.folder_id,
            (SELECT COALESCE(MAX(sort_order), 0) FROM todos) + c.sort_order, t.created_at, t.updated_at,
            CASE WHEN c.done THEN t.updated_at END
     FROM checklist_items c JOIN todos t ON t.id = c.todo_id`,
    `INSERT INTO todos_fts (docid, title, description)
     SELECT rid, title, description FROM todos WHERE id IN (SELECT id FROM checklist_items)`,
    `DROP TABLE checklist_items`,
  ],
  // v3: folder colors (null = inherit from the parent folder / none)
  [`ALTER TABLE folders ADD COLUMN color TEXT`],
  // v4: meeting recordings (the note holds the text; this tracks processing)
  [
    `CREATE TABLE IF NOT EXISTS meetings (
      id TEXT PRIMARY KEY,
      note_id TEXT,
      started_at TEXT NOT NULL,
      duration_sec INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      error TEXT
    )`,
  ],
  // v5: the transcript as data (to rebuild the note when speakers get names) and those names
  [`ALTER TABLE meetings ADD COLUMN result TEXT`, `ALTER TABLE meetings ADD COLUMN speakers TEXT`],
  // v6: voice fingerprints of named speakers, one per meeting (a person's voice is their average)
  [
    `CREATE TABLE IF NOT EXISTS voice_samples (
      meeting_id TEXT NOT NULL,
      speaker_id INTEGER NOT NULL,
      name TEXT NOT NULL,
      print TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (meeting_id, speaker_id)
    )`,
  ],
  // v7: the Jira boards linked to a folder (JSON: a list of lib/jira.ts JiraBoardRef; 0.5.0 stored one object)
  [`ALTER TABLE folders ADD COLUMN jira_board TEXT`],
  // v8: an uploaded folder icon (small PNG as a data URL; lib/folderIcon.ts)
  [`ALTER TABLE folders ADD COLUMN icon TEXT`],
  // v9: the Bitbucket repositories linked to a folder (JSON: a list of lib/bitbucket.ts BitbucketRepoRef)
  [`ALTER TABLE folders ADD COLUMN bitbucket_repos TEXT`],
  // v10: no more Archive (1.2): completed todos go to the Trash after N days. Archived ones move there now (one item per
  // todo with its subtasks, dated when they were archived); archived_at stays unused. `restored_at`: restoring one from
  // the Trash gives it another N days (trashCompleted).
  [
    `ALTER TABLE todos ADD COLUMN restored_at TEXT`,
    `INSERT INTO trash (id, kind, title, payload, deleted_at)
      SELECT lower(hex(randomblob(16))), 'todo', t.title,
        '["' || t.id || '"' || COALESCE((SELECT ',' || group_concat('"' || s.id || '"', ',') FROM todos s WHERE s.parent_id = t.id AND s.deleted_at IS NULL), '') || ']',
        t.archived_at
      FROM todos t WHERE t.archived_at IS NOT NULL AND t.deleted_at IS NULL AND t.parent_id IS NULL`,
    `UPDATE todos SET deleted_at = (SELECT p.archived_at FROM todos p WHERE p.id = todos.parent_id)
      WHERE deleted_at IS NULL AND parent_id IN (SELECT id FROM todos WHERE archived_at IS NOT NULL AND deleted_at IS NULL AND parent_id IS NULL)`,
    `UPDATE todos SET deleted_at = archived_at WHERE archived_at IS NOT NULL AND deleted_at IS NULL AND parent_id IS NULL`,
    `UPDATE todos SET archived_at = NULL WHERE archived_at IS NOT NULL`,
  ],
  // v11: the AI chat's search index: a vector per note section / todo / plugin item (plugins/chat/indexer.ts).
  // `hash` is of the text it was made from, so only changed text is embedded again.
  [`CREATE TABLE IF NOT EXISTS chat_index (key TEXT PRIMARY KEY, hash TEXT NOT NULL, vec TEXT NOT NULL)`],
  // v12: the work log (2.0, app/workLog.ts): what the user worked on and when (the open tab while they were at the
  // computer, attended = 1) and work that ran by itself (agents, scripts: attended = 0), from Forgor and plugins.
  [
    `CREATE TABLE IF NOT EXISTS work_log (
      id TEXT PRIMARY KEY,
      source TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      ref TEXT,
      folder_id TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT NOT NULL,
      attended INTEGER NOT NULL DEFAULT 1,
      detail TEXT
    )`,
    `CREATE INDEX IF NOT EXISTS work_log_start ON work_log(started_at)`,
  ],
  // v13 (2.1.0): where a todo came from when a plugin made it (Slack, Gmail…): the plugin, its own id for the thing
  // (one todo per thing: a new star reopens the same one), a link and a label for the tag.
  [
    `ALTER TABLE todos ADD COLUMN source_plugin TEXT`,
    `ALTER TABLE todos ADD COLUMN source_id TEXT`,
    `ALTER TABLE todos ADD COLUMN source_url TEXT`,
    `ALTER TABLE todos ADD COLUMN source_label TEXT`,
    `CREATE INDEX IF NOT EXISTS todos_source ON todos(source_plugin, source_id)`,
  ],
  // v14: the Browser plugin's history (data/browserHistory.ts): one row per visit, `at` in ms; `source` is null for
  // Forgor's own visits, else the browser it was imported from ("chrome", "safari", "zen"), so importing twice adds nothing.
  [
    `CREATE TABLE IF NOT EXISTS browser_visits (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      url TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      at INTEGER NOT NULL,
      source TEXT,
      UNIQUE (url, at)
    )`,
    `CREATE INDEX IF NOT EXISTS browser_visits_at ON browser_visits(at)`,
  ],
  // v15: the Crinkle game's save (written by the game, now in the crinkle repo): one row per crinkle you own, with only what is its own
  // (what its species is comes from the game's API). `place` = team (slot 0–5, in order) or box (box n, slot 0–29).
  [
    `CREATE TABLE IF NOT EXISTS game_creatures (
      id TEXT PRIMARY KEY,
      species_id INTEGER NOT NULL,
      pokemon_id INTEGER NOT NULL,
      nickname TEXT,
      level INTEGER NOT NULL,
      xp INTEGER NOT NULL,
      nature TEXT NOT NULL,
      ability TEXT NOT NULL,
      gender TEXT,
      shiny INTEGER NOT NULL DEFAULT 0,
      ivs TEXT NOT NULL,
      evs TEXT NOT NULL,
      moves TEXT NOT NULL,
      hp INTEGER NOT NULL,
      caught_at TEXT NOT NULL,
      origin TEXT NOT NULL,
      place TEXT NOT NULL,
      box INTEGER,
      slot INTEGER NOT NULL
    )`,
  ],
  // v16: a crinkle's lasting status after a battle (burn, sleep…), null = none.
  [`ALTER TABLE game_creatures ADD COLUMN status TEXT`],
  // v17: a crinkle's size (0–255, the games' scale: 0 = the smallest, 255 = the biggest). Old ones get one now, two dice like new ones.
  [
    `ALTER TABLE game_creatures ADD COLUMN size INTEGER`,
    `UPDATE game_creatures SET size = abs(random() % 128) + abs(random() % 129) WHERE size IS NULL`,
  ],
  // v18: friendship (null until the plugin fills in the species' starting value), the ball (PokeAPI's item name) and the form (null = the default one).
  [
    `ALTER TABLE game_creatures ADD COLUMN friendship INTEGER`,
    `ALTER TABLE game_creatures ADD COLUMN ball TEXT`,
    `ALTER TABLE game_creatures ADD COLUMN form_id INTEGER`,
    `UPDATE game_creatures SET ball = 'poke-ball' WHERE ball IS NULL`,
  ],
  // v19: whether a crinkle is in its hidden ability's slot (0/1).
  [`ALTER TABLE game_creatures ADD COLUMN hidden_ability INTEGER NOT NULL DEFAULT 0`],
  // v20: a crinkle's original trainer (the plugin's trainer: id, name, six-digit number), null until claimed.
  [`ALTER TABLE game_creatures ADD COLUMN ot_id TEXT`, `ALTER TABLE game_creatures ADD COLUMN ot_name TEXT`, `ALTER TABLE game_creatures ADD COLUMN ot_number INTEGER`],
  // v21: the item a crinkle holds (an item name as PokeAPI has them, "charcoal"), null = none.
  [`ALTER TABLE game_creatures ADD COLUMN held_item TEXT`],
  // v22: eggs (minutes of running time in the team left to hatch, of a total; null = hatched). The daycare is a place ('daycare', slot 0/1).
  [`ALTER TABLE game_creatures ADD COLUMN egg_left REAL`, `ALTER TABLE game_creatures ADD COLUMN egg_total REAL`],
  // v23: every move a crinkle has known (JSON list of names): moves are replaced, never forgotten. Null = from before (the game works it out).
  [`ALTER TABLE game_creatures ADD COLUMN known_moves TEXT`],
  // v24: a crinkle's running counts for evolutions (JSON: steps, damage, recoil, moves used, species beaten). Null = nothing yet.
  [`ALTER TABLE game_creatures ADD COLUMN tally TEXT`],
  // v25: the newest Crinkle game version downloaded (plugins/creatures/game.ts): the signed package as JSON. The game's own
  // tables are its own business from here on (its bundle migrates them, keyed plugin:creatures:schema_version in settings).
  [`CREATE TABLE IF NOT EXISTS game_cache (id INTEGER PRIMARY KEY CHECK (id = 1), version TEXT NOT NULL, package TEXT NOT NULL)`],
];

export async function migrate(sql: SqlDriver): Promise<void> {
  await sql.execute(`CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
  const rows = await sql.select<{ value: string }>(`SELECT value FROM meta WHERE key = 'schema_version'`);
  const current = rows.length ? Number(rows[0].value) : 0;
  for (let v = current; v < MIGRATIONS.length; v++) {
    for (const stmt of MIGRATIONS[v]) {
      try {
        await sql.execute(stmt);
      } catch (e) {
        // An earlier interrupted run may already have added the column.
        if (/duplicate column name/i.test(String(e))) continue;
        throw e;
      }
    }
    await sql.execute(
      `INSERT INTO meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      [String(v + 1)],
    );
  }
}
