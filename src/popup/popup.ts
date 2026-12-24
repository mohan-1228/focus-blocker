// Popup entry: sends commands to the worker and renders the model. DOM glue only; the logic is in view.ts.
import { errorType } from "../shared/errors";
import type { Command, ErrorCode } from "../shared/messages";
import {
  applyReply,
  controlsDisabled,
  countdownText,
  incognitoWarning,
  initialModel,
  needsRefresh,
  isLocked,
  replyErrorCode,
  sessionText,
  view,
  type PopupModel,
} from "./view";

let model: PopupModel = initialModel;
/** True while a command is in flight; further clicks are ignored so a double click acts once. */
let busy = false;
/** Bumped on every alert change, so a delayed announcement never shows a stale message. */
let alertToken = 0;

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`popup.html is missing #${id}`);
  return element as T;
}

function showText(element: HTMLElement, text: string | null): void {
  element.textContent = text ?? "";
  element.hidden = text === null;
}

/**
 * Updates the always-present alert. It is cleared first and filled a moment later, so screen
 * readers announce the message even when it repeats. Both fields lose aria-invalid here; the
 * caller marks the one the new error is about, so a stale mark never outlives its error.
 */
function showError(text: string | null): void {
  const alert = byId("error");
  const token = ++alertToken;
  alert.textContent = "";
  for (const id of ["site-input", "minutes-input"])
    byId(id).removeAttribute("aria-invalid");
  if (text === null) return;
  setTimeout(() => {
    if (token === alertToken) alert.textContent = text;
  }, 50);
}

function siteItem(site: string, index: number): HTMLLIElement {
  const item = document.createElement("li");
  const name = document.createElement("span");
  name.className = "site-name";
  name.textContent = site; // textContent, never innerHTML
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Remove";
  remove.setAttribute("aria-label", `Remove ${site}`);
  remove.addEventListener("click", () => {
    void send({ type: "removeSite", domain: site }).then((outcome) => {
      if (outcome.status !== "ignored") focusAfterRemove(index);
    });
  });
  item.append(name, remove);
  return item;
}

/** Re-rendering destroys the clicked button, so move focus to the next Remove button or the input. */
function focusAfterRemove(index: number): void {
  const buttons =
    byId("site-list").querySelectorAll<HTMLButtonElement>("button");
  const next = buttons[Math.min(index, buttons.length - 1)];
  (next ?? byId("site-input")).focus();
}

/** Whether the last render was locked, to move focus once when the lock turns on. */
let wasLocked = false;

/**
 * Re-renders everything after a worker reply: the list, the error (announced once per reply) and
 * the time-dependent parts.
 */
function render(): void {
  const shown = view(model);
  byId("site-list").replaceChildren(...shown.sites.map(siteItem));
  showText(byId("empty"), shown.emptyText);
  showError(shown.errorText);
  renderTime();
}

/**
 * Re-renders only what depends on the time: the lock, the session line and the countdown. The
 * 1-second tick calls this alone, so it never re-announces the error, clears aria-invalid, or
 * rebuilds the list under a focused Remove button.
 */
function renderTime(): void {
  // The time is read once, so every part agrees on it.
  const now = Date.now();
  const locked = isLocked(model, now);
  // Disabling the fieldset disables every control inside it, including the Remove buttons: during
  // a session (S3), and until the first answer so an early click isn't silently dropped (#8).
  byId<HTMLFieldSetElement>("controls").disabled = controlsDisabled(model, now);
  showText(byId("session"), sessionText(model, now));
  showText(byId("countdown"), countdownText(model, now));
  // The clicked Start button is now disabled and would drop focus; keep keyboard users in place.
  if (locked && !wasLocked) byId("session").focus();
  wasLocked = locked;
}

type Outcome = {
  status: "ok" | "failed" | "ignored";
  /** The rejection's code; null on success, when ignored, or when there was no valid reply. */
  code: ErrorCode | null;
};

/** Sends a command, folds the reply into the model and re-renders. Ignored while another is in flight. */
async function send(command: Command): Promise<Outcome> {
  if (busy) return { status: "ignored", code: null };
  busy = true;
  try {
    let reply: unknown;
    try {
      reply = await chrome.runtime.sendMessage(command);
    } catch (error) {
      console.error(
        "Focus Blocker: no answer from the worker",
        errorType(error),
      );
    }
    model = applyReply(model, reply);
    render();
    return {
      status: model.errorText === null ? "ok" : "failed",
      code: replyErrorCode(reply),
    };
  } finally {
    busy = false;
  }
}

byId<HTMLFormElement>("add-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = byId<HTMLInputElement>("site-input");
  const sent = input.value;
  void send({ type: "addSite", input: sent }).then((outcome) => {
    if (outcome.status === "ignored") return;
    if (outcome.status === "failed") input.setAttribute("aria-invalid", "true");
    // Keep anything typed while the request was in flight.
    else if (input.value === sent) input.value = "";
  });
});

for (const button of byId("presets").querySelectorAll<HTMLButtonElement>(
  "button[data-minutes]",
)) {
  button.addEventListener("click", () => {
    void send({ type: "startSession", minutes: button.dataset.minutes ?? "" });
  });
}

byId<HTMLFormElement>("start-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = byId<HTMLInputElement>("minutes-input");
  void send({ type: "startSession", minutes: input.value }).then((outcome) => {
    // Only a bad duration is about this field; EMPTY_LIST is about the block list.
    if (outcome.code === "INVALID_DURATION")
      input.setAttribute("aria-invalid", "true");
  });
});

// The countdown ticks in the popup only (§7). Once the time is up, ask the worker again: its settle
// ends the session, and the reply unlocks the controls (S6.2).
/** The end time of the session the tick last asked the worker about (once per ended session). */
let refreshedFor: number | null = null;

setInterval(() => {
  if (!busy && needsRefresh(model, Date.now(), refreshedFor)) {
    refreshedFor = model.state?.session?.endsAt ?? null;
    void send({ type: "getState" });
  } else renderTime();
}, 1_000);

// The worker saved the state (e.g. the alarm ended the session): show it. A change that arrives
// while a command is in flight is dropped; that command's reply, or the tick above, covers it.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && "state" in changes) void send({ type: "getState" });
});

// Incognito isn't blocked until the user allows it, so say how (S13). Asked once per popup open.
// The two-argument then() handles a rejection; if asking fails, the answer is unknown (null), so
// no warning is shown rather than a false alarm.
chrome.extension.isAllowedIncognitoAccess().then(
  (allowed) => showText(byId("incognito"), incognitoWarning(allowed)),
  (error: unknown) => {
    console.error(
      "Focus Blocker: couldn't check Incognito access",
      errorType(error),
    );
    showText(byId("incognito"), incognitoWarning(null));
  },
);

void send({ type: "getState" });
