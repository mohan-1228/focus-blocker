// decide(): the pure core rules for each command (architecture §1, §4). It returns the new state
// plus a plan of effects as data, or a validation error. It never does I/O.
import { describe, expect, it } from "vitest";
import { decide } from "../../src/core/decide";
import { MAX_DOMAINS, type State } from "../../src/core/state";

const state = (blockList: string[]): State => ({
  schemaVersion: 1,
  blockList,
  session: null,
});

describe("decide: addSite", () => {
  it("S4.1: adds the normalized domain to the end of the list and plans a save", () => {
    const result = decide(state(["facebook.com"]), {
      type: "addSite",
      input: " https://WWW.Instagram.com/ ",
    });
    expect(result).toEqual({
      ok: true,
      state: state(["facebook.com", "instagram.com"]),
      plan: [{ type: "save" }],
    });
  });

  it("S4.2: rejects an invalid entry with INVALID_DOMAIN and a message", () => {
    for (const input of ["hello", "", "   "]) {
      const result = decide(state([]), { type: "addSite", input });
      expect(result, JSON.stringify(input)).toMatchObject({
        ok: false,
        error: { code: "INVALID_DOMAIN" },
      });
      expect(result.ok || result.error.message.length > 0).toBe(true);
    }
  });

  it("S4.3: rejects a domain already in the list, even typed differently", () => {
    const result = decide(state(["instagram.com"]), {
      type: "addSite",
      input: "WWW.instagram.com/",
    });
    expect(result).toMatchObject({
      ok: false,
      error: { code: "DUPLICATE_DOMAIN" },
    });
  });

  it("D2: rejects a new domain when the list already has 500", () => {
    const full = state(
      Array.from({ length: MAX_DOMAINS }, (_, i) => `site${i}.com`),
    );
    expect(
      decide(full, { type: "addSite", input: "one-more.com" }),
    ).toMatchObject({
      ok: false,
      error: { code: "LIST_FULL" },
    });
  });

  it("D16: rejects IPs, localhost and credentials with INVALID_DOMAIN", () => {
    for (const input of ["192.168.1.1", "localhost", "user@facebook.com"]) {
      expect(
        decide(state([]), { type: "addSite", input }),
        input,
      ).toMatchObject({
        ok: false,
        error: { code: "INVALID_DOMAIN" },
      });
    }
  });

  it("#8: checks in order INVALID_DOMAIN, then DUPLICATE_DOMAIN, then LIST_FULL", () => {
    const full = state(
      Array.from({ length: MAX_DOMAINS }, (_, i) => `site${i}.com`),
    );
    expect(decide(full, { type: "addSite", input: "hello" })).toMatchObject({
      error: { code: "INVALID_DOMAIN" },
    });
    expect(decide(full, { type: "addSite", input: "site0.com" })).toMatchObject(
      { error: { code: "DUPLICATE_DOMAIN" } },
    );
  });

  it("#8: does not modify the state it was given", () => {
    const before = state(["facebook.com"]);
    decide(before, { type: "addSite", input: "instagram.com" });
    expect(before).toEqual(state(["facebook.com"]));
  });
});

describe("decide: removeSite", () => {
  it("S4.4: removes the domain, keeps the rest in order, and plans a save", () => {
    const result = decide(
      state(["facebook.com", "instagram.com", "amazon.com"]),
      {
        type: "removeSite",
        domain: "instagram.com",
      },
    );
    expect(result).toEqual({
      ok: true,
      state: state(["facebook.com", "amazon.com"]),
      plan: [{ type: "save" }],
    });
  });

  it("S4.4: normalizes what it is given before looking it up", () => {
    expect(
      decide(state(["instagram.com"]), {
        type: "removeSite",
        domain: "WWW.Instagram.com",
      }),
    ).toMatchObject({
      ok: true,
      state: { blockList: [] },
    });
  });

  it("D3: rejects a domain that isn't in the list with NOT_FOUND", () => {
    for (const domain of ["amazon.com", "hello"]) {
      expect(
        decide(state(["facebook.com"]), { type: "removeSite", domain }),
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
    expect(decide(current, { type: "getState" })).toEqual({
      ok: true,
      state: current,
      plan: [],
    });
  });
});
