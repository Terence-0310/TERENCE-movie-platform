# Security Audit — 2026-11-17

Scope: the code on `portfolio/production-readiness` (branched from `origin/main` @ `cd1e1db`).
Method: reading the route handlers, guards and services listed below, plus `npm audit --omit=dev`.
Each fix ships with a regression test that **fails without the fix** (verified for the RBAC fix
by stashing the change and re-running the suite: 4 of 9 tests fail).

This is a code review, not a penetration test. Nothing was run against the production deployment,
and no real user or payment data was used.

## Fixed in this round

| # | Severity | Area | Problem | Fix | Test |
|---|---|---|---|---|---|
| 1 | **High** | Admin RBAC | An `ADMIN` could reset the password of, change the email of, block, unblock, delete or restore a **peer `ADMIN`**. Only `SUPER_ADMIN` targets were protected, so one admin could take over another's account. | `canManageUser()` (`src/be/modules/auth/permissions.ts`): actor must rank strictly above the target (SUPER_ADMIN: anyone), the same rule role changes already used. Applied to `users/[id]` PATCH/DELETE and `block`, `unblock`, `reset-password`, `restore`. | `tests/integration/admin-user-hierarchy.test.ts` |
| 2 | **Medium** | TCoin top-up | `markOrderPaid` read the order, then called `creditTopup`, which opened a **second, independent** `$transaction`. The credit could commit while the order update rolled back (credited but still `PENDING`), and every payment held two pooled connections (prod uses `connection_limit=5`). | `PENDING → PAID` is now a conditional `updateMany({ status: 'PENDING' })`; only one concurrent delivery transitions. The credit runs on the same transaction client. | `tests/unit/topup-order-paid.test.ts` |
| 3 | **Medium** | SSRF | `/api/img` fetched with `redirect: 'follow'`; an allow-listed image host could redirect the server to an internal address (e.g. cloud metadata). | Manual redirects, ≤3 hops, each re-checked against the allowlist (same pattern as `/api/hls-proxy`). | `tests/unit/image-route.test.ts` |
| 4 | **Low** | Info disclosure | `GET /api/payments/sepay/webhook` showed anyone the latest paid order (code, amount, time) and the latest webhook log entry (order code, error). | Anonymous callers get only the endpoint description; dashboard users see the details. | `tests/integration/sepay-webhook-status.test.ts` |
| 5 | **Low** | Cron auth | `/api/cron/*` compared the bearer secret with `!==` (timing) and was open when `CRON_SECRET` was unset. | `isCronAuthorized()`: constant-time compare, fails closed in production. (Production boot already required the secret.) | `tests/unit/cron-auth.test.ts` |
| 7 | **High** | Dependency | `nodemailer` 7.0.13 — ~20 advisories (header/CRLF injection, address-parser DoS, recipient-domain bypass). Also cleared the `next-auth` / `@auth/core` advisories, which came only through it. | Major bump to `10.3.1` (released 2026-10-29, ≥2 weeks old). Breaking changes checked: v8 renamed `NoAuth`→`ENOAUTH` (unused here), v9 verifies TLS when fetching remote content (unused), v10 needs Node ≥20 (we run 24). next-auth's `nodemailer ^7` peer is optional and only used by its Email provider, which this app does not use. | 509 tests + real SMTP round-trip (below) |
| 8 | **High** | Dependency | `zod` 3.24 — GHSA-mrhx-c7xc-m3w5 (memory exhaustion on oversized constrained collections). | `zod` 4.6.7. API changes: `ZodError.errors` → `.issues`, `invalid_type_error` → `error`. zod's built-in messages changed wording; our own messages are unchanged. | tsc, tests, build |
| 9 | **High** | Dependency | `prisma` 6 / `@prisma/config` / `deepmerge-ts` (stack exhaustion). | Prisma 7.10.1 with `@prisma/adapter-pg`: `prisma.config.ts`, no native query engine. Verified on a real PostgreSQL 16 (see `TESTING.md`). | migrations + integration run on PG 16 |
| 6 | Moderate (n/a here) | Dependency | `next@16.4.3` — GHSA-mfr8-8qww-v76h. The affected API (`'use cache'` + `unstable_cache`) is not used in this codebase, but `next build` refused to finish on it. | Patch bump to `16.4.6` (same minor). | build passes |

## Verified as correct (no change needed)

