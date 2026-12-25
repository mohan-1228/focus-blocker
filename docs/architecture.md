# Architecture: M1 (MVP)

Status: Approved, 2026-12-16

Scope: PRD Must stories S1–S6 and S13 (see [`PRD.md`](PRD.md)). Decided in a design grilling session; `Qn` tags below point to the one-line summaries in [`decisions.md`](decisions.md) ("Design grilling: M1 decisions Q1–Q16"). Behavior this design adds beyond the PRD is listed in §14 with its own acceptance criteria.

M2 (S7–S9) is designed in **Part 2** below (§15–§23), which has its own status line.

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

---

# Part 2: M2 (Should)

Status: Approved, 2026-12-25

Scope: PRD Should stories S8 (starter list), S7 (blocked page) and S9 (local log), with their acceptance criteria in PRD §5. Everything in Part 1 still holds: pure core, settle-first serial queue, thin adapters, the worker as the only writer. M2 adds commands, effects, one page, one storage key and one permission. Design additions beyond the PRD continue the §14 numbering (D19 onward, §22). Decided in a design grilling session; `M2-Qn` tags point to [`decisions.md`](decisions.md) ("Design grilling: M2 decisions Q1–Q19").

## 15. Starter list (S8)

- `STARTER_LIST` in `src/core/starter.ts`: `facebook.com`, `instagram.com`, `amazon.com`, `ebay.com`, `temu.com`, `shein.com`, `walmart.com`, `target.com`. A test checks each entry is already what `normalizeDomain` returns.
- `runtime.onInstalled` with `reason === "install"` (M2-Q2: no stored "seeded" flag) queues a `seedStarterList` task: load → settle → if `blockList` is empty and `session` is `null`, save the starter list; otherwise do nothing. The task is idempotent.
- `reason: "update"` (and `chrome_update`, `shared_module_update`) never seeds, so an update never re-adds sites the user removed. An emptied list is never refilled: seeding happens once per install.
- `onInstalled` still also runs `reconcile` (§7).
- **e2e impact:** every test launches a fresh profile, so every profile now starts with the starter list. `e2e/fixtures.ts` gains a helper for tests that expect an empty list (`#7`, D1, countdown, …): it **waits until the 8 starter sites are stored**, then empties the list through the worker (test-only, like the alarm-wake seed in §11). Clearing earlier would race the queued seed task. S8's own tests skip the helper (M2-Q15).

## 16. Blocked page (S7)

**Approach: keep `block`, then move the tab to our page** (M2-Q7). The DNR rule stays a plain `block` (§6). A top-level `chrome.webNavigation.onErrorOccurred` listener sees the blocked main-frame navigation and queues a `blockedNavigation {tabId, url}` task, which sends the tab to `blocked/blocked.html?url=<encoded url>` with `tabs.update`.

Rejected alternative: a DNR `redirect` action to the page. It needs host permissions for every listed site (in practice `<all_urls>`, "read and change all your data on all websites") and a web-accessible page, which breaks the minimum-permissions rule. A broken redirect could also let a site through, while a failed `tabs.update` still leaves the site blocked.

- **Fails safe:** blocking is the security control; the page is cosmetic. If the task fails or never runs, the user sees Chrome's error page and the site is still blocked.
- **Filter** (in the task, after settle; all five must hold, M2-Q9): `frameId === 0`, `error === "net::ERR_BLOCKED_BY_CLIENT"`, `documentLifecycle !== "prerender"` (Chrome loading a page ahead of time is not an attempt, D30), an active session, and `urlMatchesList(url, blockList)`. The list check keeps errors caused by other extensions (ad blockers also use `ERR_BLOCKED_BY_CLIENT`) from being redirected or logged.
- **Plan:** `showBlockedPage {tabId, url}` (best effort, failure logged by error type) → `appendLog` (§17, best effort).
- **Open tabs at session start** are reloaded (§6), the reload is blocked, and they land on the blocked page through the same path.
- **The page** (`src/blocked/{blocked.html,blocked.ts,blocked.css}`, pure logic in `src/blocked/view.ts`):
  - Reads `url` from its own query string. It shows only the matched domain, via `textContent`, never the full URL. The URL is never stored or logged.
  - Shows "**instagram.com** is blocked. Back to studying." and `Time left: mm:ss`, with the popup's `formatRemaining` and a 1-second tick that redraws only the time (CLAUDE.md "Popup timers").
  - At 0, or on `storage.onChanged` for the `state` key, it sends `getState` again; that settles, so the session ends. It then shows "Session over" and a **link** back to the original URL, **only if** it is `http:` or `https:` (D21). It never opens the site by itself (M2-Q11). There is no link during a session.
  - Has no controls: nothing to stop a session or edit the list (S7.3).
