// The Incognito warning (issue #15, S13), with the real chrome.extension.isAllowedIncognitoAccess().
// Playwright's browser loads the extension without "Allow in Incognito", so the warning must show.
// "Allow in Incognito" can't be switched on for a test extension, so the allowed case (S13.2) and a
// failed check replace Chrome's answer in the popup before its script runs. That still exercises the
// popup's real wiring, which the view's unit tests can't reach.
import type { BrowserContext } from "@playwright/test";
import { expect, test } from "./fixtures";

/** Opens the popup with chrome.extension.isAllowedIncognitoAccess() replaced by `answer`. */
async function openPopupAnswering(
  context: BrowserContext,
  extensionId: string,
  answer: "allowed" | "fails",
) {
  await context.addInitScript((mode) => {
    if (typeof chrome === "undefined" || !chrome.extension) return; // only extension pages
    chrome.extension.isAllowedIncognitoAccess = () =>
      mode === "allowed"
        ? Promise.resolve(true)
        : Promise.reject(new TypeError("access check refused"));
  }, answer);
  const popup = await context.newPage();
  const errors: string[] = [];
  popup.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  // Wait for the popup's first answer from the worker, so its start-up script has run.
  await expect(popup.locator("#empty, #site-list li").first()).toBeVisible();
  return { popup, errors };
}

test("S13.1: the popup warns that Incognito isn't allowed and says how to enable it", async ({
  context,
  extensionId,
  serviceWorker,
}) => {
  // Precondition: the real API agrees this browser hasn't allowed Incognito.
  expect(
    await serviceWorker.evaluate(() =>
      chrome.extension.isAllowedIncognitoAccess(),
    ),
  ).toBe(false);

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  const warning = popup.locator("#incognito");
  await expect(warning).toBeVisible();
  await expect(warning).toContainText("Incognito windows aren't blocked");
  await expect(warning).toContainText("Allow in Incognito");
  await expect(warning).toContainText("chrome://extensions");
});

test("S13.2: when Chrome says Incognito is allowed, the popup shows no warning", async ({
  context,
  extensionId,
}) => {
  const { popup } = await openPopupAnswering(context, extensionId, "allowed");
  await expect(popup.locator("#incognito")).toBeHidden();
});

test("S13: if checking Incognito access fails, the popup shows no warning and logs the error type", async ({
  context,
  extensionId,
}) => {
  const { popup, errors } = await openPopupAnswering(
    context,
    extensionId,
    "fails",
  );
  await expect(popup.locator("#incognito")).toBeHidden();
  await expect
    .poll(() => errors.join("\n"))
    .toContain("couldn't check Incognito access");
  expect(errors.join("\n")).toContain("TypeError");
  expect(errors.join("\n")).not.toContain("access check refused");
});
