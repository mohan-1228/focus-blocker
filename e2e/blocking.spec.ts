// Issue #6 spike (PRD spikes 2 + 3, risks R2/R3): does a DNR `block` rule with `requestDomains`
// block a listed domain and its subdomains before the request leaves the browser, in pages and in
// embedded frames, and leave look-alike hosts alone?
//
// The rule here is hard-coded and installed through the service worker: test-only setup that is
// never shipped. Real sessions install the same shape of rule in issue #11 (architecture §6).
// It uses id 99, not the extension's rule 1: with no session, the worker removes rule 1 as a stray
// rule (D12, #13), so a hand-installed rule 1 would race its start-up cleanup.
import { expect, test } from "./fixtures";

const BLOCK_RULE = {
  id: 99,
  priority: 1,
  action: { type: "block" },
  condition: {
    requestDomains: ["blocked.test"],
    resourceTypes: ["main_frame", "sub_frame"],
  },
};

// Each test gets a fresh profile (no rules yet), so the rule is installed before every test.
test.beforeEach(async ({ serviceWorker }) => {
  await serviceWorker.evaluate(async (rule) => {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [rule.id],
      addRules: [rule],
    });
  }, BLOCK_RULE as chrome.declarativeNetRequest.Rule);
});

// Listed domain, a subdomain, and the trailing-dot form (architecture §11 spike results).
for (const host of ["blocked.test", "m.blocked.test", "blocked.test."]) {
  test(`#6: blocks http://${host}:<port>/ before the request leaves the browser`, async ({
    context,
    port,
    requestedHosts,
  }) => {
    const page = await context.newPage();
    await expect(page.goto(`http://${host}:${port}/`)).rejects.toThrow(
      /ERR_BLOCKED_BY_CLIENT/,
    );
    // The server never saw it: blocked before sending, so nothing could render.
    expect(requestedHosts).not.toContain(host.replace(/\.$/, ""));
  });
}

// Controls: an unlisted domain and a look-alike that only contains the listed one.
for (const host of ["notblocked.test", "blocked.test.evil.test"]) {
  test(`#6: loads http://${host}:<port>/ normally`, async ({
    context,
    port,
    requestedHosts,
  }) => {
    const page = await context.newPage();
    const response = await page.goto(`http://${host}:${port}/`);
    expect(response?.status()).toBe(200);
    await expect(page.locator("#host")).toHaveText(host);
    expect(requestedHosts).toContain(host);
  });
}

test("#6: blocks a listed domain embedded in an iframe (sub_frame) on an allowed page", async ({
  context,
  port,
  requestedHosts,
}) => {
  const page = await context.newPage();
  // "load" waits for the iframe to finish loading or fail.
  await page.goto(`http://page.test:${port}/embed/blocked.test`, {
    waitUntil: "load",
  });
  expect(requestedHosts).toContain("page.test");
  expect(requestedHosts).not.toContain("blocked.test");
  await expect(page.frameLocator("#frame").locator("#host")).toHaveCount(0);
});

test("#6: loads an unlisted domain embedded in an iframe normally (control)", async ({
  context,
  port,
  requestedHosts,
}) => {
  const page = await context.newPage();
  await page.goto(`http://page.test:${port}/embed/notblocked.test`, {
    waitUntil: "load",
  });
  await expect(page.frameLocator("#frame").locator("#host")).toHaveText(
    "notblocked.test",
  );
  expect(requestedHosts).toContain("notblocked.test");
});