- **Trust boundary change (§4):** the sender check becomes a per-page allowlist. The popup URL may send every command; the blocked page URL (query and fragment removed, exact match) may send **only `getState`**. Any other command from it, or a message from any other page, gets no reply and is logged without values (D20).
- **No `web_accessible_resources`:** the worker opens the page with `tabs.update`, so websites can never load or frame it.
- **Incognito (M2-Q8):** in `"spanning"` mode an extension page can't load in the main frame of an Incognito tab (confirmed in Chrome's docs and source: the load fails with `ERR_BLOCKED_BY_CLIENT`). The manifest stays `"spanning"`, because `"split"` would run a second worker with its own storage, so a second list and session. The task skips the tab move when `tab.incognito` is true (D29); the attempt is still logged. Known limitation (§23).
- **Tab moved on (M2-Q10):** before moving the tab, the task reads it with `tabs.get` and calls `tabs.update` **only if** its `pendingUrl` or `url` still matches the same list domain (`matchingDomain`). Otherwise it leaves the tab alone (D27). A closed tab makes `tabs.get` throw: treated as "do nothing", logged by error type.
- **Spike first (issue M2-2):** confirm in real Chromium that
  1. `onErrorOccurred` fires for a DNR-blocked main frame with `ERR_BLOCKED_BY_CLIENT`, including when it wakes a stopped worker (documented strings are absent; the value comes from Chrome's `net::ErrorToString`);
  2. `tabs.update` to the extension page works from the worker (Chrome's docs and source say yes: an extension may navigate to its own resources without `web_accessible_resources`);
  3. how long Chrome's error page shows before ours;
  4. whether the event can fire twice for one navigation (the 5 s repeat rule in §17 covers it either way);
  5. which tab field (`pendingUrl` or `url`) holds the blocked URL when the task runs.
- **If the spike fails (M2-Q13):** try `tabs.onUpdated` as the detector. If that is not reliable either, S7 is dropped from M2 and the reason recorded in `decisions.md`. Host permissions are **never** added for S7.

## 17. Local log (S9)

- **A separate storage key `log`** (M2-Q1), not part of `State`: every task loads `State`, so a growing log there would slow every command. `State` and its `schemaVersion: 1` are unchanged.

  ```ts
  type Log = { schemaVersion: 1; entries: LogEntry[] }; // oldest first
  type LogEntry =
    | { type: "session"; startedAt: number; endsAt: number }
    | { type: "blocked"; at: number; domain: string }; // the matching list entry
  ```

- **What is recorded:**
  - `session`: when a session starts, as the last step of the start plan.
  - `blocked`: for each blocked **main-frame** navigation, from the §16 filter. `domain` is the **list entry that matched** (`matchingDomain(url, list)` in core: the longest entry the host equals or ends with `.` + entry), never the host, path or full URL. Blocked iframes are not recorded (D23). **Repeats** (M2-Q3, M2-Q14): a `blocked` entry is skipped if the log already holds one for the **same domain** less than 5 s earlier, whichever tab it came from (D28). The core decides from the log itself, never from worker memory. If two list entries match (`facebook.com` and `m.facebook.com`), the **longest** wins (M2-Q17).
- **Validating loader** (`parseStoredLog`, same pattern as §3): a missing or corrupt log becomes an empty log; invalid entries are dropped and only the count is logged (D24).
- **Retention:** the pure `pruneLog(log, now)` drops entries with a time more than 90 days before `now` (`startedAt` or `at`) and then keeps only the newest 5,000 entries (D22). It runs on every log write and in `reconcile`; `reconcile` saves the log **only if pruning removed something** (M2-Q19). The popup and blocked page re-fetch only on changes to the `state` key, so a log write never makes them refresh. About 5,000 × 60 bytes ≈ 300 KB, well inside `storage.local`'s 10 MB.
- **Effect** `appendLog {entry}`: the shell runs load log → `pruneLog(appendEntry(log, entry), now)` → save. It is **best effort and always last** in its plan, like notify (decisions.md, 2026-12-24): a failed log write is logged by error type and never fails a start or changes blocking (D25). All log writes go through the serial queue, so no entry is lost to a concurrent write.
- **Viewing (M2-Q6, M2-Q12):** a new `getHistory` command (popup only) returns `{ ok: true, state, history }`, where `history = summarize(log, now)` (pure):
  - **Window:** a rolling 7 × 24 h before `now`, by `startedAt` / `at` (M2-Q5).
  - **Sessions** in the window, and **minutes studied** = the sum of `endsAt − startedAt` (planned length; sessions can't be stopped). A running session counts in full from its start (M2-Q4).
  - **Blocked attempts** in the window, and the **top 3 domains** by attempts, ties sorted alphabetically (M2-Q17). Entries for domains since removed from the list still count until they are 90 days old.
  - The popup shows one compact block below the block list: "Last 7 days: 4 sessions · 175 min · 23 blocked attempts" and "Top: instagram.com (12), amazon.com (6), temu.com (5)". Hidden when the log is empty. No tick.
  - **Sent after the first `getState` reply, outside the popup's busy guard** (it only reads), so it never drops a click or gets dropped (M2-Q16). If it fails or gets no answer, the block stays hidden with no error message (D31).
- **Privacy:** the log stays in `chrome.storage.local` and never leaves the device (PRD §6). It holds list domains and times only.

## 18. Commands and effects added

| Command / task                          | From                | Plan                                                                |
| --------------------------------------- | ------------------- | ------------------------------------------------------------------- |
| `seedStarterList` (task)                | `onInstalled`       | save starter list (only if empty, no session)                       |
| `blockedNavigation {tabId, url}` (task) | `webNavigation`     | `showBlockedPage` (best effort) → `appendLog blocked` (best effort) |
| `startSession` (changed)                | popup               | M1 plan → `appendLog session` (best effort, last)                   |
| `getHistory`                            | popup               | — (reads the log)                                                   |
| `getState`                              | popup, blocked page | — (unchanged)                                                       |

`parseCommand` accepts `getHistory`; the two tasks are internal and never accepted from a message.

## 19. Folder layout and manifest

```
src/core/starter.ts                   STARTER_LIST
src/core/log.ts                       Log types, parseStoredLog, appendEntry, pruneLog, matchingDomain, summarize
src/adapters/storage.ts               + loadLog / saveLog (key "log")
src/adapters/tabs.ts                  + get, update
src/adapters/navigation.ts            webNavigation listener wrapper
src/blocked/{blocked.html,blocked.ts,blocked.css,view.ts}
```

- **Permissions:** add `webNavigation`. Its install warning ("Read your browsing history") is the same one `tabs` already shows, so the install prompt doesn't change. Still no host permissions, content scripts, `externally_connectable` or `web_accessible_resources`.
- **Build:** add `blocked/blocked.html` as a Vite input; expected output `dist/blocked/blocked.html`, `dist/blocked.js`, `dist/assets/blocked.css`.
- Version `0.2.0` in `package.json` and the manifest at release.

## 20. Testing

| Layer      | Scope added in M2                                                                                                                                                                                                                                                 |
| ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| core       | `STARTER_LIST` normalized; `matchingDomain`; `parseStoredLog`; `appendEntry`; `pruneLog` (90-day boundary, cap); `summarize` (7-day window, top 3, ties)                                                                                                          |
| background | seeding only on `install` with an empty list; `blockedNavigation` filter (frame, error, session, list); tab-moved race; `appendLog` last and best effort in start and blocked plans; `getHistory`; blocked-page allowlist                                         |
| blocked    | `view.ts`: domain text, countdown, end state, link only for `http(s)`                                                                                                                                                                                             |
| popup      | History section text                                                                                                                                                                                                                                              |
| e2e        | fresh profile seeds the starter list; listed site → blocked page with domain and `mm:ss` (S7.1); session ends on the page → link back (S7.2); no controls on the page; blocked page can't run `addSite`; a visit is logged with the domain only; History shows it |

- The e2e alarm-wake trick (§11) is reused for S7.2: seed a session ending in a few seconds, open a listed site, wait for the end.
- Tests keep the naming rule: `S7.1: …`, `S8.2: …`, `S9.3: …`, `D20: …`.

## 21. M2 build order (→ GitHub issues)

| #    | Issue                                                                                                                               | Stories | Spike |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------- | ------- | ----- |
| M2-1 | Starter list on install (`onInstalled` reason check) + e2e fixture that empties the list                                            | S8      | —     |
| M2-2 | Spike, kept code: `webNavigation` detector + `blockedNavigation` task + `tabs.update` to a stub page; answers §16's spike questions | S7      | 4     |
| M2-3 | The blocked page: view, countdown, end state and link back, trust-boundary allowlist                                                | S7      | —     |
| M2-4 | Log storage: key, loader, `appendEntry`, `pruneLog`, session entries on start                                                       | S9      | —     |
| M2-5 | Blocked-attempt entries from the detector (`matchingDomain`, main frame only)                                                       | S9      | —     |
| M2-6 | `getHistory` + `summarize` + popup History section                                                                                  | S9      | —     |

## 22. Design additions beyond the PRD (M2)

| ID  | Given                                                                                               | When                                                               | Then                                                                                       |
| --- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| D19 | a fresh install, but the stored list is not empty                                                   | `onInstalled` with `reason: "install"`                             | nothing is seeded; the list is unchanged                                                   |
| D20 | the blocked page is open                                                                            | it sends any command other than `getState`                         | ignored, no response; state unchanged                                                      |
| D21 | the blocked page's `url` is not `http:`/`https:` (e.g. `javascript:`)                               | the session ends                                                   | "Session over" shows with no link                                                          |
| D22 | the log holds more than 5,000 entries within 90 days                                                | an entry is added                                                  | only the newest 5,000 are kept                                                             |
| D23 | a session is active and an allowed page embeds a listed site in an iframe                           | the iframe is blocked                                              | no blocked entry is logged and the tab is not moved                                        |
| D24 | the stored log is corrupt or has invalid entries                                                    | the worker loads the log                                           | empty log / invalid entries dropped; count logged; worker keeps running                    |
| D25 | writing the log fails                                                                               | a session starts                                                   | the session starts and blocks normally; the failure is logged by error type                |
| D26 | a navigation fails with `ERR_BLOCKED_BY_CLIENT` for an unlisted site (another extension blocked it) | the worker gets the event                                          | the tab is not moved and nothing is logged                                                 |
| D27 | the user navigated the tab elsewhere before the task ran                                            | `blockedNavigation` runs                                           | the tab is left alone (an entry is still logged)                                           |
| D28 | a `blocked` entry for `instagram.com` was logged 3 s ago (any tab)                                  | another blocked `instagram.com` navigation arrives                 | the tab is moved, but no second entry is logged                                            |
| D29 | a session is active and the extension is allowed in Incognito                                       | I open a listed site in an Incognito tab                           | the site is blocked (Chrome's error page), the tab is not moved, and the attempt is logged |
| D30 | a session is active                                                                                 | Chrome prerenders a listed site (`documentLifecycle: "prerender"`) | the tab is not moved and nothing is logged                                                 |
| D31 | `getHistory` fails or gets no answer                                                                | the popup opens                                                    | the History block stays hidden, no error is shown, and the rest of the popup works         |

## 23. Known limitations added (M2)

- Chrome's own error page may show for a split second before the blocked page replaces it (§16; measured in the spike).
- In Incognito tabs the blocked page can't open (`"spanning"` mode, confirmed in Chrome's docs), so Chrome's error page shows; the site is still blocked and the attempt is logged (M2-Q8).
- No "Clear history" button in M2: entries expire after 90 days and uninstalling deletes everything. Idea for M3, alongside the history sync in S11 (M2-Q18).
- The log can't tell a session the user sat through from one where the system clock was moved forward (§12); minutes studied counts the planned length.
