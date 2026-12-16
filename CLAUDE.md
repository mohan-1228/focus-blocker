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
