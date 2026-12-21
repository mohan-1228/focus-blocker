// In-memory stand-in for chrome.storage.local (architecture §1: adapters are faked in tests).
import type { StoragePort } from "../../src/adapters/storage";

export class FakeStorage implements StoragePort {
  loads = 0;
  saves = 0;
  /** If set, the next load() throws this error once (simulates an unexpected failure). */
  failNextLoad: Error | null = null;
  /** If set, the next save() throws this error once and stores nothing. */
  failNextSave: Error | null = null;
  /** If set, the save with this number (1 = the first save) throws `error` and stores nothing. */
  failSaveNumber: { number: number; error: Error } | null = null;

  private held: Promise<void> | null = null;

  /** If given, every save() also records "save" here, for cross-adapter order checks. */
  calls: string[] | null = null;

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
    this.calls?.push("save");
    if (this.failNextSave) {
      const error = this.failNextSave;
      this.failNextSave = null;
      throw error;
    }
    if (this.failSaveNumber?.number === this.saves) {
      const { error } = this.failSaveNumber;
      this.failSaveNumber = null;
      throw error;
    }
    this.raw = structuredClone(state);
  }
}
