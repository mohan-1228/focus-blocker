import { describe, expect, it } from "vitest";
import { APP_NAME } from "../src/index";

describe("smoke", () => {
  it("exports the app name, proving src imports and the test runner work", () => {
    expect(APP_NAME).toBe("focus-blocker");
  });
});
