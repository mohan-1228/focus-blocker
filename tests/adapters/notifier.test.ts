// The notifier adapter (architecture §9): the exact chrome.notifications call, with chrome stubbed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { COMPLETE_MESSAGE, chromeNotifier } from "../../src/adapters/notifier";

describe("chromeNotifier", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('S6.2: shows a basic notification with the icon, title and "Session complete 🎉"', async () => {
    const create = vi.fn().mockResolvedValue("session-complete");
    vi.stubGlobal("chrome", { notifications: { create } });
    await chromeNotifier.sessionComplete();
    expect(COMPLETE_MESSAGE).toBe("Session complete 🎉");
    // D8: one fixed id, so a repeat replaces the notification instead of adding a second.
    expect(create).toHaveBeenCalledExactlyOnceWith("session-complete", {
      type: "basic",
      iconUrl: "icons/icon-128.png",
      title: "Focus Blocker",
      message: "Session complete 🎉",
    });
  });
});