| Area | What was checked | Evidence |
|---|---|---|
| Admin API coverage | All 65 `app/api/admin/**/route.ts` handlers call `requireAdmin(<permission>)` (directly or in their controller). | `src/be/shared/guards/require-auth.ts`; scan of every admin route |
| Permission source | Permissions come from the session user's role + DB overrides (`rolePermission`, `userPermission`), never from the request. | `src/lib/permissions/access-control.ts` |
| SePay webhooks | Both endpoints (`/api/payments/sepay/webhook`, legacy `/api/webhooks/sepay`) call `verifySePayAuth` (constant-time); in production they fail closed without a secret. The credited amount comes from the stored order, not the payload. | `src/be/modules/payments/sepay.ts` |
| TCoin spend | Atomic `decrement`, rolled back if the balance goes negative; the cost comes from a server-side option table. | `src/be/modules/tcoin/tcoin.repository.ts` `debitWallet` |
| Watch Party (Socket.IO) | Identity comes from the handshake (`socket-auth.ts`). `wp:join` verifies the participant row against the DB (room ACTIVE, participant ACTIVE, bound to the signed-in user). Play/pause/seek are accepted only from the host. | `src/be/modules/watch-party/watch-party.socket.ts` |
| LiveKit token | Issued only to an admitted participant of that room; identity/name come from the DB row, not the request. | `app/api/livekit/token/route.ts` |
| HLS proxy | Host allowlist, protocol check, manual redirects re-checked per hop. | `app/api/hls-proxy/route.ts` |
| IDOR sample | `DELETE /api/v1/watch-history/[id]` scopes by the session user id. | `deleteWatchRecord(id, userId)` |
| Secrets in repo | Only `.env.example` / `.env.render.example` are tracked; `.env*` is git-ignored. | `git ls-files` |

## Open risks (not fixed — need a decision)

| Risk | Why it is open | Recommendation |
|---|---|---|
| quill 2.0.3 — XSS in HTML export (GHSA-v3m3-f69x-jf25, low). **Accepted risk, not exploitable here.** | No patched quill exists (`first_patched_version: null`; 2.0.3 is the latest). The advisory's range `= 2.0.3` only reflects the tested version, so `npm audit`'s "fix" (downgrade react-quill-new → quill 2.0.2) is not a real fix. Editor HTML is never rendered as HTML: there is no `dangerouslySetInnerHTML`/`innerHTML`/HTML parser anywhere; the news page reduces it to text (`ArticleBody`, `src/fe/features/news/`) and React escapes it; excerpt and OG metadata are text too. Only `NEWS_MANAGE` staff and the AI writer produce content. | Guarded by `tests/unit/news-article-body.test.ts` (fails if the body is rendered as raw HTML). Re-check when quill publishes a fix; add a server-side sanitizer before any page renders news HTML. |
| Rate limiting is in-memory per process. | Fine for one instance; resets on restart and is not shared across instances. | Move the counters to Redis before running more than one instance. |
| Secret scanning in pre-commit was skipped locally. | gitleaks is not installed and Docker was not running, so the hook only warned. CI still runs gitleaks on every push/PR. | Install gitleaks locally (`winget install gitleaks`). |
| **Content licensing.** | Catalog and streams come from third-party aggregators (OPhim / KKPhim) whose rights to the content are not established. | For recruiter demos, show the architecture with trailers, shorts and TMDB metadata, or use openly-licensed sample video (e.g. Blender open movies). Do not promote the public deployment as a streaming service. |
| History contains already-reported old leaks. | Documented by an earlier audit (`docs/security-audit/` on branch `chore/deep-cleanup-security`, local only). | Make sure every key listed there has been rotated. |

## Mail flows after the nodemailer upgrade

The three senders in `lib/mail.ts` were run for real through nodemailer 10.3.1 against a local
SMTP sink on 127.0.0.1 (no external network, test credentials): `sendVerificationEmail`,
`sendPasswordResetEmail`, `sendTopupReceiptEmail`. All checks passed: 3 messages delivered,
SMTP AUTH performed, `From` header, verify/reset links carry their token, receipt carries the
order code, HTML content type, UTF-8 Vietnamese subjects encoded correctly. Not tested: delivery
through the production SMTP provider (Gmail) — check one real verification email after deploying.

`npm audit --omit=dev` after the zod 4 and Prisma 7 upgrades: **2 low** findings (quill, the
admin news editor), listed below.

## Re-running

```bash
npx vitest run tests/integration/admin-user-hierarchy.test.ts tests/unit/topup-order-paid.test.ts \
  tests/unit/image-route.test.ts tests/integration/sepay-webhook-status.test.ts tests/unit/cron-auth.test.ts
npm audit --omit=dev
```
