# Decision log

Short records of important technical decisions: what we chose, and why.
Newest at the top. One entry per decision.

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

**Consequences:** Upgrade to 7 once `typescript-eslint` supports it (Dependabot will propose it).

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
