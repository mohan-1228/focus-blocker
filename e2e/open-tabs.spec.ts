// Blocking during a real session (issue #11, S2): sessions started through the real popup and
// worker block listed sites and their subdomains, leave others alone, and block tabs already open.
import type { BrowserContext, Page, Worker } from "@playwright/test";
import { expect, test } from "./fixtures";

type Extension = {
  context: BrowserContext;
  extensionId: string;
  serviceWorker: Worker;
};

/** Seeds the block list (test-only, like editing storage in DevTools) and opens the popup. */
async function openPopup(
  { context, extensionId, serviceWorker }: Extension,
  blockList: string[],
): Promise<Page> {
  await serviceWorker.evaluate(
    (list) =>
      chrome.storage.local.set({
        state: { schemaVersion: 1, blockList: list, session: null },
      }),
    blockList,
  );
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await expect(popup.locator("#site-list li")).toHaveCount(blockList.length);
  return popup;
}

/** Starts a 25-minute session from the popup and waits until the worker reports it. */
async function startSession(popup: Page): Promise<void> {
  await popup.getByRole("button", { name: "Start 25 min" }).click();
  await expect(popup.locator("#session")).toHaveText(
    "A study session is running.",
  );
}

test("S2.1: a listed site, its www. form with a path, and a subdomain don't load during a session", async ({
  context,
  extensionId,
  serviceWorker,
  port,
  requestedHosts,
}) => {
  await startSession(
    await openPopup({ context, extensionId, serviceWorker }, ["blocked.test"]),
  );
  for (const url of [
    `http://blocked.test:${port}/`,
    `http://www.blocked.test:${port}/x`,
    `http://m.blocked.test:${port}/`,
  ]) {
    // A fresh tab each time: a blocked tab is still showing its error page.
    const page = await context.newPage();
    await expect(page.goto(url), url).rejects.toThrow(/ERR_BLOCKED_BY_CLIENT/);
  }
  expect(
    requestedHosts.filter(
      (host) => host === "blocked.test" || host.endsWith(".blocked.test"),
    ),
  ).toEqual([]);
});

test("S2.2: unlisted and look-alike sites load normally during a session", async ({
  context,
  extensionId,
  serviceWorker,
  port,
}) => {
  await startSession(
    await openPopup({ context, extensionId, serviceWorker }, ["blocked.test"]),
  );
  for (const host of ["notblocked.test", "blocked.test.evil.test"]) {
    const page = await context.newPage();
    const response = await page.goto(`http://${host}:${port}/`);
    expect(response?.status(), host).toBe(200);
    await expect(page.locator("#host")).toHaveText(host);
  }
});

test("S2.3: with no session running, a listed site loads normally", async ({
  context,
  extensionId,
  serviceWorker,
  port,
}) => {
  await openPopup({ context, extensionId, serviceWorker }, ["blocked.test"]);
  const page = await context.newPage();
  const response = await page.goto(`http://blocked.test:${port}/`);
  expect(response?.status()).toBe(200);
});

test("S2.4: a tab already showing a listed site is blocked as soon as the session starts", async ({
  context,
  extensionId,
  serviceWorker,
  port,
  requestedHosts,
}) => {
  // Open the listed site first, while no session is running: it loads.
  const tab = await context.newPage();
  await tab.goto(`http://blocked.test:${port}/`);
  await expect(tab.locator("#host")).toHaveText("blocked.test");
  const unlisted = await context.newPage();
  await unlisted.goto(`http://notblocked.test:${port}/`);
  // Count page loads from here on, to prove which tabs the worker reloaded.
  let unlistedLoads = 0;
  unlisted.on("load", () => unlistedLoads++);
  const requestsBefore = requestedHosts.length;

  await startSession(
    await openPopup({ context, extensionId, serviceWorker }, ["blocked.test"]),
  );

  // The worker reloads the tab; the reload is blocked, so the page content is gone and the
  // request never reached the server.
  await expect(tab.locator("#host")).toHaveCount(0);
  // The worker replies only after its reloads were issued, so by now a wrong reload would show.
  const after = requestedHosts.slice(requestsBefore);
  expect(after).not.toContain("blocked.test");
  // The unlisted tab is left alone: not reloaded (a load count, since Chrome's own favicon fetch
  // also reaches the server), still showing its page.
  expect(unlistedLoads).toBe(0);
  await expect(unlisted.locator("#host")).toHaveText("notblocked.test");
});
