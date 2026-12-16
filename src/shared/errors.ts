/**
 * What may be logged about an unexpected error: its type only (e.g. "TypeError"), never its
 * message, because a message could contain a domain the user typed (privacy, architecture §3).
 */
export function errorType(error: unknown): string {
  return error instanceof Error ? error.name : typeof error;
}
