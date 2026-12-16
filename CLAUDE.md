# focus-blocker

Chrome extension (Manifest V3) that locks distracting sites until a study timer ends. Single user, local-only in v1.
Requirements live in `docs/PRD.md` (approved; source of truth). Architecture: `docs/architecture.md` (once written).

## Stack

- TypeScript (strict, pinned to 6.0.x: see `docs/decisions.md`), pnpm 9
- vitest (unit), Playwright (e2e, added in M1), eslint + prettier
- Vite build (added in M1). No runtime dependencies.
- No AWS until M3 (S11): CDK goes in `infra/`.

## Commands

```bash
pnpm install
pnpm test           # unit tests (vitest)
pnpm test:watch
pnpm lint
pnpm format         # fix formatting
pnpm format:check
pnpm typecheck
```

CI (`.github/workflows/ci.yml`) runs: lint, format:check, typecheck, test, audit. Run all four locally before committing.

## Folder structure

```
src/        extension source (worker, popup, core logic)
tests/      vitest unit tests (*.test.ts)
docs/       PRD.md, decisions.md, architecture.md
.github/    CI, Dependabot, PR template
```

## Project conventions

- Keep core logic (domain normalization, session timing) as pure functions with no `chrome.*` calls; wrap Chrome APIs in thin adapters so tests use fakes.
- Session state is driven by a stored end timestamp (wall clock), never in-memory timers: MV3 service workers get suspended.
- Use `chrome.alarms` for timing and `declarativeNetRequest` dynamic rules for blocking.
- Request only the minimum extension permissions; no remote code, no `eval`.
- Each PRD acceptance criterion (Given/When/Then) maps to at least one test; name tests after the story ID, e.g. `S4: rejects duplicate domain`.
- Don't edit `docs/PRD.md` without asking; it is approved.
