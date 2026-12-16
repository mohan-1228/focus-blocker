// The chrome.runtime.onMessage glue (architecture §4 trust boundary): refused messages get no reply;
// accepted ones keep the channel open and are answered once the queued task finishes.
import { describe, expect, it, vi } from "vitest";
import { createMessageListener } from "../../src/background/listener";
import type { Result } from "../../src/shared/messages";

const OK: Result = {
  ok: true,
  state: { schemaVersion: 1, blockList: [], session: null },
};

describe("createMessageListener", () => {
  it("D5: returns undefined and never replies when the message is refused", () => {
    const listener = createMessageListener(() => null);
    const sendResponse = vi.fn();
    expect(listener({ type: "getState" }, {}, sendResponse)).toBeUndefined();
    expect(sendResponse).not.toHaveBeenCalled();
  });

  it("#7: returns true to keep the channel open, then replies with the result", async () => {
    let answer!: (result: Result) => void;
    const pending = new Promise<Result>((done) => (answer = done));
    const listener = createMessageListener(() => pending);
    const sendResponse = vi.fn();
    expect(listener({ type: "getState" }, {}, sendResponse)).toBe(true);
    expect(sendResponse).not.toHaveBeenCalled(); // not before the task finishes
    answer(OK);
    await pending;
    await Promise.resolve();
    expect(sendResponse).toHaveBeenCalledExactlyOnceWith(OK);
  });

  it("#7: passes the message and sender through to the handler", () => {
    const handle = vi.fn(() => null);
    const sender = {
      id: "abc",
      url: "chrome-extension://abc/popup/popup.html",
    };
    createMessageListener(handle)({ type: "getState" }, sender, vi.fn());
    expect(handle).toHaveBeenCalledWith({ type: "getState" }, sender);
  });

  it("#7: a reply that fails (popup already closed) is logged by type, not left unhandled", async () => {
    const log = { warn: vi.fn() };
    const listener = createMessageListener(() => Promise.resolve(OK), log);
    listener({ type: "getState" }, {}, () => {
      throw new TypeError("popup closed");
    });
    // Let the reply attempt run; vitest fails the run on any unhandled rejection.
    await new Promise((done) => setTimeout(done, 0));
    expect(log.warn).toHaveBeenCalledWith(
      "Could not deliver a reply to the popup",
      { error: "TypeError" },
    );
  });
});
