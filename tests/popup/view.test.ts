// The popup's model and view (architecture §2): pure, so popup.ts only renders and sends commands.
// applyReply keeps the last good state, so a rejected add leaves the list on screen with the error.
import { describe, expect, it } from "vitest";
import {
  EMPTY_TEXT,
  NO_ANSWER_TEXT,
  applyReply,
  initialModel,
  view,
} from "../../src/popup/view";
import type { ErrorCode } from "../../src/shared/messages";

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
