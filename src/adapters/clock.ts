// Clock adapter (architecture §11): time is injected so tests control it. Session rules use it from #9.
export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };
