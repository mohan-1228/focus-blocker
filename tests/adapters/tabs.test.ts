// The tabs adapter (architecture §6): the exact chrome.tabs calls, with chrome stubbed.
import { afterEach, describe, expect, it, vi } from "vitest";
import { chromeTabs } from "../../src/adapters/tabs";

describe("chromeTabs", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("S2.4: lists every open tab's id and URL, skipping tabs without an id", async () => {
    const query = vi
      .fn()
      .mockResolvedValue([
        { id: 1, url: "https://facebook.com/", title: "Facebook" },
        { id: 2 },
        { url: "https://no-id.example/" },
      ]);
    vi.stubGlobal("chrome", { tabs: { query } });
    expect(await chromeTabs.list()).toEqual([
      { id: 1, url: "https://facebook.com/" },
      { id: 2, url: undefined },
    ]);
    expect(query).toHaveBeenCalledExactlyOnceWith({});
  });

  it("S2.4: reloads one tab by id", async () => {
    const reload = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("chrome", { tabs: { reload } });
    await chromeTabs.reload(7);
    expect(reload).toHaveBeenCalledExactlyOnceWith(7);
  });
});
