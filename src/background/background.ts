// The worker's logic, with Chrome APIs injected (architecture §1). service-worker.ts wires the real
// adapters; tests pass fakes.
import { SESSION_END_ALARM, type AlarmsPort } from "../adapters/alarms";
import type { Clock } from "../adapters/clock";
import type { NotifierPort } from "../adapters/notifier";
import type { RulesPort } from "../adapters/rules";
import type { StoragePort } from "../adapters/storage";
import type { TabsPort } from "../adapters/tabs";
import { decide, type Effect } from "../core/decide";
import { urlMatchesList } from "../core/domain";
import { isActive } from "../core/session";
import { settle } from "../core/settle";
import { parseStoredState, type State } from "../core/state";
import {
  errorResult,
  parseCommand,
  type Command,
  type Result,
} from "../shared/messages";
import { errorType } from "../shared/errors";
import { createQueue } from "./queue";

/** One way to undo an effect that already ran; `step` names it in logs. */
type Undo = { step: string; run: () => Promise<void> };

/** A plan step threw. `cause` is the original error; the steps before it were already undone. */
class StepFailed extends Error {
  constructor(
    readonly step: Effect["type"],
    override readonly cause: unknown,
  ) {
    super(`Plan step failed: ${step}`);
    this.name = "StepFailed";
  }
}

export interface Logger {
  error(message: string, details?: Record<string, unknown>): void;
  warn(message: string, details?: Record<string, unknown>): void;
}

/** The parts of chrome.runtime.MessageSender the trust check uses. */
export type Sender = { id?: string | undefined; url?: string | undefined };

export type BackgroundDeps = {
  storage: StoragePort;
  rules: RulesPort;
  alarms: AlarmsPort;
  tabs: TabsPort;
  notifier: NotifierPort;
  log: Logger;
  clock: Clock;
  /** chrome.runtime.id */
  extensionId: string;
  /** chrome.runtime.getURL("popup/popup.html") */
  popupUrl: string;
};

/** How long after a failed session end the alarm retries it (ms); Chrome's minimum is 30 s. */
export const RETRY_MS = 60_000;

