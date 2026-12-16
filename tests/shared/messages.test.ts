// parseCommand is the runtime shape check at the trust boundary (architecture §4).
// It checks shape only; content (durations, domains) is validated later by the core.
import { describe, expect, it } from "vitest";
import { MAX_FIELD_LENGTH, parseCommand } from "../../src/shared/messages";

describe("parseCommand", () => {
  it("D4: accepts each known command shape and returns only its known fields", () => {
    expect(parseCommand({ type: "getState" })).toEqual({ type: "getState" });
    expect(parseCommand({ type: "startSession", minutes: "25" })).toEqual({
      type: "startSession",
      minutes: "25",
    });
    expect(
      parseCommand({
        type: "addSite",
        input: "facebook.com",
        extra: "ignored",
      }),
    ).toEqual({
      type: "addSite",
      input: "facebook.com",
    });
    expect(
      parseCommand({ type: "removeSite", domain: "facebook.com" }),
    ).toEqual({
      type: "removeSite",
      domain: "facebook.com",
    });
  });

  it("D4: passes raw strings through unvalidated (the core validates content)", () => {
    expect(parseCommand({ type: "startSession", minutes: "abc" })).toEqual({
      type: "startSession",
      minutes: "abc",
    });
  });

  it("D4: rejects non-objects", () => {
    for (const raw of [undefined, null, "getState", 42, true, ["getState"]]) {
      expect(parseCommand(raw), JSON.stringify(raw)).toBeNull();
    }
  });

  it("D4: rejects unknown types, including a stop command (none exists)", () => {
    for (const type of ["stopSession", "clearList", "GETSTATE", "", 1]) {
      expect(parseCommand({ type }), String(type)).toBeNull();
    }
  });

  it("D4: rejects inherited property names as types (no prototype lookups)", () => {
    for (const type of [
      "toString",
      "constructor",
      "__proto__",
      "hasOwnProperty",
    ]) {
      expect(parseCommand({ type }), String(type)).toBeNull();
    }
  });

  it("D4: rejects missing or wrongly typed fields", () => {
    expect(parseCommand({ type: "startSession" })).toBeNull();
    expect(parseCommand({ type: "startSession", minutes: 25 })).toBeNull();
    expect(parseCommand({ type: "addSite", input: null })).toBeNull();
    expect(
      parseCommand({ type: "removeSite", domain: ["facebook.com"] }),
    ).toBeNull();
  });

  it(`D4: rejects fields longer than ${MAX_FIELD_LENGTH} characters and accepts exactly ${MAX_FIELD_LENGTH}`, () => {
    expect(MAX_FIELD_LENGTH).toBe(300);
    expect(
      parseCommand({ type: "addSite", input: "a".repeat(300) }),
    ).not.toBeNull();
    expect(
      parseCommand({ type: "addSite", input: "a".repeat(301) }),
    ).toBeNull();
  });
});
