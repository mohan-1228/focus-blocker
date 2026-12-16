// The serial queue (architecture §1, Q13): every command, alarm and reconcile runs one at a time.
import { describe, expect, it } from "vitest";
import { createQueue } from "../../src/background/queue";

/** A promise you resolve by hand, to control exactly when a task finishes. */
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

describe("createQueue", () => {
  it("#7: runs tasks one at a time, in the order they were added", async () => {
    const queue = createQueue();
    const events: string[] = [];
    const first = deferred();
    const aStarted = deferred();
    const a = queue.run(async () => {
      events.push("a:start");
      aStarted.resolve();
      await first.promise;
      events.push("a:end");
      return "a";
    });
    const b = queue.run(async () => {
      events.push("b:start");
      return "b";
    });
    await aStarted.promise;
    // Let every pending microtask run: if the queue were parallel, b would have started by now.
    await new Promise((done) => setTimeout(done, 0));
    expect(events).toEqual(["a:start"]); // b waits while a is still running
    first.resolve();
    expect(await a).toBe("a");
    expect(await b).toBe("b");
    expect(events).toEqual(["a:start", "a:end", "b:start"]);
  });

  it("D14: a task that throws rejects only its own caller, and the next task still runs", async () => {
    const queue = createQueue();
    const failing = queue.run(async () => {
      throw new Error("boom");
    });
    const next = queue.run(async () => "still runs");
    await expect(failing).rejects.toThrow("boom");
    expect(await next).toBe("still runs");
  });
});