export function createBackground(deps: BackgroundDeps) {
  const { storage, rules, alarms, tabs, notifier, log, clock } = deps;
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

  /** Runs one effect through its adapter. */
  async function runEffect(effect: Effect): Promise<void> {
    switch (effect.type) {
      case "setBlockRule":
        await rules.setBlockRule(effect.domains);
        break;
      case "createSessionEnd":
        await alarms.createSessionEnd(effect.when);
        break;
      case "save":
        await storage.save(effect.state);
        break;
      case "reloadTabs":
        await reloadMatchingTabs(effect.domains);
        break;
      case "removeBlockRule":
        await rules.removeBlockRule();
        break;
      case "clearSessionEnd":
        await alarms.clearSessionEnd();
        break;
      case "notify":
        // Best effort, so it never throws: the session has already ended and its block is gone
        // (S6.2). Retrying the end would only show the notification late.
        try {
          await notifier.sessionComplete();
        } catch (error) {
          log.error("Showing the end notification failed", {
            error: errorType(error),
          });
        }
        break;
      default: {
        // The compiler errors here if a new Effect type isn't handled.
        const unhandled: never = effect;
        throw new Error(
          `Unhandled effect: ${(unhandled as { type: string }).type}`,
        );
      }
    }
  }

  /**
   * What undoes an effect that already ran, given the state from before the plan, or null when
   * nothing after it can fail (a failing step did nothing, so it is never undone).
   */
  function undoFor(effect: Effect, previous: State): Undo | null {
    switch (effect.type) {
      case "setBlockRule":
        return { step: "removeBlockRule", run: () => rules.removeBlockRule() };
      case "save":
        return { step: "restoreState", run: () => storage.save(previous) };
      // The alarm needs no undo: the only step after it, reloadTabs, never fails.
      case "createSessionEnd":
      case "reloadTabs":
        return null;
      // decide() never plans these, only settle() does, and a settle plan is never rolled back (§7).
      case "removeBlockRule":
      case "clearSessionEnd":
      case "notify":
        return null;
      default: {
        // The compiler errors here if a new Effect type has no undo decision.
        const unhandled: never = effect;
        return unhandled;
      }
    }
  }

  /**
   * Reloads the open tabs showing a listed site, so the block rule applies to them right away
   * (S2.4). Best effort, so it never throws: failures are logged as a count or an error type only.
   * Tab URLs are compared in memory and never stored or logged (privacy, architecture §6).
   */
  async function reloadMatchingTabs(domains: string[]): Promise<void> {
    let open;
    try {
      open = await tabs.list();
    } catch (error) {
      log.warn("Couldn't list open tabs", { error: errorType(error) });
      return;
    }
    const matching = open.filter((tab) => urlMatchesList(tab.url, domains));
    const results = await Promise.allSettled(
      matching.map(async (tab) => tabs.reload(tab.id)),
    );
    const failed = results.filter((r) => r.status === "rejected").length;
    if (failed > 0)
      log.warn("Some open tabs couldn't be reloaded", { count: failed });
  }

  /**
   * Runs a decision's plan of effects in order (architecture §4: the shell owns all I/O). If a step
   * fails, the steps already run are undone newest first (§4), and a StepFailed naming the failed
   * step is thrown. Newest first means the saved session is cleared before rule 1 is removed, so
   * neither a worker killed mid-rollback nor a failed undo leaves a session without its block.
   */
  async function runPlan(plan: Effect[], previous: State): Promise<void> {
    const undos: Undo[] = [];
    for (const effect of plan) {
      try {
        await runEffect(effect);
      } catch (error) {
        await rollBack(undos);
        throw new StepFailed(effect.type, error);
      }
      const undo = undoFor(effect, previous);
      if (undo) undos.unshift(undo); // newest first
    }
  }

  /**
   * Runs the undos newest first and stops at the first one that fails, so older steps stay in
   * place under whatever the failed undo left behind: a saved session always keeps its block. The
   * failure is logged (step name and error type only, never values) and the caller still returns
   * the original error (D12). What's left is a stray rule or a blocked session, which settle (#13)
   * finishes off.
   */
  async function rollBack(undos: Undo[]): Promise<void> {
    for (const undo of undos) {
      try {
        await undo.run();
      } catch (error) {
        log.error("Rollback step failed", {
          step: undo.step,
          error: errorType(error),
        });
        return;
      }
    }
  }

  /**
   * Runs `plan` in order and stops at the first step that fails: no rollback, because every step
   * is idempotent and the next task's settle starts over (§7, D13). The failure is logged by step
   * name and error type only. Returns whether every step ran.
   */
  async function runSteps(plan: Effect[], failure: string): Promise<boolean> {
    for (const effect of plan) {
      try {
        await runEffect(effect);
      } catch (error) {
        log.error(failure, { step: effect.type, error: errorType(error) });
        return false;
      }
    }
    return true;
  }

  /**
   * The start of every task (§7 "settle first"): load, settle, run the settle plan. Returns the
   * settled state, or the loaded one if settling failed, so an expired session stays stored (and
   * still counts as over) until a later task finishes ending it.
   */
  async function loadSettled(now: number): Promise<State> {
    const loaded = await loadState();
    const settled = settle(loaded, now);
    const done = await runSteps(settled.plan, "Settling the session failed");
    return done ? settled.state : loaded;
  }

  /** Runs a background task (alarm or reconcile) in the queue; it never rejects, it logs instead. */
  function background(name: string, task: () => Promise<void>): Promise<void> {
    return queue.run(task).catch((error: unknown) => {
      log.error(`Unexpected error during ${name}`, { error: errorType(error) });
    });
  }

  async function execute(command: Command): Promise<Result> {
    const now = clock.now();
    const previous = await loadSettled(now);
    const decision = decide(previous, command, now);
    if (!decision.ok) return { ok: false, error: decision.error };
    try {
      await runPlan(decision.plan, previous);
    } catch (error) {
      if (!(error instanceof StepFailed)) throw error;
      // Only a session start has its own failure codes (§4); other commands keep INTERNAL_ERROR.
      if (command.type !== "startSession") throw error.cause;
      return startFailed(error);
    }
    return { ok: true, state: decision.state };
  }

  /** Maps a failed start step to its code (§4): the rule → BLOCKING_FAILED, later steps → START_FAILED. */
  function startFailed(failure: StepFailed): Result {
    log.error("Starting a session failed", {
      step: failure.step,
      error: errorType(failure.cause),
    });
    return failure.step === "setBlockRule"
      ? errorResult(
          "BLOCKING_FAILED",
          "Couldn't turn on blocking, so the session didn't start. Try again.",
        )
      : errorResult("START_FAILED", "Couldn't start the session. Try again.");
  }

  return {
    /**
     * Brings Chrome in line with the stored session (§7), on every worker start, onStartup and
     * onInstalled: Chrome may have lost the rule or the alarm across a restart or a re-enable.
     * After settling, an active session gets rule 1 (replaced) and its alarm (re-created).
     * Idempotent, and it never rejects.
     */
    reconcile(): Promise<void> {
      return background("reconcile", async () => {
        const now = clock.now();
        const state = await loadSettled(now);
        if (state.session === null || !isActive(state.session, now)) return;
        await runSteps(
          [
            { type: "setBlockRule", domains: [...state.blockList] },
            { type: "createSessionEnd", when: state.session.endsAt },
          ],
          "Restoring the session failed",
        );
      });
    },

    /**
     * Handles chrome.alarms.onAlarm: the session-end alarm settles, which ends an expired session.
     * The alarm is one-shot, so if a session is still stored afterwards it is re-armed (D13): for
     * the end time if the alarm fired early, or RETRY_MS from now if ending it failed. That way a
     * failed end never waits for the user's next action to unblock the sites.
     */
    onAlarm(name: string): Promise<void> {
      if (name !== SESSION_END_ALARM) return Promise.resolve();
      return background("the session-end alarm", async () => {
        const now = clock.now();
        const state = await loadSettled(now);
        if (state.session === null) return;
        const when = isActive(state.session, now)
          ? state.session.endsAt
          : now + RETRY_MS;
        await runSteps(
          [{ type: "createSessionEnd", when }],
          "Re-arming the session-end alarm failed",
        );
      });
    },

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
