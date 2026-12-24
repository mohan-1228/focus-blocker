// settle(): the one end-of-session path (architecture §7). Every worker task (a command, the alarm
// or reconcile) starts with it, so whichever runs first ends the session and later ones find nothing
// to end. Pure: it returns a plan, and the worker runs it.
import type { Effect } from "./decide";
import { isActive, shouldNotify } from "./session";
import type { State } from "./state";

export type Settled = { state: State; plan: Effect[] };

/**
 * Tidies `state` at `now` (wall-clock ms):
 * - an expired session ends: remove the rule first, then clear the alarm, then save no session, so
 *   an interrupted end leaves an expired session (harmless, retried) and never a lost block; if it
 *   ended within 2 minutes, "Session complete" is shown last (S6.2, D8), so it shows exactly once
 *   (at most once if the worker is killed between saving and notifying: the end is never redone);
 * - with no session, rule 1 is removed in case a killed start left it (D12; removing is idempotent);
 * - an active session is left alone.
 */
export function settle(state: State, now: number): Settled {
  if (state.session === null)
    return { state, plan: [{ type: "removeBlockRule" }] };
  if (isActive(state.session, now)) return { state, plan: [] };
  const ended: State = { ...state, session: null };
  const plan: Effect[] = [
    { type: "removeBlockRule" },
    { type: "clearSessionEnd" },
    { type: "save", state: ended },
  ];
  if (shouldNotify(state.session.endsAt, now)) plan.push({ type: "notify" });
  return { state: ended, plan };
}
