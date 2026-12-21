// Tabs adapter (architecture §6): lists and reloads open tabs, faked in tests. Tab URLs stay in
// memory only: they are never stored, logged or sent anywhere.

/** The parts of an open tab the worker uses. */
export type OpenTab = { id: number; url: string | undefined };

export interface TabsPort {
  /** Every open tab that has an id (needs the "tabs" permission to see URLs). */
  list(): Promise<OpenTab[]>;
  reload(id: number): Promise<void>;
}

export const chromeTabs: TabsPort = {
  async list() {
    const tabs = await chrome.tabs.query({});
    return tabs.flatMap((tab) =>
      tab.id === undefined ? [] : [{ id: tab.id, url: tab.url }],
    );
  },
  async reload(id) {
    await chrome.tabs.reload(id);
  },
};
