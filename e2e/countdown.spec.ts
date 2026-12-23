// The countdown and the end of a session with the popup open (issue #14, S6).
import type { Worker } from "@playwright/test";
import { expect, test } from "./fixtures";

/** Seeds a session ending in `ms`, with its rule and alarm (test-only, like DevTools access). */
async function seedSessionEndingIn(worker: Worker, ms: number) {
  await worker.evaluate(async (inMs) => {
    const endsAt = Date.now() + inMs;
    await chrome.storage.local.set({
      state: {
        schemaVersion: 1,
        blockList: ["blocked.test"],
        session: { startedAt: endsAt - 5 * 60_000, endsAt },
      },
    });
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [1],
      addRules: [
        {
          id: 1,
          priority: 1,
          action: { type: chrome.declarativeNetRequest.RuleActionType.BLOCK },
          condition: {
            requestDomains: ["blocked.test"],
            resourceTypes: [
              chrome.declarativeNetRequest.ResourceType.MAIN_FRAME,
            ],
          },
        },
      ],
    });
    await chrome.alarms.create("session-end", { when: endsAt });
  }, ms);
}

test("S6.1: the popup shows the time left as mm:ss and counts down", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  await serviceWorker.evaluate(() =>
    chrome.storage.local.set({
      state: { schemaVersion: 1, blockList: ["blocked.test"], session: null },
    }),
  );
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await expect(popup.locator("#countdown")).toBeHidden();
  await popup.getByRole("button", { name: "Start 25 min" }).click();

  const countdown = popup.locator("#countdown");
  await expect(countdown).toHaveText(/^Time left: (25:00|24:5\d)$/);
  const first = await countdown.textContent();
  await expect(countdown).not.toHaveText(first ?? "", { timeout: 3_000 });
  await expect(countdown).toHaveText(/^Time left: 24:5\d$/);
});

test("S6.2: at 0 with the popup open, the session ends, the controls unlock, the site loads and one notification shows", async ({
  context,
  extensionId,
  serviceWorker,
  port,
}) => {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await expect(popup.locator("#empty")).toBeVisible(); // start-up tasks done
  await seedSessionEndingIn(serviceWorker, 6_000);
  await popup.reload();

  await expect(popup.locator("#countdown")).toHaveText(
    /^Time left: 00:0[1-6]$/,
  );
  // Playwright reads only real controls as disabled, so check a button inside the locked fieldset.
  const start = popup.getByRole("button", { name: "Start 25 min" });
  await expect(start).toBeDisabled();

  // No click or reopen: the popup asks the worker again on its own, either from its tick at 0 or
  // because the alarm's end changed storage. Each path alone unlocks it; needsRefresh is unit-tested.
  await expect(start).toBeEnabled({ timeout: 15_000 });
  await expect(popup.locator("#countdown")).toBeHidden();
  await expect(popup.locator("#session")).toBeHidden();

  // The popup unlocks by its own clock at the end time, so wait for the worker's side of the end.
  await expect
    .poll(() =>
      serviceWorker.evaluate(
        async () =>
          (
            (await chrome.storage.local.get("state")).state as
              { session: unknown } | undefined
          )?.session,
      ),
    )
    .toBeNull();
  await expect
    .poll(() =>
      serviceWorker.evaluate(
        async () => Object.keys(await chrome.notifications.getAll()).length,
      ),
    )
    .toBe(1);
  const page = await context.newPage();
  await expect
    .poll(
      async () =>
        (
          await page.goto(`http://blocked.test:${port}/`).catch(() => null)
        )?.status() ?? 0,
    )
    .toBe(200);
});
