# Architecture: M1 (MVP)

Status: Approved, 2026-12-16

Scope: PRD Must stories S1–S6 and S13 (see [`PRD.md`](PRD.md)). Decided in a design grilling session; `Qn` tags below point to the one-line summaries in [`decisions.md`](decisions.md) ("Design grilling: M1 decisions Q1–Q16"). Behavior this design adds beyond the PRD is listed in §14 with its own acceptance criteria.

---

## 1. Shape: functional core, imperative shell

```
┌─ Popup (popup.html / popup.ts) ──────────────────────────────┐
│ renders view(state, now), sends commands                     │
└──────────────────────────────┬───────────────────────────────┘
                               │ chrome.runtime.sendMessage
                               │ (Command → Result)
┌─ Service worker ─────────────▼───────────────────────────────┐
│ serial queue: every task = load → settle → decide → run      │
│ reconcile on wake / onStartup / onInstalled                  │
│ onAlarm("session-end") → settle (ends the session)           │
└───┬─────────┬─────────┬─────────┬─────────┬─────────┬────────┘
    │         │         │         │         │         │
 Storage    Rules     Alarms     Tabs    Notifier   Clock     ← adapters (ports)
 storage    DNR       alarms     tabs    notifs.    Date.now  ← chrome.* APIs
```

- **Core (`src/core/`)** is pure TypeScript with no `chrome.*` calls. It holds every rule: domain normalization, duration validation, session math, lock rules, `settle()` (end-of-session planning, §7), and `decide()`, which returns new state plus a **plan of effects as data** (Q1). It never performs I/O, so it never sees an I/O failure. It imports nothing from other layers; an ESLint `no-restricted-imports` rule on `src/core/**` enforces this.
- **Shell (`src/background/background.ts`)** runs the plan through the adapters, in order, and owns failure handling and rollback (§4).
- **Adapters (`src/adapters/`)** are thin wrappers, one per Chrome API, behind interfaces, so tests use in-memory fakes.
- **The service worker is the single writer** of state. There is **no UI path** to stop a session or edit the list during one: no stop command exists, and edit commands are rejected. (The popup could technically call `chrome.storage` itself; not doing so is a code convention. DevTools tampering is an accepted limitation, §12.)
- **Serial queue** (Q13, `src/background/queue.ts`): every command, alarm and reconcile runs one at a time. Each task **re-reads state from storage** (no in-memory cache; the worker can be killed between tasks).
- **Listeners are registered synchronously at the top level** of `service-worker.ts`, before any `await`; otherwise Chrome loses the event that woke the worker.

## 2. Folder layout

