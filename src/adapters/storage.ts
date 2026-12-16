// Storage adapter (architecture §1): a thin wrapper over chrome.storage.local, faked in tests.
import type { State } from "../core/state";

export interface StoragePort {
  /** Returns whatever is stored (untrusted: callers validate it), or undefined if nothing is. */
  load(): Promise<unknown>;
  save(state: State): Promise<void>;
}

const KEY = "state";

export const chromeStorage: StoragePort = {
  async load() {
    const items = await chrome.storage.local.get(KEY);
    return items[KEY];
  },
  async save(state) {
    await chrome.storage.local.set({ [KEY]: state });
  },
};
