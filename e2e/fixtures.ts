// Shared e2e harness (issue #6): a local web server plus a Chromium instance with the extension loaded.
//
// - Every hostname resolves to 127.0.0.1 (--host-resolver-rules), so tests use reserved `.test` names
//   (RFC 6761) that never touch the real internet and aren't HSTS-preloaded like facebook.com.
// - The server answers every request with a page naming the host it was asked for.
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { resolve } from "node:path";
import {
  test as base,
  chromium,
  type BrowserContext,
  type Worker,
} from "@playwright/test";

const DIST = resolve(import.meta.dirname, "..", "dist");

type Fixtures = {
  /** Chromium with the built extension loaded (fresh profile per test). */
  context: BrowserContext;
  /** The extension's MV3 service worker, for test-only setup via `evaluate`. */
  serviceWorker: Worker;
};

type WorkerFixtures = {
  /** Port of the local test server shared by all tests in this worker. */
  port: number;
};

export const test = base.extend<Fixtures, WorkerFixtures>({
  port: [
    async ({}, use) => {
      const server: Server = createServer((req, res) => {
        const raw = (req.headers.host ?? "").replace(/:\d+$/, "");
        // Only echo plain hostnames back into the page (no HTML from the Host header).
        const host = /^[a-z0-9.-]+$/i.test(raw) ? raw : "invalid-host";
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        res.end(
          `<!doctype html><title>${host}</title><h1 id="host">${host}</h1>`,
        );
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      await use((server.address() as AddressInfo).port);
      await new Promise<void>((done) => server.close(() => done()));
    },
    { scope: "worker" },
  ],

  context: async ({}, use) => {
    const context = await chromium.launchPersistentContext("", {
      // The full Chromium build ("chromium" channel) is the one that runs extensions headless.
      channel: "chromium",
      args: [
        `--disable-extensions-except=${DIST}`,
        `--load-extension=${DIST}`,
        "--host-resolver-rules=MAP * 127.0.0.1, EXCLUDE localhost",
      ],
    });
    await use(context);
    await context.close();
  },

  serviceWorker: async ({ context }, use) => {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker"));
    await use(worker);
  },
});

export { expect } from "@playwright/test";