```
public/manifest.json                  MV3 manifest, copied to dist/
public/icons/icon-{16,48,128}.png     toolbar + notification icon
src/core/domain.ts                    normalizeDomain, urlMatchesList
src/core/session.ts                   parseDuration, startSession, isActive, remainingMs, formatRemaining, shouldNotify
src/core/decide.ts                    decide(state, command, now) → { state, plan } | error
src/core/settle.ts                    settle(state, now) → { state, plan } (end-of-session + stray-rule plan)
src/core/state.ts                     State type, defaultState, parseStoredState (validating loader)
src/core/errors.ts                    ErrorCode, CoreError (re-exported by shared/messages)
src/shared/messages.ts                Command, Result types; parseCommand (runtime validation)
src/adapters/{storage,rules,alarms,tabs,notifier,clock}.ts
src/background/queue.ts               serial task queue
src/background/background.ts          createBackground(deps): handle, reconcile, onAlarm, runPlan
src/background/service-worker.ts      wires real adapters + top-level listeners
src/popup/{popup.html,popup.ts,popup.css}
src/popup/view.ts                     view(state, now, incognitoAllowed) → view-model (pure)
tests/core/  tests/shared/  tests/background/  tests/popup/  tests/fakes/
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

- **Active** ⇔ `session !== null && now < session.endsAt` (`isActive`). A stored session with `now ≥ endsAt` is **expired**: it is inactive everywhere (popup, lock rules, `startSession`) even before it is cleared.
- No in-memory timers in the worker (MV3 suspends it after ~30 s idle).
- **Validating loader** (Q14): missing or corrupt data → safe default `{ schemaVersion: 1, blockList: [], session: null }` plus `console.error`; never crash the worker. `schemaVersion` enables M2/M3 migrations.
- The loader **re-runs `normalizeDomain` on every stored entry**, drops invalid entries and duplicates (logging only **how many** were dropped, never the domain values, matching the privacy stance in §6), and enforces the 500-domain cap, so a bad stored value can never reach the DNR rule.
- The loader **validates the stored session** too, so corrupt or tampered data can never cause a permanent lock (there is no stop command): `startedAt` and `endsAt` must be finite integers, `endsAt > startedAt`, and `endsAt − startedAt ≤ 240 minutes`. Anything else resets `session` to `null` (logged, no values).

## 4. Commands, results and effects (Q9)

`Result = { ok: true; state: State } | { ok: false; error: { code: ErrorCode; message: string } }`

| Command                   | Rejected with                                                                         | Plan on success                                      |
| ------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| `getState`                | —                                                                                     | —                                                    |
| `startSession {minutes}`  | `SESSION_ACTIVE`, `INVALID_DURATION`, `EMPTY_LIST`, `BLOCKING_FAILED`, `START_FAILED` | set rule → save session → create alarm → reload tabs |
| `addSite {input}`         | `SESSION_ACTIVE`, `INVALID_DOMAIN`, `DUPLICATE_DOMAIN`, `LIST_FULL`                   | save                                                 |
| `removeSite {domain}`     | `SESSION_ACTIVE`, `NOT_FOUND`                                                         | save                                                 |
| _(malformed message)_     | `INVALID_COMMAND`                                                                     | —                                                    |
| _(any, unexpected throw)_ | `INTERNAL_ERROR`                                                                      | —                                                    |

- **Raw input in, core validates**: `startSession.minutes` and `addSite.input` are the **raw strings** the user typed (presets send `"25"` etc.). `parseCommand` checks only the message shape (known `type`, fields are strings, length ≤ 300); `parseDuration` and `normalizeDomain` are the single validators of content. So `"abc"` reaches `parseDuration` and becomes `INVALID_DURATION`, never `NaN`.
- **Duration** (Q15): trim, then whole minutes only, 5–240. `25.5`, `1e2`, `abc`, `0`, `241` are rejected.
- **Empty list** (Q11): `EMPTY_LIST`, "Add at least one site first".
- **List cap**: `addSite` rejects with `LIST_FULL` beyond 500 domains (keeps the single DNR rule well inside Chrome's limits).
- **`removeSite`** normalizes its input; a domain not in the list → `NOT_FOUND`.
- **Who runs effects**: `decide()` returns the plan; the shell's `runPlan` executes it step by step and maps failures to error codes. `decide()` itself only ever returns validation errors. Each effect carries all the data it needs (e.g. `{ type: "save", state }`), and `runPlan`'s switch is exhaustive, so a new effect type that isn't handled fails typecheck.
- **Blocking before the session exists** (`startSession` order):
  1. install DNR rule 1 → on failure: nothing saved, return `BLOCKING_FAILED`;
  2. save the session → on failure: remove rule 1, return `START_FAILED`;
  3. create the `session-end` alarm → on failure: clear the saved session, then remove rule 1, return `START_FAILED`;
  4. reload matching open tabs → **best effort**: failures are logged (count only), the session still starts.
     Rollback is inline and undoes the steps already run newest first, so a worker killed mid-rollback leaves at worst a stray rule (removed by settle), never a saved session without its block. If a rollback step itself fails, rollback stops there (older steps stay in place, so a saved session keeps its block), the failure is logged and the original error code is still returned; the next task's settle step (§7) then removes a stray rule or ends the session. If the worker is killed mid-plan, the same settle step (or `reconcile` on the next wake) is the recovery path.
- **Validation precedence** (first failing check wins, pinned by tests): `startSession`: `SESSION_ACTIVE` → `INVALID_DURATION` → `EMPTY_LIST`; `addSite`: `SESSION_ACTIVE` → `INVALID_DOMAIN` → `DUPLICATE_DOMAIN` → `LIST_FULL`; `removeSite`: `SESSION_ACTIVE` → `NOT_FOUND`.
- **Queue resilience**: a task that throws unexpectedly is caught and logged, its caller gets `INTERNAL_ERROR`, and the queue moves on to the next task (never stalls).
- Tests assert on `code`, never on message text.

### Trust boundary

- `runtime.onMessage` accepts a command only if `sender.id === chrome.runtime.id` **and** `sender.url`, with query and fragment removed, **exactly equals** `chrome.runtime.getURL("popup/popup.html")` (no `startsWith`, so other pages, even the extension's own, are refused).
- For an accepted message the listener returns `true` (keeps the channel open) and answers with `sendResponse(result)` after the queued task finishes. For a refused message it returns nothing and never calls `sendResponse`, so the sender gets no reply; the refusal is logged (no URL values).
- The manifest has **no `externally_connectable`** and no content scripts, so web pages and other extensions can't reach the worker.
- Every accepted message goes through `parseCommand` **at runtime** before `decide()`; TypeScript types disappear at runtime and are not a security check. Shape failures return `INVALID_COMMAND`.

## 5. Domains (Q10)

`normalizeDomain(input)`:

1. Trim and lowercase; reject empty or containing spaces.
2. Parse with `new URL()` (prefix `https://` if no scheme). This converts non-ASCII domains to punycode. Reject input with credentials (`user@host`); ignore any port and path.
3. Take the hostname; strip a trailing `.`; then strip **only** a leading `www.`.
4. After stripping, reject IP addresses, `localhost`, and single-label names (`hello`, and `www.com` → `com`).

