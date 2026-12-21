// MV3 service worker entry: wires the real Chrome adapters into createBackground.
import { chromeAlarms } from "../adapters/alarms";
import { systemClock } from "../adapters/clock";
import { chromeRules } from "../adapters/rules";
import { chromeStorage } from "../adapters/storage";
import { chromeTabs } from "../adapters/tabs";
import { createBackground } from "./background";
import { createMessageListener } from "./listener";

const background = createBackground({
  storage: chromeStorage,
  rules: chromeRules,
  alarms: chromeAlarms,
  tabs: chromeTabs,
  log: console,
  clock: systemClock,
  extensionId: chrome.runtime.id,
  popupUrl: chrome.runtime.getURL("popup/popup.html"),
});

// Registered synchronously at the top level, before any await, so Chrome never loses the event
// that woke the worker (architecture §1).
chrome.runtime.onMessage.addListener(
  createMessageListener((message, sender) =>
    background.handleMessage(message, sender),
  ),
);
