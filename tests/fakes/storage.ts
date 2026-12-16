// In-memory stand-in for chrome.storage.local (architecture §1: adapters are faked in tests).
import type { StoragePort } from "../../src/adapters/storage";

export class FakeStorage implements StoragePort {
  loads = 0;
  saves = 0;
  /** If set, the next load() throws this error once (simulates an unexpected failure). */
  failNextLoad: Error | null = null;
  /** If set, the next save() throws this error once and stores nothing. */
  failNextSave: Error | null = null;

  private held: Promise<void> | null = null;

  constructor(public raw: unknown = undefined) {}

  /** Makes every load() wait until the returned release function is called. */
  holdLoads(): () => void {
    let release!: () => void;
    this.held = new Promise<void>((done) => (release = done));
    return () => {
      this.held = null;
      release();
    };
  }

  async load(): Promise<unknown> {
    this.loads++;
    if (this.held) await this.held;
    if (this.failNextLoad) {
      const error = this.failNextLoad;
      this.failNextLoad = null;
      throw error;
    }
    return structuredClone(this.raw);
  }

  async save(state: unknown): Promise<void> {
    this.saves++;
    if (this.failNextSave) {
      const error = this.failNextSave;
      this.failNextSave = null;
      throw error;
    }
    this.raw = structuredClone(state);
  }
}
