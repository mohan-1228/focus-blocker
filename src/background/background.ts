// The worker's logic, with Chrome APIs injected (architecture §1). service-worker.ts wires the real
// adapters; tests pass fakes.
import type { StoragePort } from "../adapters/storage";
import { parseStoredState, type State } from "../core/state";
import {
  errorResult,
  parseCommand,
  type Command,
  type Result,
} from "../shared/messages";
import { errorType } from "../shared/errors";
import { createQueue } from "./queue";

export interface Logger {
  error(message: string, details?: Record<string, unknown>): void;
  warn(message: string, details?: Record<string, unknown>): void;
}

/** The parts of chrome.runtime.MessageSender the trust check uses. */
export type Sender = { id?: string | undefined; url?: string | undefined };

export type BackgroundDeps = {
  storage: StoragePort;
  log: Logger;
  /** chrome.runtime.id */
  extensionId: string;
  /** chrome.runtime.getURL("popup/popup.html") */
  popupUrl: string;
};

export function createBackground(deps: BackgroundDeps) {
  const { storage, log } = deps;
  const queue = createQueue();

  /** True only for this extension's popup page (exact URL, ignoring query and fragment). */
  function isFromPopup(sender: Sender): boolean {
    if (sender.id !== deps.extensionId || typeof sender.url !== "string")
      return false;
    try {
      const url = new URL(sender.url);
      url.search = "";
      url.hash = "";
      return url.href === deps.popupUrl;
    } catch {
      return false; // malformed URL
    }
  }

  /** Loads and validates state; every task re-reads storage because the worker can be killed anytime. */
  async function loadState(): Promise<State> {
    const loaded = parseStoredState(await storage.load());
    // Log counts only, never stored values (privacy, architecture §3).
    if (loaded.corrupt)
      log.error("Stored state was unusable; using the default state");
    if (loaded.droppedDomains > 0)
      log.error("Dropped invalid stored domains", {
        count: loaded.droppedDomains,
      });
    if (loaded.sessionReset) log.error("Stored session was invalid; reset it");
    return loaded.state;
  }

  async function execute(command: Command): Promise<Result> {
    const state = await loadState();
    switch (command.type) {
      case "getState":
        return { ok: true, state };
      default:
        // Implemented in issues #8 (addSite, removeSite) and #9 (startSession).
        return errorResult("INTERNAL_ERROR", "Not available yet.");
    }
  }

  return {
    /**
     * Handles a message from chrome.runtime.onMessage. Returns null for senders that aren't the
     * popup (no response is sent), otherwise a promise of the result.
     */
    handleMessage(message: unknown, sender: Sender): Promise<Result> | null {
      if (!isFromPopup(sender)) {
        log.warn("Refused a message from an unexpected sender"); // no URL values in logs
        return null;
      }
      // Shape check first: a malformed message never touches storage or waits behind other tasks.
      const command = parseCommand(message);
      if (!command) {
        return Promise.resolve(
          errorResult("INVALID_COMMAND", "That request isn't valid."),
        );
      }
      return queue
        .run(() => execute(command))
        .catch((error: unknown) => {
          // Log the error's type only: its message could contain a domain the user typed.
          log.error("Unexpected error while handling a command", {
            error: errorType(error),
          });
          return errorResult(
            "INTERNAL_ERROR",
            "Something went wrong. Try again.",
          );
        });
    },
  };
}
