# Testing

## Quality gates — measured 2026-11-17 (Windows 11, Node 24)

| Gate | Before (`origin/main` @ cd1e1db) | After (`portfolio/production-readiness`) | Evidence |
|---|---|---|---|
| Build (`npm run build`) | **FAIL** — compiled, then `next build` stopped on the GHSA-mfr8-8qww-v76h advisory for next 16.4.3 | **PASS** (next 16.4.6) | `✓ Compiled successfully`, exit 0 |
| Typecheck (`npx tsc --noEmit`) | PASS | PASS | exit 0 |
| Lint (`npm run lint`) | PASS (0 errors) | PASS (0 errors) | exit 0 |
| Unit + integration (`npm test`) | PASS — 48 files / 489 tests | PASS — 54 files / 525 tests | Vitest summary |
| Coverage gate (`npm run test:coverage`) | "PASS" but measured ~92 statements (12 of 16 include paths no longer existed) | PASS — real baseline **21.3 % statements** of 11,334 (app/api, src/be, src/lib, lib); floor 20 % | coverage summary |
| Docs check (`npm run docs:check`) | PASS | PASS | — |
| Migrations drift | CI job (`prisma migrate diff --exit-code` on Postgres 16) — not run locally | unchanged | `.github/workflows/ci.yml` |
| Secret scan | CI gitleaks job; **skipped locally** (no gitleaks, Docker off) | same | pre-commit warning |
| Browser E2E (`npm run test:e2e`, Playwright) | Not automated | PASS in CI — 4 demo-path tests in Chromium against the production build + custom server (see below) | `e2e` job |
| Dependency audit | 11 prod advisories (1 moderate next, 8 high, 2 low) | 2 low (quill, no patched release; accepted, see `SECURITY_AUDIT.md`) — next, nodemailer (+ next-auth/@auth/core), zod 4 and Prisma 7 fixed | `npm audit --omit=dev` |
| DB integration tests (`npm run test:db`) | — | PASS in CI — 2 files / 11 tests on the migrated Postgres 16 service (see below) | `migrations` job |
| Real PostgreSQL 16 (Prisma 7, one-off) | — | PASS (manual) — all migrations applied + drift check; app's own `prisma` singleton: raw query, CRUD with Vietnamese text, `$transaction` rollback, P2002 on unique, pool held at `connection_limit=5`; **5 concurrent `markOrderPaid` on one order → exactly 1 credit** (repeated 150× more: 0 double credits); `prisma db seed` | throwaway embedded PG 16, UTF-8 |
| Mail delivery (nodemailer 10) | — | PASS — real SMTP round-trip of verify / reset / receipt mails against a local sink | `SECURITY_AUDIT.md` |

> Windows note: run Vitest from a path with an **upper-case drive letter** (`D:\…`). Started
> from `d:\…` (e.g. Git Bash `cd /d/...`), Vitest loads two copies of its runner and every file
> fails with "Vitest failed to find the runner". This is a Vitest/Windows path-casing issue, not a
> test failure. PowerShell and CI are unaffected.

## How the suite is built

- **Vitest**, `environment: node`, `tests/unit/**` and `tests/integration/**` (35 + 17 files).
- "Integration" tests call the real route handlers (`app/api/.../route.ts`) with a `NextRequest`
  (`tests/helpers/mock-request.ts`) and a mocked Prisma client (`tests/helpers/mock-prisma.ts`).
  They exercise routing, validation, guards and status codes, **not** SQL. No test touches a real
  database, so nothing destructive can hit production.
- `docker-compose.test.yml` + `npm run test:docker` run the suite in a container.

## Tests added in this round

| File | What it proves |
|---|---|
| `tests/integration/admin-user-hierarchy.test.ts` | ADMIN cannot reset password / block / unblock / restore a peer ADMIN; can still manage USER; SUPER_ADMIN can manage ADMIN. 4 cases fail on the old code. |
| `tests/unit/topup-order-paid.test.ts` | One credit per order, inside one transaction; the delivery that loses a race credits nothing; EXPIRED orders are refused. |
| `tests/unit/image-route.test.ts` (+2) | `/api/img` does not follow a redirect to `169.254.169.254`; follows one that stays allow-listed. |
| `tests/integration/sepay-webhook-status.test.ts` | Anonymous GET does not leak order codes; staff GET does. |
| `tests/unit/cron-auth.test.ts` | Exact bearer only; fails closed in production without a secret. |
| `tests/unit/prisma-pg-config.test.ts` | Prisma URL params map to the pg pool (`connection_limit` → max, timeouts) and never reach the server. |
| `tests/unit/news-article-body.test.ts` | Editor HTML on the news page is text only: `<script>`, `onerror`, `javascript:`, `<iframe>` and entity-encoded markup never become live markup. 6 of 10 fail if the body is switched to raw HTML. |

## DB integration tests (real PostgreSQL, in CI)

`tests/db/` runs against a real, migrated PostgreSQL 16: `npm run test:db` with
`TEST_DATABASE_URL`. CI runs it in the `migrations` job, after `prisma migrate deploy` and the
drift check, on the job's Postgres service. It stays out of `npm test` so the default suite needs
no database.

