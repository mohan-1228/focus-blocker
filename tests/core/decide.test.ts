// decide(): the pure core rules for each command (architecture §1, §4). It returns the new state
// plus a plan of self-contained effects as data, or a validation error. It never does I/O.
import { describe, expect, expectTypeOf, it } from "vitest";
import { decide, type CoreCommand } from "../../src/core/decide";
import type { Command } from "../../src/shared/messages";
import { MAX_DOMAINS, type State } from "../../src/core/state";

/** Fixed time for every decision; startSession uses it, list commands ignore it. */
const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const state = (blockList: string[]): State => ({
  schemaVersion: 1,
  blockList,
  session: null,
});
const full = () =>
  state(Array.from({ length: MAX_DOMAINS }, (_, i) => `site${i}.com`));

describe("decide: addSite", () => {
  it("S4.1: adds the normalized domain to the end of the list and plans saving that state", () => {
    const result = decide(
      state(["facebook.com"]),
      { type: "addSite", input: " https://WWW.Instagram.com/ " },
      NOW,
    );
    const next = state(["facebook.com", "instagram.com"]);
    expect(result).toEqual({
      ok: true,
      state: next,
      plan: [{ type: "save", state: next }],
    });
  });

  it("S4.2: rejects an invalid entry with INVALID_DOMAIN and a message", () => {
    for (const input of ["hello", "", "   "]) {
      const result = decide(state([]), { type: "addSite", input }, NOW);
      expect(result, JSON.stringify(input)).toMatchObject({
        ok: false,
        error: { code: "INVALID_DOMAIN" },
      });
      expect(result.ok || result.error.message.length > 0).toBe(true);
    }
  });

  it("S4.3: rejects a domain already in the list, even typed differently", () => {
    const result = decide(
      state(["instagram.com"]),
      { type: "addSite", input: "WWW.instagram.com/" },
      NOW,
    );
    expect(result).toMatchObject({
      ok: false,
      error: { code: "DUPLICATE_DOMAIN" },
    });
  });

  it("D2: rejects a new domain when the list already has 500", () => {
    expect(
      decide(full(), { type: "addSite", input: "one-more.com" }, NOW),
    ).toMatchObject({
      ok: false,
      error: { code: "LIST_FULL" },
    });
  });

  it("D16: rejects IPs, localhost and credentials with INVALID_DOMAIN", () => {
    for (const input of ["192.168.1.1", "localhost", "user@facebook.com"]) {
      expect(
        decide(state([]), { type: "addSite", input }, NOW),
        input,
      ).toMatchObject({
        ok: false,
        error: { code: "INVALID_DOMAIN" },
      });
    }
  });

  it("#8: checks in order INVALID_DOMAIN, then DUPLICATE_DOMAIN, then LIST_FULL", () => {
    expect(
      decide(full(), { type: "addSite", input: "hello" }, NOW),
    ).toMatchObject({ error: { code: "INVALID_DOMAIN" } });
    // A differently typed duplicate on a full list is still a duplicate, not LIST_FULL.
    expect(
      decide(full(), { type: "addSite", input: "WWW.Site0.com/" }, NOW),
    ).toMatchObject({
      error: { code: "DUPLICATE_DOMAIN" },
    });
  });

  it("#8: does not modify the state it was given", () => {
    const before = state(["facebook.com"]);
    decide(before, { type: "addSite", input: "instagram.com" }, NOW);
    expect(before).toEqual(state(["facebook.com"]));
  });
});

describe("decide: removeSite", () => {
  it("S4.4: removes the domain, keeps the rest in order, and plans saving that state", () => {
    const result = decide(
      state(["facebook.com", "instagram.com", "amazon.com"]),
      { type: "removeSite", domain: "instagram.com" },
      NOW,
    );
    const next = state(["facebook.com", "amazon.com"]);
    expect(result).toEqual({
      ok: true,
      state: next,
      plan: [{ type: "save", state: next }],
    });
  });

  it("S4.4: normalizes what it is given before looking it up", () => {
    expect(
      decide(
        state(["instagram.com"]),
        { type: "removeSite", domain: "WWW.Instagram.com" },
        NOW,
      ),
    ).toMatchObject({
      ok: true,
      state: { blockList: [] },
    });
  });

  it("D3: rejects a domain that isn't in the list with NOT_FOUND", () => {
    for (const domain of ["amazon.com", "hello"]) {
      expect(
        decide(state(["facebook.com"]), { type: "removeSite", domain }, NOW),
        domain,
      ).toMatchObject({
        ok: false,
        error: { code: "NOT_FOUND" },
      });
    }
  });
});

describe("decide: getState", () => {
  it("#8: returns the state unchanged with nothing to do", () => {
    const current = state(["facebook.com"]);
    expect(decide(current, { type: "getState" }, NOW)).toEqual({
      ok: true,
      state: current,
      plan: [],
    });
  });
});

