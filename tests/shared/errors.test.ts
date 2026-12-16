// errorType: what may be logged about an unexpected error. Only its type, never its message,
// because a message could contain a domain the user typed (privacy, architecture §3).
import { describe, expect, it } from "vitest";
import { errorType } from "../../src/shared/errors";

describe("errorType", () => {
  it("#7: returns the error's class name, never its message", () => {
    expect(errorType(new TypeError("could not block private-diary.com"))).toBe(
      "TypeError",
    );
    expect(errorType(new Error("private-diary.com"))).toBe("Error");
  });

  it("#7: describes non-Error values by their type only", () => {
    expect(errorType("private-diary.com")).toBe("string");
    expect(errorType(undefined)).toBe("undefined");
    expect(errorType({ message: "private-diary.com" })).toBe("object");
  });
});
