// The worker's message handling, with fake storage and logging (architecture §1, §4 trust boundary).
import { describe, expect, it } from "vitest";
import { createBackground } from "../../src/background/background";
import { FakeLog } from "../fakes/log";
import { FakeStorage } from "../fakes/storage";

const EXTENSION_ID = "abcdefghijklmnopabcdefghijklmnop";
const POPUP_URL = `chrome-extension://${EXTENSION_ID}/popup/popup.html`;
const POPUP = { id: EXTENSION_ID, url: POPUP_URL };
const NOW = 1_800_000_000_000;

let storage: FakeStorage;
let log: FakeLog;

function setup(raw?: unknown) {
  storage = new FakeStorage(raw);
  log = new FakeLog();
  return createBackground({
    storage,
    log,
    clock: { now: () => NOW },
    extensionId: EXTENSION_ID,
    popupUrl: POPUP_URL,
  });
}

describe("background: getState", () => {
  it("#7: answers getState from the popup with the default state when storage is empty", async () => {
    const bg = setup();
    expect(await bg.handleMessage({ type: "getState" }, POPUP)).toEqual({
      ok: true,
      state: { schemaVersion: 1, blockList: [], session: null },
    });
    expect(storage.saves).toBe(0); // reading never writes
  });

  it("#7: re-reads storage on every task (no in-memory cache)", async () => {
    const bg = setup();
    await bg.handleMessage({ type: "getState" }, POPUP);
    storage.raw = {
      schemaVersion: 1,
      blockList: ["facebook.com"],
      session: null,
    };
    const result = await bg.handleMessage({ type: "getState" }, POPUP);
    expect(result).toEqual({
      ok: true,
      state: { schemaVersion: 1, blockList: ["facebook.com"], session: null },
    });
    expect(storage.loads).toBe(2);
  });

  it("D10: uses the safe default for corrupt storage, logs it, and keeps running", async () => {
    const bg = setup("garbage");
    const result = await bg.handleMessage({ type: "getState" }, POPUP);
    expect(result).toEqual({
      ok: true,
      state: { schemaVersion: 1, blockList: [], session: null },
    });
    expect(log.entries.some((e) => e.level === "error")).toBe(true);
    expect(await bg.handleMessage({ type: "getState" }, POPUP)).toMatchObject({
      ok: true,
    });
  });

  it("D10: drops invalid stored domains and logs only how many, never the values", async () => {
    const bg = setup({
      schemaVersion: 1,
      blockList: ["facebook.com", "secret-diary entry", "FACEBOOK.com"],
      session: null,
    });
    const result = await bg.handleMessage({ type: "getState" }, POPUP);
    expect(result).toMatchObject({
      ok: true,
      state: { blockList: ["facebook.com"] },
    });
    expect(log.entries).toContainEqual(
      expect.objectContaining({ details: { count: 2 } }),
    );
    expect(log.text()).not.toContain("secret-diary");
    expect(log.text()).not.toContain("FACEBOOK");
  });
});

describe("background: commands not built yet", () => {
  // Placeholder pinned on purpose: replace with real behavior in #9 (startSession).
  it("#7: answers startSession with INTERNAL_ERROR and changes nothing", async () => {
    const stored = {
      schemaVersion: 1,
      blockList: ["facebook.com"],
      session: null,
    };
    const bg = setup(stored);
    expect(
      await bg.handleMessage({ type: "startSession", minutes: "25" }, POPUP),
    ).toMatchObject({ ok: false, error: { code: "INTERNAL_ERROR" } });
    expect(storage.saves).toBe(0);
    expect(storage.raw).toEqual(stored);
  });
});

describe("background: managing the block list (S4)", () => {
  const listed = (blockList: string[]) => ({
    schemaVersion: 1,
    blockList,
    session: null,
  });

  it("S4.1: addSite saves the normalized domain and returns the new state", async () => {
    const bg = setup(listed(["facebook.com"]));
    const result = await bg.handleMessage(
      { type: "addSite", input: " https://WWW.Instagram.com/ " },
      POPUP,
    );
    expect(result).toEqual({
      ok: true,
      state: listed(["facebook.com", "instagram.com"]),
    });
    expect(storage.saves).toBe(1);
    expect(storage.raw).toEqual(listed(["facebook.com", "instagram.com"]));
  });

  it("S4.2: a rejected add returns the error and saves nothing", async () => {
    const bg = setup(listed(["facebook.com"]));
    expect(
      await bg.handleMessage({ type: "addSite", input: "hello" }, POPUP),
    ).toMatchObject({ ok: false, error: { code: "INVALID_DOMAIN" } });
    expect(storage.saves).toBe(0);
  });

  it("S4.4: removeSite saves the shorter list, so it stays removed for later tasks", async () => {
    const bg = setup(listed(["facebook.com", "instagram.com"]));
    expect(
      await bg.handleMessage(
        { type: "removeSite", domain: "facebook.com" },
        POPUP,
      ),
    ).toEqual({ ok: true, state: listed(["instagram.com"]) });
    expect(await bg.handleMessage({ type: "getState" }, POPUP)).toEqual({
      ok: true,
      state: listed(["instagram.com"]),
    });
  });

  it("D3: removing a domain that isn't listed returns NOT_FOUND and saves nothing", async () => {
    const bg = setup(listed(["facebook.com"]));
    expect(
      await bg.handleMessage(
        { type: "removeSite", domain: "amazon.com" },
        POPUP,
      ),
    ).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(storage.saves).toBe(0);
  });

  it("D14: a failed save returns INTERNAL_ERROR, keeps the old list, and the next add works", async () => {
    const bg = setup(listed(["facebook.com"]));
    storage.failNextSave = new Error("disk full");
    expect(
      await bg.handleMessage(
        { type: "addSite", input: "instagram.com" },
        POPUP,
      ),
    ).toMatchObject({ ok: false, error: { code: "INTERNAL_ERROR" } });
    expect(storage.raw).toEqual(listed(["facebook.com"]));
    expect(
      await bg.handleMessage(
        { type: "addSite", input: "instagram.com" },
        POPUP,
      ),
    ).toEqual({ ok: true, state: listed(["facebook.com", "instagram.com"]) });
  });

  it("#8: never logs the domains being added or removed", async () => {
    const bg = setup(listed([]));
    await bg.handleMessage(
      { type: "addSite", input: "private-diary.com" },
      POPUP,
    );
    await bg.handleMessage(
      { type: "addSite", input: "private-diary.com" },
      POPUP,
    );
    await bg.handleMessage(
      { type: "removeSite", domain: "private-diary.com" },
      POPUP,
    );
    expect(log.text()).not.toContain("private-diary");
  });
});

