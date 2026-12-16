// The popup's view-model (architecture §2): pure, so popup.ts only has to render it.
import type { Result } from "../shared/messages";

export type PopupView = {
  sites: string[];
  /** Shown when the block list is empty; null hides it. */
  emptyText: string | null;
  /** Shown when the worker returned an error or no answer; null hides it. */
  errorText: string | null;
};

export const EMPTY_TEXT = "No sites on your block list yet.";
export const NO_ANSWER_TEXT =
  "Couldn't reach Focus Blocker. Close and reopen the popup.";

/** Turns the worker's answer (or no answer) into what the popup shows. */
export function view(reply: unknown): PopupView {
  if (!isResult(reply))
    return { sites: [], emptyText: null, errorText: NO_ANSWER_TEXT };
  if (!reply.ok)
    return { sites: [], emptyText: null, errorText: reply.error.message };
  const sites = reply.state.blockList;
  return {
    sites,
    emptyText: sites.length === 0 ? EMPTY_TEXT : null,
    errorText: null,
  };
}

/**
 * True if `reply` has the shape of a worker Result (a malformed reply is treated as no answer).
 * Deliberately partial: it checks only the fields the popup reads. The worker is the validator.
 */
function isResult(reply: unknown): reply is Result {
  if (typeof reply !== "object" || reply === null) return false;
  const candidate = reply as {
    ok?: unknown;
    state?: { blockList?: unknown };
    error?: { message?: unknown };
  };
  if (candidate.ok === true) {
    const blockList = candidate.state?.blockList;
    return (
      Array.isArray(blockList) &&
      blockList.every((site) => typeof site === "string")
    );
  }
  return candidate.ok === false && typeof candidate.error?.message === "string";
}
