import { strFromU8, unzipSync } from "fflate";

/**
 * The user's hours skill, imported from the file a colleague sent (a `.skill`
 * is a zip with `<name>/SKILL.md` and `references/…`) or a bare SKILL.md.
 * It isn't shipped with Forgor: it holds company ids, and this repo is public.
 */

export interface SkillFiles {
  name: string;
  /** Path inside the skill folder → text (markdown only). */
  files: Record<string, string>;
}

const NAME = /^[a-z0-9-]{1,64}$/;

function frontMatterName(text: string): string | null {
  const m = /^---\s*\n([\s\S]*?)\n---/.exec(text);
  const name = m && /^name:\s*["']?([^"'\n]+?)["']?\s*$/m.exec(m[1]);
  return name ? name[1].trim() : null;
}

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
}

function named(files: Record<string, string>, fallback: string): SkillFiles {
  const name = slug(frontMatterName(files["SKILL.md"]) ?? fallback);
  if (!NAME.test(name)) throw new Error("The skill has no usable name.");
  return { name, files };
}

export function unpackSkill(fileName: string, bytes: Uint8Array): SkillFiles {
  if (/\.md$/i.test(fileName)) {
    const text = strFromU8(bytes);
    if (!frontMatterName(text)) throw new Error("That file isn't a skill (no name in its header).");
    return named({ "SKILL.md": text }, "skill");
  }
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(bytes);
  } catch {
    throw new Error("That isn't a skill file (not a zip).");
  }
  const names = Object.keys(entries).filter((n) => !n.endsWith("/") && !n.startsWith("__MACOSX/") && !n.split("/").some((p) => p.startsWith(".")));
  const skill = names.filter((n) => n.split("/").pop() === "SKILL.md").sort((a, b) => a.split("/").length - b.split("/").length)[0];
  if (!skill) throw new Error("The file has no SKILL.md.");
  const base = skill.slice(0, -"SKILL.md".length);
  const files: Record<string, string> = {};
  for (const n of names) {
    if (!n.startsWith(base) || !n.toLowerCase().endsWith(".md")) continue;
    files[n.slice(base.length)] = strFromU8(entries[n]);
  }
  return named(files, base.replace(/\/$/, "").split("/").pop() || "skill");
}
