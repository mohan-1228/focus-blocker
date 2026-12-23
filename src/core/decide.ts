// decide(): the pure rules for each command (architecture §1, §4). It returns the new state and a
// plan of effects as data, or a validation error. It never does I/O; the worker runs the plan.
import type { CoreError, ErrorCode } from "./errors";
import { normalizeDomain } from "./domain";
import {
  MAX_MINUTES,
  MIN_MINUTES,
  isActive,
  parseDuration,
  sessionFor,
} from "./session";
import { MAX_DOMAINS, type State } from "./state";

/**
 * One step for the worker to run, carrying all the data it needs. Rollback of a
 * failed command plan is the shell's job: it undoes the effects it already ran (architecture §4,
 * #10). A settle plan is never rolled back: it stops and is retried by the next task (§7).
 */
export type Effect =
  | { type: "setBlockRule"; domains: string[] }
  | { type: "save"; state: State }
  | { type: "createSessionEnd"; when: number }
  | { type: "reloadTabs"; domains: string[] }
  // Planned by settle() when a session ends or a stray rule may be left (#13, #14, architecture §7).
  | { type: "removeBlockRule" }
  | { type: "clearSessionEnd" }
  | { type: "notify" };

export type Decision =
  { ok: true; state: State; plan: Effect[] } | { ok: false; error: CoreError };

/**
 * The commands decided here, defined in the core so it imports nothing from other layers.
 * shared/messages' Command is structurally the same (a type test keeps them in step).
 */
export type CoreCommand =
  | { type: "getState" }
  | { type: "startSession"; minutes: string }
  | { type: "addSite"; input: string }
  | { type: "removeSite"; domain: string };

const reject = (code: ErrorCode, message: string): Decision => ({
  ok: false,
  error: { code, message },
});

/** What the user is told when a command is refused because a session is running (S3). */
const LOCKED = {
  startSession: "A study session is already running.",
  addSite: "The block list is locked until the session ends.",
  removeSite: "The block list is locked until the session ends.",
} as const;

/**
 * Changes `state` by the command's rules. `now` is wall-clock ms: it starts a session and decides
 * whether one is active. While one is, only getState is allowed (S3; there is no stop command).
 */
export function decide(
  state: State,
  command: CoreCommand,
  now: number,
): Decision {
  // Precedence (§4): SESSION_ACTIVE is checked before any other rule of every changing command.
  if (command.type !== "getState" && isActive(state.session, now))
    return reject("SESSION_ACTIVE", LOCKED[command.type]);

  switch (command.type) {
    case "getState":
      return { ok: true, state, plan: [] };

    case "startSession": {
      // Precedence (§4): SESSION_ACTIVE (above) → INVALID_DURATION → EMPTY_LIST.
      const minutes = parseDuration(command.minutes);
      if (minutes === null) {
        return reject(
          "INVALID_DURATION",
          `Enter whole minutes from ${MIN_MINUTES} to ${MAX_MINUTES}.`,
        );
      }
      if (state.blockList.length === 0)
        return reject("EMPTY_LIST", "Add at least one site first.");
      const session = sessionFor(now, minutes);
      const next = { ...state, session };
      // Block first, so the session never exists without blocking (§4 start order).
      return {
        ok: true,
        state: next,
        plan: [
          { type: "setBlockRule", domains: [...state.blockList] },
          { type: "save", state: next },
          { type: "createSessionEnd", when: session.endsAt },
          { type: "reloadTabs", domains: [...state.blockList] },
        ],
      };
    }

    case "addSite": {
      // Precedence (§4): SESSION_ACTIVE (above) → INVALID_DOMAIN → DUPLICATE_DOMAIN → LIST_FULL.
      const domain = normalizeDomain(command.input);
      if (domain === null)
        return reject("INVALID_DOMAIN", "Enter a website like facebook.com.");
      if (state.blockList.includes(domain)) {
        return reject("DUPLICATE_DOMAIN", `${domain} is already on your list.`);
      }
      if (state.blockList.length >= MAX_DOMAINS) {
        return reject(
          "LIST_FULL",
          `Your list is full (${MAX_DOMAINS} sites). Remove one first.`,
        );
      }
      return saved({ ...state, blockList: [...state.blockList, domain] });
    }

    case "removeSite": {
      const domain = normalizeDomain(command.domain);
      if (domain === null || !state.blockList.includes(domain)) {
        return reject("NOT_FOUND", "That site isn't on your list.");
      }
      return saved({
        ...state,
        blockList: state.blockList.filter((site) => site !== domain),
      });
    }
  }
}

function saved(next: State): Decision {
  return { ok: true, state: next, plan: [{ type: "save", state: next }] };
}
