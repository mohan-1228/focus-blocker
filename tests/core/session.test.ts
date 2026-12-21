// Session rules (architecture §4 "Duration", Q15): parseDuration is the single validator of the
// minutes the user typed or clicked, and sessionFor turns valid minutes into wall-clock times.
import { describe, expect, it } from "vitest";
import {
  MAX_MINUTES,
  MIN_MINUTES,
  PRESETS,
  isActive,
  parseDuration,
  sessionFor,
} from "../../src/core/session";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;

describe("parseDuration", () => {
  it("S1.1: accepts the presets and whole minutes from 5 to 240, trimming spaces", () => {
    expect(PRESETS).toEqual([25, 50, 90]);
    expect([MIN_MINUTES, MAX_MINUTES]).toEqual([5, 240]);
    for (const [raw, minutes] of [
      ["25", 25],
      ["50", 50],
      ["90", 90],
      ["5", 5],
      ["240", 240],
      [" 45 ", 45],
    ] as const) {
      expect(parseDuration(raw), JSON.stringify(raw)).toBe(minutes);
    }
  });

  it("S1.2: rejects 0, 4, 241 and non-numeric text", () => {
    for (const raw of ["0", "4", "241", "abc", "", "   ", "30 min"]) {
      expect(parseDuration(raw), JSON.stringify(raw)).toBeNull();
    }
  });

  it("D15: rejects decimals, exponents, signs, hex and non-ASCII digits", () => {
    for (const raw of [
      "25.5",
      "1e2",
      "+30",
      "-5",
      "0x10",
      "٣٠",
      "99999999999999999999",
    ]) {
      expect(parseDuration(raw), JSON.stringify(raw)).toBeNull();
    }
  });
});

describe("sessionFor", () => {
  it("S1.1: starts now and ends after the given minutes (wall-clock ms)", () => {
    expect(sessionFor(NOW, 25)).toEqual({
      startedAt: NOW,
      endsAt: NOW + 25 * MINUTE,
    });
    expect(sessionFor(NOW, 240)).toEqual({
      startedAt: NOW,
      endsAt: NOW + 240 * MINUTE,
    });
  });
});

describe("isActive", () => {
  const session = { startedAt: NOW, endsAt: NOW + 25 * MINUTE };

  it("§3: a stored session is active from its start until just before its end", () => {
    expect(isActive(session, NOW)).toBe(true);
    expect(isActive(session, session.endsAt - 1)).toBe(true);
  });

  it("§3: no session, or a session at or past its end time (expired), is not active", () => {
    expect(isActive(null, NOW)).toBe(false);
    expect(isActive(session, session.endsAt)).toBe(false);
    expect(isActive(session, session.endsAt + MINUTE)).toBe(false);
  });
});
