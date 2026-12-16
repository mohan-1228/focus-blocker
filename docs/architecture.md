# Architecture: M1 (MVP)

Status: Approved, 2026-12-16

Scope: PRD Must stories S1–S6 and S13 (see [`PRD.md`](PRD.md)). Decided in a design grilling session (16 decisions, Q1–Q16 referenced below). Trade-offs are logged in [`decisions.md`](decisions.md).

---

## 1. Shape: functional core, imperative shell

```
┌─ Popup (popup.html / popup.ts) ─────────────────────────────┐
│ renders state, sends commands; never writes storage          │
└──────────────┬──────────────────────────────────────────────┘
               │ chrome.runtime.sendMessage  (typed Command → Result)
┌──────────────▼─ Service worker ─────────────────────────────┐
│ serial queue → decide(state, command, now) → effects         │
│ reconcile(now) on every worker wake + onStartup/onInstalled  │
│ onAlarm("session-end") → end session + notify                │
└──┬─────────┬─────────┬─────────┬─────────┬─────────┬────────┘
 Storage   Rules     Alarms    Tabs     Notifier   Clock      ← adapters (ports)
   │      (DNR)        │         │          │         │
chrome.storage.local · declarativeNetRequest · chrome.alarms · chrome.tabs · chrome.notifications · Date.now
```

- **Core (`src/core/`)** is pure TypeScript with no `chrome.*` calls. It holds every rule: domain normalization, duration validation, session math, lock rules, and `decide()`, which returns new state plus **effects as data** (Q1).
- **Adapters (`src/adapters/`)** are thin wrappers, one per Chrome API, behind interfaces, so tests use in-memory fakes.
- **The service worker is the single writer** of state. S3 (lock) holds by construction: no "stop" command exists, and edit commands are rejected during a session.
- **Serial queue** (Q13): every command, alarm and reconcile runs one at a time, so two fast clicks or a start racing the end alarm can't both write.

## 2. Folder layout

```
public/manifest.json                  MV3 manifest, copied to dist/
src/core/domain.ts                    normalizeDomain, urlMatchesList
src/core/session.ts                   parseDuration, startSession, isActive, remainingMs, formatRemaining
src/core/decide.ts                    decide(state, command, now) → { state, effects } | error
src/core/state.ts                     State type, defaultState, parseStoredState (validating loader)
src/shared/messages.ts                Command, Result, ErrorCode types
src/adapters/{storage,rules,alarms,tabs,notifier,clock}.ts
src/background/background.ts          createBackground(deps): handle, reconcile, onAlarm
src/background/service-worker.ts      wires real adapters + chrome listeners
src/popup/{popup.html,popup.ts,popup.css,view.ts}   view.ts = pure state → view-model
tests/core/  tests/background/  tests/popup/  tests/fakes/
e2e/*.spec.ts                         Playwright with the real unpacked extension
```

## 3. State (`chrome.storage.local`)

```ts
type State = {
  schemaVersion: 1;
  blockList: string[]; // normalized domains
  session: { startedAt: number; endsAt: number } | null; // wall-clock ms
};
```

- Active ⇔ `session !== null && now < session.endsAt`.
- No in-memory timers in the worker (MV3 suspends it after ~30 s idle).
- Validating loader (Q14): missing or corrupt data → safe default `{ schemaVersion: 1, blockList: [], session: null }` plus `console.error`; never crash the worker. `schemaVersion` enables M2/M3 migrations.
- The loader **re-runs `normalizeDomain` on every stored entry**, drops invalid entries and duplicates (logging each), and enforces the 500-domain cap, so a bad stored value can never reach the DNR rule.

## 4. Commands and results (Q9)

`Result = { ok: true; state: State } | { ok: false; error: { code: ErrorCode; message: string } }`

