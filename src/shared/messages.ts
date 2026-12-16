// Messages between the popup and the worker (architecture §4). parseCommand is the runtime trust
// check: TypeScript types disappear at runtime, so every incoming message is validated here.
import type { State } from "../core/state";

export type ErrorCode =
  | "SESSION_ACTIVE"
  | "INVALID_DURATION"
  | "EMPTY_LIST"
  | "BLOCKING_FAILED"
  | "START_FAILED"
  | "INVALID_DOMAIN"
  | "DUPLICATE_DOMAIN"
  | "LIST_FULL"
  | "NOT_FOUND"
  | "INVALID_COMMAND"
  | "INTERNAL_ERROR";

/** Commands carry the raw text the user typed; the core validates the content. */
export type Command =
  | { type: "getState" }
  | { type: "startSession"; minutes: string }
  | { type: "addSite"; input: string }
  | { type: "removeSite"; domain: string };

export type Result =
  | { ok: true; state: State }
  | { ok: false; error: { code: ErrorCode; message: string } };

/** Longest accepted text field, so oversized input never reaches the core. */
export const MAX_FIELD_LENGTH = 300;

/** Returns the command if `raw` has a known shape (extra fields dropped), otherwise null. */
export function parseCommand(raw: unknown): Command | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return null;
  const message = raw as Record<string, unknown>;

  /** The message's own string field, if present and not too long (inherited fields are ignored). */
  const text = (name: string): string | null => {
    const value = Object.hasOwn(message, name) ? message[name] : undefined;
    return typeof value === "string" && value.length <= MAX_FIELD_LENGTH
      ? value
      : null;
  };

  // Each case builds its command explicitly, so the compiler checks every field name.
  // Unknown types, including inherited names like "toString", fall through to null.
  switch (message.type) {
    case "getState":
      return { type: "getState" };
    case "startSession": {
      const minutes = text("minutes");
      return minutes === null ? null : { type: "startSession", minutes };
    }
    case "addSite": {
      const input = text("input");
      return input === null ? null : { type: "addSite", input };
    }
    case "removeSite": {
      const domain = text("domain");
      return domain === null ? null : { type: "removeSite", domain };
    }
    default:
      return null;
  }
}

export function errorResult(code: ErrorCode, message: string): Result {
  return { ok: false, error: { code, message } };
}
