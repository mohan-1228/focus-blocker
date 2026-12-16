// ESLint flat config: recommended JS + TypeScript rules, browser and extension globals.
import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/",
      "coverage/",
      "node_modules/",
      "test-results/",
      "playwright-report/",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: { ...globals.browser, ...globals.webextensions },
    },
  },
  {
    // Playwright reads a fixture's first parameter to find its dependencies; `{}` means "none".
    files: ["e2e/**/*.ts"],
    rules: { "no-empty-pattern": "off" },
  },
);
