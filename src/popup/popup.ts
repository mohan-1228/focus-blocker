// Popup entry: sends commands to the worker and renders the model. DOM glue only; the logic is in view.ts.
import { errorType } from "../shared/errors";
import type { Command } from "../shared/messages";
import { applyReply, initialModel, view, type PopupModel } from "./view";

let model: PopupModel = initialModel;

function byId<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`popup.html is missing #${id}`);
  return element as T;
}

function showText(element: HTMLElement, text: string | null): void {
  element.textContent = text ?? "";
  element.hidden = text === null;
}

function siteItem(site: string): HTMLLIElement {
  const item = document.createElement("li");
  const name = document.createElement("span");
  name.className = "site-name";
  name.textContent = site; // textContent, never innerHTML
  const remove = document.createElement("button");
  remove.type = "button";
  remove.textContent = "Remove";
  remove.setAttribute("aria-label", `Remove ${site}`);
  remove.addEventListener(
    "click",
    () => void send({ type: "removeSite", domain: site }),
  );
  item.append(name, remove);
  return item;
}

function render(): void {
  const shown = view(model);
  byId("site-list").replaceChildren(...shown.sites.map(siteItem));
  showText(byId("empty"), shown.emptyText);
  showText(byId("error"), shown.errorText);
}

/** Sends a command, folds the reply into the model, re-renders. Returns true if it succeeded. */
async function send(command: Command): Promise<boolean> {
  let reply: unknown;
  try {
    reply = await chrome.runtime.sendMessage(command);
  } catch (error) {
    console.error("Focus Blocker: no answer from the worker", errorType(error));
  }
  model = applyReply(model, reply);
  render();
  return model.errorText === null;
}

byId<HTMLFormElement>("add-form").addEventListener("submit", (event) => {
  event.preventDefault();
  const input = byId<HTMLInputElement>("site-input");
  void send({ type: "addSite", input: input.value }).then((added) => {
    if (added) input.value = "";
  });
});

void send({ type: "getState" });
