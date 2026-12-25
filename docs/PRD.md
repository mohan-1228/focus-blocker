# PRD: Focus Blocker

Status: Approved, 2026-12-16

Revised 2026-12-25: §5 adds acceptance criteria for the Should stories S7–S9 (M2).

---

## 1. Overview

Focus Blocker is a Chrome extension (Manifest V3) for one user: a student who loses concentration to social and shopping sites. You start a study session with a duration, and every site on your block list (including its subdomains) refuses to load until the timer ends. The session cannot be stopped and the list cannot be edited mid-session. v1 is fully local: no backend, no data leaves the laptop. An AWS backend for session history is planned for M3.

### Working Backwards press release

> **Focus Blocker: when you sit down to study, distractions can't get in.**
> Students lose their concentration to Facebook, Instagram and shopping sites with a single habitual click. Focus Blocker is a Chrome extension: click Start, choose how long, and every site on your list refuses to load until the timer ends. There's no off switch and no editing the list mid-session, so the only thing left to do is study.

---

## 2. Problem statement and goals

**Problem:** When studying, I open distracting sites on autopilot and lose concentration and hours. Willpower alone doesn't work. The site has to be impossible to open.

**Goals**
- G1: During a study session, listed sites cannot be opened at all.
- G2: No in-app way to cheat: no stop button, no list edits, no escape via restart or an open tab.
- G3: Build it with TDD and a clean MV3 architecture, as a portfolio piece.

**Non-goals (v1)**
- Blocking phone apps or other devices.
- Preventing the user from disabling the extension at `chrome://extensions` (documented limitation).
- Firefox, Safari, or a Chrome Web Store listing.
- Accounts, multiple users, cloud sync, AI features.
- Measuring "hours won back". Success means zero access, not saved time.

---

## 3. Users and personas

| Persona | Context | Frequency |
|---|---|---|
| **Mohan, student-developer** (only user) | Laptop, Chrome, technical; studies in focused blocks; distracted by habitual clicks | Several sessions per week, 25–90 min each |

---

## 4. User stories (MoSCoW)

All stories are "As a student, I want…".

### Must (M1 / MVP)
| # | Story |
|---|---|
| S1 | …to start a session with a duration (presets 25 / 50 / 90 min or custom 5–240 min), so that blocking begins when I sit down. |
| S2 | …listed sites and their subdomains to refuse to load during a session, including tabs already open, so that I can't open them at all. |
| S3 | …stopping the session and editing the list to be impossible mid-session, so that I can't cheat. |
| S4 | …to add and remove sites when no session is running, so that the list fits me. |
| S5 | …the session to survive browser restarts and extension reloads, so that closing Chrome isn't an escape. |
| S6 | …to see the time remaining and be notified when the session ends, so that I know when I'm done. |
| S13 | …a warning if the extension isn't allowed in Incognito, so that a private window isn't an escape. |

### Should (M2)
| # | Story |
|---|---|
| S7 | …a calm "blocked" page showing time left instead of a browser error, so that I'm nudged back to study. |
| S8 | …a starter list prefilled on install (facebook.com, instagram.com, amazon.com, ebay.com, temu.com, shein.com, walmart.com, target.com), so that it works immediately. |
| S9 | …a local log of sessions and blocked attempts (kept 90 days), so that I can see my habits. |

### Could (M3)
| # | Story |
|---|---|
| S10 | …a weekly schedule that auto-starts sessions. |
| S11 | …session history synced to an AWS serverless backend (API Gateway + Lambda + DynamoDB, deployed with CDK). |

### Won't (v1)
| # | Story |
|---|---|
| S12 | AI insights, phone apps, Firefox/Safari support, multiple users, Web Store publishing. |

---

## 5. Acceptance criteria (Must and Should stories)

### S1: Start a session
| Given | When | Then |
|---|---|---|
| no session is running | I click a preset (25/50/90) or enter a custom value from 5 to 240 | a session starts with end time = now + duration |
| no session is running | I enter 0, 4, 241, or non-numeric text | no session starts and a validation error is shown |

