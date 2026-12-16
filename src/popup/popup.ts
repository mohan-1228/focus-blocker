// Popup entry: asks the worker for state and renders the view-model. DOM glue only; the logic is in view.ts.
import { errorType } from "../shared/errors";
import { view, type PopupView } from "./view";

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`popup.html is missing #${id}`);
  return element;
}

function showText(element: HTMLElement, text: string | null): void {
  element.textContent = text ?? "";
  element.hidden = text === null;
}

function render(model: PopupView): void {
  byId("site-list").replaceChildren(
    ...model.sites.map((site) => {
      const item = document.createElement("li");
      item.textContent = site; // textContent, never innerHTML
      return item;
    }),
  );
  showText(byId("empty"), model.emptyText);
  showText(byId("error"), model.errorText);
}

async function main(): Promise<void> {
  let reply: unknown;
  try {
    reply = await chrome.runtime.sendMessage({ type: "getState" });
  } catch (error) {
    console.error("Focus Blocker: no answer from the worker", errorType(error));
  }
  render(view(reply)); // view() treats a missing or malformed reply as "no answer"
}

void main();
