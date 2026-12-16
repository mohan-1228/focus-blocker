// Vitest has its own config so it doesn't inherit Vite's `root: "src"` (architecture §10).
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["tests/**/*.test.ts"],
  },
});
