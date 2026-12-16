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
  await expect(page.locator("#site-list li")).toHaveText([
    "blocked.test",
    "other.test",
  ]);
  await expect(page.locator("#empty")).toBeHidden();
});
