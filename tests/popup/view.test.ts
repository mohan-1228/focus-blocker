// The popup's model and view (architecture §2): pure, so popup.ts only renders and sends commands.
// applyReply keeps the last good state, so a rejected add leaves the list on screen with the error.
import { describe, expect, it } from "vitest";
import {
  EMPTY_TEXT,
  INCOGNITO_TEXT,
  NO_ANSWER_TEXT,
  SESSION_TEXT,
  applyReply,
  initialModel,
  controlsDisabled,
  countdownText,
  incognitoWarning,
  isLocked,
  needsRefresh,
  replyErrorCode,
  sessionText,
  view,
} from "../../src/popup/view";
import type { ErrorCode } from "../../src/shared/messages";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const state = (blockList: string[]) => ({
  schemaVersion: 1 as const,
  blockList,
  session: null,
});
const ok = (blockList: string[]) => ({
  ok: true as const,
  state: state(blockList),
});
const failed = (code: ErrorCode, message: string) => ({
  ok: false as const,
  error: { code, message },
});

describe("popup model", () => {
  it("#8: shows nothing while the first answer is still loading", () => {
    expect(view(initialModel)).toEqual({
      sites: [],
      emptyText: null,
      errorText: null,
    });
  });

  it("#7: shows an empty-list message when the block list is empty", () => {
    expect(view(applyReply(initialModel, ok([])))).toEqual({
      sites: [],
      emptyText: EMPTY_TEXT,
      errorText: null,
    });
  });

  it("#7: lists the blocked sites and hides the empty message", () => {
    expect(
      view(applyReply(initialModel, ok(["facebook.com", "instagram.com"]))),
    ).toEqual({
      sites: ["facebook.com", "instagram.com"],
      emptyText: null,
      errorText: null,
    });
  });

  it("#8: shows the worker's message for each rejection and keeps the list on screen", () => {
    const listed = applyReply(initialModel, ok(["facebook.com"]));
    const codes: ErrorCode[] = [
      "INVALID_DOMAIN",
      "DUPLICATE_DOMAIN",
      "LIST_FULL",
      "NOT_FOUND",
    ];
    for (const code of codes) {
      expect(
        view(applyReply(listed, failed(code, `message for ${code}`))),
        code,
      ).toEqual({
        sites: ["facebook.com"],
        emptyText: null,
        errorText: `message for ${code}`,
      });
    }
  });

  it("#8: clears the error once a later command succeeds", () => {
    const withError = applyReply(
      applyReply(initialModel, ok([])),
      failed("INVALID_DOMAIN", "Bad"),
    );
    expect(
      view(applyReply(withError, ok(["instagram.com"]))).errorText,
    ).toBeNull();
  });

  it("#7: shows a fallback error when the worker gave no answer, keeping the list", () => {
    const listed = applyReply(initialModel, ok(["facebook.com"]));
    expect(view(applyReply(listed, undefined))).toEqual({
      sites: ["facebook.com"],
      emptyText: null,
      errorText: NO_ANSWER_TEXT,
    });
  });

  it("#7: treats a malformed reply like no answer instead of breaking the popup", () => {
    for (const reply of [
      { ok: true },
      { ok: true, state: { blockList: "x" } },
      { ok: false },
      "hello",
      null,
    ]) {
      expect(
        view(applyReply(initialModel, reply)).errorText,
        JSON.stringify(reply),
      ).toBe(NO_ANSWER_TEXT);
    }
  });
});

describe("popup: starting a session (S1)", () => {
  const running = {
    ok: true as const,
    state: {
      schemaVersion: 1 as const,
      blockList: ["facebook.com"],
      session: { startedAt: NOW, endsAt: NOW + 25 * MINUTE },
    },
  };

  it("S1.1: says a session is running once the worker reports one", () => {
    expect(sessionText(applyReply(initialModel, running), NOW)).toBe(
      SESSION_TEXT,
    );
  });

  it("S1.1: says nothing about a session when none is running or before the first answer", () => {
    expect(sessionText(initialModel, NOW)).toBeNull();
    expect(
      sessionText(applyReply(initialModel, ok(["facebook.com"])), NOW),
    ).toBeNull();
  });

  it("§3: says nothing about a session past its end time, even before it is cleared", () => {
    expect(
      sessionText(applyReply(initialModel, running), NOW + 25 * MINUTE),
    ).toBeNull();
  });

  it("S1.2 / D1: shows the worker's INVALID_DURATION and EMPTY_LIST messages and keeps the list", () => {
    const listed = applyReply(initialModel, ok(["facebook.com"]));
    for (const code of ["INVALID_DURATION", "EMPTY_LIST"] as const) {
      const shown = view(
        applyReply(listed, failed(code, `message for ${code}`)),
      );
      expect(shown.errorText).toBe(`message for ${code}`);
      expect(shown.sites).toEqual(["facebook.com"]);
    }
  });
});

