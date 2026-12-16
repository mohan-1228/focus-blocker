// The popup's model and view (architecture §2): pure, so popup.ts only renders and sends commands.
import type { State } from "../core/state";
import type { Result } from "../shared/messages";

/** What the popup remembers between replies. */
export type PopupModel = {
  /** The last good state from the worker; null until the first answer arrives. */
  state: State | null;
  /** The latest error to show; null when the last command succeeded. */
  errorText: string | null;
};

export type PopupView = {
  sites: string[];
  /** Shown when the block list is empty; null hides it. */
  emptyText: string | null;
  /** Shown when the worker rejected a command or gave no answer; null hides it. */
  errorText: string | null;
};

export const EMPTY_TEXT = "No sites on your block list yet.";
export const NO_ANSWER_TEXT =
  "Couldn't reach Focus Blocker. Close and reopen the popup.";

export const initialModel: PopupModel = { state: null, errorText: null };

/**
 * Folds a worker reply into the model. A rejection or a missing/malformed reply keeps the last
 * good state, so the list stays on screen with the error under it.
 */
export function applyReply(model: PopupModel, reply: unknown): PopupModel {
  if (!isResult(reply))
    return { state: model.state, errorText: NO_ANSWER_TEXT };
  if (!reply.ok) return { state: model.state, errorText: reply.error.message };
  return { state: reply.state, errorText: null };
}

/** Turns the model into what the popup shows. */
export function view(model: PopupModel): PopupView {
  const sites = model.state?.blockList ?? [];
  return {
    sites,
    emptyText: model.state !== null && sites.length === 0 ? EMPTY_TEXT : null,
    errorText: model.errorText,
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
