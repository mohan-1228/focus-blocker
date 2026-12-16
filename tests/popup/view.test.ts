// The popup's view-model (architecture §2): pure, so the popup's DOM code stays a thin renderer.
import { describe, expect, it } from "vitest";
import { view } from "../../src/popup/view";

const state = (blockList: string[]) => ({
  schemaVersion: 1 as const,
  blockList,
  session: null,
});

describe("popup view", () => {
  it("#7: shows an empty-list message when the block list is empty", () => {
    expect(view({ ok: true, state: state([]) })).toEqual({
      sites: [],
      emptyText: "No sites on your block list yet.",
      errorText: null,
    });
  });

  it("#7: lists the blocked sites and hides the empty message", () => {
    expect(
      view({ ok: true, state: state(["facebook.com", "instagram.com"]) }),
    ).toEqual({
      sites: ["facebook.com", "instagram.com"],
      emptyText: null,
      errorText: null,
    });
  });

  it("#7: shows the worker's error message", () => {
    const result = {
      ok: false as const,
      error: {
        code: "INTERNAL_ERROR" as const,
        message: "Something went wrong.",
      },
    };
    expect(view(result)).toEqual({
      sites: [],
      emptyText: null,
      errorText: "Something went wrong.",
    });
  });

  it("#7: treats a malformed reply like no answer instead of breaking the popup", () => {
    const fallback = {
      sites: [],
      emptyText: null,
      errorText: "Couldn't reach Focus Blocker. Close and reopen the popup.",
    };
    for (const reply of [
      { ok: true },
      { ok: true, state: { blockList: "x" } },
      { ok: false },
      "hello",
      null,
    ]) {
      expect(view(reply), JSON.stringify(reply)).toEqual(fallback);
    }
  });

  it("#7: shows a fallback error when the worker gave no answer", () => {
    expect(view(undefined)).toEqual({
      sites: [],
      emptyText: null,
      errorText: "Couldn't reach Focus Blocker. Close and reopen the popup.",
    });
  });
});