### S2: Block listed sites
| Given | When | Then |
|---|---|---|
| a session is active and `facebook.com` is listed | I open `facebook.com`, `www.facebook.com/x` or `m.facebook.com` | the page does not load (no content renders) |
| a session is active | I open a site that isn't listed (e.g. `notfacebook.com`) | it loads normally |
| no session is active | I open a listed site | it loads normally |
| a tab with a listed site is already open | a session starts | that tab is blocked immediately |

### S3: Lock during session
| Given | When | Then |
|---|---|---|
| a session is active | I try to stop the session | no stop control is available; the session continues |
| a session is active | I try to add or remove a site | the controls are disabled and the stored list is unchanged |

### S4: Manage block list
| Given | When | Then |
|---|---|---|
| no session is running | I add ` https://WWW.Instagram.com/ ` | it is saved normalized as `instagram.com` |
| no session is running | I add an invalid entry (`hello`, empty, whitespace) | it is rejected with a message |
| no session is running | I add a domain already in the list | it is rejected as a duplicate |
| no session is running | I remove a site | it is no longer blocked in future sessions |

### S5: Survive restarts
| Given | When | Then |
|---|---|---|
| a session is active with 30 min left | Chrome restarts, or the extension is disabled and re-enabled | blocking resumes with the remaining wall-clock time |
| a session's end time passed while Chrome was closed | Chrome starts | there is no active session and all sites load |

### S6: Time remaining and end
| Given | When | Then |
|---|---|---|
| a session is active | I open the popup | it shows remaining time as mm:ss, counting down |
| a session is active | the timer reaches 0 | the session ends, blocking stops, controls unlock, and a Chrome notification shows "Session complete 🎉" |

### S13: Incognito warning
| Given | When | Then |
|---|---|---|
| the extension is not allowed in Incognito | I open the popup | a warning explains how to enable "Allow in Incognito" |
| the extension is allowed in Incognito | I open the popup | no warning is shown |

### S7: Blocked page (Should, M2)
| Given | When | Then |
|---|---|---|
| a session is active and `instagram.com` is listed | I open `instagram.com` | a calm page shows "instagram.com is blocked" and the time left, counting down, instead of Chrome's error page; the site's content never renders |
| the blocked page is showing | the session ends | the page says the session is over and offers a link back to the site |
| the blocked page is showing | I look for a way out | there is no control to stop the session or edit the list |
| the blocked page can't be shown (e.g. in an Incognito tab) | I open a listed site | the site is still blocked (Chrome's error page shows) |

### S8: Starter list (Should, M2)
| Given | When | Then |
|---|---|---|
| a fresh install | I open the popup | the block list holds facebook.com, instagram.com, amazon.com, ebay.com, temu.com, shein.com, walmart.com and target.com |
| an earlier version is installed with my own list | the extension updates | my list is unchanged |
| I removed some starter sites | Chrome restarts or the extension is reloaded | the removed sites stay removed |

### S9: Local log (Should, M2)
| Given | When | Then |
|---|---|---|
| no session is running | I start a session | the log records its start and end time |
| a session is active | I open a listed site | the log records a blocked attempt with the time and the listed domain only (no path or full URL) |
| a log entry is older than 90 days | the extension next runs | the entry is removed |
| the log has entries | I open the popup | I see the last 7 days: sessions, minutes studied, blocked attempts and the top sites |

---

## 6. Non-functional requirements

| Area | Requirement |
|---|---|
| Performance | Blocked pages never render, not even a flash (block at network level). Popup opens in < 200 ms. |
| Reliability | Session state is driven by a stored end timestamp, not in-memory timers; correct after a service-worker suspend or browser restart. |
| Security / privacy | No data leaves the device in v1. No analytics, no remote code. Minimal extension permissions. |
| Platform | Chrome desktop (latest). Edge/Brave are an untested bonus. |
| Offline | Works fully offline. |
| Accessibility | Popup fully keyboard-operable; text meets WCAG AA contrast. |
| Cost | $0. |

