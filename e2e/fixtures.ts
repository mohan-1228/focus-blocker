// Shared e2e harness (issue #6): a local web server plus Chromium with the built extension loaded.
//
// - Every hostname resolves to 127.0.0.1 (--host-resolver-rules), so tests use reserved `.test` names
//   (RFC 6761) that never touch the real internet and aren't HSTS-preloaded like facebook.com.
// - The server answers every request with a page naming the host it was asked for, and logs that host,
//   so a test can prove a blocked request never left the browser.
// - `launchExtension(profileDir)` is exported so restart tests (issue #13) can relaunch the same profile.
//
// Never use real accounts, passwords or tokens in e2e tests: traces of failed tests (screenshots, DOM,
// network) are uploaded as CI artifacts that anyone with read access to this public repo can download.
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  test as base,
  chromium,
  type BrowserContext,
  type Worker,
} from "@playwright/test";

const DIST = resolve(import.meta.dirname, "..", "dist");
const HOSTNAME = /^[a-z0-9.-]+$/i;

export type LaunchedExtension = {
  context: BrowserContext;
  /** The extension's MV3 service worker, for test-only setup via `evaluate`. */
  serviceWorker: Worker;
  /** The extension's ID, e.g. for `chrome-extension://<id>/popup/popup.html`. */
  extensionId: string;
};

const isExtensionWorker = (worker: Worker) =>
  worker.url().startsWith("chrome-extension://");

/** Finds the extension's current service worker, waiting for it to start if needed (skips stale or other workers). */
export async function findServiceWorker(
  context: BrowserContext,
): Promise<Worker> {
  return (
    context.serviceWorkers().find(isExtensionWorker) ??
    (await context.waitForEvent("serviceworker", {
      predicate: isExtensionWorker,
    }))
  );
}

/** Launches headless Chromium with the built extension, using `profileDir` as its user profile. */
export async function launchExtension(
  profileDir: string,
): Promise<LaunchedExtension> {
  const context = await chromium.launchPersistentContext(profileDir, {
    // The full Chromium build ("chromium" channel) is the one that runs extensions headless.
    channel: "chromium",
    args: [
      `--disable-extensions-except=${DIST}`,
      `--load-extension=${DIST}`,
      "--host-resolver-rules=MAP * 127.0.0.1, EXCLUDE localhost",
    ],
  });
  const serviceWorker = await findServiceWorker(context);
  const extensionId = new URL(serviceWorker.url()).host;
  return { context, serviceWorker, extensionId };
}

type TestServer = { port: number; requestedHosts: string[] };

type Fixtures = {
  /** A fresh, empty profile folder for this test (removed afterwards). */
  profileDir: string;
  /** Chromium with the extension loaded, using `profileDir`. Traces are kept only for failed tests. */
  extension: LaunchedExtension;
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
  /** Port of the local test server. */
  port: number;
  /** Hosts the server received requests for during this test (cleared at the start of each test). */
  requestedHosts: string[];
};

export const test = base.extend<Fixtures, { server: TestServer }>({
  server: [
    async ({}, use) => {
      const requestedHosts: string[] = [];
      const server = createServer((req, res) => {
        const raw = (req.headers.host ?? "").replace(/:\d+$/, "");
        // Only echo plain hostnames back into the page (no HTML from the Host header).
        const host = HOSTNAME.test(raw) ? raw : "invalid-host";
        requestedHosts.push(host);
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        // /embed/<host> returns a page that embeds http://<host>:<port>/ in an iframe (sub_frame tests).
        const embed = /^\/embed\/([a-z0-9.-]+)$/i.exec(req.url ?? "")?.[1];
        const port = (server.address() as AddressInfo).port;
        res.end(
          embed
            ? `<!doctype html><title>${host}</title><iframe id="frame" src="http://${embed}:${port}/"></iframe>`
            : `<!doctype html><title>${host}</title><h1 id="host">${host}</h1>`,
        );
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      await use({
        port: (server.address() as AddressInfo).port,
        requestedHosts,
      });
      await new Promise<void>((done) => server.close(() => done()));
    },
    { scope: "worker" },
  ],

  port: async ({ server }, use) => use(server.port),

  requestedHosts: async ({ server }, use) => {
    server.requestedHosts.length = 0;
    await use(server.requestedHosts);
  },

  profileDir: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), "focus-blocker-profile-"));
    await use(dir);
    rmSync(dir, { recursive: true, force: true });
  },

  extension: async ({ profileDir }, use, testInfo) => {
    const launched = await launchExtension(profileDir);
    // launchPersistentContext bypasses Playwright's `use.trace`, so record traces here.
    await launched.context.tracing.start({
      screenshots: true,
      snapshots: true,
    });
    try {
      await use(launched);
    } finally {
      try {
        const failed = testInfo.status !== testInfo.expectedStatus;
        await launched.context.tracing.stop(
          failed ? { path: testInfo.outputPath("trace.zip") } : {},
        );
      } finally {
        // Always close the browser, even if saving the trace fails.
        await launched.context.close();
      }
    }
  },

  context: async ({ extension }, use) => use(extension.context),
  serviceWorker: async ({ extension }, use) => use(extension.serviceWorker),
  extensionId: async ({ extension }, use) => use(extension.extensionId),
});

export { expect } from "@playwright/test";
