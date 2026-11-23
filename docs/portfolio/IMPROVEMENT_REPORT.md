# Improvement Report — 2026-11-17

Branch: `portfolio/production-readiness` (from `origin/main` @ `cd1e1db`). Not pushed, not deployed.

## Starting point

TERENCE was already in good shape: modular backend, typed end to end, 489 passing tests, CI with
secret scanning and a migration-drift check, documented deployment. The work in this round was
therefore an **audit and targeted fixes**, not a rewrite.

## Changes

| Commit | Type | Why |
|---|---|---|
| `c3c5261` | security(deps) | `next` 16.4.3 → 16.4.6: the build stopped on a known advisory |
| `926c5ca` | security(admin) | Peer-ADMIN account takeover via reset-password / email change / block |
| `3ad1323` | fix(tcoin) | Nested transaction in the payment credit path (inconsistency + pool pressure); atomic order transition |
| `3397583` | security(img) | SSRF via redirect in the image resizer |
| `b6bfb78` | security(payments) | Public webhook status page leaked recent payment activity |
| `dd65748` | security(cron) | Constant-time, fail-closed cron guard |
| `a4a70ab` | test | Coverage gate was measuring ~90 statements; now the whole server tree (honest 21 %) |
| (this commit) | docs | `docs/portfolio/*`, README landing section |

Details and evidence: `SECURITY_AUDIT.md`, `TESTING.md`, `GIT_ATTRIBUTION_AUDIT.md`.

## Feature status (what was actually verified)

| Area | Status | How verified |
|---|---|---|
| Admin RBAC | Verified + fixed | Code review of all 65 admin routes, new tests |
| TCoin top-up / spend | Verified + fixed | Code review, new unit tests (mocked DB) |
| SePay webhooks | Verified | Code review, existing tests |
| Watch Party authz (Socket.IO, LiveKit token) | Verified by code review | Not run end-to-end in this session |
| Search ES → Prisma fallback | Verified by code review | Existing tests |
| Auth flows, player, shorts, news, sync, recommender | **Not re-verified this round** | Covered by earlier E2E notes in README §19 and existing tests |

No flow was exercised in a running browser during this round, so nothing above is claimed as
"demo-verified".

## Still open (priority order)

1. ~~nodemailer 7 → 10~~ — done (10.3.1, mail flows re-tested over SMTP); confirm one real email
   from the production SMTP provider after deploying.
2. **Content licensing** for public demos (OPhim/KKPhim sources) — see `SECURITY_AUDIT.md`.
3. ~~Postgres-backed concurrency test~~ — done: `tests/db/` runs in CI on PostgreSQL 16 (top-up race, overdraft, unique bank txn). ~~Playwright smoke for the demo path~~ — done: `e2e/` runs in CI (search → movie → player, login/logout, dashboard guard, two-browser Watch Party chat).
4. Rate-limit the NextAuth credentials sign-in; move limiter to Redis.
5. Graceful shutdown in `server.ts`; Socket.IO Redis adapter before running >1 instance.
6. ~~zod 4 / Prisma 7~~ — done (zod 4.6.7; Prisma 7.10.1 + pg adapter, verified on PostgreSQL 16).
7. ~~Local `backup/before-remove-claude` branch~~ — deleted 2026-11-17 (full bundle kept outside the repo).

## CV bullets (English — only verified facts)

- Built **TERENCE**, a full-stack movie streaming platform (Next.js 16, React 19, TypeScript,
  PostgreSQL/Prisma, Socket.IO, LiveKit) as a university project and continued it as a personal
  portfolio project.
- Designed a **real-time Watch Party**: host-authoritative playback sync over Socket.IO with
  server-side participant verification, plus voice/video via LiveKit with per-participant
  access tokens.
- Implemented a **virtual-currency wallet (TCoin)** with VietQR bank-transfer top-ups through SePay
  webhooks; made crediting idempotent and transactional across webhook retries, polling, cron
  reconciliation and admin confirmation.
- Built an **admin CMS with role-based access control** (5 roles, per-user permission overrides,
  hierarchy rules) and audit logging; found and fixed a privilege-escalation path through a
  security review backed by regression tests.
- Set up **CI on GitHub Actions** (secret scanning, type-check, lint, 500+ Vitest tests, build,
  migration-drift check on PostgreSQL 16) and Docker-based local and production environments.

Keep the numbers you can defend: "500+ tests" (525 measured), not a coverage percentage.

## About AI assistance

Claude Code was used during development and in this audit. Present it accurately: you chose the
architecture and features, directed and reviewed the work, and integrated it. Before an interview,
make sure you can explain each item in `INTERVIEW_PREPARATION.md` from the code yourself.

## Hiring assessment

Scores out of 10, relative to each level. Based on the code and test evidence above, not on
features listed in the README.

| Criterion | Score | Reasoning |
|---|---|---|
| Architecture | 7.5 | Clear module boundaries and layering, realtime split (Socket.IO vs LiveKit) is well reasoned; single-instance limits are known but unsolved. |
| Code quality | 7 | Strict TypeScript, zod validation, consistent responses; some legacy duplication (two permission vocabularies, two webhook paths) and leftover `any`. |
| Security | 7 | Strong baseline (fail-closed webhooks, SSRF allowlists, handshake identity). This audit still found a privilege-escalation bug and a transactional bug (both fixed); dependencies are current (2 low findings left). |
| Testing | 7.5 | Three layers in CI: 525 unit/route tests; DB integration tests on real PostgreSQL 16 for the money paths (concurrent top-ups credit once, spends never overdraw); Playwright E2E of the demo path, including two-browser Watch Party chat. Still 21 % server coverage, E2E limited to the demo path, no DB tests for watch-party/admin. |
| DevOps | 7 | Real CI (gitleaks, drift check), Docker, health checks, env validation; no graceful shutdown, free-tier hosting. |
| Documentation | 8 | Detailed README with diagrams, plus these portfolio documents. |
| Product completeness | 8 | Catalog, player, watch party, payments, shorts, news, recommender, CMS — unusually broad. Licensing of content sources limits how it can be demoed publicly. |

| Position | Verdict |
|---|---|
| Full-stack Developer **Intern** | Well above the bar. |
| **Fresher** Full-stack Developer | Strong candidate, provided you can explain the design decisions yourself. |
| **Junior** Full-stack Developer | Competitive. Interviewers will probe testing depth (no DB-backed or E2E tests) and scaling; closing items 3–5 above would strengthen it most. |
