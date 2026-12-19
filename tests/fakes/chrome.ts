// In-memory stand-ins for the block rule and alarm adapters. Each records its calls into a shared
// log, so tests can check the order of steps across adapters (architecture §4 start order).
import type { AlarmsPort } from "../../src/adapters/alarms";
import type { RulesPort } from "../../src/adapters/rules";

export class FakeRules implements RulesPort {
  /** The domains in rule 1, or null when no rule is installed. */
  domains: string[] | null = null;

  constructor(private readonly calls: string[]) {}

  async setBlockRule(domains: string[]): Promise<void> {
    this.calls.push("setBlockRule");
    this.domains = [...domains];
  }
}

export class FakeAlarms implements AlarmsPort {
  /** When the session-end alarm fires (ms), or null when there is none. */
  sessionEnd: number | null = null;

  constructor(private readonly calls: string[]) {}

  async createSessionEnd(when: number): Promise<void> {
    this.calls.push("createSessionEnd");
    this.sessionEnd = when;
  }
}
