// Issue #6 spike (PRD spikes 2 + 3, risks R2/R3): does a DNR `block` rule with `requestDomains`
// block a listed domain and its subdomains before render, and leave look-alike hosts alone?
//
// The rule here is hard-coded and installed through the service worker: test-only setup that is
// never shipped. Real sessions install the same shape of rule in issue #11 (architecture §6).
import { expect, test } from "./fixtures";

const BLOCK_RULE = {
  id: 1,
  priority: 1,
  action: { type: "block" },
  condition: {
    requestDomains: ["blocked.test"],
    resourceTypes: ["main_frame", "sub_frame"],
  },
};

test.beforeEach(async ({ serviceWorker }) => {
  await serviceWorker.evaluate(async (rule) => {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [rule.id],
      addRules: [rule],
    });
  }, BLOCK_RULE as chrome.declarativeNetRequest.Rule);
});

const blocked = (host: string) =>
  test(`#6: blocks http://${host}:<port>/ before it renders`, async ({
    context,
    port,
  }) => {
    const page = await context.newPage();
    await expect(page.goto(`http://${host}:${port}/`)).rejects.toThrow(
      /ERR_BLOCKED_BY_CLIENT/,
    );
  });

const loads = (host: string, servedAs = host) =>
  test(`#6: loads http://${host}:<port>/ normally`, async ({
    context,
    port,
  }) => {
    const page = await context.newPage();
    const response = await page.goto(`http://${host}:${port}/`);
    expect(response?.status()).toBe(200);
    await expect(page.locator("#host")).toHaveText(servedAs);
  });

blocked("blocked.test");
blocked("m.blocked.test");
loads("notblocked.test");
loads("blocked.test.evil.test");
// Trailing-dot form of a listed domain (architecture §12): spike question, recorded in this test.
blocked("blocked.test.");
