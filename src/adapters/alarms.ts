// Alarm adapter (architecture §7): the session-end alarm, faked in tests.

/** The name of the alarm that ends a session. */
export const SESSION_END_ALARM = "session-end";

export interface AlarmsPort {
  /** Schedules the session-end alarm for `when` (wall-clock ms), replacing any earlier one. */
  createSessionEnd(when: number): Promise<void>;
}

export const chromeAlarms: AlarmsPort = {
  async createSessionEnd(when) {
    await chrome.alarms.create(SESSION_END_ALARM, { when });
  },
};
