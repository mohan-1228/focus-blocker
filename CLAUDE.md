# focus-blocker

Chrome extension (Manifest V3) that locks distracting sites until a study timer ends. Single user, local-only in v1.
Requirements live in `docs/PRD.md` (approved; source of truth). Architecture: `docs/architecture.md` (approved).

## Stack

- TypeScript (strict, pinned to 6.0.x: see `docs/decisions.md`), pnpm 9
- vitest (unit), Playwright (e2e, added in M1), eslint + prettier
- Vite build (`vite.config.ts`; vitest has its own `vitest.config.ts`). No runtime dependencies.
- No AWS until M3 (S11): CDK goes in `infra/`.

## Commands

```bash
nvm use            # Node 24 from .nvmrc
pnpm install
pnpm build          # → dist/ (load unpacked at chrome://extensions)
pnpm test           # unit tests (vitest)
pnpm test:e2e       # build, then Playwright e2e in headless Chromium (first time: pnpm exec playwright install chromium)
pnpm test:watch
pnpm lint
pnpm format         # fix formatting
pnpm format:check
pnpm typecheck      # tsconfig.json (src/, Chrome types) + tsconfig.node.json (configs, tests)
```

CI (`.github/workflows/ci.yml`) runs: lint, format:check, typecheck, test, audit, and a separate e2e job. Run them locally before committing.

## Folder structure

```
src/        extension source: core/, shared/, adapters/, background/, popup/
public/     copied as-is into dist/: manifest.json, icons/
tests/      vitest tests (*.test.ts); tests/build/ builds the real config into a temp folder
e2e/        Playwright specs; fixtures.ts = local server + Chromium with the extension loaded
docs/       PRD.md, decisions.md, architecture.md
.github/    CI, Dependabot, PR template
```

## Project conventions

- Keep core logic (domain normalization, session timing) as pure functions with no `chrome.*` calls; wrap Chrome APIs in thin adapters so tests use fakes.
- Session state is driven by a stored end timestamp (wall clock), never in-memory timers: MV3 service workers get suspended.
- Use `chrome.alarms` for timing and `declarativeNetRequest` dynamic rules for blocking.
- Request only the minimum extension permissions; no remote code, no `eval`.
- Each PRD acceptance criterion (Given/When/Then) maps to at least one test; name tests after the PRD criterion row, e.g. `S4.3: rejects duplicate domain` (S4, 3rd row of its PRD §5 table); design additions use their architecture §14 ID, e.g. `D3: …`.
- Don't edit `docs/PRD.md` without asking; it is approved.

## Testing gotchas (learned in M1)

- **Prove each new test can fail:** break the code on purpose (or flip a boundary like `<` to `<=`), watch the test fail, then restore it. A test that never failed proves nothing.
- **E2E, one navigation per tab after a block:** a blocked page leaves Chrome drawing its error page, and a second `goto` in the same tab can be cancelled. Open a fresh `context.newPage()` for each site.
- **E2E, Chrome fetches `/favicon.ico` by itself** after a page loads, so don't count server requests to prove a tab wasn't reloaded; count page loads in the tab instead.
- **E2E, `toBeDisabled()` ignores `<fieldset>`:** check a button inside it.
- **E2E, wait for the worker, not just the screen:** the popup has its own clock and can update before the worker finishes. Use `expect.poll` on stored state, rules or notifications.
- **E2E, stopping the worker:** CDP `ServiceWorker.stopAllWorkers` works only from a page on the extension's own origin. Playwright doesn't report extension worker restarts, and `chrome.runtime.reload()` unloads a command-line-loaded extension for good, so don't use it in e2e.
- **Rule ids:** `settle()` owns DNR rule 1 and removes it when no session exists. Test-only rules use id 99.
- **Popup timers:** the 1-second tick redraws only time-dependent parts (`renderTime()`); redrawing the list or the error each tick re-announces errors and drops focus.
- **Manual testing in your own Chrome:** after `pnpm build`, click reload on the extension, or Chrome keeps the old worker. A DNR rule survives a reload: to clear a stuck block, click Remove and load `dist/` again.
