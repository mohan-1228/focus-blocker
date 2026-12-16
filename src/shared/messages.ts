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

/** The one text field each command carries (null: none). */
const FIELD = {
  getState: null,
  startSession: "minutes",
  addSite: "input",
  removeSite: "domain",
} as const satisfies Record<Command["type"], string | null>;

const isCommandType = (value: unknown): value is Command["type"] =>
  typeof value === "string" && Object.hasOwn(FIELD, value);

/** Returns the command if `raw` has a known shape (extra fields dropped), otherwise null. */
export function parseCommand(raw: unknown): Command | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return null;
  const message = raw as Record<string, unknown>;
  const type = message.type;
  if (!isCommandType(type)) return null;

  const field = FIELD[type];
  if (field === null) return { type } as Command;
  const value = message[field];
  if (typeof value !== "string" || value.length > MAX_FIELD_LENGTH) return null;
  return { type, [field]: value } as Command;
}

export function errorResult(code: ErrorCode, message: string): Result {
  return { ok: false, error: { code, message } };
}
