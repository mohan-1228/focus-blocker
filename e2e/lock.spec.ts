// The lock during a session (issue #12, S3): once a session starts, the popup offers no way to
// stop it or edit the list, and the worker refuses the commands even if they bypass the buttons.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures";

/** Every button and field in the popup: none of them may stay usable mid-session. */
async function expectAllDisabled(popup: Page, disabled: boolean) {
  const controls = await popup.locator("button, input").all();
  // 3 presets, minutes, Start, site, Add, and at least one Remove.
  expect(controls.length).toBeGreaterThanOrEqual(8);
  for (const control of controls) {
    const name = await control.evaluate(
      (element) => element.id || element.textContent || element.outerHTML,
    );
    if (disabled) await expect(control, name).toBeDisabled();
    else await expect(control, name).toBeEnabled();
  }
}

test("S3.1 / S3.2: during a session every start, add and remove control is disabled and there is no stop control", async ({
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
  await expect(popup.locator("#site-list li")).toHaveCount(1);
  await expectAllDisabled(popup, false);

  await popup.getByRole("button", { name: "Start 25 min" }).click();
  await expect(popup.locator("#session")).toHaveText(
    "A study session is running.",
  );

  await expectAllDisabled(popup, true);
  // The clicked button is disabled now, so focus moves to the session message instead of the page.
  await expect(popup.locator("#session")).toBeFocused();
  await expect(
    popup.getByRole("button", { name: /stop|end|cancel|quit|pause|give up/i }),
  ).toHaveCount(0);

  // Reopening the popup shows the same lock: it comes from the stored session, not this page.
  const reopened = await context.newPage();
  await reopened.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await expect(reopened.locator("#site-list li")).toHaveCount(1);
  await expectAllDisabled(reopened, true);
});

test("S3.2: the worker refuses list edits and a second start sent around the disabled buttons", async ({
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
  await popup.getByRole("button", { name: "Start 25 min" }).click();
  await expect(popup.locator("#session")).toHaveText(
    "A study session is running.",
  );
  const before = await serviceWorker.evaluate(() =>
    chrome.storage.local.get("state"),
  );

  // Like someone typing chrome.runtime.sendMessage into the popup's DevTools console.
  const codes = await popup.evaluate(async () => {
    const replies = await Promise.all(
      [
        { type: "addSite", input: "instagram.com" },
        { type: "removeSite", domain: "blocked.test" },
        { type: "startSession", minutes: "5" },
      ].map((command) => chrome.runtime.sendMessage(command)),
    );
    return replies.map(
      (reply: { ok: boolean; error?: { code: string } }) =>
        reply.ok || reply.error?.code,
    );
  });

  expect(codes).toEqual(["SESSION_ACTIVE", "SESSION_ACTIVE", "SESSION_ACTIVE"]);
  expect(
    await serviceWorker.evaluate(() => chrome.storage.local.get("state")),
  ).toEqual(before);
});
