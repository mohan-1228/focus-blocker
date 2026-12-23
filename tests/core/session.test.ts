// Session rules (architecture §4 "Duration", Q15): parseDuration is the single validator of the
// minutes the user typed or clicked, and sessionFor turns valid minutes into wall-clock times.
import { describe, expect, it } from "vitest";
import {
  MAX_MINUTES,
  MIN_MINUTES,
  NOTIFY_WINDOW_MS,
  PRESETS,
  formatRemaining,
  isActive,
  parseDuration,
  sessionFor,
  shouldNotify,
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

describe("formatRemaining", () => {
  const SECOND = 1_000;
  const MINUTE = 60 * SECOND;

  it("S6.1: shows whole minutes and seconds as mm:ss", () => {
    expect(formatRemaining(25 * MINUTE)).toBe("25:00");
    expect(formatRemaining(MINUTE + SECOND)).toBe("01:01");
    expect(formatRemaining(9 * SECOND)).toBe("00:09");
  });

  it("S6.1 / Q8: minutes are not capped at 59", () => {
    expect(formatRemaining(240 * MINUTE)).toBe("240:00");
    expect(formatRemaining(90 * MINUTE + 30 * SECOND)).toBe("90:30");
  });

  it("S6.1: rounds a part second up, so it never shows 00:00 while the session still runs", () => {
    expect(formatRemaining(400)).toBe("00:01");
    expect(formatRemaining(1)).toBe("00:01");
    expect(formatRemaining(59 * SECOND + 1)).toBe("01:00");
  });

  it("S6.1: shows 00:00 at or past the end, never a negative time", () => {
    expect(formatRemaining(0)).toBe("00:00");
    expect(formatRemaining(-5 * SECOND)).toBe("00:00");
  });

  it("S6.1: a time that isn't a finite number reads 00:00, never NaN:NaN", () => {
    expect(formatRemaining(Number.NaN)).toBe("00:00");
    expect(formatRemaining(Number.POSITIVE_INFINITY)).toBe("00:00");
  });
});

describe("shouldNotify", () => {
  const END = 1_800_000_000_000;

  it("D8: the notification window is 2 minutes", () => {
    expect(NOTIFY_WINDOW_MS).toBe(2 * 60_000);
  });

  it("S6.2 / D8: notifies when the session ended up to 2 minutes ago, boundary included", () => {
    expect(shouldNotify(END, END)).toBe(true);
    expect(shouldNotify(END, END + 30_000)).toBe(true);
    expect(shouldNotify(END, END + NOTIFY_WINDOW_MS)).toBe(true);
  });

  it("D8 / Q7: stays silent for a session that ended more than 2 minutes ago", () => {
    expect(shouldNotify(END, END + NOTIFY_WINDOW_MS + 1)).toBe(false);
    expect(shouldNotify(END, END + 8 * 60 * 60_000)).toBe(false);
  });
});
