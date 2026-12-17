import Database from "@tauri-apps/plugin-sql";
import * as fs from "@tauri-apps/plugin-fs";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { documentDir, join, sep } from "@tauri-apps/api/path";
import type { FsEntry, Platform, SqlDriver, SqlValue, VaultFs } from "./types";
import { MEETINGS_DIR, TRASH_DIR } from "@/lib/paths";

class TauriSqlDriver implements SqlDriver {
  constructor(private db: Database) {}
  select<T>(sql: string, params: SqlValue[] = []) {
    return this.db.select<T[]>(sql, params);
  }
  async execute(sql: string, params: SqlValue[] = []) {
    await this.db.execute(sql, params);
  }
}

/** Vault backed by a real folder on disk. */
class TauriVault implements VaultFs {
  constructor(
    private root: string,
    private separator: string,
  ) {}

  get rootLabel() {
    return this.root;
  }

  private abs(rel: string) {
    return rel ? this.root + this.separator + rel.split("/").join(this.separator) : this.root;
  }

  async list(): Promise<FsEntry[]> {
    const out: FsEntry[] = [];
    const walk = async (rel: string) => {
      for (const e of this.children(rel, await fs.readDir(this.abs(rel)))) {
        out.push(e);
        if (e.isDir) await walk(e.path);
      }
    };
    await walk("");
    return out;
  }

  async listDir(path: string): Promise<FsEntry[]> {
    let entries: fs.DirEntry[];
    try {
      entries = await fs.readDir(this.abs(path));
    } catch (e) {
      if (!(await this.exists(path))) return [];
      throw e;
    }
    return this.children(path, entries);
  }

  /** One folder's entries as vault paths, hidden folders left out. */
  private children(rel: string, entries: fs.DirEntry[]): FsEntry[] {
    const out: FsEntry[] = [];
    for (const e of entries) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory) {
        // Skip hidden folders (.git, .obsidian, …); the app ignores them anyway and
        // they can be huge. Our own .trash (restoring/purging) and .meetings (unassigned recordings) are kept.
        if (e.name.startsWith(".") && e.name !== TRASH_DIR && !(e.name === MEETINGS_DIR && !rel)) continue;
        out.push({ path: p, isDir: true });
      } else if (e.isFile) {
        out.push({ path: p, isDir: false });
      }
    }
    return out;
  }
  exists(path: string) {
    return fs.exists(this.abs(path));
  }
  readText(path: string) {
    return fs.readTextFile(this.abs(path));
  }
  private async ensureParent(path: string) {
    const idx = path.lastIndexOf("/");
    if (idx > 0) await fs.mkdir(this.abs(path.slice(0, idx)), { recursive: true });
  }
  async writeText(path: string, text: string) {
    await this.ensureParent(path);
    await fs.writeTextFile(this.abs(path), text);
  }
  async writeBinary(path: string, data: Uint8Array) {
    await this.ensureParent(path);
    await fs.writeFile(this.abs(path), data);
  }
  async mkdir(path: string) {
    await fs.mkdir(this.abs(path), { recursive: true });
  }
  async rename(from: string, to: string) {
    await this.ensureParent(to);
    await fs.rename(this.abs(from), this.abs(to));
  }
  async remove(path: string) {
    await fs.remove(this.abs(path), { recursive: true });
  }
  fileUrl(path: string) {
    return convertFileSrc(this.abs(path));
  }
  async watch(onChange: () => void) {
    return fs.watch(this.root, () => onChange(), { recursive: true, delayMs: 400 });
  }
}

export async function createTauriPlatform(): Promise<Platform> {
  // Preloaded by Rust (tauri.conf.json plugins.sql.preload): the webview can't open other database files.
  const db = Database.get("sqlite:forgor.db");
  const separator = sep();
  return {
    kind: "tauri",
    sql: new TauriSqlDriver(db),
    vault: null,
    // In Rust (src-tauri/src/access.rs): only folders chosen there (or the default) can be opened.
    pickVaultFolder: () => invoke<string | null>("vault_pick"),
    openVault: async (absPath: string) => {
      await invoke("vault_open", { path: absPath });
      return new TauriVault(absPath.replace(/[\\/]+$/, ""), separator);
    },
    defaultVaultPath: async () => join(await documentDir(), "Forgor"),
  };
}

