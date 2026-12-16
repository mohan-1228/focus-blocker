// Issue #5 (architecture §9, §10): checks that the Vite build produces a folder Chrome can load unpacked.
// No PRD story covers the build, so test names carry the issue number ("#5: ...") instead of a criterion ID.
//
// The real config is built into a temporary folder, not dist/, so `pnpm test` never wipes the dist/
// you have loaded in Chrome and never races `pnpm test:e2e` (which reads dist/).
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { build } from "vite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");
let out = "";

type Manifest = {
  manifest_version: number;
  background?: { service_worker?: string; type?: string };
  action?: { default_popup?: string };
  permissions?: string[];
  host_permissions?: string[];
  content_scripts?: unknown[];
  externally_connectable?: unknown;
  icons?: Record<string, string>;
};

/** Every file in the build output, as a posix-style path relative to it (e.g. "popup/popup.html"). */
function listOutput(): string[] {
  return readdirSync(out, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      relative(out, join(entry.parentPath, entry.name)).split(sep).join("/"),
    );
}

function readManifest(): Manifest {
  return JSON.parse(
    readFileSync(join(out, "manifest.json"), "utf8"),
  ) as Manifest;
}

beforeAll(async () => {
  out = mkdtempSync(join(tmpdir(), "focus-blocker-build-"));
  // Plant stale files first (one at the root, one in a folder the build writes) to prove the output is emptied.
  mkdirSync(join(out, "assets"), { recursive: true });
  writeFileSync(join(out, "stale-root.js"), "// left over from an old build\n");
  writeFileSync(
    join(out, "assets", "stale.css"),
    "/* left over from an old build */\n",
  );
  // Same config file as `pnpm build`; only the output folder is overridden.
  await build({
    configFile: join(root, "vite.config.ts"),
    logLevel: "silent",
    build: { outDir: out },
  });
}, 60_000);

afterAll(() => {
  if (out) rmSync(out, { recursive: true, force: true });
});

describe("build output (issue #5)", () => {
  it("#5: writes the manifest, worker, popup page, popup script, popup css and icons with fixed names", () => {
    const expected = [
      "manifest.json",
      "service-worker.js",
      "popup/popup.html",
      "popup.js",
      "assets/popup.css",
      "icons/icon-16.png",
      "icons/icon-48.png",
      "icons/icon-128.png",
    ];
    expect(expected.filter((file) => !existsSync(join(out, file)))).toEqual([]);
  });

  it("#5: uses no content hashes in any output file name", () => {
    // Vite's hashed names look like "popup-B3x9KqZ1.js": a dash, 8 base64url chars including a digit.
    // Requiring a digit keeps real names such as "popup-controls.js" from matching.
    const hashed = listOutput().filter((file) =>
      /-(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{8}\.(js|css)$/.test(file),
    );
    expect(hashed).toEqual([]);
  });

  it("#5: empties the output folder first, so no stale files from an old build survive", () => {
    expect(existsSync(join(out, "stale-root.js"))).toBe(false);
    expect(existsSync(join(out, "assets", "stale.css"))).toBe(false);
  });

  it("#5: declares an MV3 ES-module service worker and the popup page", () => {
    const manifest = readManifest();
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.background).toEqual({
      service_worker: "service-worker.js",
      type: "module",
    });
    expect(manifest.action?.default_popup).toBe("popup/popup.html");
  });

  it("#5: points every manifest path at a file that exists in the output", () => {
    const manifest = readManifest();
    const paths = [
      manifest.background?.service_worker,
      manifest.action?.default_popup,
      ...Object.values(manifest.icons ?? {}),
    ].filter((p): p is string => typeof p === "string");
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.filter((p) => !existsSync(join(out, p)))).toEqual([]);
  });

  it("#5: requests exactly the five permissions from architecture §9 and nothing broader", () => {
    const manifest = readManifest();
    expect([...(manifest.permissions ?? [])].sort()).toEqual(
      [
        "alarms",
        "declarativeNetRequest",
        "notifications",
        "storage",
        "tabs",
      ].sort(),
    );
    expect(manifest.host_permissions).toBeUndefined();
    expect(manifest.content_scripts).toBeUndefined();
    expect(manifest.externally_connectable).toBeUndefined();
  });

  it("#5: links the popup page to its script and stylesheet, and both links resolve to real files", () => {
    const pagePath = "popup/popup.html";
    const html = readFileSync(join(out, pagePath), "utf8");
    const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map(
      (m) => m[1] ?? "",
    );
    const styles = [
      ...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="([^"]+)"/g),
    ].map((m) => m[1] ?? "");
    // "/x" resolves from the extension root; anything else from the page's own folder.
    const toFile = (ref: string) =>
      ref.startsWith("/") ? ref.slice(1) : join(dirname(pagePath), ref);
    expect(scripts.map(toFile)).toEqual(["popup.js"]);
    expect(styles.map(toFile)).toEqual(["assets/popup.css"]);
  });

  // Hardening from the issue #5 security scan: guard tests that fail if a later change loosens the build.
  it("#5: ships only allow-listed files, so nothing dropped into public/ leaks into the extension", () => {
    const allowed = [
      /^manifest\.json$/,
      /^service-worker\.js$/,
      /^popup\.js$/,
      /^popup\/popup\.html$/,
      /^assets\/popup\.css$/,
      /^icons\/icon-(16|48|128)\.png$/,
      // Shared chunks get readable, lowercase names; a hashed name (mixed case) is rejected.
      /^chunks\/[a-z][a-z0-9-]*\.js$/,
    ];
    expect(
      listOutput().filter((file) => !allowed.some((re) => re.test(file))),
    ).toEqual([]);
  });

  it("#5: emits no source maps", () => {
    expect(listOutput().filter((file) => file.endsWith(".map"))).toEqual([]);
  });

  it("#5: contains no eval or new Function in shipped JavaScript, and keeps the default MV3 CSP", () => {
    // Best effort: a text search over the bundle. It won't catch obfuscated forms (globalThis["ev" + "al"]);
    // Chrome's default MV3 CSP blocks eval at runtime anyway. This guard is about our own source.
    const offenders = listOutput()
      .filter((file) => file.endsWith(".js"))
      .filter((file) =>
        /\beval\s*\(|new\s+Function\s*\(/.test(
          readFileSync(join(out, file), "utf8"),
        ),
      );
    expect(offenders).toEqual([]);
    expect(readManifest()).not.toHaveProperty("content_security_policy");
  });
});
