// In-memory stand-ins for the block rule and alarm adapters. Each records its calls into a shared
// log, so tests can check the order of steps across adapters (architecture §4 start order), and
// each can be told to fail once, so tests can check rollback (#10).
import type { AlarmsPort } from "../../src/adapters/alarms";
import type { RulesPort } from "../../src/adapters/rules";

export class FakeRules implements RulesPort {
  /** The domains in rule 1, or null when no rule is installed. */
  domains: string[] | null = null;
  /** If set, the next setBlockRule() throws this once and installs nothing. */
  failNextSet: Error | null = null;
  /** If set, the next removeBlockRule() throws this once and removes nothing. */
  failNextRemove: Error | null = null;

  constructor(private readonly calls: string[]) {}

  async setBlockRule(domains: string[]): Promise<void> {
    this.calls.push("setBlockRule");
    const error = this.failNextSet;
    this.failNextSet = null;
    if (error) throw error;
    this.domains = [...domains];
  }

  async removeBlockRule(): Promise<void> {
    this.calls.push("removeBlockRule");
    const error = this.failNextRemove;
    this.failNextRemove = null;
    if (error) throw error;
    this.domains = null;
  }
}

export class FakeAlarms implements AlarmsPort {
  /** When the session-end alarm fires (ms), or null when there is none. */
  sessionEnd: number | null = null;
  /** If set, the next createSessionEnd() throws this once and schedules nothing. */
  failNextCreate: Error | null = null;

  constructor(private readonly calls: string[]) {}

  async createSessionEnd(when: number): Promise<void> {
    this.calls.push("createSessionEnd");
    const error = this.failNextCreate;
    this.failNextCreate = null;
    if (error) throw error;
    this.sessionEnd = when;
  }
}
