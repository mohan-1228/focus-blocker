// The chrome.runtime.onMessage glue (architecture §4 trust boundary), kept free of chrome.* so it
// can be unit tested. service-worker.ts registers it.
import { errorType } from "../shared/errors";
import type { Result } from "../shared/messages";
import type { Logger, Sender } from "./background";

type Handle = (message: unknown, sender: Sender) => Promise<Result> | null;

/**
 * Builds an onMessage listener. A refused message returns undefined and gets no reply; an accepted
 * one returns true (keeping the channel open) and is answered when its queued task finishes.
 */
export function createMessageListener(
  handle: Handle,
  log: Pick<Logger, "warn"> = console,
) {
  return (
    message: unknown,
    sender: Sender,
    sendResponse: (result: Result) => void,
  ): true | undefined => {
    const pending = handle(message, sender);
    if (!pending) return undefined;
    pending.then(sendResponse).catch((error: unknown) => {
      // e.g. the popup closed before the answer arrived; harmless, but never leave it unhandled.
      log.warn("Could not deliver a reply to the popup", {
        error: errorType(error),
      });
    });
    return true;
  };
}
