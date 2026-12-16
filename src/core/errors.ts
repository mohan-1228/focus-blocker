// Error codes the rules can return (architecture §4). They live in the core so the core never
// imports another layer; shared/messages re-exports them for the popup and worker.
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

/** A rejected command: a stable code for tests and logic, plus a message for the popup. */
export type CoreError = { code: ErrorCode; message: string };