describe("decide: startSession", () => {
  it("S1.1 / S2.4: starts a session ending after the minutes and plans rule → save → alarm → reload tabs, in that order", () => {
    const current = state(["facebook.com", "instagram.com"]);
    const result = decide(
      current,
      { type: "startSession", minutes: "25" },
      NOW,
    );
    const session = { startedAt: NOW, endsAt: NOW + 25 * MINUTE };
    const next = { ...current, session };
    expect(result).toEqual({
      ok: true,
      state: next,
      plan: [
        { type: "setBlockRule", domains: ["facebook.com", "instagram.com"] },
        { type: "save", state: next },
        { type: "createSessionEnd", when: session.endsAt },
        { type: "reloadTabs", domains: ["facebook.com", "instagram.com"] },
      ],
    });
  });

  it("S1.1: accepts every preset and a custom value up to 240", () => {
    for (const minutes of [25, 50, 90, 5, 240]) {
      const result = decide(
        state(["facebook.com"]),
        { type: "startSession", minutes: String(minutes) },
        NOW,
      );
      expect(result, String(minutes)).toMatchObject({
        ok: true,
        state: { session: { startedAt: NOW, endsAt: NOW + minutes * MINUTE } },
      });
    }
  });

  it("S1.2: rejects 0, 4, 241 and non-numeric text with INVALID_DURATION and a message", () => {
    for (const minutes of ["0", "4", "241", "abc", ""]) {
      const result = decide(
        state(["facebook.com"]),
        { type: "startSession", minutes },
        NOW,
      );
      expect(result, JSON.stringify(minutes)).toMatchObject({
        ok: false,
        error: { code: "INVALID_DURATION" },
      });
      expect(result.ok || result.error.message.length > 0).toBe(true);
    }
  });

  it("D15: rejects 25.5 and 1e2 with INVALID_DURATION", () => {
    for (const minutes of ["25.5", "1e2"]) {
      expect(
        decide(state(["facebook.com"]), { type: "startSession", minutes }, NOW),
      ).toMatchObject({ ok: false, error: { code: "INVALID_DURATION" } });
    }
  });

  it("D1: rejects starting with an empty block list with EMPTY_LIST", () => {
    expect(
      decide(state([]), { type: "startSession", minutes: "25" }, NOW),
    ).toMatchObject({
      ok: false,
      error: { code: "EMPTY_LIST" },
    });
  });

  it("§4: precedence: invalid minutes on an empty list is INVALID_DURATION", () => {
    expect(
      decide(state([]), { type: "startSession", minutes: "4" }, NOW),
    ).toMatchObject({
      ok: false,
      error: { code: "INVALID_DURATION" },
    });
  });

  it("#9: never changes the state it was given", () => {
    const current = state(["facebook.com"]);
    const before = structuredClone(current);
    decide(current, { type: "startSession", minutes: "25" }, NOW);
    expect(current).toEqual(before);
  });
});

describe("decide: command types", () => {
  it("#9: the core's CoreCommand matches the shared Command exactly", () => {
    // Checked by `pnpm typecheck`: if either type changes alone, this line stops compiling.
    expectTypeOf<CoreCommand>().toEqualTypeOf<Command>();
  });
});

describe("decide: the lock while a session is active (S3)", () => {
  const session = { startedAt: NOW - MINUTE, endsAt: NOW + 24 * MINUTE };
  const running = (blockList: string[]): State => ({
    schemaVersion: 1,
    blockList,
    session,
  });
  const locked = {
    ok: false,
    error: {
      code: "SESSION_ACTIVE",
      message: "The block list is locked until the session ends.",
    },
  };

  it("S3.2: rejects adding a site with SESSION_ACTIVE and plans nothing", () => {
    expect(
      decide(
        running(["facebook.com"]),
        { type: "addSite", input: "x.com" },
        NOW,
      ),
    ).toEqual(locked);
  });

  it("S3.2: rejects removing a site with SESSION_ACTIVE and plans nothing", () => {
    expect(
      decide(
        running(["facebook.com"]),
        { type: "removeSite", domain: "facebook.com" },
        NOW,
      ),
    ).toEqual(locked);
  });

  it("§4: rejects starting another session with SESSION_ACTIVE", () => {
    expect(
      decide(
        running(["facebook.com"]),
        { type: "startSession", minutes: "25" },
        NOW,
      ),
    ).toEqual({
      ok: false,
      error: {
        code: "SESSION_ACTIVE",
        message: "A study session is already running.",
      },
    });
  });

  it("D18: SESSION_ACTIVE wins over invalid minutes and an empty list", () => {
    const result = decide(
      running([]),
      { type: "startSession", minutes: "4" },
      NOW,
    );
    expect(result.ok || result.error.code).toBe("SESSION_ACTIVE");
  });

  it("§4: SESSION_ACTIVE wins over INVALID_DOMAIN, DUPLICATE_DOMAIN and NOT_FOUND", () => {
    const list = running(["facebook.com"]);
    for (const command of [
      { type: "addSite", input: "hello" },
      { type: "addSite", input: "facebook.com" },
      { type: "removeSite", domain: "instagram.com" },
    ] as const) {
      const result = decide(list, command, NOW);
      expect(result.ok || result.error.code, JSON.stringify(command)).toBe(
        "SESSION_ACTIVE",
      );
    }
  });

  it("§4: still answers getState during a session", () => {
    const current = running(["facebook.com"]);
    expect(decide(current, { type: "getState" }, NOW)).toEqual({
      ok: true,
      state: current,
      plan: [],
    });
  });

  it("§3: a session at or past its end time doesn't lock: add, remove and start all work", () => {
    const expired = running(["facebook.com"]);
    for (const now of [session.endsAt, session.endsAt + MINUTE]) {
      for (const command of [
        { type: "addSite", input: "x.com" },
        { type: "removeSite", domain: "facebook.com" },
        { type: "startSession", minutes: "25" },
      ] as const) {
        expect(
          decide(expired, command, now).ok,
          `${command.type} at ${now}`,
        ).toBe(true);
      }
    }
  });
});
