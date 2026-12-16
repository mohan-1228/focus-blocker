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
    rules: {
      // A leading underscore marks a parameter kept for a future issue (e.g. decide's `_now`).
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
    },
  },
  {
    // The core stays pure and self-contained (architecture §1): it imports nothing from other layers.
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "../shared/*",
                "../adapters/*",
                "../background/*",
                "../popup/*",
              ],
              message:
                "src/core must not import other layers (architecture §1).",
            },
          ],
        },
      ],
    },
  },
  {
    // Playwright reads a fixture's first parameter to find its dependencies; `{}` means "none".
    files: ["e2e/**/*.ts"],
    rules: { "no-empty-pattern": "off" },
  },
);
