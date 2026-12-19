// Starting a session end to end (issue #9, S1): popup → worker → real DNR rule + storage + alarm.
import type { BrowserContext, Page, Worker } from "@playwright/test";
import { expect, test } from "./fixtures";

const MINUTE = 60_000;

type Popup = {
  context: BrowserContext;
  extensionId: string;
  serviceWorker: Worker;
};

/** Seeds the block list (test-only, like editing storage in DevTools) and opens the popup. */
async function openPopup(
  { context, extensionId, serviceWorker }: Popup,
  blockList: string[],
): Promise<Page> {
  await serviceWorker.evaluate(
    (list) =>
      chrome.storage.local.set({
        state: { schemaVersion: 1, blockList: list, session: null },
      }),
    blockList,
  );
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await expect(page.locator("#site-list li")).toHaveCount(blockList.length);
  return page;
}

/** The stored session, read through the worker. */
const storedSession = (serviceWorker: Worker) =>
  serviceWorker.evaluate(async () => {
    const { state } = await chrome.storage.local.get("state");
    return (state as { session: { startedAt: number; endsAt: number } | null })
      .session;
  });

test("S1.1: a preset starts a session that blocks listed sites right away", async ({
  context,
  extensionId,
  serviceWorker,
  port,
  requestedHosts,
}) => {
  const popup = await openPopup({ context, extensionId, serviceWorker }, [
    "blocked.test",
  ]);
  await popup.getByRole("button", { name: "Start 25 min" }).click();
  await expect(popup.locator("#session")).toHaveText(
    "A study session is running.",
  );

  const session = await storedSession(serviceWorker);
  expect(session).not.toBeNull();
  expect(session!.endsAt - session!.startedAt).toBe(25 * MINUTE);
  const alarm = await serviceWorker.evaluate(() =>
    chrome.alarms.get("session-end"),
  );
  expect(alarm?.scheduledTime).toBe(session!.endsAt);

  const page = await context.newPage();
  await expect(page.goto(`http://blocked.test:${port}/`)).rejects.toThrow(
    /ERR_BLOCKED_BY_CLIENT/,
  );
  expect(requestedHosts).not.toContain("blocked.test");
  // A fresh tab: the blocked tab is still loading its error page, which would cancel this navigation.
  const control = await (
    await context.newPage()
  ).goto(`http://notblocked.test:${port}/`);
  expect(control?.status()).toBe(200);
});

test("S1.1: a custom duration starts a session of that length", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const popup = await openPopup({ context, extensionId, serviceWorker }, [
    "blocked.test",
  ]);
  await popup.getByLabel("Custom minutes").fill("45");
  await popup.getByRole("button", { name: "Start", exact: true }).click();
  await expect(popup.locator("#session")).toHaveText(
    "A study session is running.",
  );
  const session = await storedSession(serviceWorker);
  expect(session!.endsAt - session!.startedAt).toBe(45 * MINUTE);
});

test("S1.2: an invalid custom duration shows an error and starts nothing", async ({
  context,
  extensionId,
  serviceWorker,
  port,
}) => {
  const popup = await openPopup({ context, extensionId, serviceWorker }, [
    "blocked.test",
  ]);
  await popup.getByLabel("Custom minutes").fill("4");
  await popup.getByRole("button", { name: "Start", exact: true }).click();
  await expect(popup.locator("#error")).toHaveText(
    /whole minutes from 5 to 240/,
  );
  await expect(popup.locator("#session")).toBeHidden();
  expect(await storedSession(serviceWorker)).toBeNull();
  const page = await context.newPage();
  expect((await page.goto(`http://blocked.test:${port}/`))?.status()).toBe(200);
});

test("D1: starting with an empty block list shows an error", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const popup = await openPopup({ context, extensionId, serviceWorker }, []);
  await popup.getByRole("button", { name: "Start 25 min" }).click();
  await expect(popup.locator("#error")).toHaveText(
    "Add at least one site first.",
  );
  expect(await storedSession(serviceWorker)).toBeNull();
});