Other subdomains are kept as typed (`m.facebook.com` blocks only `m.`); entering `facebook.com` already covers all subdomains.

There is no public-suffix list in M1: a multi-label suffix like `co.uk` passes as two labels and would block every `.co.uk` site. Accepted (§12): single user, and the effect is visible immediately.

`urlMatchesList(url, list)`: returns `false` (never throws) for non-`http(s)` URLs (`chrome://`, `about:blank`) and malformed URLs. Otherwise the host (trailing `.` stripped) matches if it equals a domain or ends with `.` + domain, mirroring DNR `requestDomains`: `m.facebook.com` matches, `notfacebook.com` and `facebook.com.evil.com` do not.

## 6. Blocking (S2; Q2, Q3, Q6)

- One `declarativeNetRequest` **dynamic rule** (fixed id `1`): `action: { type: "block" }`, `condition: { requestDomains: blockList, resourceTypes: ["main_frame", "sub_frame"] }`.
  - Set = `updateDynamicRules({ removeRuleIds: [1], addRules: [rule] })` (replace, idempotent). Remove = `removeRuleIds: [1]`.
  - `requestDomains` natively matches subdomains, and blocking happens before render.
  - `block` needs no host permissions. M1 shows Chrome's built-in blocked page. A friendly page (S7, M2) needs `redirect`, which **does** need host permissions: decide then.
- Already-open tabs: `tabs.query({})` → `urlMatchesList` → `tabs.reload(id)`; the reload is then blocked by DNR.
- **Privacy:** open-tab URLs are compared in memory at session start only; they are never stored, logged or sent anywhere.

## 7. Timing, restarts and session end (S5, S6; Q7, Q8)

**One end-of-session path.** The pure `settle(state, now)` (core) is the only code that plans a session's end; the shell runs its plan in this order: (1) remove rule 1, (2) clear the `session-end` alarm, (3) save `session: null`, (4) notify "Session complete 🎉" **only if** `shouldNotify(endsAt, now)`, i.e. `now − endsAt ≤ 2 minutes`.

- Blocking is removed **first**, so an interrupted end leaves an _expired session_ (harmless and retried), never a rule without a session.
- If any step fails, the failure is logged (no values) and the plan stops; the session stays expired, and the next task's settle retries from step 1. Every step is idempotent.
- The session-end alarm is one-shot, so after its settle the alarm task re-arms it while a session is still stored: for `endsAt` if it fired early, or 60 s from now if the end failed. A failed end is therefore retried without waiting for the user's next action.

- **Settle first:** every queued task (commands, alarm, reconcile) starts with _load → `settle(state, now)` → run its plan_: if the stored session is expired, the end plan above; if there is no session, remove rule 1 (idempotent stray-rule cleanup). Whichever task runs first ends the session; later ones find nothing to end. This removes the race where a wake-up `reconcile` cleared the session before the alarm handler could notify.
- Ended **by the alarm** or just after (worker woken at `endsAt`): within 2 minutes → notification fires (S6).
- Ended **long ago while Chrome was closed** (or the laptop slept past `endsAt` for more than 2 minutes): silent cleanup (Q7).
- `alarms.create("session-end", { when: endsAt })`. Alarms are not guaranteed to persist across restarts, so `reconcile` re-creates them.
- `reconcile(now)` is idempotent and runs at the top level of the worker (every wake, including after re-enable) and on `runtime.onStartup` / `runtime.onInstalled`. After settling:
  - active session → set rule 1 (unconditional replace) and ensure the alarm exists;
  - no session → remove rule 1 if present (cleans a stray rule from a killed start).
