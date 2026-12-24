# Focus Blocker

> When you sit down to study, distractions can't get in.

A Chrome extension (Manifest V3) that locks distracting sites until a study timer ends. Start a session, choose how long, and every site on your block list, including its subdomains, refuses to load until the time is up. There is no stop button, and the list can't be edited mid-session. Everything runs locally: no account, and no data leaves your laptop.

**Status:** v0.1.0, the M1 MVP. Built test-first: 202 unit tests and 38 end-to-end tests in a real Chromium browser, all run in CI.

<!-- Screenshot or GIF of the popup during a session: docs/images/popup.png -->

## What it does

|     | Feature                                                                                                                                                                                   |
| --- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ⏱️  | **Start a session:** presets of 25, 50 or 90 minutes, or any whole number from 5 to 240.                                                                                                  |
| 🚫  | **Block at the network level:** listed sites and their subdomains never load (`www.`, `m.`, iframes). Tabs already open on a listed site are blocked as soon as the session starts.       |
| 🔒  | **No way out from the UI:** there's no stop control, and adding, removing or starting is refused while a session runs, by the worker as well as in the popup.                             |
| 🔁  | **Survives restarts:** closing Chrome or reloading the extension doesn't end a session. On every start-up the extension restores the block rule and end alarm with the original end time. |
| 🎉  | **Countdown and finish:** a live `mm:ss` countdown, a "Session complete" notification, and sites unblock on their own when the time is up.                                                |
| 🕶️  | **Incognito warning:** the popup warns you if the extension isn't allowed in Incognito windows, so a private window isn't an escape.                                                      |

## Architecture

A **functional core with an imperative shell**. All the rules are pure TypeScript functions that return a _plan of effects as data_; the service worker runs that plan through thin adapters over Chrome's APIs.

```mermaid
flowchart TB
    Popup["Popup<br/>renders the state, sends commands"]
    subgraph Worker["Service worker (the only writer of state)"]
        Queue["Serial queue<br/>every task: load → settle → decide → run"]
        Core["Pure core<br/>decide() · settle() · domain and session rules"]
        Queue -->|state, command, now| Core
        Core -->|new state + plan of effects| Queue
    end
    Popup -- "chrome.runtime message<br/>(Command → Result)" --> Queue
    Queue --> Storage["Storage adapter<br/>chrome.storage.local"]
    Queue --> Rules["Rules adapter<br/>declarativeNetRequest"]
    Queue --> Alarms["Alarms adapter<br/>chrome.alarms"]
    Queue --> Tabs["Tabs adapter<br/>chrome.tabs"]
    Queue --> Notifier["Notifier adapter<br/>chrome.notifications"]
    Alarms -. "session-end alarm wakes the worker" .-> Queue
```

Key design choices:

- **Time is a stored end timestamp, never an in-memory timer.** MV3 service workers are suspended after about 30 seconds idle, so a timer would be lost. A `chrome.alarms` alarm wakes the worker at the end time.
- **One block rule, managed by one function.** A single `declarativeNetRequest` dynamic rule blocks every listed domain. `settle()` is the only code that ends a session or removes a stray rule, and it runs before every task.
- **Failures can't leave you half-blocked.** Starting a session runs block rule → save → alarm. If a step fails, the steps that ran are undone newest first, so a saved session always has its block.
- **The worker is the real lock.** Disabled buttons only stop clicks; the worker rejects locked commands sent any other way, such as from DevTools.
- **Minimum permissions:** `storage`, `alarms`, `declarativeNetRequest`, `tabs` and `notifications`. No host permissions, no remote code, no `eval`.

Full design: [`docs/architecture.md`](docs/architecture.md). Requirements: [`docs/PRD.md`](docs/PRD.md). Decisions and trade-offs: [`docs/decisions.md`](docs/decisions.md).

## Tech stack and why

| Tool                                                     | Why                                                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| TypeScript (strict, pinned to 6.0.x)                     | Typed Chrome APIs via `@types/chrome`; the compiler forces every new effect type to be handled.                     |
| Chrome MV3: `declarativeNetRequest`, `alarms`, `storage` | Blocking happens inside Chrome's network stack, before the page loads, and alarms survive worker suspension.        |
| Vite                                                     | Simple, well-documented bundler for the worker and popup, with fixed output names for loading unpacked.             |
| vitest                                                   | Fast unit tests; every Chrome API is behind an interface, so tests use in-memory fakes.                             |
| Playwright                                               | End-to-end tests with the real built extension loaded in Chromium, including browser restarts and a stopped worker. |
| eslint + prettier                                        | Consistent code; a lint rule stops the pure core from importing Chrome or other layers.                             |
| pnpm, Node 24                                            | Fast, strict installs; Node pinned in `.nvmrc`.                                                                     |

**Alternative considered:** plain JavaScript with no build step. It's faster to start, but it would lose type checking on the Chrome APIs and on the effect plans, which is where most of the bugs would hide.

## Getting started

Requires Node 24 (`.nvmrc`) and pnpm 9.

```bash
nvm use
pnpm install
pnpm build          # → dist/
```

Then load it in Chrome:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked** and choose the `dist/` folder.
3. Optional: click **Details** on Focus Blocker and turn on **Allow in Incognito**.

## Running tests

```bash
pnpm test          # unit tests (vitest)
pnpm test:e2e      # build, then Playwright in headless Chromium
                   # (first time: pnpm exec playwright install chromium)
pnpm lint          # eslint
pnpm format:check  # prettier
pnpm typecheck     # tsc, for src/ and for configs + tests
```

CI runs all of these on every pull request, plus `pnpm audit`.

Every acceptance criterion in the PRD maps to at least one test named after it, for example `S4.3: rejects a domain already in the list, even typed differently` or `S5.1: after Chrome restarts mid-session, blocking resumes with the same end time`.

## Known limitations

Documented and accepted for v1 (see [`docs/architecture.md` §12](docs/architecture.md)):

- You can still disable or remove the extension at `chrome://extensions`.
- Changing the system clock forward ends a session early.
- Incognito windows aren't blocked until "Allow in Incognito" is on; the extension only warns.
- Other browsers, Chrome profiles and phone apps aren't covered.

## Roadmap

- **M2:** a starter block list, a custom "blocked" page, and a local session log.
- **M3:** a weekly schedule, and an AWS backend for session history (Lambda, DynamoDB, API Gateway, CDK).

## What I learned

- **MV3 service workers can be killed at any time.** Designing around a stored end timestamp, an alarm and a "settle first" step made restarts and suspension ordinary cases, not edge cases.
- **Rollback order matters.** Undoing the steps newest first means the worst leftover is a stray rule that the next task cleans up, never a session with no block.
- **A test only counts once you've seen it fail.** Breaking the code on purpose caught several tests that would have passed anyway.
- **A timer that redraws everything can break accessibility.** A 1-second countdown re-announced errors to screen readers and stole keyboard focus until the redraw was limited to what depends on time.
- **CI finds what a fast laptop hides.** A click made during the popup's first request was silently dropped, and only GitHub's slower runner showed it.