---

## 7. Data, integrations and security notes

| Data | Where | Retention |
|---|---|---|
| Block list (normalized domains) | `chrome.storage.local` | Until removed by the user |
| Active session (start, end timestamp) | `chrome.storage.local` | Cleared when the session ends |
| Session / blocked-attempt log (S9) | `chrome.storage.local` | 90 days, then auto-pruned |

- **Integrations:** Chrome extension APIs only (blocking rules, alarms, storage, notifications, tabs). No external APIs, no auth, no AI in v1.
- **Security:** request only the permissions needed; no `eval` or remote scripts; validate and normalize every domain the user enters.
- **Future (S11):** AWS backend with API Gateway, Lambda and DynamoDB via CDK. Needs auth and an API key strategy, decided in M3.

---

## 8. Constraints and assumptions

**Constraints**
- Time: about 1 week of evenings (8–10 h) for M1.
- Budget: $0.
- Install: load unpacked (developer mode), no Web Store in v1.
- Must follow TDD (tests from section 5 first).

**Assumptions**
- A1: Project name is `focus-blocker`.
- A2: Chromium browsers other than Chrome likely work but aren't tested.
- A3: If the extension is disabled and re-enabled mid-session, the session resumes with the remaining time.
- A4: The non-functional defaults in section 6 were proposed by Claude and accepted without objection.

---

## 9. Risks, unknowns and planned spikes

| # | Risk | Mitigation / spike |
|---|---|---|
| R1 | MV3 service worker sleeps and kills in-memory timers | **Spike 1:** stored end timestamp + `chrome.alarms`; verify across a suspend and restart. |
| R2 | Blocking must happen before render and match subdomains | **Spike 2:** `declarativeNetRequest` dynamic rules; confirm `m.` and `www.` matching and no false positives (`notfacebook.com`). |
| R3 | Extensions are hard to test | **Spike 3:** vitest with mocked Chrome APIs for logic; a short Playwright test with the real unpacked extension. |
| R4 | User can disable the extension at `chrome://extensions` | Accepted and documented as a known limitation. |
| R5 | Incognito bypass | Setup step + popup warning (S13). |

---

## 10. Success metrics

1. An automated e2e test shows 100% of listed domains and subdomains blocked during a session, and none blocked outside a session.
2. Zero bypasses via the popup, a browser restart, or an already-open tab (each covered by a test).
3. 10 real study sessions in 2 weeks with zero blocked sites loaded.
4. ≥ 80% test coverage on core logic (domain normalization, session state).

---

## 11. Milestones

| Milestone | Stories, in build order |
|---|---|
| **M1: MVP** | Spikes 1–3 → S4 (block list + domain normalization) → S1 (start session) → S2 (blocking, incl. open tabs) → S3 (lock) → S5 (restart survival) → S6 (countdown + end notification) → S13 (Incognito warning) |
| **M2: Should** | S8 (starter list) → S7 (blocked page) → S9 (local log, 90-day retention) |
| **M3: Could** | S10 (weekly schedule) → S11 (AWS history backend with CDK) |

---

## 12. Open questions

- None blocking. Auth design for S11 is deferred to M3.

---

## 13. Portfolio and interview angle

**What it proves**
- Product thinking: Working Backwards, MoSCoW, acceptance criteria before code.
- TDD discipline: every Must criterion is an automated test.
- Platform depth: Chrome MV3 architecture (service workers, network-level blocking, persistent state).
- Cloud roadmap: M3 adds a serverless AWS backend (Lambda, DynamoDB, API Gateway, CDK).

**Interview stories**
1. **Designing against an adversarial user (myself):** found and closed bypasses (restart, open tabs, Incognito), and documented the one I chose to accept. Fits Dive Deep and Insist on the Highest Standards.
2. **Scoping to ship:** cut cloud, AI and mobile from v1 to deliver a tested MVP in a week, with AWS planned as a clear next milestone. Fits Deliver Results and Frugality.