- Popup countdown: `setInterval(1000)` in the popup only, computed from `endsAt` via `view(state, now, …)`, always `mm:ss` with unbounded minutes (`240:00`, Q8). At 0, or on `storage.onChanged`, the popup re-fetches `getState` (which settles, so the popup unlocks).

## 8. Incognito (S13)

- The popup calls `chrome.extension.isAllowedIncognitoAccess()` (Promise in MV3 extension pages); if `false`, the view shows a warning with the steps to enable "Allow in Incognito".
- Manifest `incognito: "spanning"` (default), so the DNR rule applies in Incognito once allowed.
- Verified with a real call in issue 10's e2e test (Playwright's default context is not Incognito-allowed, so the warning must show).

## 9. Manifest

- Permissions: `storage`, `alarms`, `declarativeNetRequest`, `notifications`, `tabs` (Q3: needed to read open-tab URLs; shows "Read your browsing history" at install).
- `minimum_chrome_version: "120"` (MV3 ES-module workers, `declarativeNetRequest` `requestDomains`); `incognito: "spanning"` (Chrome's default, stated explicitly for S13).
- `icons` and `action.default_icon` point to `icons/icon-*.png`; notifications use `iconUrl: "icons/icon-128.png"` (`type: "basic"` requires an icon, title and message).
- No host permissions, no content scripts, no `externally_connectable`, no remote code, no `eval`. Keep the default MV3 content security policy (no `unsafe-eval`). The e2e `--host-resolver-rules` flag is test-only and never shipped.

## 10. Build

- Vite (`vite.config.ts`) with `root: "src"`, `publicDir: "../public"`, `outDir: "../dist"`, **`emptyOutDir: true`** (the outDir is outside the root, so Vite won't clear it otherwise and stale chunks would be loaded unpacked). Inputs: `background/service-worker.ts`, `popup/popup.html`.
- Vitest has its **own `vitest.config.ts`** at the repo root (root `.`, `include: ["tests/**/*.test.ts"]`), so it does not inherit `root: "src"`. The build test (`tests/build/`) runs this same config through Vite's `build()` API into a temp folder, so `pnpm test` never touches `dist/`.
- Typecheck runs two configs: `tsconfig.json` (`src/`, Chrome types only, so Node globals fail) and `tsconfig.node.json` (configs and tests, plus Node types).
- Fixed names, no hashes: `entryFileNames: "[name].js"`, `chunkFileNames: "chunks/[name].js"`, `assetFileNames: "assets/[name][extname]"`. Expected output (confirmed in issue 1): `dist/manifest.json`, `dist/icons/*`, `dist/service-worker.js`, `dist/popup/popup.html`, `dist/popup.js`, `dist/assets/popup.css`, shared core code in `dist/chunks/` (only once the worker and popup import common modules). Vite 8 uses `build.rolldownOptions`; `modulePreload: false`.
- ES-module worker: `"background": { "service_worker": "service-worker.js", "type": "module" }`; `"action": { "default_popup": "popup/popup.html" }`.
- New scripts: `build`, `test:coverage`, `test:e2e` (= `pnpm build && playwright test`, so e2e always loads a fresh build).

## 11. Testing (Q5, Q12)

| Layer      | Tool                              | Scope                                                                                                                                                                                                                                                                                                                                                                                 |
| ---------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| core       | vitest                            | domain, duration, session, `shouldNotify`, `decide` rules                                                                                                                                                                                                                                                                                                                             |
| shared     | vitest                            | `parseCommand`: valid shapes accepted, unknown type / wrong field types / oversize rejected                                                                                                                                                                                                                                                                                           |
| background | vitest + fakes + injected `Clock` | every S1–S6 criterion through `createBackground(fakes)`; failure rollback per step; double start → one session; **worker woken by alarm after suspend → exactly one notification** and cleared session; notifier called with icon, title, message                                                                                                                                     |
| popup      | vitest                            | `view(state, now, incognitoAllowed)`: countdown text, disabled controls, no stop control, error text, Incognito warning                                                                                                                                                                                                                                                               |
| e2e        | Playwright                        | listed domain + subdomain blocked; trailing-dot host blocked; unlisted loads; no session → listed loads; open tab blocked at start; popup shows `mm:ss`, no stop control, and **add/remove/start controls disabled** during a session; Incognito warning shown; browser restart resumes blocking; **alarm wakes a stopped worker → session cleared, block removed, one notification** |

- **Time** comes from an injected `Clock` (`now(): number`), not global fake timers.
- **Coverage** ≥80% enforced on `src/core`, `src/shared` and `src/background` (`@vitest/coverage-v8`). Excluded from the gate: `src/background/service-worker.ts` (listener wiring), `src/adapters/`, and `src/popup/popup.ts` (DOM glue); e2e covers them.
- **e2e setup**:
  - `chromium.launchPersistentContext(userDataDir, { channel: "chromium", args: ["--disable-extensions-except=<abs dist>", "--load-extension=<abs dist>", "--host-resolver-rules=MAP * 127.0.0.1, EXCLUDE localhost"] })`; paths via `path.resolve`.
  - A local test server on an unprivileged port. Tests use **reserved `.test` hostnames** (RFC 6761), not real sites: real names like `facebook.com` are on Chrome's HSTS preload list and would be forced to `https`, breaking the "loads normally" checks. Block list `blocked.test`; visit `http://blocked.test:<port>/`, `http://m.blocked.test:<port>/`, `http://blocked.test.:<port>/` (trailing dot), and expect `http://notblocked.test:<port>/` and `http://blocked.test.evil.test:<port>/` to load. DNR matches the host regardless of port, and no real internet is hit.
  - Extension ID from the service worker URL.
  - **Browser restart** = close the context and relaunch with the same `userDataDir`.
  - **Alarm wake** (sessions are ≥ 5 min, so e2e can't wait for a real one): the test seeds a session through the worker (`serviceWorker.evaluate`: save `endsAt = now + 10 s`, set rule 1 and the alarm; test-only, same as DevTools access), stops the worker, waits, then asserts the session is cleared, `blocked.test` loads, and `chrome.notifications.getAll()` holds one notification.
  - **Stopping the worker**: CDP `ServiceWorker.stopAllWorkers` from a browser CDP session. This is unproven for extension workers and is what PRD spike 1 (issue 8) checks. Fallback: let Chrome's ~30 s idle suspension stop it (seed `endsAt = now + 45 s`, keep no extension pages open).
- **CI**: a separate `e2e` job on every PR (Playwright browser cached). Fallback if headless fails on Ubuntu: `xvfb-run`.
- **Spike results (issue #6, Playwright 1.66, Chromium 160)**: the `chromium` channel loads the unpacked extension headless; one DNR `block` rule with `requestDomains: ["blocked.test"]` blocks `blocked.test`, `m.blocked.test` and the trailing-dot `blocked.test.` before render (`net::ERR_BLOCKED_BY_CLIENT`), and leaves `notblocked.test` and `blocked.test.evil.test` alone; the blocked requests never reach the test server. The `sub_frame` type blocks a listed domain embedded in an iframe on an allowed page. No extra trailing-dot handling is needed. Harness: `e2e/fixtures.ts` (`launchExtension(profileDir)`, `findServiceWorker`, `extensionId`, a request log, traces kept on failure).
- **Traceability**: test names carry the story and the PRD criterion row, e.g. `S4.3: rejects duplicate domain` = S4, 3rd row of its PRD §5 table. Design additions use their §14 IDs (`D3: …`).

## 12. Known limitations (accepted)

- Disabling the extension at `chrome://extensions` (PRD R4).
- Tampering via DevTools on the extension's own pages (`chrome.storage.local.clear()`, `updateDynamicRules`): same class as R4.
- Changing the system clock: forward ends a session early (Q4; M3 hardening idea: server time); backward only extends it (harmless).
- Incognito windows are not blocked until "Allow in Incognito" is enabled; S13 only warns.
- Multi-label public suffixes (`co.uk`) are accepted as domains and block a whole suffix (§5).
- Other browsers and Chrome profiles are not covered.

## 13. M1 build order (→ GitHub issues)

"Kept code" (Q16): spikes ship real, tested code that stays in the repo, not throwaway prototypes.

| #   | Issue                                                                                                                                                              | Stories | PRD spike |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------- | --------- |
| 1   | Build pipeline: `vite.config.ts` + `vitest.config.ts` (§10), manifest, icons; confirm the `dist/` layout; loads unpacked                                           | —       | —         |
| 2   | Playwright harness + CI e2e job; e2e with a hard-coded DNR rule on `.test` hosts proves domain + subdomain blocking, trailing-dot blocking, and no false positives | —       | 2, 3      |
| 3   | Domain rules, `parseCommand` + trust boundary, `addSite` / `removeSite`, storage adapter + validating loader                                                       | S4      | —         |
| 4   | Queue (incl. `INTERNAL_ERROR` resilience), `parseDuration`, `startSession` plan + `runPlan` with rollback; rules + alarms adapters                                 | S1      | —         |
| 5   | Popup shell: `popup.html` / `popup.ts`, block-list form, preset + custom start, error display, `sendMessage` glue, first `view()`                                  | S1, S4  | —         |
| 6   | Open-tab reload; e2e: listed blocked during session, loads without one                                                                                             | S2      | —         |
| 7   | Lock rules (`SESSION_ACTIVE`) in `decide` and popup view; e2e: controls disabled during a session                                                                  | S3      | —         |
| 8   | `settle()` end plan (silent path), settle-first, `reconcile`; e2e browser restart + worker stop (CDP or idle fallback)                                             | S5      | 1         |
| 9   | `shouldNotify` + notifier; popup countdown; e2e alarm-wake → one notification                                                                                      | S6      | —         |
| 10  | Incognito warning + e2e with real API call                                                                                                                         | S13     | —         |

## 14. Design additions beyond the PRD

These behaviors are not in the approved PRD's criteria; they are added by this design and tested like PRD criteria.

| ID  | Given                                                                                              | When                                                     | Then                                                                                                                                            |
| --- | -------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| D1  | no session, empty block list                                                                       | I start a session                                        | rejected `EMPTY_LIST`                                                                                                                           |
| D2  | 500 domains in the list                                                                            | I add another                                            | rejected `LIST_FULL`                                                                                                                            |
| D3  | no session                                                                                         | I remove a domain not in the list                        | rejected `NOT_FOUND`                                                                                                                            |
| D4  | any state                                                                                          | a malformed message arrives from the popup               | rejected `INVALID_COMMAND`; state unchanged                                                                                                     |
| D5  | a message from another extension, or from an extension page other than the popup (exact URL match) | it arrives                                               | ignored, no response; state unchanged                                                                                                           |
| D6  | installing the DNR rule fails                                                                      | I start a session                                        | `BLOCKING_FAILED`; no session saved                                                                                                             |
| D7  | saving the session or creating the alarm fails                                                     | I start a session                                        | `START_FAILED`; rule removed, no session                                                                                                        |
| D8  | a session ended ≤ 2 min ago                                                                        | the worker wakes (alarm or any task)                     | session ends, exactly one notification                                                                                                          |
| D9  | a session ended > 2 min ago (Chrome closed)                                                        | Chrome starts                                            | session ends silently                                                                                                                           |
| D10 | stored data is corrupt or has invalid domains                                                      | the worker loads state                                   | safe default / invalid entries dropped; count logged; worker keeps running                                                                      |
| D11 | stored session has non-integer times, `endsAt ≤ startedAt`, or lasts > 240 min                     | the worker loads state                                   | `session` reset to `null` (no permanent lock); logged                                                                                           |
| D12 | a rollback step fails during a failed start                                                        | the start returns its error                              | failure logged; the next task's settle removes the stray rule                                                                                   |
| D13 | removing rule 1 fails while ending a session                                                       | settle runs the end plan                                 | plan stops, failure logged, session stays expired; the alarm is re-armed for 60 s later, and that retry (or any earlier task's settle) succeeds |
| D14 | a queued task throws unexpectedly                                                                  | a command is sent                                        | caller gets `INTERNAL_ERROR`; the next queued task still runs                                                                                   |
| D15 | no session                                                                                         | I start with `25.5` or `1e2` minutes                     | rejected `INVALID_DURATION` (whole minutes only)                                                                                                |
| D16 | no session                                                                                         | I add `192.168.1.1`, `localhost`, or `user@facebook.com` | rejected `INVALID_DOMAIN`                                                                                                                       |
| D17 | a stored session has expired but not yet been cleared                                              | I add a site                                             | settle ends the session first; the add succeeds                                                                                                 |
| D18 | a session is active and I start another with invalid minutes and an empty list                     | I start a session                                        | rejected `SESSION_ACTIVE` (precedence)                                                                                                          |
