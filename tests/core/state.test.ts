// The validating loader (architecture §3, D10): stored data is untrusted, so it is checked on every load.
import { describe, expect, it } from "vitest";
import {
  MAX_DOMAINS,
  MAX_SCAN,
  defaultState,
  parseStoredState,
} from "../../src/core/state";

describe("parseStoredState", () => {
  it("#7: returns the default state, with nothing to report, when nothing is stored yet", () => {
    expect(parseStoredState(undefined)).toEqual({
      state: { schemaVersion: 1, blockList: [], session: null },
      corrupt: false,
      droppedDomains: 0,
      sessionReset: false,
    });
    expect(defaultState()).toEqual({
      schemaVersion: 1,
      blockList: [],
      session: null,
    });
  });

  it("D10: falls back to the default state when the stored data is corrupt", () => {
    const corrupt = [
      null,
      "garbage",
      42,
      [],
      {},
      { schemaVersion: 2, blockList: [], session: null },
      { schemaVersion: 1, blockList: "facebook.com", session: null },
    ];
    for (const raw of corrupt) {
      const result = parseStoredState(raw);
      expect(result.state, JSON.stringify(raw)).toEqual(defaultState());
      expect(result.corrupt, JSON.stringify(raw)).toBe(true);
    }
  });

  it("D10: drops invalid and duplicate domains and counts them", () => {
    const result = parseStoredState({
      schemaVersion: 1,
      blockList: [
        "facebook.com",
        " FACEBOOK.com ",
        "not a domain",
        "",
        42,
        "instagram.com",
      ],
      session: null,
    });
    expect(result.state.blockList).toEqual(["facebook.com", "instagram.com"]);
    expect(result.droppedDomains).toBe(4);
    expect(result.corrupt).toBe(false);
  });

  it(`D10: stops scanning after ${MAX_SCAN} stored entries, so a huge corrupt list stays cheap`, () => {
    const blockList = [
      ...Array.from({ length: MAX_SCAN }, () => "not a domain"),
      "late.com",
    ];
    const result = parseStoredState({
      schemaVersion: 1,
      blockList,
      session: null,
    });
    expect(result.state.blockList).toEqual([]); // "late.com" is past the scan limit
    expect(result.droppedDomains).toBe(MAX_SCAN + 1);
  });

  it(`D10: keeps at most ${MAX_DOMAINS} domains`, () => {
    const blockList = Array.from(
      { length: MAX_DOMAINS + 1 },
      (_, i) => `site${i}.com`,
    );
    const result = parseStoredState({
      schemaVersion: 1,
      blockList,
      session: null,
    });
    expect(result.state.blockList).toHaveLength(MAX_DOMAINS);
    expect(result.droppedDomains).toBe(1);
  });

  it("#7: keeps a well-formed session", () => {
    const session = { startedAt: 1_000, endsAt: 61_000 };
    expect(
      parseStoredState({ schemaVersion: 1, blockList: [], session }).state
        .session,
    ).toEqual(session);
  });

  it("D10: resets a malformed session to null", () => {
    const bad = [
      "soon",
      { startedAt: 1_000 },
      { startedAt: 2_000, endsAt: 1_000 },
      { startedAt: 1.5, endsAt: 9 },
    ];
    for (const session of bad) {
      const result = parseStoredState({
        schemaVersion: 1,
        blockList: [],
        session,
      });
      expect(result.state.session, JSON.stringify(session)).toBeNull();
      expect(result.sessionReset, JSON.stringify(session)).toBe(true);
    }
  });

  it("D11: resets a session that is longer than 240 minutes, empty, or has non-integer times", () => {
    const MINUTE = 60_000;
    const start = 1_800_000_000_000;
    const bad = [
      { startedAt: start, endsAt: start + 240 * MINUTE + 1 },
      { startedAt: start, endsAt: start + 10_000 * MINUTE },
      { startedAt: start, endsAt: start },
      { startedAt: start, endsAt: Number.POSITIVE_INFINITY },
      { startedAt: "1800000000000", endsAt: start + MINUTE },
    ];
    for (const session of bad) {
      const result = parseStoredState({
        schemaVersion: 1,
        blockList: [],
        session,
      });
      expect(result.state.session, JSON.stringify(session)).toBeNull();
      expect(result.sessionReset, JSON.stringify(session)).toBe(true);
    }
  });

  it("D11: keeps a session of exactly 240 minutes", () => {
    const session = { startedAt: 0, endsAt: 240 * 60_000 };
    expect(
      parseStoredState({ schemaVersion: 1, blockList: [], session }).state
        .session,
    ).toEqual(session);
  });

  it("#7: does not modify the input", () => {
    const raw = {
      schemaVersion: 1,
      blockList: ["FACEBOOK.com", "facebook.com"],
      session: null,
    };
    const copy = structuredClone(raw);
    parseStoredState(raw);
    expect(raw).toEqual(copy);
  });
});
