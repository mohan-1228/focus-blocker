// The popup's model and view (architecture §2): pure, so popup.ts only renders and sends commands.
import { formatRemaining, isActive } from "../core/session";
import type { State } from "../core/state";
import type { ErrorCode, Result } from "../shared/messages";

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
export const SESSION_TEXT = "A study session is running.";
export const INCOGNITO_TEXT =
  'Incognito windows aren\'t blocked. To fix this, open chrome://extensions, click Details on Focus Blocker, and turn on "Allow in Incognito".';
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
 * The Incognito warning (S13, architecture §8): shown only when Chrome says the extension isn't
 * allowed in Incognito. `allowed` is null until Chrome answers or if asking failed: no warning then,
 * rather than a false alarm.
 */
export function incognitoWarning(allowed: boolean | null): string | null {
  return allowed === false ? INCOGNITO_TEXT : null;
}

/** The error code of a rejection, or null for a success or a missing/malformed reply. */
export function replyErrorCode(reply: unknown): ErrorCode | null {
  return isResult(reply) && !reply.ok ? reply.error.code : null;
}

/** True while the last known state has an active session at `now`: start and list edits are off. */
export function isLocked(model: PopupModel, now: number): boolean {
  return isActive(model.state?.session ?? null, now);
}

/**
 * True while the popup's controls must be off: before the worker's first answer (a click then
 * would be dropped by the one-command-at-a-time guard, #8) and while a session is active (S3).
 */
export function controlsDisabled(model: PopupModel, now: number): boolean {
  return model.state === null || isLocked(model, now);
}

/** What to say about the session: SESSION_TEXT while one is active at `now`, otherwise null. */
export function sessionText(model: PopupModel, now: number): string | null {
  return isLocked(model, now) ? SESSION_TEXT : null;
}

/** The countdown while a session is active at `now`, e.g. "Time left: 24:59"; otherwise null (S6.1). */
export function countdownText(model: PopupModel, now: number): string | null {
  const session = model.state?.session ?? null;
  if (session === null || !isActive(session, now)) return null;
  return `Time left: ${formatRemaining(session.endsAt - now)}`;
}

/**
 * True once the session the popup shows has run out: the popup then asks the worker again, which
 * ends the session (settle) and so unlocks the controls (S6.2, §7). `refreshedFor` is the end
 * time the popup already asked about: it asks once per ended session, so a worker that can't end
 * it yet isn't asked every second (its own alarm retries, D13).
 */
export function needsRefresh(
  model: PopupModel,
  now: number,
  refreshedFor: number | null = null,
): boolean {
  const session = model.state?.session ?? null;
  return (
    session !== null &&
    !isActive(session, now) &&
    session.endsAt !== refreshedFor
  );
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
