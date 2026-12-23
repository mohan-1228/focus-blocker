// MV3 service worker entry: wires the real Chrome adapters into createBackground.
import { chromeAlarms } from "../adapters/alarms";
import { systemClock } from "../adapters/clock";
import { chromeNotifier } from "../adapters/notifier";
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
  notifier: chromeNotifier,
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
chrome.alarms.onAlarm.addListener(
  (alarm) => void background.onAlarm(alarm.name),
);
// The top-level reconcile below already runs whenever these start the worker; they are kept as the
// documented Chrome signals (§7) in case a start ever reuses a running worker. Reconcile is idempotent.
chrome.runtime.onStartup.addListener(() => void background.reconcile());
chrome.runtime.onInstalled.addListener(() => void background.reconcile());

// Every time the worker starts (a browser start, a re-enable, or a wake after being stopped), bring
// Chrome in line with the stored session (§7). The queue keeps it from racing the event that woke it.
void background.reconcile();
