// decide(): the pure rules for each command (architecture §1, §4). It returns the new state and a
// plan of effects as data, or a validation error. It never does I/O; the worker runs the plan.
import type { CoreError, ErrorCode } from "./errors";
import { normalizeDomain } from "./domain";
import { MAX_DOMAINS, type State } from "./state";

/**
 * One step for the worker to run, carrying all the data it needs. Sessions add more effect types
 * (#9–#13: set/remove the block rule, alarms, tab reloads, notify). Rollback of a failed plan is
 * the shell's job: it undoes the effects it already ran (architecture §4).
 */
export type Effect = { type: "save"; state: State };

export type Decision =
  { ok: true; state: State; plan: Effect[] } | { ok: false; error: CoreError };

/**
 * The commands decided here, defined in the core so it imports nothing from other layers.
 * shared/messages' Command is structurally the same; startSession arrives in #9.
 */
export type ListCommand =
  | { type: "getState" }
  | { type: "addSite"; input: string }
  | { type: "removeSite"; domain: string };

const reject = (code: ErrorCode, message: string): Decision => ({
  ok: false,
  error: { code, message },
});

/** Changes `state` by the list command's rules. `_now` (ms) is for session rules from #9. */
export function decide(
  state: State,
  command: ListCommand,
  _now: number,
): Decision {
  switch (command.type) {
    case "getState":
      return { ok: true, state, plan: [] };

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
