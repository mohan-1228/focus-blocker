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

/** How long after a session's end its "Session complete" notification still makes sense (D8). */
export const NOTIFY_WINDOW_MS = 2 * MINUTE_MS;

/**
 * True if a session that ended at `endsAt` should still announce it at `now`: within 2 minutes,
 * boundary included. A session that ended long ago (Chrome was closed) ends silently (Q7).
 */
export function shouldNotify(endsAt: number, now: number): boolean {
  return now - endsAt <= NOTIFY_WINDOW_MS;
}

/**
 * The time left as mm:ss, minutes unbounded ("240:00", Q8). A part second rounds up, so it reads
 * 00:00 only once the session is over; a negative time reads 00:00.
 */
export function formatRemaining(ms: number): string {
  const seconds = Number.isFinite(ms) ? Math.max(0, Math.ceil(ms / 1_000)) : 0;
  const minutes = Math.floor(seconds / 60);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(minutes)}:${pad(seconds % 60)}`;
}
