// Records log calls so tests can check what was logged (and that no private values were).
import type { Logger } from "../../src/background/background";

type Entry = {
  level: "error" | "warn";
  message: string;
  details?: Record<string, unknown>;
};

export class FakeLog implements Logger {
  entries: Entry[] = [];

  error(message: string, details?: Record<string, unknown>): void {
    this.entries.push(
      details
        ? { level: "error", message, details }
        : { level: "error", message },
    );
  }

  warn(message: string, details?: Record<string, unknown>): void {
    this.entries.push(
      details
        ? { level: "warn", message, details }
        : { level: "warn", message },
    );
  }

  /** Everything logged, as one string, for "must not contain" checks. */
  text(): string {
    return JSON.stringify(this.entries);
  }
}
