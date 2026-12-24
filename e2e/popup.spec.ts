// Popup end to end (issues #7, #8): popup → message → worker → storage → popup.
import type { BrowserContext, Page, Worker } from "@playwright/test";
import { expect, test } from "./fixtures";

test("#7: the popup opens and shows an empty block list", async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await expect(page.locator("#empty")).toHaveText(
    "No sites on your block list yet.",
  );
  await expect(page.locator("#site-list li")).toHaveCount(0);
});

test("#7: the popup shows the block list stored by the worker", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  // Test-only seeding, the same as editing storage in DevTools.
  await serviceWorker.evaluate(() =>
    chrome.storage.local.set({
      state: {
        schemaVersion: 1,
        blockList: ["blocked.test", "other.test"],
        session: null,
      },
    }),
  );
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await expect(page.locator("#site-list .site-name")).toHaveText([
    "blocked.test",
    "other.test",
  ]);
  await expect(page.locator("#empty")).toBeHidden();
});

test("S4.1: adding a site in the popup lists it normalized and keeps it after reopening", async ({
  context,
  extensionId,
}) => {
  const popupUrl = `chrome-extension://${extensionId}/popup/popup.html`;
  const page = await context.newPage();
  await page.goto(popupUrl);
  await page.getByLabel("Site to block").fill(" https://WWW.Instagram.com/ ");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.locator("#site-list .site-name")).toHaveText([
    "instagram.com",
  ]);
  await expect(page.getByLabel("Site to block")).toHaveValue(""); // cleared after a successful add
  await page.reload();
  await expect(page.locator("#site-list .site-name")).toHaveText([
    "instagram.com",
  ]);
});

test("S4.2: an invalid entry shows an error and leaves the list unchanged", async ({
  context,
  extensionId,
}) => {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await page.getByLabel("Site to block").fill("hello");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(/Enter a website/);
  await expect(page.locator("#site-list li")).toHaveCount(0);
});

test("S4.4: removing a site in the popup takes it off the list for good", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await serviceWorker.evaluate(() =>
    chrome.storage.local.set({
      state: {
        schemaVersion: 1,
        blockList: ["blocked.test", "other.test"],
        session: null,
      },
    }),
  );
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await page.getByRole("button", { name: "Remove blocked.test" }).click();
  await expect(page.locator("#site-list .site-name")).toHaveText([
    "other.test",
  ]);
  await page.reload();
  await expect(page.locator("#site-list .site-name")).toHaveText([
    "other.test",
  ]);
});

/**
 * Checks the alert stays empty once every reply has arrived and the alert's announce delay
 * (50 ms in popup.ts) has passed. An auto-retrying check alone would pass before a late error appears.
 */
async function expectNoErrorAfterReplies(page: Page) {
  await page.waitForTimeout(300);
  expect(await page.getByRole("alert").textContent()).toBe("");
}

/** Opens the popup with `blockList` already stored. */
async function openPopup(
  {
    context,
    extensionId,
    serviceWorker,
  }: { context: BrowserContext; extensionId: string; serviceWorker: Worker },
  blockList: string[],
) {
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

test("S4.3: adding a duplicate shows an error and keeps the list", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const page = await openPopup({ context, extensionId, serviceWorker }, [
    "instagram.com",
  ]);
  await page.getByLabel("Site to block").fill("WWW.instagram.com");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(/already on your list/);
  await expect(page.locator("#site-list .site-name")).toHaveText([
    "instagram.com",
  ]);
  await expect(page.getByLabel("Site to block")).toHaveValue(
    "WWW.instagram.com",
  ); // kept so it can be fixed
});

test("#8: a double click on Add adds the site once and shows no error", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const page = await openPopup({ context, extensionId, serviceWorker }, []);
  await page.getByLabel("Site to block").fill("instagram.com");
  await page.getByRole("button", { name: "Add", exact: true }).dblclick();
  await expect(page.locator("#site-list .site-name")).toHaveText([
    "instagram.com",
  ]);
  await expectNoErrorAfterReplies(page);
});

test("#8: a double click on Remove removes the site and shows no error", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const page = await openPopup({ context, extensionId, serviceWorker }, [
    "blocked.test",
    "other.test",
  ]);
  await page.getByRole("button", { name: "Remove blocked.test" }).dblclick();
  await expect(page.locator("#site-list .site-name")).toHaveText([
    "other.test",
  ]);
  await expectNoErrorAfterReplies(page);
});

test("#8: after a remove, keyboard focus moves to the next Remove button, then to the input", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const page = await openPopup({ context, extensionId, serviceWorker }, [
    "blocked.test",
    "other.test",
  ]);
  await page.getByRole("button", { name: "Remove blocked.test" }).click();
  await expect(
    page.getByRole("button", { name: "Remove other.test" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("#site-list li")).toHaveCount(0);
  await expect(page.getByLabel("Site to block")).toBeFocused();
});

test("#8: the error is announced from an always-present alert and tied to the input", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const page = await openPopup({ context, extensionId, serviceWorker }, []);
  const input = page.getByLabel("Site to block");
  // The live region exists (empty) before anything goes wrong, so screen readers pick up changes.
  await expect(page.getByRole("alert")).toBeAttached();
  await expect(page.getByRole("alert")).toBeEmpty();
  await expect(input).not.toHaveAttribute("aria-invalid", "true");

  await input.fill("hello");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(/Enter a website/);
  await expect(input).toHaveAttribute("aria-invalid", "true");
  await expect(input).toHaveAttribute("aria-describedby", "error");

  await input.fill("instagram.com");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("alert")).toBeEmpty();
  await expect(input).not.toHaveAttribute("aria-invalid", "true");
});

/** Longer than two of the popup's 1-second ticks, to prove a tick changes nothing. */
const TWO_TICKS_MS = 2_500;

/** How many times the alert changed since the observer in the test below started counting. */
function readAlertChanges(page: Page): Promise<number> {
  return page.evaluate(
    () => (window as unknown as { alertChanges: number }).alertChanges,
  );
}

test("#8 / S6: an error is announced once, not again on every countdown tick, and its field stays marked invalid", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const page = await openPopup({ context, extensionId, serviceWorker }, []);
  const input = page.getByLabel("Site to block");
  await input.fill("hello");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(/Enter a website/);

  // Count every change to the alert from now on: each one is a new announcement.
  await page.evaluate(() => {
    const counter = window as unknown as { alertChanges: number };
    counter.alertChanges = 0;
    new MutationObserver(() => (counter.alertChanges += 1)).observe(
      document.getElementById("error")!,
      { childList: true, characterData: true, subtree: true },
    );
  });
  await page.waitForTimeout(TWO_TICKS_MS);
  expect(await readAlertChanges(page)).toBe(0);
  await expect(page.getByRole("alert")).toHaveText(/Enter a website/);
  await expect(input).toHaveAttribute("aria-invalid", "true");

  // The same error from a new click is still announced again.
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect.poll(() => readAlertChanges(page)).toBeGreaterThan(0);
  await expect(page.getByRole("alert")).toHaveText(/Enter a website/);
});

test("#8 / S6: keyboard focus on a Remove button survives the countdown ticks", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  const page = await openPopup({ context, extensionId, serviceWorker }, [
    "facebook.com",
  ]);
  const remove = page.getByRole("button", { name: "Remove facebook.com" });
  await remove.focus();
  await page.waitForTimeout(TWO_TICKS_MS);
  await expect(remove).toBeFocused();
});
