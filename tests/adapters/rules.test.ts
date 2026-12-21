// The DNR block rule (architecture §6): its shape, and the exact chrome.* call (stubbed here; real blocking is proven in e2e).
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BLOCK_RULE_ID,
  blockRule,
  chromeRules,
} from "../../src/adapters/rules";

describe("blockRule", () => {
  it("S1.1: builds rule 1 blocking the listed domains in pages and frames", () => {
    expect(BLOCK_RULE_ID).toBe(1);
    expect(blockRule(["facebook.com", "instagram.com"])).toEqual({
      id: 1,
      priority: 1,
      action: { type: "block" },
      condition: {
        requestDomains: ["facebook.com", "instagram.com"],
        resourceTypes: ["main_frame", "sub_frame"],
      },
    });
  });
});

describe("chromeRules", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("S1.1: replaces rule 1 with the listed domains in one call", async () => {
    const updateDynamicRules = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("chrome", { declarativeNetRequest: { updateDynamicRules } });
    await chromeRules.setBlockRule(["facebook.com"]);
    expect(updateDynamicRules).toHaveBeenCalledExactlyOnceWith({
      removeRuleIds: [1],
      addRules: [blockRule(["facebook.com"])],
    });
  });

  it("D7: removes rule 1 and adds nothing", async () => {
    const updateDynamicRules = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("chrome", { declarativeNetRequest: { updateDynamicRules } });
    await chromeRules.removeBlockRule();
    expect(updateDynamicRules).toHaveBeenCalledExactlyOnceWith({
      removeRuleIds: [1],
    });
  });
});
