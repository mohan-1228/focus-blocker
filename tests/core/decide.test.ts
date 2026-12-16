// decide(): the pure core rules for each command (architecture §1, §4). It returns the new state
// plus a plan of self-contained effects as data, or a validation error. It never does I/O.
import { describe, expect, expectTypeOf, it } from "vitest";
import { decide, type ListCommand } from "../../src/core/decide";
import type { Command } from "../../src/shared/messages";
import { MAX_DOMAINS, type State } from "../../src/core/state";

/** Fixed time for every decision; sessions (#9) use it, list commands ignore it. */
const NOW = 1_800_000_000_000;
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

describe("decide: command types", () => {
  it("#8: the core's ListCommand matches the shared Command for the list commands", () => {
    // Checked by `pnpm typecheck`: if either type changes alone, this line stops compiling.
    expectTypeOf<ListCommand>().toEqualTypeOf<
      Extract<Command, { type: "getState" | "addSite" | "removeSite" }>
    >();
  });
});
