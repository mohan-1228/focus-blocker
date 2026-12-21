// settle(): the one end-of-session path (architecture §7). Every worker task starts with it, so a
// session is ended exactly once, whichever task runs first, and a stray rule never outlives its
// session. Pure: the shell runs the plan.
import { describe, expect, it } from "vitest";
import { settle } from "../../src/core/settle";
import type { State } from "../../src/core/state";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const withSession = (endsAt: number): State => ({
  schemaVersion: 1,
  blockList: ["facebook.com"],
  session: { startedAt: endsAt - 25 * MINUTE, endsAt },
});

describe("settle", () => {
  it("S5.2: ends an expired session: remove the rule, then clear the alarm, then save no session", () => {
    const expired = withSession(NOW - 5 * MINUTE);
    const ended = { ...expired, session: null };
    expect(settle(expired, NOW)).toEqual({
      state: ended,
      plan: [
        { type: "removeBlockRule" },
        { type: "clearSessionEnd" },
        { type: "save", state: ended },
      ],
    });
  });

  it("§3: a session exactly at its end time is expired and ends", () => {
    const result = settle(withSession(NOW), NOW);
    expect(result.state.session).toBeNull();
    expect(result.plan[0]).toEqual({ type: "removeBlockRule" });
  });

  it("D12: with no session, only removes a possible stray rule and saves nothing", () => {
    const none: State = {
      schemaVersion: 1,
      blockList: ["facebook.com"],
      session: null,
    };
    expect(settle(none, NOW)).toEqual({
      state: none,
      plan: [{ type: "removeBlockRule" }],
    });
  });

  it("S5.1: leaves an active session alone, even 1 ms before its end", () => {
    for (const endsAt of [NOW + 1, NOW + 30 * MINUTE]) {
      const active = withSession(endsAt);
      expect(settle(active, NOW)).toEqual({ state: active, plan: [] });
    }
  });

  it("§7: never changes the state it was given", () => {
    const expired = withSession(NOW - MINUTE);
    const before = structuredClone(expired);
    settle(expired, NOW);
    expect(expired).toEqual(before);
  });
});
