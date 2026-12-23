// Sessions survive restarts and end cleanly (issue #13, S5): closing Chrome, reloading the
// extension or the worker being stopped is no escape, and an expired session always ends.
import type { BrowserContext, Page, Worker } from "@playwright/test";
import {
  expect,
  launchExtension,
  test,
  type LaunchedExtension,
} from "./fixtures";

const MINUTE = 60_000;

/** Launches the extension on `profileDir`, runs `body`, and always closes the browser. */
async function withBrowser<T>(
  profileDir: string,
  body: (launched: LaunchedExtension) => Promise<T>,
): Promise<T> {
  const launched = await launchExtension(profileDir);
  try {
    return await body(launched);
  } finally {
    await launched.context.close();
  }
}

/** Seeds the list (test-only, like DevTools), then starts a 25-minute session from the real popup. */
async function startFromPopup({
  context,
  extensionId,
  serviceWorker,
}: LaunchedExtension) {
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
  await popup.close();
}

/**
 * Waits until the worker's start-up reconcile has finished, so test-only seeding can't race it (it
 * could otherwise remove a seeded rule as stray). The popup's getState joins the same queue, so once
 * the popup shows its list, every earlier task is done.
 */
async function untilIdle(context: BrowserContext, extensionId: string) {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  await expect(popup.locator("#empty, #site-list li").first()).toBeVisible();
  await popup.close();
}

/** Simulates Chrome losing the block rule and the alarm (neither is guaranteed across restarts). */
async function loseRuleAndAlarm(worker: Worker) {
  await worker.evaluate(async () => {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [1],
    });
    await chrome.alarms.clear("session-end");
  });
}

type Snapshot = {
  session: { startedAt: number; endsAt: number } | null;
  ruleDomains: string[] | null;
  alarmAt: number | null;
  /** Always 0 until #14 adds the "Session complete" notification; here it proves the end is silent (D9). */
  notifications: number;
};

/**
 * What the extension has in place right now (test-only). Reads through the worker, or through an
 * extension page, which has the same chrome.* access: Playwright doesn't report an extension worker
 * that restarts after launch, so a restarted one can't be evaluated directly.
 */
async function snapshot(from: Worker | Page): Promise<Snapshot> {
  const read = async (): Promise<Snapshot> => {
    const { state } = await chrome.storage.local.get("state");
    const rules = await chrome.declarativeNetRequest.getDynamicRules();
    const alarm = await chrome.alarms.get("session-end");
    const notifications = await chrome.notifications.getAll();
    return {
      session:
        (state as { session: Snapshot["session"] } | undefined)?.session ??
        null,
      ruleDomains:
        rules.find((rule) => rule.id === 1)?.condition.requestDomains ?? null,
      alarmAt: alarm?.scheduledTime ?? null,
      notifications: Object.keys(notifications).length,
    };
  };
  // Worker.evaluate takes the same function; the cast only joins the two overload sets.
  return (from as Page).evaluate(read);
}

async function expectBlocked(context: BrowserContext, port: number) {
  const page = await context.newPage();
  await expect(page.goto(`http://blocked.test:${port}/`)).rejects.toThrow(
    /ERR_BLOCKED_BY_CLIENT/,
  );
  await page.close();
}

async function expectLoads(page: Page, port: number) {
  const response = await page.goto(`http://blocked.test:${port}/`);
  expect(response?.status()).toBe(200);
}

/** Opens an extension page to read state through. Opening the popup wakes the worker, as in real use. */
async function extensionPage(context: BrowserContext, extensionId: string) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/popup/popup.html`);
  return page;
}

/**
 * Stops the extension's service worker the way Chrome does when it goes idle. CDP's ServiceWorker
 * domain only sees workers of the page's own origin, so the session is opened on an extension page
 * (spike, #13). Playwright doesn't report the stop for extension workers, so Chrome's own status is
 * awaited instead.
 */
async function stopWorker(context: BrowserContext, extensionId: string) {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/manifest.json`);
  const cdp = await context.newCDPSession(page);
  let stopped = false;
  cdp.on("ServiceWorker.workerVersionUpdated", ({ versions }) => {
    if (versions.some((version) => version.runningStatus === "stopped"))
      stopped = true;
  });
  await cdp.send("ServiceWorker.enable");
  await cdp.send("ServiceWorker.stopAllWorkers");
  await expect.poll(() => stopped, { message: "worker stopped" }).toBe(true);
  await cdp.detach();
  await page.close();
}

