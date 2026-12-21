// decide(): the pure rules for each command (architecture §1, §4). It returns the new state and a
// plan of effects as data, or a validation error. It never does I/O; the worker runs the plan.
import type { CoreError, ErrorCode } from "./errors";
import { normalizeDomain } from "./domain";
import { MAX_MINUTES, MIN_MINUTES, parseDuration, sessionFor } from "./session";
import { MAX_DOMAINS, type State } from "./state";

/**
 * One step for the worker to run, carrying all the data it needs. Later issues add more effect
 * types (#13–#14: removing the rule and alarm, notify). Rollback of a failed plan is
 * the shell's job: it undoes the effects it already ran (architecture §4, #10).
 */
export type Effect =
  | { type: "setBlockRule"; domains: string[] }
  | { type: "save"; state: State }
  | { type: "createSessionEnd"; when: number }
  /** Best effort: reload open tabs showing a listed site, so the block applies to them now. */
  | { type: "reloadTabs"; domains: string[] };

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

/** Changes `state` by the command's rules. `now` is wall-clock ms, used to start a session. */
export function decide(
  state: State,
  command: CoreCommand,
  now: number,
): Decision {
  switch (command.type) {
    case "getState":
      return { ok: true, state, plan: [] };

    case "startSession": {
      // Precedence (§4): INVALID_DURATION → EMPTY_LIST. SESSION_ACTIVE comes first in #12.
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
      // Precedence (§4): INVALID_DOMAIN → DUPLICATE_DOMAIN → LIST_FULL. SESSION_ACTIVE comes first in #12.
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
