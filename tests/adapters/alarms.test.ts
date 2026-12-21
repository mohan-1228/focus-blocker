// The session-end alarm adapter (architecture §7): the exact chrome.alarms call, with chrome stubbed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { SESSION_END_ALARM, chromeAlarms } from "../../src/adapters/alarms";

describe("chromeAlarms", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("S1.1: creates the session-end alarm at the session's end time", async () => {
    const create = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("chrome", { alarms: { create } });
    await chromeAlarms.createSessionEnd(1_800_001_500_000);
    expect(SESSION_END_ALARM).toBe("session-end");
    expect(create).toHaveBeenCalledExactlyOnceWith("session-end", {
      when: 1_800_001_500_000,
    });
  });

  it("S5.2: clears the session-end alarm by name", async () => {
    const clear = vi.fn().mockResolvedValue(true);
    vi.stubGlobal("chrome", { alarms: { clear } });
    await chromeAlarms.clearSessionEnd();
    expect(clear).toHaveBeenCalledExactlyOnceWith("session-end");
  });
});
