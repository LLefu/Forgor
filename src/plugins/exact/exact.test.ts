import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { unpackSkill } from "./skill";
import { applyEvent, groupEntries, skillConnectors, toolLabel, type Entry } from "./stream";
import { isoWeek, workWeek } from "./context";
import { canDraft, dayLabel, period, stillGoing, submitRange, unfinishedDays } from "./state";
import { EMPTY_PROFILE, mergeProfile, profileMarkdown, takeProfileBlocks } from "./profile";

const SKILL = "---\nname: uren-test\ndescription: Hours.\n---\n\n# Uren\n\nShared part.\n\n## Eigen regels\n\n- Naam: _invullen_\n- Slack-ID: _invullen_\n";

describe("unpackSkill", () => {
  it("reads a .skill zip with its references, named by its header", () => {
    const zip = zipSync({
      "uren-test/SKILL.md": strToU8(SKILL),
      "uren-test/references/ids.md": strToU8("# Ids"),
      "uren-test/run.sh": strToU8("rm -rf /"),
      "__MACOSX/uren-test/._SKILL.md": strToU8("x"),
    });
    const s = unpackSkill("uren-exact.skill", zip);
    expect(s.name).toBe("uren-test");
    expect(Object.keys(s.files).sort()).toEqual(["SKILL.md", "references/ids.md"]);
  });

  it("reads a bare SKILL.md and refuses other files", () => {
    expect(unpackSkill("SKILL.md", strToU8(SKILL)).files["SKILL.md"]).toBe(SKILL);
    expect(() => unpackSkill("notes.md", strToU8("# Hi"))).toThrow(/isn't a skill/);
    expect(() => unpackSkill("x.skill", strToU8("not a zip"))).toThrow(/not a zip/);
    expect(() => unpackSkill("x.skill", zipSync({ "a/README.md": strToU8("x") }))).toThrow(/no SKILL.md/);
  });
});

describe("applyEvent", () => {
  const line = (e: unknown) => JSON.stringify(e);
  it("turns Claude's stream into text, tool lines and session info", () => {
    let entries: Entry[] = [{ kind: "user", text: "Day" }];
    const init = applyEvent(entries, line({ type: "system", subtype: "init", session_id: "abc", mcp_servers: [{ name: "claude.ai Slack", status: "needs-auth" }] }));
    expect(init.info).toEqual({ session: "abc", connectors: [{ name: "claude.ai Slack", status: "needs-auth" }] });
    entries = applyEvent(init.entries, line({ type: "assistant", message: { content: [{ type: "tool_use", name: "mcp__claude_ai_Google_Calendar__list_events", input: {} }] } })).entries;
    entries = applyEvent(entries, line({ type: "assistant", message: { content: [{ type: "text", text: "| a |" }] } })).entries;
    entries = applyEvent(entries, line({ type: "assistant", message: { content: [{ type: "text", text: "1. Vraag?" }] } })).entries;
    const end = applyEvent(entries, line({ type: "result", subtype: "success", is_error: false, session_id: "abc", total_cost_usd: 0.5 }));
    expect(end.info.cost).toBe(0.5);
    expect(end.entries).toEqual([
      { kind: "user", text: "Day" },
      { kind: "tool", label: "Google Calendar · list events" },
      { kind: "text", text: "| a |\n\n1. Vraag?" },
    ]);
  });

  it("shows errors (Forgor's and Claude's) and ignores what isn't JSON", () => {
    expect(applyEvent([], "not json").entries).toEqual([]);
    expect(applyEvent([], line({ type: "forgor_error", message: "Stopped." })).entries).toEqual([{ kind: "error", text: "Stopped." }]);
    const failed = applyEvent([], line({ type: "result", is_error: true, result: "Prompt is too long" }));
    expect(failed.info.failed).toBe(true);
    expect(failed.entries[0]).toEqual({ kind: "error", text: "Claude stopped: Prompt is too long" });
  });
});

describe("helpers", () => {
  it("labels tools", () => {
    expect(toolLabel("Bash", { command: "sleep 60" })).toBe("Waiting for Exact's request budget");
    expect(toolLabel("Read", { file_path: "/x/forgor/context.md" })).toBe("Reading context.md");
    expect(toolLabel("mcp__claude_ai_Bikkelhart_Finance_Power__exact_list_time_entries")).toBe("Bikkelhart Finance Power · exact list time entries");
  });

  it("groups tool lines and lists the skill's connectors", () => {
    expect(groupEntries([{ kind: "tool", label: "a" }, { kind: "tool", label: "b" }, { kind: "text", text: "t" }])).toEqual([{ kind: "tools", labels: ["a", "b"] }, { kind: "text", text: "t" }]);
    const c = skillConnectors([
      { name: "claude.ai Bikkelhart Finance Power", status: "needs-auth" },
      { name: "claude.ai Bikkelhart Finance Power - Staging", status: "connected" },
      { name: "claude.ai Atlassian MCP", status: "needs-auth" },
      { name: "claude.ai Atlassian", status: "connected" },
    ]);
    expect(c.find((x) => x.label.startsWith("Exact"))?.ok).toBe(false);
    expect(c.find((x) => x.label === "Atlassian")?.ok).toBe(true);
    expect(c.find((x) => x.label === "Slack")?.ok).toBe(false);
  });

  it("finds the work week and its ISO number", () => {
    expect(workWeek("2026-12-03")).toEqual({ from: "2026-11-30", to: "2026-12-04" });
    expect(workWeek("2026-12-06")).toEqual({ from: "2026-11-30", to: "2026-12-04" });
    expect(isoWeek("2026-12-03")).toBe("2026-W49");
    expect(isoWeek("2027-01-01")).toBe("2026-W53");
    expect(isoWeek("2026-01-01")).toBe("2026-W01");
  });

  it("tells Claude today isn't over, only when the period includes today", () => {
    const now = new Date(2026, 11, 3, 14, 31);
    expect(stillGoing("2026-12-03", "2026-12-03", now)).toContain("het is nu 14:31");
    expect(stillGoing("2026-11-30", "2026-12-04", now)).toContain("vandaag (2026-12-03)");
    expect(stillGoing("2026-12-02", "2026-12-02", now)).toBe("");
  });
});

describe("settings from Claude", () => {
  const answer = 'Voorstel.\n\n```forgor-instellingen\n{"naam": "Tommy", "slackId": "U1", "urenPerDag": 7.5, "werkdagen": [1, 2, 3, 9], "regels": ["Daily → BH · Overig", ""]}\n```\nIk heb je naam laten opslaan.';
  it("takes the block out of the text and reads it", () => {
    const { update, text } = takeProfileBlocks(answer);
    expect(text).toBe("Voorstel.\n\nIk heb je naam laten opslaan.");
    expect(update).toEqual({ name: "Tommy", slackId: "U1", employeeId: undefined, hoursPerDay: 7.5, workdays: [1, 2, 3], rules: ["Daily → BH · Overig"] });
  });
  it("leaves broken blocks and plain text alone", () => {
    const broken = "```forgor-instellingen\n{nope\n```";
    expect(takeProfileBlocks(broken)).toEqual({ update: null, text: broken });
    expect(takeProfileBlocks("Hallo").update).toBeNull();
  });
  it("fills only empty details and adds new rules once", () => {
    const mine = { ...EMPTY_PROFILE, name: "Mijn naam", rules: ["daily → bh · overig"] };
    const merged = mergeProfile(mine, { name: "Ander", slackId: "U1", hoursPerDay: 7.5, rules: ["Daily → BH · Overig", "Refinement → Klant · PM"] });
    expect(merged.name).toBe("Mijn naam");
    expect(merged.slackId).toBe("U1");
    expect(merged.hoursPerDay).toBe(7.5);
    expect(merged.rules).toEqual(["daily → bh · overig", "Refinement → Klant · PM"]);
  });
  it("sends the settings to Claude, saying what's still unknown", () => {
    const md = profileMarkdown({ ...EMPTY_PROFILE, name: "Tommy", rules: ["Daily → BH · Overig"] });
    expect(md).toContain("- Naam: Tommy");
    expect(md).toContain("- Slack-ID: nog onbekend");
    expect(md).toContain("- Werkdagen: maandag, dinsdag, woensdag, donderdag, vrijdag");
    expect(md).toContain("- Daily → BH · Overig");
  });
});

describe("booking dialogs", () => {
  it("warn while the week still has workdays to go", () => {
    const week = { from: "2026-11-30", to: "2026-12-04" };
    const thursday = new Date(2026, 11, 3, 15, 0);
    expect(unfinishedDays(week, [1, 2, 3, 4, 5], thursday)).toContain("(today, Friday)");
    expect(unfinishedDays(week, [1, 2, 3, 4], thursday)).toContain("(today)");
    expect(unfinishedDays(week, [1, 2, 3, 4], new Date(2026, 11, 5, 10, 0))).toBe("");
  });
});

describe("drafts and submitting", () => {
  it("saves what the last proposal covers, and submits up to a date", () => {
    const day = { session: "s", proposal: "day" as const, range: { from: "2026-12-03", to: "2026-12-03" } };
    const week = { session: "s", proposal: "week" as const, range: { from: "2026-11-30", to: "2026-12-04" } };
    expect(canDraft({ ...day, session: null }, period("day", "2026-12-03"))).toBe(false);
    expect(canDraft(day, period("day", "2026-12-03"))).toBe(true);
    expect(canDraft(day, period("day", "2026-12-02"))).toBe(false);
    expect(canDraft(day, period("week", "2026-12-03"))).toBe(false);
    expect(canDraft(week, period("week", "2026-12-03"))).toBe(true);
    // One day out of a week proposal.
    expect(canDraft(week, period("day", "2026-12-01"))).toBe(true);
    // The end of a month on a Wednesday.
    expect(submitRange("2026-09-30")).toEqual({ from: "2026-09-28", to: "2026-09-30" });
  });
});

describe("day labels", () => {
  it("always say the weekday and date", () => {
    const now = new Date(2026, 11, 3, 15, 0);
    expect(dayLabel("2026-12-03", now)).toBe("today, Thursday 3 Dec");
    expect(dayLabel("2026-12-02", now)).toBe("Wednesday 2 Dec");
  });
});
