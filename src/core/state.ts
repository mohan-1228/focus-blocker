// Stored state and its validating loader (architecture §3). Pure: no chrome.* calls, no logging.
import { normalizeDomain } from "./domain";
import { MAX_MINUTES } from "./session";

export const SCHEMA_VERSION = 1;
/** Block-list cap: keeps the single DNR rule well inside Chrome's limits (architecture §4). */
export const MAX_DOMAINS = 500;
/** Most stored entries the loader looks at, so a huge corrupt list stays cheap to load. */
export const MAX_SCAN = MAX_DOMAINS * 4;

export type Session = { startedAt: number; endsAt: number };

export type State = {
  schemaVersion: typeof SCHEMA_VERSION;
  /** Normalized domains. */
  blockList: string[];
  /** Wall-clock milliseconds; null when no session has been started. */
  session: Session | null;
};

/** What the loader found, so the caller can log problems (as counts, never values). */
export type LoadedState = {
  state: State;
  /** The stored data was unusable, so the default state was used. */
  corrupt: boolean;
  /** How many stored domains were invalid, duplicated or over the cap. */
  droppedDomains: number;
  /** The stored session was malformed and was reset to null. */
  sessionReset: boolean;
};

/** The safe default: empty block list, no session. */
export function defaultState(): State {
  return { schemaVersion: SCHEMA_VERSION, blockList: [], session: null };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Validates untrusted stored data. Never throws: anything unusable falls back to the safe default,
 * invalid or duplicate domains are dropped, and a malformed session is reset (issue #13 adds the
 * 240-minute limit).
 */
export function parseStoredState(raw: unknown): LoadedState {
  if (raw === undefined) {
    return {
      state: defaultState(),
      corrupt: false,
      droppedDomains: 0,
      sessionReset: false,
    };
  }
  if (
    !isRecord(raw) ||
    raw.schemaVersion !== SCHEMA_VERSION ||
    !Array.isArray(raw.blockList)
  ) {
    return {
      state: defaultState(),
      corrupt: true,
      droppedDomains: 0,
      sessionReset: false,
    };
  }

  // A Set keeps duplicate checks fast. Scanning stops at MAX_DOMAINS kept or MAX_SCAN looked at,
  // whichever comes first, so even a huge list of invalid entries stays cheap. Everything not kept
  // counts as dropped.
  const kept = new Set<string>();
  for (const entry of raw.blockList.slice(0, MAX_SCAN)) {
    if (kept.size >= MAX_DOMAINS) break;
    const domain = typeof entry === "string" ? normalizeDomain(entry) : null;
    if (domain !== null) kept.add(domain);
  }
  const blockList = [...kept];

  const session = parseSession(raw.session);
  return {
    state: { schemaVersion: SCHEMA_VERSION, blockList, session },
    corrupt: false,
    droppedDomains: raw.blockList.length - blockList.length,
    sessionReset: raw.session != null && session === null,
  };
}

function parseSession(raw: unknown): Session | null {
  if (!isRecord(raw)) return null;
  const { startedAt, endsAt } = raw;
  if (!Number.isSafeInteger(startedAt) || !Number.isSafeInteger(endsAt))
    return null;
  if ((endsAt as number) <= (startedAt as number)) return null;
  // Longer than any session can be started for: tampered or corrupt, and it must never lock the
  // list for longer than that (D11; there is no stop command).
  if ((endsAt as number) - (startedAt as number) > MAX_MINUTES * 60_000)
    return null;
  return { startedAt: startedAt as number, endsAt: endsAt as number };
}
