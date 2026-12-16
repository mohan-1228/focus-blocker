// MV3 service worker entry: wires the real Chrome adapters into createBackground.
import { chromeStorage } from "../adapters/storage";
import { createBackground } from "./background";

const background = createBackground({
  storage: chromeStorage,
  log: console,
  extensionId: chrome.runtime.id,
  popupUrl: chrome.runtime.getURL("popup/popup.html"),
});

// Registered synchronously at the top level, before any await, so Chrome never loses the event
// that woke the worker (architecture §1).
chrome.runtime.onMessage.addListener(
  (message: unknown, sender, sendResponse) => {
    const pending = background.handleMessage(message, sender);
    if (!pending) return undefined; // refused: no response
    void pending.then(sendResponse);
    return true; // keep the channel open until the queued task answers
  },
);
