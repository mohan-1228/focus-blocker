// The end-of-session notification (architecture §9, S6.2): a thin wrapper over chrome.notifications.

export type NotifierPort = {
  /** Shows "Session complete 🎉". */
  sessionComplete(): Promise<void>;
};

/** One fixed id: a repeated notification replaces the shown one instead of stacking (D8). */
export const NOTIFICATION_ID = "session-complete";
export const COMPLETE_MESSAGE = "Session complete 🎉";

export const chromeNotifier: NotifierPort = {
  async sessionComplete() {
    // type "basic" needs an icon, a title and a message (§9).
    await chrome.notifications.create(NOTIFICATION_ID, {
      type: "basic",
      iconUrl: "icons/icon-128.png",
      title: "Focus Blocker",
      message: COMPLETE_MESSAGE,
    });
  },
};
