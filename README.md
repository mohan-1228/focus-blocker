# Focus Blocker

> When you sit down to study, distractions can't get in.

## Overview

Focus Blocker is a Chrome extension (Manifest V3). Start a study session, choose how long, and every site on your block list (including subdomains) refuses to load until the timer ends. There is no stop button and no editing the list mid-session. Everything runs locally: no account, no data leaves your laptop.

Status: 🚧 scaffold. Requirements: [`docs/PRD.md`](docs/PRD.md).

## Architecture

_To be written in `docs/architecture.md` (Design phase for M1)._ Planned shape: a background service worker owns session state and network-level blocking rules; a popup UI starts sessions and shows the countdown; pure TypeScript core logic is unit-tested in isolation.

## Tech stack and why

| Tool                | Why                                                       |
| ------------------- | --------------------------------------------------------- |
| TypeScript (strict) | Typed Chrome APIs via `@types/chrome`, fewer runtime bugs |
| Vite                | Simple, well-documented bundler for the worker and popup  |
| vitest              | Fast unit tests with Chrome APIs faked                    |
| Playwright          | E2E tests with the real unpacked extension loaded         |
| eslint + prettier   | Consistent, linted code; enforced in CI                   |
| pnpm                | Fast, strict package manager                              |

Decisions and trade-offs: [`docs/decisions.md`](docs/decisions.md).

## Getting started

Requires Node 20+ and pnpm 9.

```bash
pnpm install
```

Loading the extension in Chrome (`chrome://extensions` → Developer mode → Load unpacked) will be documented once the build exists.

## Running tests

```bash
pnpm test          # unit tests
pnpm lint          # eslint
pnpm format:check  # prettier
pnpm typecheck     # tsc
```

## What I learned

_Filled in as milestones ship._