| Command                  | Rejected with                                                         | Effects on success                                                            |
| ------------------------ | --------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `getState`               | —                                                                     | —                                                                             |
| `startSession {minutes}` | `SESSION_ACTIVE`, `INVALID_DURATION`, `EMPTY_LIST`, `BLOCKING_FAILED` | set DNR rule, then save session, alarm at `endsAt`, reload matching open tabs |
| `addSite {input}`        | `SESSION_ACTIVE`, `INVALID_DOMAIN`, `DUPLICATE_DOMAIN`, `LIST_FULL`   | save                                                                          |
| `removeSite {domain}`    | `SESSION_ACTIVE`                                                      | save                                                                          |

- **Duration** (Q15): trim, then whole minutes only, 5–240. `25.5`, `1e2`, `abc`, `0`, `241` are rejected.
- **Empty list** (Q11): `EMPTY_LIST`, "Add at least one site first".
- **List cap:** `addSite` rejects with `LIST_FULL` beyond 500 domains (keeps the single DNR rule well inside Chrome's limits).
- **Blocking must be in place before the session exists:** `startSession` applies effects in this order: (1) install the DNR rule, (2) save the session, (3) create the alarm, (4) reload matching tabs. If step 1 fails, nothing is saved and the command returns `BLOCKING_FAILED`; a session never runs without its block. If the worker dies after step 1, `reconcile` (§7) is the recovery path: it removes a stray rule with no session, or re-applies rule and alarm for an active one.
- Tests assert on `code`, never on message text.

### Trust boundary

- `runtime.onMessage` accepts a command only if `sender.id === chrome.runtime.id` **and** `sender.url` is the extension's own popup page; anything else is ignored and logged.
- The manifest has **no `externally_connectable`** and no content scripts, so web pages and other extensions can't reach the worker.
- Every incoming message is validated **at runtime** (`parseCommand` in `src/shared/messages.ts`) before `decide()` sees it; TypeScript types disappear at runtime and are not a security check.

## 5. Domains (Q10)

`normalizeDomain(input)`:

1. Trim and lowercase; reject empty or containing spaces.
2. Parse with `new URL()` (prefix `https://` if no scheme). This converts non-ASCII domains to punycode.
3. Take the hostname; strip **only** a leading `www.`.
4. Reject IP addresses, `localhost`, and single-label names (`hello`).

Other subdomains are kept as typed (`m.facebook.com` blocks only `m.`); entering `facebook.com` already covers all subdomains.

`urlMatchesList(url, list)`: host equals a domain or ends with `.` + domain. It mirrors DNR `requestDomains` and is used for the open-tab check.

## 6. Blocking (S2; Q2, Q3, Q6)

- One `declarativeNetRequest` **dynamic rule** (fixed id `1`): `action: { type: "block" }`, `condition: { requestDomains: blockList, resourceTypes: ["main_frame", "sub_frame"] }`.
  - Session start: replace rule 1. Session end: remove rule 1.
  - `requestDomains` natively matches subdomains, and blocking happens before render.
  - `block` needs no host permissions. M1 shows Chrome's built-in blocked page. A friendly page (S7, M2) needs `redirect`, which **does** need host permissions: decide then.
- Already-open tabs: `tabs.query({})` → `urlMatchesList` → `tabs.reload(id)`; the reload is then blocked by DNR.
- **Privacy:** open-tab URLs are compared in memory at session start only; they are never stored, logged or sent anywhere.

## 7. Timing, restarts and session end (S5, S6; Q7, Q8)

- `alarms.create("session-end", { when: endsAt })`. Alarms are not guaranteed to persist across restarts, so `reconcile` re-creates them.
- `reconcile(now)` is idempotent and runs at the top level of the worker (every wake, including after re-enable) and on `runtime.onStartup` / `runtime.onInstalled`:
  - active session → ensure rule 1 and the alarm exist;
  - expired session → clear session, remove rule, clear alarm, **silently** (no notification, Q7).
- `alarms.onAlarm("session-end")` → end session → notification "Session complete 🎉".
- Popup countdown: `setInterval(1000)` in the popup only, computed from `endsAt`, always `mm:ss` with unbounded minutes (`240:00`, Q8). At 0, or on `storage.onChanged`, the popup re-fetches `getState`.

## 8. Incognito (S13)

- The popup calls `chrome.extension.isAllowedIncognitoAccess()`; if `false`, it shows a warning with the steps to enable "Allow in Incognito".
- Manifest `incognito: "spanning"` (default), so the DNR rule applies in Incognito once allowed.
- Calling this API from the popup is verified in issue 2 (not confirmed by the docs).

## 9. Manifest permissions

`storage`, `alarms`, `declarativeNetRequest`, `notifications`, `tabs` (Q3: needed to read open-tab URLs; shows "Read your browsing history" at install).
No host permissions, no content scripts, no `externally_connectable`, no remote code, no `eval`. Keep the default MV3 content security policy (no `unsafe-eval`). The e2e `--host-resolver-rules` flag is test-only and never shipped.

## 10. Build

- Vite multi-entry (`src/background/service-worker.ts`, `src/popup/popup.html`) → `dist/`, fixed file names (no hashes).
- ES-module worker: `"background": { "service_worker": "service-worker.js", "type": "module" }`.
- `public/manifest.json` copied as-is.
- New scripts: `build`, `test:coverage`, `test:e2e`.

## 11. Testing (Q5, Q12)

| Layer      | Tool                              | Scope                                                                                |
| ---------- | --------------------------------- | ------------------------------------------------------------------------------------ |
| core       | vitest                            | all domain, duration, session and `decide` rules                                     |
| background | vitest + fakes + injected `Clock` | every S1–S6 acceptance criterion; double start → exactly one session (queue)         |
| popup      | vitest                            | `view.ts` view-model: countdown text, disabled controls, Incognito warning           |
| e2e        | Playwright                        | listed domain and subdomain blocked, unlisted loads, worker restart resumes blocking |

- **Time** comes from an injected `Clock` (`now(): number`), not global fake timers.
- **Coverage** ≥80% enforced on `src/core` and `src/background` (`@vitest/coverage-v8`). Adapters and popup glue are covered by e2e.
- **e2e setup**: `chromium.launchPersistentContext(dir, { channel: "chromium", args: ["--disable-extensions-except=dist", "--load-extension=dist", "--host-resolver-rules=MAP * 127.0.0.1"] })` plus a local test server, so no real internet is hit. Extension ID comes from the service worker URL.
- **CI**: a separate `e2e` job on every PR (Playwright browser cached). Fallback if headless fails on Ubuntu: `xvfb-run`.
- Test names carry story IDs, e.g. `S4: rejects duplicate domain`.

## 12. Known limitations (accepted)

- Disabling the extension at `chrome://extensions` (PRD R4).
- Changing the system clock ends a session early (Q4). M3 hardening idea: server time.
- Incognito windows are not blocked until "Allow in Incognito" is enabled; S13 only warns.
- Other browsers and Chrome profiles are not covered.

## 13. M1 build order (→ GitHub issues)

| #   | Issue                                                                                                             | Stories |
| --- | ----------------------------------------------------------------------------------------------------------------- | ------- |
| 1   | Build pipeline: Vite + manifest, loads unpacked (kept code)                                                       | —       |
| 2   | Playwright harness + CI e2e job + first blocking e2e; verifies Incognito API and Ubuntu headless (kept code, Q16) | —       |
| 3   | Domain rules + `addSite` / `removeSite`                                                                           | S4      |
| 4   | Duration validation + `startSession` (+ `EMPTY_LIST`)                                                             | S1      |
| 5   | DNR rule + open-tab reload                                                                                        | S2      |
| 6   | Lock rules (`SESSION_ACTIVE`) + serial queue                                                                      | S3      |
| 7   | Versioned state loader + `reconcile` + alarms                                                                     | S5      |
| 8   | Popup countdown + end notification                                                                                | S6      |
| 9   | Incognito warning                                                                                                 | S13     |
