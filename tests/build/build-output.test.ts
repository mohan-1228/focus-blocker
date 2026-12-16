// Issue #5: checks that `pnpm build` produces a dist/ folder Chrome can load unpacked.
// Runs the real build once, so this file is slower than pure unit tests (a few seconds).
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "../..");
const dist = join(root, "dist");
const staleFile = join(dist, "chunks", "stale-from-old-build.js");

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

function readManifest(): Manifest {
  return JSON.parse(
    readFileSync(join(dist, "manifest.json"), "utf8"),
  ) as Manifest;
}

beforeAll(() => {
  // Plant a stale file first, so we can prove the build empties dist/ before writing.
  mkdirSync(join(dist, "chunks"), { recursive: true });
  writeFileSync(staleFile, "// left over from an old build\n");
  execFileSync("pnpm", ["build"], { cwd: root, stdio: "pipe" });
}, 60_000);

describe("build output (issue #5)", () => {
  it("writes the manifest, worker, popup page, popup script, popup css and icons with fixed names", () => {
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
    const missing = expected.filter((file) => !existsSync(join(dist, file)));
    expect(missing).toEqual([]);
  });

  it("uses no content hashes in any output file name", () => {
    const files = readdirSync(dist, { recursive: true }).map(String);
    // Vite's default hashed names look like "popup-B3x9KqZ1.js".
    const hashed = files.filter((file) =>
      /-[A-Za-z0-9_-]{8}\.(js|css)$/.test(file),
    );
    expect(hashed).toEqual([]);
  });

  it("empties dist/ first, so no stale chunks from an old build survive", () => {
    expect(existsSync(staleFile)).toBe(false);
  });

  it("declares an MV3 ES-module service worker and the popup page", () => {
    const manifest = readManifest();
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.background).toEqual({
      service_worker: "service-worker.js",
      type: "module",
    });
    expect(manifest.action?.default_popup).toBe("popup/popup.html");
  });

  it("points every manifest path at a file that exists in dist/", () => {
    const manifest = readManifest();
    const paths = [
      manifest.background?.service_worker,
      manifest.action?.default_popup,
      ...Object.values(manifest.icons ?? {}),
    ].filter((p): p is string => typeof p === "string");
    expect(paths.length).toBeGreaterThan(0);
    expect(paths.filter((p) => !existsSync(join(dist, p)))).toEqual([]);
  });

  it("requests exactly the five permissions from architecture §9 and nothing broader", () => {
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

  it("loads the popup script and stylesheet from the popup page", () => {
    const html = readFileSync(join(dist, "popup/popup.html"), "utf8");
    expect(html).toMatch(/src="[./]*\/?popup\.js"/);
    expect(html).toMatch(/href="[./]*\/?assets\/popup\.css"/);
  });

  // Hardening from the issue #5 security scan: guard tests that fail if a later change loosens the build.
  it("ships only allow-listed files, so nothing dropped into public/ leaks into the extension", () => {
    const allowed = [
      /^manifest\.json$/,
      /^service-worker\.js$/,
      /^popup\.js$/,
      /^popup\/popup\.html$/,
      /^assets\/popup\.css$/,
      /^icons\/icon-(16|48|128)\.png$/,
      /^chunks\/[\w-]+\.js$/,
    ];
    const files = readdirSync(dist, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) =>
        join(entry.parentPath, entry.name)
          .slice(dist.length + 1)
          .split("\\")
          .join("/"),
      );
    expect(
      files.filter((file) => !allowed.some((re) => re.test(file))),
    ).toEqual([]);
  });

  it("emits no source maps", () => {
    const files = readdirSync(dist, { recursive: true }).map(String);
    expect(files.filter((file) => file.endsWith(".map"))).toEqual([]);
  });

  it("contains no eval or new Function in shipped JavaScript, and keeps the default MV3 CSP", () => {
    const jsFiles = readdirSync(dist, { recursive: true })
      .map(String)
      .filter((file) => file.endsWith(".js"));
    const offenders = jsFiles.filter((file) =>
      /\beval\s*\(|new\s+Function\s*\(/.test(
        readFileSync(join(dist, file), "utf8"),
      ),
    );
    expect(offenders).toEqual([]);
    expect(readManifest()).not.toHaveProperty("content_security_policy");
  });
});
