// In-memory stand-ins for the block rule, alarm and tabs adapters. Each records its calls into a shared
// log, so tests can check the order of steps across adapters (architecture §4 start order), and
// each can be told to fail once, so tests can check rollback (#10) and settle retries (#13).
import type { NotifierPort } from "../../src/adapters/notifier";
import type { AlarmsPort } from "../../src/adapters/alarms";
import type { RulesPort } from "../../src/adapters/rules";
import type { OpenTab, TabsPort } from "../../src/adapters/tabs";

export class FakeRules implements RulesPort {
  /** The domains in rule 1, or null when no rule is installed. */
  domains: string[] | null = null;
  /** If set, the next setBlockRule() throws this once and installs nothing. */
  failNextSet: Error | null = null;
  /** If set, the next removeBlockRule() throws this once and removes nothing. */
  failNextRemove: Error | null = null;
  /** If set, the removeBlockRule() with this number (1 = the first) throws `error` and removes nothing. */
  failRemoveNumber: { number: number; error: Error } | null = null;
  private removes = 0;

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
    this.removes++;
    if (this.failRemoveNumber?.number === this.removes) {
      const { error } = this.failRemoveNumber;
      this.failRemoveNumber = null;
      throw error;
    }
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
  /** If set, the next clearSessionEnd() throws this once and clears nothing. */
  failNextClear: Error | null = null;

  constructor(private readonly calls: string[]) {}

  async createSessionEnd(when: number): Promise<void> {
    this.calls.push("createSessionEnd");
    const error = this.failNextCreate;
    this.failNextCreate = null;
    if (error) throw error;
    this.sessionEnd = when;
  }

  async clearSessionEnd(): Promise<void> {
    this.calls.push("clearSessionEnd");
    const error = this.failNextClear;
    this.failNextClear = null;
    if (error) throw error;
    this.sessionEnd = null;
  }
}

export class FakeTabs implements TabsPort {
  /** The open tabs list() returns. */
  open: OpenTab[] = [];
  /** Ids of the tabs reload() was asked to reload and did, in order. */
  reloaded: number[] = [];
  /** Tab ids whose reload() throws (every time). */
  failReloads = new Set<number>();
  /** If set, the next list() throws this once. */
  failNextList: Error | null = null;

  constructor(private readonly calls: string[]) {}

  async list(): Promise<OpenTab[]> {
    this.calls.push("listTabs");
    const error = this.failNextList;
    this.failNextList = null;
    if (error) throw error;
    return this.open.map((tab) => ({ ...tab }));
  }

  async reload(id: number): Promise<void> {
    this.calls.push("reloadTab");
    if (this.failReloads.has(id)) throw new Error(`tab ${id} is gone`);
    this.reloaded.push(id);
  }
}

export class FakeNotifier implements NotifierPort {
  /** How many "Session complete" notifications were shown. */
  shown = 0;
  /** If set, the next sessionComplete() throws this once and shows nothing. */
  failNext: Error | null = null;

  constructor(private readonly calls: string[]) {}

  async sessionComplete(): Promise<void> {
    this.calls.push("notify");
    const error = this.failNext;
    this.failNext = null;
    if (error) throw error;
    this.shown += 1;
  }
}