| File | What only a real database can prove |
|---|---|
| `tests/db/payments.test.ts` | 5 concurrent `markOrderPaid` on one order → exactly 1 wallet credit (10 rounds); a delivery for a PAID order changes nothing; one bank transaction cannot pay two orders (`matchedBankTxnId` unique → P2002, and the failed attempt rolls back completely); EXPIRED orders are refused; 5 concurrent spends of 30 from 100 → exactly 3 succeed, balance 10, never negative; `balanceBefore`/`balanceAfter` chain. |
| `tests/db/prisma-runtime.test.ts` | PostgreSQL ≥ 16 with UTF-8 and a Vietnamese round-trip; `$transaction` rollback; P2002 mapping; `Prisma.JsonNull`; the pg pool respects `connection_limit` (checked in `pg_stat_activity`). |

Safety: `tests/db/setup.ts` uses only `TEST_DATABASE_URL` (never `DATABASE_URL`) and refuses any
host other than `localhost`/`127.0.0.1`/`::1`, so the tests, which write rows, cannot reach
production. Each file deletes the rows it created.

Evidence that the tests catch real bugs: with both double-credit guards removed (the conditional
`PENDING → PAID` update and the "already credited" check), the race test fails with
**5 credits for one order**. Locally the suite passed 5 consecutive runs (55/55), with no rows left behind.

Run locally:

```bash
docker run -d --name pg -e POSTGRES_USER=ci -e POSTGRES_PASSWORD=ci -e POSTGRES_DB=ci -p 127.0.0.1:5432:5432 postgres:16-alpine
DATABASE_URL=postgresql://ci:ci@localhost:5432/ci DIRECT_URL=postgresql://ci:ci@localhost:5432/ci npx prisma migrate deploy
TEST_DATABASE_URL=postgresql://ci:ci@localhost:5432/ci npm run test:db
```

## Browser E2E (Playwright, in CI)

`e2e/demo.spec.ts` drives the demo path a reviewer clicks through, in Chromium, against
`npm run build` served by the custom server (`server.ts`: Next.js + Socket.IO), on a migrated and
seeded PostgreSQL 16:

| Test | What it checks |
|---|---|
| search → movie detail → watch | Typing the seeded title in the header search shows a suggestion (served from the app catalog: Elasticsearch, falling back to PostgreSQL); it opens the detail page, and "Xem phim" opens `/watch/...` with the player's `<video>` mounted. |
| sign in, then sign out | Log in through the login form (header shows the user's name); sign out returns to `/login` and `/api/auth/session` has no user. |
| `/dashboard` guard | An anonymous visitor is redirected to `/login`. |
| Watch Party | A signed-in host creates a room from the player; a **second browser** (an anonymous guest) opens the `/xem-chung/<code>` invite link and lands in the room; chat messages arrive **both ways in realtime** over Socket.IO. |

- **Isolation:** the config requires `E2E_DATABASE_URL`, refuses non-local hosts, and gives the server random per-run secrets. Tests create their own account through the signup API (one per run: signup is rate-limited to 5/min per IP, which repeated local runs against a reused server did hit, returning HTTP 429).
- **Evidence the tests matter:** with the server's chat relay (`io.in(room).emit('wp:chat-message')`) disabled, the Watch Party test fails because the guest never receives the host's message. Locally the suite passed 3 consecutive runs (12/12) after the rate-limit fix.
- **Why the flow starts from search:** the home page rows come from TMDB. With no TMDB key (as in CI) the home page shows only a "configure TMDB_API_KEY" screen, even with 25 seeded movies in the database. The first CI run failed on exactly this. A fresh local demo without a TMDB key therefore has an empty home page.
- **Limit:** Playwright's Chromium has no H.264/AAC codecs, so the HLS demo stream (openly available test streams) does not decode. The player test asserts that the player mounts, not that frames render.
- CI retries a failed test once and reports a retried pass as *flaky*. On failure the HTML report, screenshots and traces are uploaded as the `playwright-report` artifact.

Run locally (port 3000 busy? set `E2E_PORT`):

```bash
DATABASE_URL=… DIRECT_URL=… npx prisma migrate deploy && npx prisma db seed
NEXT_PUBLIC_SITE_URL=http://localhost:3100 npm run build
npx playwright install chromium
E2E_PORT=3100 E2E_DATABASE_URL=postgresql://…@localhost:5432/<db> npm run test:e2e
```

## Gaps (what a reviewer will notice)

1. **DB tests cover the money paths only.** Watch-party membership and admin CRUD against a real
   database are not covered yet. (Note from the Prisma 7 upgrade: once, in the first concurrent
   run on a cold DB, one of 5 deliveries was rejected, most likely the 2 s transaction `maxWait`.
   It was never reproduced, and there was never a double credit; the CI test asserts on the money,
   not on every call succeeding.)
2. **E2E covers the demo path only** (4 tests). Not covered: signup form UI, TCoin top-up UI,
   admin dashboard flows, Watch Party playback sync in the browser (it is covered at the socket
   level by `scripts/smoke-test.mjs --e2e`), and actual video decoding (see the codec limit above).
3. **21 % server coverage.** Strong around auth, RBAC, payments, search normalisation and the
   recommender; thin around admin CRUD, news, ads and sync scripts.
