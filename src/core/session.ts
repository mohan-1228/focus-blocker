// Session rules (architecture §4 "Duration", Q15). Pure: time is passed in, never read here.
import type { Session } from "./state";

/** The one-click durations shown in the popup, in minutes. */
export const PRESETS = [25, 50, 90] as const;
export const MIN_MINUTES = 5;
export const MAX_MINUTES = 240;

const MINUTE_MS = 60_000;
/** ASCII digits only: no signs, decimals, exponents, hex or other scripts' digits. */
const WHOLE_NUMBER = /^[0-9]+$/;

/**
 * The single validator of a session length: returns whole minutes from 5 to 240, or null.
 * `raw` is what the user typed or a preset's text (e.g. "25"); surrounding spaces are ignored.
 */
export function parseDuration(raw: string): number | null {
  const text = raw.trim();
  if (!WHOLE_NUMBER.test(text)) return null;
  const minutes = Number(text);
  return minutes >= MIN_MINUTES && minutes <= MAX_MINUTES ? minutes : null;
}

/** A session starting at `now` (wall-clock ms) and lasting `minutes`. */
export function sessionFor(now: number, minutes: number): Session {
  return { startedAt: now, endsAt: now + minutes * MINUTE_MS };
}

/**
 * True while `session` is running at `now` (wall-clock ms). A stored session at or past its end
 * time is expired and counts as inactive everywhere, even before it is cleared (architecture §3).
 */
export function isActive(session: Session | null, now: number): boolean {
  return session !== null && now < session.endsAt;
}
