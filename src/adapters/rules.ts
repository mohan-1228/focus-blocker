// Block rule adapter (architecture §6): one declarativeNetRequest dynamic rule, faked in tests.

/** The fixed id of the single block rule. */
export const BLOCK_RULE_ID = 1;

export interface RulesPort {
  /** Installs rule 1 blocking `domains`, replacing any rule 1 already there. */
  setBlockRule(domains: string[]): Promise<void>;
  /** Removes rule 1; does nothing if it isn't installed. */
  removeBlockRule(): Promise<void>;
}

/**
 * The block rule for `domains`. `requestDomains` also matches subdomains, and blocking pages and
 * frames stops a listed site from loading on its own or embedded in another page.
 */
export function blockRule(
  domains: string[],
): chrome.declarativeNetRequest.Rule {
  return {
    id: BLOCK_RULE_ID,
    priority: 1,
    action: { type: "block" as chrome.declarativeNetRequest.RuleActionType },
    condition: {
      requestDomains: [...domains],
      resourceTypes: [
        "main_frame" as chrome.declarativeNetRequest.ResourceType,
        "sub_frame" as chrome.declarativeNetRequest.ResourceType,
      ],
    },
  };
}

export const chromeRules: RulesPort = {
  async setBlockRule(domains) {
    // Remove and add in one call, so the swap is atomic.
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [BLOCK_RULE_ID],
      addRules: [blockRule(domains)],
    });
  },
  async removeBlockRule() {
    await chrome.declarativeNetRequest.updateDynamicRules({
      removeRuleIds: [BLOCK_RULE_ID],
    });
  },
};
