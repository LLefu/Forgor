import { beforeEach, describe, expect, it, vi } from "vitest";

const played: string[] = [];
vi.mock("@/data/context", () => ({ ctx: () => ({ sql: { execute: async () => undefined, select: async () => [] } }) }));
vi.mock("@/components/Toasts", () => ({ showNotice: () => undefined }));
vi.mock("@/platform/notifications", () => ({
  notifications: () => ({ hiddenWhileInFront: false, send: async () => true, playSound: async (name: string) => void played.push(name) }),
}));

const { notify } = await import("./notifications");
const { useUI } = await import("./store");

describe("notify", () => {
  beforeEach(() => {
    played.length = 0;
    useUI.setState((s) => ({ settings: { ...s.settings, notificationsEnabled: true, notificationsMuted: [], notificationSound: "chime" } }));
  });

  it("plays Forgor's sound, but not for a source that plays its own (Slack)", async () => {
    await notify("slack-forgor", "message", { title: "Anna", body: "Hi" }, { silent: true });
    expect(played).toEqual([]);
    await notify("jira", "assigned", { title: "WEB-1", body: "Yours now" });
    expect(played).toEqual(["chime"]);
  });
});
