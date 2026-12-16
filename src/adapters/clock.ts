// Clock adapter (architecture §11): time is injected so tests control it. Used from issue #9 on.
export interface Clock {
  now(): number;
}

export const systemClock: Clock = { now: () => Date.now() };
