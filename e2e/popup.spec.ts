// Issue #7 walking skeleton, end to end: popup → message → worker → storage → popup.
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
  await page.getByRole("button", { name: "Add" }).click();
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
  await page.getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("alert")).not.toBeEmpty();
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
