// The worker's message handling, with fake storage and logging (architecture §1, §4 trust boundary).
import { describe, expect, it } from "vitest";
import { createBackground } from "../../src/background/background";
import { FakeAlarms, FakeRules, FakeTabs } from "../fakes/chrome";
import { FakeLog } from "../fakes/log";
import { FakeStorage } from "../fakes/storage";

const EXTENSION_ID = "abcdefghijklmnopabcdefghijklmnop";
const POPUP_URL = `chrome-extension://${EXTENSION_ID}/popup/popup.html`;
const POPUP = { id: EXTENSION_ID, url: POPUP_URL };
const NOW = 1_800_000_000_000;
const MINUTE = 60_000;

let storage: FakeStorage;
let log: FakeLog;
let rules: FakeRules;
let alarms: FakeAlarms;
let tabs: FakeTabs;
/** Every adapter call, in order, across storage, rules, alarms and tabs. */
let calls: string[];

function setup(raw?: unknown) {
  calls = [];
  storage = new FakeStorage(raw);
  storage.calls = calls;
  log = new FakeLog();
  rules = new FakeRules(calls);
  alarms = new FakeAlarms(calls);
  tabs = new FakeTabs(calls);
  return createBackground({
    storage,
    rules,
    alarms,
    tabs,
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

describe("background: starting a session (S1)", () => {
  const listed = {
    schemaVersion: 1,
    blockList: ["facebook.com"],
    session: null,
  };

  it("S1.1 / S2.4: installs the block rule, saves the session, creates the end alarm, then reloads open tabs", async () => {
    const bg = setup(listed);
    const session = { startedAt: NOW, endsAt: NOW + 25 * MINUTE };
    expect(
      await bg.handleMessage({ type: "startSession", minutes: "25" }, POPUP),
    ).toEqual({ ok: true, state: { ...listed, session } });
    expect(calls).toEqual([
      "setBlockRule",
      "save",
      "createSessionEnd",
      "listTabs",
    ]);
    expect(rules.domains).toEqual(["facebook.com"]);
    expect(storage.raw).toEqual({ ...listed, session });
    expect(alarms.sessionEnd).toBe(session.endsAt);
  });

  it("S1.1: a custom 240-minute session ends 240 minutes from now", async () => {
    const bg = setup(listed);
    await bg.handleMessage({ type: "startSession", minutes: "240" }, POPUP);
    expect(alarms.sessionEnd).toBe(NOW + 240 * MINUTE);
  });

  it("S1.2: invalid minutes start nothing: no rule, no save, no alarm", async () => {
    const bg = setup(listed);
    expect(
      await bg.handleMessage({ type: "startSession", minutes: "241" }, POPUP),
    ).toMatchObject({ ok: false, error: { code: "INVALID_DURATION" } });
    expect(calls).toEqual([]);
    expect(storage.raw).toEqual(listed);
  });

  it("D1: an empty block list starts nothing", async () => {
    const bg = setup();
    expect(
      await bg.handleMessage({ type: "startSession", minutes: "25" }, POPUP),
    ).toMatchObject({ ok: false, error: { code: "EMPTY_LIST" } });
    expect(calls).toEqual([]);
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

describe("background: a failed start leaves nothing behind (#10)", () => {
  const stored = {
    schemaVersion: 1,
    blockList: ["private-diary.com"],
    session: null,
  };
  const start = { type: "startSession", minutes: "25" };

  it("D6: installing the rule fails → BLOCKING_FAILED, nothing saved, no alarm", async () => {
    const bg = setup(stored);
    rules.failNextSet = new Error("rule rejected");
    expect(await bg.handleMessage(start, POPUP)).toMatchObject({
      ok: false,
      error: { code: "BLOCKING_FAILED" },
    });
    expect(calls).toEqual(["setBlockRule"]);
    expect(rules.domains).toBeNull();
    expect(storage.raw).toEqual(stored);
    expect(alarms.sessionEnd).toBeNull();
    expect(log.entries).toEqual([
      {
        level: "error",
        message: "Starting a session failed",
        details: { step: "setBlockRule", error: "Error" },
      },
    ]);
  });

  it("D7: saving the session fails → START_FAILED, rule removed, no session, no alarm", async () => {
    const bg = setup(stored);
    storage.failNextSave = new Error("disk full");
    expect(await bg.handleMessage(start, POPUP)).toMatchObject({
      ok: false,
      error: { code: "START_FAILED" },
    });
    expect(calls).toEqual(["setBlockRule", "save", "removeBlockRule"]);
    expect(rules.domains).toBeNull();
    expect(storage.raw).toEqual(stored);
    expect(alarms.sessionEnd).toBeNull();
  });

  // Undo runs newest first: if the worker dies mid-rollback, what's left is a stray rule (settle
  // removes it, #13), never a saved session without its block.
  it("D7: creating the alarm fails → START_FAILED, saved session cleared, then rule removed", async () => {
    const bg = setup(stored);
    alarms.failNextCreate = new Error("alarm refused");
    expect(await bg.handleMessage(start, POPUP)).toMatchObject({
      ok: false,
      error: { code: "START_FAILED" },
    });
    expect(calls).toEqual([
      "setBlockRule",
      "save",
      "createSessionEnd",
      "save",
      "removeBlockRule",
    ]);
    expect(rules.domains).toBeNull();
    expect(storage.raw).toEqual(stored);
    expect(alarms.sessionEnd).toBeNull();
  });

  it("D12: removing the rule fails during rollback → still START_FAILED, failure logged", async () => {
    const bg = setup(stored);
    storage.failNextSave = new Error("disk full");
    rules.failNextRemove = new Error("remove refused");
    expect(await bg.handleMessage(start, POPUP)).toMatchObject({
      ok: false,
      error: { code: "START_FAILED" },
    });
    expect(storage.raw).toEqual(stored);
    expect(log.entries).toEqual([
      {
        level: "error",
        message: "Rollback step failed",
        details: { step: "removeBlockRule", error: "Error" },
      },
      {
        level: "error",
        message: "Starting a session failed",
        details: { step: "save", error: "Error" },
      },
    ]);
  });

  // A saved session always keeps its block: once an undo fails, older steps stay in place.
  it("D12: clearing the session fails during rollback → still START_FAILED, block kept, failure logged", async () => {
    const bg = setup(stored);
    alarms.failNextCreate = new Error("alarm refused");
    storage.failSaveNumber = { number: 2, error: new Error("disk full") };
    expect(await bg.handleMessage(start, POPUP)).toMatchObject({
      ok: false,
      error: { code: "START_FAILED" },
    });
    expect(calls).toEqual(["setBlockRule", "save", "createSessionEnd", "save"]);
    expect(rules.domains).toEqual(["private-diary.com"]);
    expect(log.entries).toEqual([
      {
        level: "error",
        message: "Rollback step failed",
        details: { step: "restoreState", error: "Error" },
      },
      {
        level: "error",
        message: "Starting a session failed",
        details: { step: "createSessionEnd", error: "Error" },
      },
    ]);
  });

  it("D12: rollback logs only error types, never the domains or error messages", async () => {
    const bg = setup(stored);
    storage.failNextSave = new TypeError("could not save private-diary.com");
    rules.failNextRemove = new RangeError(
      "could not unblock private-diary.com",
    );
    await bg.handleMessage(start, POPUP);
    expect(log.text()).toContain("RangeError");
    expect(log.text()).not.toContain("private-diary.com");
  });

  it("D7: after a failed start, the next start works", async () => {
    const bg = setup(stored);
    alarms.failNextCreate = new Error("alarm refused");
    await bg.handleMessage(start, POPUP);
    expect(await bg.handleMessage(start, POPUP)).toMatchObject({ ok: true });
    expect(rules.domains).toEqual(["private-diary.com"]);
    expect(alarms.sessionEnd).toBe(NOW + 25 * MINUTE);
  });
});

describe("background: tabs already open when a session starts (S2.4)", () => {
  const stored = {
    schemaVersion: 1,
    blockList: ["private-diary.com"],
    session: null,
  };
  const start = { type: "startSession", minutes: "25" };
  const openTabs = [
    { id: 1, url: "https://private-diary.com/today" },
    { id: 2, url: "https://m.private-diary.com/" },
    { id: 3, url: "https://notprivate-diary.com/" },
    { id: 4, url: POPUP_URL },
    { id: 5, url: "chrome://extensions" },
    { id: 6, url: undefined },
  ];

  it("S2.4: reloads only the tabs showing a listed site, after the alarm is set", async () => {
    const bg = setup(stored);
    tabs.open = openTabs;
    expect(await bg.handleMessage(start, POPUP)).toMatchObject({ ok: true });
    expect(tabs.reloaded).toEqual([1, 2]);
    expect(calls).toEqual([
      "setBlockRule",
      "save",
      "createSessionEnd",
      "listTabs",
      "reloadTab",
      "reloadTab",
    ]);
  });

  it("S2.4: a tab that fails to reload is best effort: the others still reload, the session starts, and only the count is logged", async () => {
    const bg = setup(stored);
    tabs.open = openTabs;
    tabs.failReloads.add(1);
    expect(await bg.handleMessage(start, POPUP)).toMatchObject({ ok: true });
    expect(tabs.reloaded).toEqual([2]);
    expect(rules.domains).toEqual(["private-diary.com"]);
    expect(storage.raw).toMatchObject({ session: { startedAt: NOW } });
    expect(log.entries).toEqual([
      {
        level: "warn",
        message: "Some open tabs couldn't be reloaded",
        details: { count: 1 },
      },
    ]);
  });

  it("S2.4: if open tabs can't be listed, the session still starts and the error type is logged", async () => {
    const bg = setup(stored);
    tabs.failNextList = new TypeError("no tabs for private-diary.com");
    expect(await bg.handleMessage(start, POPUP)).toMatchObject({ ok: true });
    expect(alarms.sessionEnd).toBe(NOW + 25 * MINUTE);
    expect(log.entries).toEqual([
      {
        level: "warn",
        message: "Couldn't list open tabs",
        details: { error: "TypeError" },
      },
    ]);
  });

  it("S2.4: tab URLs are never logged or stored", async () => {
    const bg = setup(stored);
    tabs.open = openTabs;
    tabs.failReloads.add(1).add(2);
    await bg.handleMessage(start, POPUP);
    expect(log.text()).not.toContain("private-diary.com");
    expect(JSON.stringify(storage.raw)).not.toContain("/today");
  });

  it("S2.4 / D7: a start that fails and rolls back reloads no tabs", async () => {
    const bg = setup(stored);
    tabs.open = openTabs;
    alarms.failNextCreate = new Error("alarm refused");
    expect(await bg.handleMessage(start, POPUP)).toMatchObject({
      ok: false,
      error: { code: "START_FAILED" },
    });
    expect(calls).not.toContain("listTabs");
    expect(tabs.reloaded).toEqual([]);
  });

  it("S2.3: list commands never touch open tabs", async () => {
    const bg = setup(stored);
    tabs.open = openTabs;
    await bg.handleMessage({ type: "addSite", input: "example.com" }, POPUP);
    await bg.handleMessage({ type: "getState" }, POPUP);
    expect(calls).not.toContain("listTabs");
  });
});

describe("background: the lock while a session is active (S3)", () => {
  const running = {
    schemaVersion: 1,
    blockList: ["facebook.com"],
    session: { startedAt: NOW - MINUTE, endsAt: NOW + 24 * MINUTE },
  };

  it("S3.2: refuses to add or remove a site, saves nothing and touches no rule, alarm or tab", async () => {
    for (const command of [
      { type: "addSite", input: "instagram.com" },
      { type: "removeSite", domain: "facebook.com" },
    ]) {
      const bg = setup(structuredClone(running));
      const result = await bg.handleMessage(command, POPUP);
      expect(result, command.type).toMatchObject({
        ok: false,
        error: { code: "SESSION_ACTIVE" },
      });
      expect(storage.saves).toBe(0);
      expect(calls).toEqual([]);
      expect(await bg.handleMessage({ type: "getState" }, POPUP)).toEqual({
        ok: true,
        state: running,
      });
    }
  });

  it("§4: refuses to start a second session and leaves the running one as it was", async () => {
    const bg = setup(structuredClone(running));
    expect(
      await bg.handleMessage({ type: "startSession", minutes: "90" }, POPUP),
    ).toMatchObject({ ok: false, error: { code: "SESSION_ACTIVE" } });
    expect(calls).toEqual([]);
    expect(alarms.sessionEnd).toBeNull();
  });
});