describe("background: malformed messages (D4)", () => {
  it("D4: returns INVALID_COMMAND for malformed messages and leaves state unchanged", async () => {
    const stored = {
      schemaVersion: 1,
      blockList: ["facebook.com"],
      session: null,
    };
    const bg = setup(stored);
    for (const message of [
      undefined,
      "getState",
      { type: "stopSession" },
      { type: "addSite", input: 5 },
    ]) {
      const result = await bg.handleMessage(message, POPUP);
      expect(result, JSON.stringify(message)).toMatchObject({
        ok: false,
        error: { code: "INVALID_COMMAND" },
      });
    }
    expect(storage.loads).toBe(0); // rejected before any storage access
    expect(storage.saves).toBe(0);
    expect(storage.raw).toEqual(stored);
  });

  it("D4: answers a malformed message at once, even while another task is still running", async () => {
    const bg = setup();
    const release = storage.holdLoads();
    const slow = bg.handleMessage({ type: "getState" }, POPUP);
    expect(await bg.handleMessage({ type: "nope" }, POPUP)).toMatchObject({
      ok: false,
      error: { code: "INVALID_COMMAND" },
    });
    release();
    expect(await slow).toMatchObject({ ok: true });
  });
});

describe("background: trust boundary (D5)", () => {
  const refused = [
    {
      name: "another extension",
      sender: { id: "otherextensionidotherextensionid", url: POPUP_URL },
    },
    {
      name: "another page of this extension",
      sender: {
        id: EXTENSION_ID,
        url: `chrome-extension://${EXTENSION_ID}/options.html`,
      },
    },
    {
      name: "a look-alike popup path",
      sender: { id: EXTENSION_ID, url: `${POPUP_URL}.evil.html` },
    },
    { name: "a sender with no URL", sender: { id: EXTENSION_ID } },
    { name: "a sender with no ID", sender: { url: POPUP_URL } },
    { name: "a malformed URL", sender: { id: EXTENSION_ID, url: "not a url" } },
  ];

  for (const { name, sender } of refused) {
    it(`D5: ignores a message from ${name}: no response, state untouched, refusal logged without URLs`, async () => {
      const bg = setup({
        schemaVersion: 1,
        blockList: ["facebook.com"],
        session: null,
      });
      expect(bg.handleMessage({ type: "getState" }, sender)).toBeNull();
      expect(storage.loads).toBe(0);
      expect(storage.saves).toBe(0);
      expect(log.entries).toHaveLength(1);
      expect(log.text()).not.toContain("chrome-extension://");
      expect(log.text()).not.toContain("not a url");
    });
  }

  it("D5: accepts the popup even with a query string or fragment", async () => {
    const bg = setup();
    expect(
      await bg.handleMessage(
        { type: "getState" },
        { id: EXTENSION_ID, url: `${POPUP_URL}?x=1#top` },
      ),
    ).toMatchObject({
      ok: true,
    });
  });
});

describe("background: unexpected failures (D14)", () => {
  it("D14: a task that throws gets INTERNAL_ERROR, is logged, and the next command still works", async () => {
    const bg = setup();
    storage.failNextLoad = new Error("disk on fire");
    expect(await bg.handleMessage({ type: "getState" }, POPUP)).toMatchObject({
      ok: false,
      error: { code: "INTERNAL_ERROR" },
    });
    expect(log.entries.some((e) => e.level === "error")).toBe(true);
    expect(await bg.handleMessage({ type: "getState" }, POPUP)).toMatchObject({
      ok: true,
    });
  });

  it("D14: logs only the error's type, never its message (it could contain a typed domain)", async () => {
    const bg = setup();
    storage.failNextLoad = new TypeError("could not block private-diary.com");
    await bg.handleMessage({ type: "getState" }, POPUP);
    expect(log.text()).toContain("TypeError");
    expect(log.text()).not.toContain("private-diary.com");
  });
});