// Disabling and re-enabling the extension (S5.1) also starts a fresh worker that runs reconcile; it
// isn't driven here because chrome.runtime.reload() unloads a command-line-loaded extension in this
// test browser for good (spike, #13). The background tests cover reconcile itself.
test("S5.1: after Chrome restarts mid-session, blocking resumes with the same end time", async ({
  profileDir,
  port,
}) => {
  const before = await withBrowser(profileDir, async (launched) => {
    await startFromPopup(launched);
    const running = await snapshot(launched.serviceWorker);
    await loseRuleAndAlarm(launched.serviceWorker);
    return running;
  });
  expect(before.session).not.toBeNull();

  await withBrowser(profileDir, async ({ context, serviceWorker }) => {
    // reconcile runs when the worker starts and puts back what was lost.
    await expect
      .poll(() => snapshot(serviceWorker))
      .toEqual({
        session: before.session,
        ruleDomains: ["blocked.test"],
        alarmAt: before.session?.endsAt,
        notifications: 0,
      });
    await expectBlocked(context, port);
  });
});

test("S5.2 / D9: a session that ended while Chrome was closed is gone at startup, silently, and the site loads", async ({
  profileDir,
  port,
}) => {
  await withBrowser(
    profileDir,
    async ({ context, extensionId, serviceWorker }) => {
      await untilIdle(context, extensionId);
      // Seed what a session leaves behind, but with an end time already past (test-only).
      await serviceWorker.evaluate(async (minute) => {
        const endsAt = Date.now() - 5 * minute;
        await chrome.storage.local.set({
          state: {
            schemaVersion: 1,
            blockList: ["blocked.test"],
            session: { startedAt: endsAt - 25 * minute, endsAt },
          },
        });
        await chrome.declarativeNetRequest.updateDynamicRules({
          addRules: [
            {
              id: 1,
              priority: 1,
              action: {
                type: chrome.declarativeNetRequest.RuleActionType.BLOCK,
              },
              condition: {
                requestDomains: ["blocked.test"],
                resourceTypes: [
                  chrome.declarativeNetRequest.ResourceType.MAIN_FRAME,
                ],
              },
            },
          ],
        });
      }, MINUTE);
    },
  );

  await withBrowser(profileDir, async ({ context, serviceWorker }) => {
    await expect
      .poll(() => snapshot(serviceWorker))
      .toEqual({
        session: null,
        ruleDomains: null,
        alarmAt: null,
        notifications: 0,
      });
    await expectLoads(await context.newPage(), port);
  });
});

test("S5.2: the session-end alarm wakes a stopped worker, which ends the session and unblocks", async ({
  context,
  extensionId,
  serviceWorker,
  port,
}) => {
  // Sessions are at least 5 minutes, so seed one ending in 8 s with its rule and alarm (test-only).
  await untilIdle(context, extensionId);
  await serviceWorker.evaluate(async () => {
    const endsAt = Date.now() + 8_000;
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
  });
  await expectBlocked(context, port);

  await stopWorker(context, extensionId);

  // Only the alarm can wake the worker now (nothing else talks to it), and only the end-of-session
  // path removes the rule, so the site loading again proves the alarm woke it and it ended the session.
  const page = await context.newPage();
  await expect
    .poll(
      async () =>
        (
          await page.goto(`http://blocked.test:${port}/`).catch(() => null)
        )?.status() ?? 0,
      { timeout: 20_000, intervals: [1_000] },
    )
    .toBe(200);
  expect(
    await snapshot(await extensionPage(context, extensionId)),
  ).toMatchObject({
    session: null,
    ruleDomains: null,
    alarmAt: null,
    notifications: 1, // S6.2 / D8: ended by the alarm, so exactly one "Session complete"
  });
});

test("D12: a stray block rule with no session is removed when the worker starts", async ({
  profileDir,
  port,
}) => {
  await withBrowser(
    profileDir,
    async ({ context, extensionId, serviceWorker }) => {
      await untilIdle(context, extensionId);
      await serviceWorker.evaluate(async () => {
        await chrome.storage.local.set({
          state: {
            schemaVersion: 1,
            blockList: ["blocked.test"],
            session: null,
          },
        });
        await chrome.declarativeNetRequest.updateDynamicRules({
          addRules: [
            {
              id: 1,
              priority: 1,
              action: {
                type: chrome.declarativeNetRequest.RuleActionType.BLOCK,
              },
              condition: {
                requestDomains: ["blocked.test"],
                resourceTypes: [
                  chrome.declarativeNetRequest.ResourceType.MAIN_FRAME,
                ],
              },
            },
          ],
        });
      });
    },
  );

  await withBrowser(profileDir, async ({ context, serviceWorker }) => {
    await expect
      .poll(() => snapshot(serviceWorker))
      .toMatchObject({ ruleDomains: null });
    await expectLoads(await context.newPage(), port);
  });
});
