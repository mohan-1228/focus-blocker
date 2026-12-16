// Vite build for the MV3 extension (architecture §10).
// dist/ is loaded unpacked by Chrome, so file names must be fixed (no hashes)
// and the folder must be emptied on every build (no stale chunks).
import { resolve } from "node:path";
import { defineConfig } from "vite";

const src = resolve(import.meta.dirname, "src");

export default defineConfig({
  root: src,
  publicDir: resolve(import.meta.dirname, "public"),
  build: {
    outDir: resolve(import.meta.dirname, "dist"),
    emptyOutDir: true,
    // Chrome loads these files straight from disk: no inlined module preload polyfill needed.
    modulePreload: false,
    // No source maps in the shipped extension (security scan, issue #5).
    sourcemap: false,
    rolldownOptions: {
      input: {
        "service-worker": resolve(src, "background/service-worker.ts"),
        popup: resolve(src, "popup/popup.html"),
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name].js",
        assetFileNames: "assets/[name][extname]",
      },
    },
  },
});
