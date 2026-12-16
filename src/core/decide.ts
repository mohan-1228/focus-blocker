// decide(): the pure rules for each command (architecture §1, §4). It returns the new state and a
// plan of effects as data, or a validation error. It never does I/O; the worker runs the plan.
import type { Command, ErrorCode } from "../shared/messages";
import { normalizeDomain } from "./domain";
import { MAX_DOMAINS, type State } from "./state";

/** One step for the worker to run. More effect types arrive with sessions (#9, #11). */
export type Effect = { type: "save" };

export type Decision =
  | { ok: true; state: State; plan: Effect[] }
  | { ok: false; error: { code: ErrorCode; message: string } };

/** The commands decided here; startSession arrives in #9. */
export type ListCommand = Extract<
  Command,
  { type: "getState" | "addSite" | "removeSite" }
>;

const reject = (code: ErrorCode, message: string): Decision => ({
  ok: false,
  error: { code, message },
});

export function decide(state: State, command: ListCommand): Decision {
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
      return {
        ok: true,
        state: { ...state, blockList: [...state.blockList, domain] },
        plan: [{ type: "save" }],
      };
    }

    case "removeSite": {
      const domain = normalizeDomain(command.domain);
      if (domain === null || !state.blockList.includes(domain)) {
        return reject("NOT_FOUND", "That site isn't on your list.");
      }
      return {
        ok: true,
        state: {
          ...state,
          blockList: state.blockList.filter((site) => site !== domain),
        },
        plan: [{ type: "save" }],
      };
    }
  }
}
