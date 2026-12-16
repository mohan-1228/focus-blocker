// Serial task queue (architecture §1, Q13): every command, alarm and reconcile runs one at a time,
// so two tasks can never read and write state at the same moment.

export type Queue = {
  /** Runs `task` after every earlier task has finished. Rejects only if `task` itself fails. */
  run<T>(task: () => Promise<T>): Promise<T>;
};

export function createQueue(): Queue {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run(task) {
      const result = tail.then(task);
      // A failed task must not stall the queue: the next task waits only for it to settle.
      tail = result.catch(() => undefined);
      return result;
    },
  };
}
