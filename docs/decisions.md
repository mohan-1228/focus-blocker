# Decision log

Short records of important technical decisions: what we chose, and why.
Newest at the top. One entry per decision.

---

## 2026-12-25: Design grilling: M2 decisions Q1–Q19

All accepted as recommended. Part 2 of `docs/architecture.md` references these as `M2-Qn`. Facts behind Q7–Q8 were checked in Chrome's docs and source before the round.

| Q   | Decision                                                                                                                                                 |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q1  | The log is a separate `log` storage key; `State` and its `schemaVersion: 1` are unchanged                                                                |
| Q2  | Seed the starter list only on `onInstalled` with `reason: "install"`, empty list, no session; no "seeded" flag                                           |
| Q3  | Skip a repeat blocked attempt within 5 s, decided from the log, not worker memory                                                                        |
| Q4  | Minutes studied = planned length; a running session counts in full from its start                                                                        |
| Q5  | "Last 7 days" = rolling 7 × 24 h                                                                                                                         |
| Q6  | History is one compact block in the popup, hidden when empty; no separate page in M2                                                                     |
| Q7  | Blocked page: keep DNR `block`, then move the tab with `tabs.update` (a `redirect` would need host permissions for every site and a web-accessible page) |
| Q8  | Keep `"incognito": "spanning"`; skip the tab move in Incognito tabs (our page can't load there); known limitation                                        |
| Q9  | Act only on main frame + `ERR_BLOCKED_BY_CLIENT` + not prerender + active session + URL on the list                                                      |
| Q10 | `tabs.get` first; move the tab only if it still shows the same list domain                                                                               |
| Q11 | At the end, the blocked page shows a link back, never an automatic jump                                                                                  |
| Q12 | History comes from its own `getHistory` command, not every `getState` reply                                                                              |
| Q13 | If the spike fails: try `tabs.onUpdated`, else drop S7 from M2; never add host permissions for it                                                        |
| Q14 | Repeats are matched by domain only (the log holds no tab ids)                                                                                            |
| Q15 | e2e helper waits for the seeded starter list, then empties it                                                                                            |
| Q16 | The popup sends `getHistory` after the first `getState` reply, outside its busy guard; a failure hides the block                                         |
| Q17 | Top-site ties sort alphabetically; the longest matching list entry wins; removed sites' entries stay until 90 days old                                   |
| Q18 | No "Clear history" button in M2; idea for M3                                                                                                             |
| Q19 | `reconcile` saves the log only when pruning removed something                                                                                            |

---

## 2026-12-24: Notify is a best-effort last step

**Context:** In #14, a test showed that when only the "Session complete" notification failed, the worker treated the whole end as failed: it answered the popup with the old session and set the retry alarm, although the session was already saved as over and the sites unblocked.

**Decision:** `notify` is the last step of `settle()`'s plan and is best effort: a failure is logged by error type, is never retried, and doesn't count as a failed end.

**Why:**

- A missing notification is better than a site staying blocked, or a session that looks running after it ended.
- Retrying risks a second notification; the fixed notification id only limits that, it doesn't prevent it.

**Alternatives considered:** retry the notification with the alarm. Rejected: it couples a cosmetic step to the blocking path.

---

## 2026-12-21: Re-arm the session-end alarm after a failed or early end

**Context:** The #13 code review found that D13 ("the next task retries a failed end") had no guaranteed next task. Chrome alarms fire once, so if removing the rule failed inside the alarm task, the site stayed blocked until the popup was opened or Chrome restarted. An alarm firing early had the same problem.

**Decision:** After settling in `onAlarm`, if a session is still stored, set the alarm again: for `endsAt` if it fired early, or for `now + 60 s` if ending failed.

**Why:**

- It turns "someone will retry" into a guaranteed retry, without a timer in memory.
- It's the exact bug seen in manual testing: a site blocked after the timer.

**Alternatives considered:** rely on the next popup open or Chrome restart. Rejected: a site could stay blocked for hours.

---

## 2026-12-21: Roll back a failed start newest first, stopping at the first failed undo

**Context:** Starting a session runs block rule → save → alarm (#10). Any step can fail, and an undo can fail too. Undoing in the order the steps ran could leave a saved session with no block if the worker died mid-undo.

**Decision:** Undo the completed steps newest first (restore state, then remove the rule). Stop at the first undo that fails, log it by step and error type, and still return the original error code.

**Why:**

- The invariant is "a saved session always has its block". Newest first, and stopping on failure, means the worst leftover is a stray rule with no session, or a blocked session, which `settle()` finishes off.
- Every undo is logged without values (privacy).

**Alternatives considered:** run every undo even if one fails. Rejected: if clearing the session fails but removing the rule succeeds, a session is left with no block.

---

## 2026-12-16: No backup of corrupt stored state

**Context:** The issue #7 security scan noted that when stored data is corrupt, the loader uses the default state, and the next save (an `addSite`, a session start) overwrites the corrupt data.

**Decision:** Don't keep a backup copy. The loader logs that the data was unusable (no values), and the next save replaces it.

**Why:**

- The extension can't read corrupt data anyway, so a backup would only help a manual recovery in DevTools.
- Corruption only happens through DevTools tampering (an accepted limitation, architecture §12) or a bug.
- A backup means a second storage key, its own validation, and a cleanup rule, for almost no user value.

**Alternatives considered:** copy the raw value to a `state-corrupt-backup` key before the first overwrite. Revisit if real corruption is ever seen.

---

## 2026-12-16: One end-of-session path with a 2-minute notify window

**Context:** Code review found a race: when the `session-end` alarm woke a suspended worker, the top-level `reconcile` cleared the expired session silently first, so the alarm handler found nothing and the S6 notification never fired in normal use.

**Decision:** A single end-of-session path (pure `settle()`) is the only code that ends a session. Every queued task settles first (expired → `endSession`). It notifies only if `now − endsAt ≤ 2 minutes`.

**Why:**

- Whichever task runs first ends the session; order no longer matters.
- Deterministic and unit-testable with the injected `Clock`.
- Keeps Q7: a session that ended long ago while Chrome was closed still ends silently.

**Alternatives considered:**

- `reconcile` skips expired sessions while the alarm is pending: alarms may not survive restarts, so more edge cases.

**Consequences:** If Chrome reopens within 2 minutes of `endsAt`, the notification still shows (acceptable). A laptop that sleeps past `endsAt` and wakes more than 2 minutes later also gets no notification (treated like "Chrome was closed"; accepted). Implemented as a pure `settle(state, now)` in core whose plan removes the block first, so an interrupted end is retried, never left half-done.

---

## 2026-12-16: Design grilling: M1 decisions Q1–Q16

All accepted as recommended. `docs/architecture.md` references these as `Qn`.

| Q   | Decision                                                                                        |
| --- | ----------------------------------------------------------------------------------------------- |
| Q1  | Pure core `decide()` returns effects as data; service worker is the single writer               |
| Q2  | M1 uses DNR `block` (Chrome's error page); friendly page deferred to S7 (needs host perms)      |
| Q3  | Request `tabs` to find already-open listed tabs                                                 |
| Q4  | Accept the clock-change loophole (entry below)                                                  |
| Q5  | Playwright e2e runs in CI on every PR                                                           |
| Q6  | Block `main_frame` + `sub_frame` only                                                           |
| Q7  | Session that ended while Chrome was closed ends silently (refined by the 2-minute window above) |
| Q8  | Countdown always `mm:ss`, minutes unbounded (`240:00`)                                          |
| Q9  | Typed `Result` with stable error codes                                                          |
| Q10 | Domain normalization rules (strip scheme/path/port/leading `www.`; reject IP, single-label)     |
| Q11 | Starting with an empty list is rejected (`EMPTY_LIST`)                                          |
| Q12 | Time via injected `Clock`; coverage ≥80% on core + background (later + shared)                  |
| Q13 | One serial queue for commands, alarms and reconcile                                             |
| Q14 | Versioned state + validating loader with safe default                                           |
| Q15 | Custom duration: whole minutes only, after trimming                                             |
| Q16 | Spikes produce kept code (issues 1–2); alarm spike folded into S5                               |

---

## 2026-12-16: Functional core, worker as single writer, DNR block rule

**Context:** M1 must block listed sites before render, make cheating impossible from the UI (S3), survive MV3 worker suspension and browser restarts, and be test-driven. Full design: `docs/architecture.md`.

**Decision:**

- Pure `decide(state, command, now)` in `src/core/` returns new state + effects as data; thin adapters execute them.
- The service worker is the only writer of state; the popup only sends typed commands. No stop command exists.
- A serial queue runs commands, alarms and reconcile one at a time.
- Blocking via one `declarativeNetRequest` dynamic `block` rule (`requestDomains`, main_frame + sub_frame).
- Session timing from a stored wall-clock `endsAt` + `chrome.alarms`, re-created by an idempotent `reconcile()`.

**Why:**

- The lock is enforced where state lives, not by disabled buttons.
- Most behavior is testable with plain functions and fakes; no Chrome needed.
- `block` needs no host permissions and matches subdomains natively.
- Nothing depends on in-memory timers that MV3 kills.

**Alternatives considered:**

- Popup writes `chrome.storage` directly, worker reacts: less code, but S3 is only UI-deep and tests need Chrome fakes everywhere.
- `redirect` to a friendly blocked page now: needs host permissions for every site; deferred to S7 (M2).
- `webRequest` blocking: not available for blocking in MV3 consumer extensions.

**Consequences:** One extra layer (adapters) to maintain. S7 will revisit permissions. The `tabs` permission shows a "browsing history" install warning.

---

## 2026-12-16: Accept the clock-change loophole

**Context:** Sessions use wall-clock timestamps; moving the system clock forward ends a session early.

**Decision:** Accept and document it, like disabling the extension (PRD R4).

**Why:**

- A real fix needs a trusted time source (a server), which is out of scope for a local-only v1.
- Changing the OS clock is deliberate, high-friction cheating, unlike a habitual click.

**Alternatives considered:**

- Monotonic `performance.now()`: resets when the worker restarts, so it can't survive restarts (S5).

**Consequences:** Listed in `architecture.md` §12. Moving the clock backward only extends a session (harmless). Candidate M3 hardening: server time from the AWS backend.

---

## 2026-12-16: Pin Node to 24 LTS (`.nvmrc`)

**Context:** The machine's nvm default was Node 20 (EOL April 2026). eslint 10 requires Node ≥22, and vitest 5 crashed on Node 20 (`Map.groupBy` missing). CI used `lts/*`, so CI and local could drift.

**Decision:** `.nvmrc` = `24`; `engines.node` = `>=24`; CI reads `node-version-file: .nvmrc`.

**Why:**

- One source of truth for the Node version, shared by laptop and CI.
- Node 24 is the current LTS.

**Alternatives considered:**

- Downgrade eslint/vitest to support Node 20: keeps an EOL runtime.

**Consequences:** Run `nvm use` in this folder before working (global default unchanged).

---

## 2026-12-16: Pin TypeScript to 6.0.x

**Context:** TypeScript 7 is the latest release, but `typescript-eslint` 8.x only supports TypeScript `<6.1`.

**Decision:** Pin `typescript` to `~6.0.3`.

**Why:**

- Linting with an unsupported TypeScript version can give wrong results or crash.
- 6.0 has everything this project needs.

**Alternatives considered:**

- TypeScript 7 + ignore peer warnings: risky, untested lint behavior.

**Consequences:** Dependabot ignores TypeScript major updates (`.github/dependabot.yml`), because merging its 7.0.2 bump turned CI red on 2026-12-16. To upgrade: check that `typescript-eslint` supports 7, remove the ignore rule, then bump.

---

## 2026-12-16: Stack for v1

**Context:** v1 is a local-only Chrome extension (Manifest V3) for one user; see `docs/PRD.md`. It must block sites before render, survive restarts, and be tested with TDD.

**Decision:** TypeScript (strict) + Vite build + vitest (unit) + Playwright (e2e with the unpacked extension) + eslint/prettier, pnpm. No runtime dependencies. No AWS until M3 (S11, CDK in `infra/`).

**Why:**

- TypeScript is the default for browser work; `@types/chrome` gives typed extension APIs.
- Plain Vite + hand-written `manifest.json` keeps MV3 internals visible and explainable.
- Pure core logic + thin Chrome-API adapters makes most code unit-testable with fakes.
- Playwright with the real extension is the only honest proof of "listed sites never render".

**Alternatives considered:**

- WXT framework: hot reload and auto manifest, but hides MV3 details and adds a dependency for cross-browser support we don't need.

**Consequences:** Vite and Playwright are added with the first M1 issues that need them (keeps the scaffold minimal). The exact module layout is decided in `docs/architecture.md`.