describe("popup: which field a failure is about", () => {
  it("S1.2 / D1: reads the error code from a rejection, so only INVALID_DURATION marks the minutes field", () => {
    expect(replyErrorCode(failed("INVALID_DURATION", "m"))).toBe(
      "INVALID_DURATION",
    );
    expect(replyErrorCode(failed("EMPTY_LIST", "m"))).toBe("EMPTY_LIST");
  });

  it("#9: has no code for a success or a missing/malformed reply", () => {
    for (const reply of [
      ok(["facebook.com"]),
      undefined,
      null,
      { ok: false },
    ]) {
      expect(replyErrorCode(reply), JSON.stringify(reply)).toBeNull();
    }
  });
});

describe("popup: the lock while a session is active (S3)", () => {
  const withSession = applyReply(initialModel, {
    ok: true as const,
    state: {
      schemaVersion: 1 as const,
      blockList: ["facebook.com"],
      session: { startedAt: NOW, endsAt: NOW + 25 * MINUTE },
    },
  });

  it("S3.2: locks the start, add and remove controls while a session is active", () => {
    expect(isLocked(withSession, NOW)).toBe(true);
    expect(isLocked(withSession, NOW + 25 * MINUTE - 1)).toBe(true);
  });

  it("§3: unlocks with no session, before the first answer, and once the end time is reached", () => {
    expect(isLocked(applyReply(initialModel, ok(["facebook.com"])), NOW)).toBe(
      false,
    );
    expect(isLocked(initialModel, NOW)).toBe(false);
    expect(isLocked(withSession, NOW + 25 * MINUTE)).toBe(false);
  });
});

describe("popup: the countdown (S6)", () => {
  const MINUTE = 60_000;
  const running = applyReply(initialModel, {
    ok: true,
    state: {
      schemaVersion: 1,
      blockList: ["facebook.com"],
      session: { startedAt: NOW, endsAt: NOW + 25 * MINUTE },
    },
  });

  it("S6.1: shows the time left as mm:ss, counting down", () => {
    expect(countdownText(running, NOW)).toBe("Time left: 25:00");
    expect(countdownText(running, NOW + 1_000)).toBe("Time left: 24:59");
    expect(countdownText(running, NOW + 25 * MINUTE - 1)).toBe(
      "Time left: 00:01",
    );
  });

  it("S6.1: shows no countdown with no session, before the first answer, or once the time is up", () => {
    expect(countdownText(initialModel, NOW)).toBeNull();
    expect(
      countdownText(applyReply(initialModel, ok(["facebook.com"])), NOW),
    ).toBeNull();
    expect(countdownText(running, NOW + 25 * MINUTE)).toBeNull();
  });

  it("S6.2 / §7: asks the worker again once the shown session's time is up, so it ends and the popup unlocks", () => {
    expect(needsRefresh(running, NOW + 25 * MINUTE - 1)).toBe(false);
    expect(needsRefresh(running, NOW + 25 * MINUTE)).toBe(true);
    expect(needsRefresh(running, NOW + 26 * MINUTE)).toBe(true);
  });

  it("D13: asks only once per ended session, so a worker that can't end it yet isn't asked every second", () => {
    const end = NOW + 25 * MINUTE;
    expect(needsRefresh(running, end + 5_000, end)).toBe(false);
    expect(needsRefresh(running, end + 5_000, end - 1)).toBe(true);
  });

  it("§7: no refresh is needed with no session or before the first answer", () => {
    expect(needsRefresh(initialModel, NOW)).toBe(false);
    expect(
      needsRefresh(applyReply(initialModel, ok(["facebook.com"])), NOW),
    ).toBe(false);
  });
});

describe("popup: the Incognito warning (S13)", () => {
  it('S13.1: not allowed in Incognito → a warning that says how to turn on "Allow in Incognito"', () => {
    const warning = incognitoWarning(false);
    expect(warning).toBe(INCOGNITO_TEXT);
    expect(warning).toContain("Incognito windows aren't blocked");
    expect(warning).toContain("chrome://extensions");
    expect(warning).toContain("Details");
    expect(warning).toContain("Allow in Incognito");
  });

  it("S13.2: allowed in Incognito → no warning", () => {
    expect(incognitoWarning(true)).toBeNull();
  });

  it("S13: no warning while Chrome's answer isn't known (before it answers, or if asking failed)", () => {
    expect(incognitoWarning(null)).toBeNull();
  });
});

describe("popup: controls before the first answer (#8, S4)", () => {
  it("#8: every control is disabled until the worker's first answer, so an early click is never silently dropped", () => {
    expect(controlsDisabled(initialModel, NOW)).toBe(true);
  });

  it("#8: no answer at all keeps them disabled; the error says to reopen the popup", () => {
    expect(controlsDisabled(applyReply(initialModel, undefined), NOW)).toBe(
      true,
    );
  });

  it("S4: once the state has arrived and no session runs, the controls are enabled", () => {
    expect(controlsDisabled(applyReply(initialModel, ok([])), NOW)).toBe(false);
  });

  it("S3: during a session they stay disabled", () => {
    const running = applyReply(initialModel, {
      ok: true,
      state: {
        schemaVersion: 1,
        blockList: ["facebook.com"],
        session: { startedAt: NOW, endsAt: NOW + 25 * MINUTE },
      },
    });
    expect(controlsDisabled(running, NOW)).toBe(true);
  });
});
