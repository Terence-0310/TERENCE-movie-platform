# Interview Preparation — TERENCE

Answers are based on the code as of 2026-11-17. **Now** = what the system does today.
**Next** = what I would do, not yet built. Never present a "Next" as done.

## The 10 hard ones

**1. Why a modular monolith instead of microservices?**
Now: one Next.js app + custom server; modules in `src/be/modules/*` (auth, tcoin, watch-party,
search, …) talk through services, not HTTP. For one developer and one deploy target this gives
one build, one transaction boundary (the TCoin credit and the order update commit together) and
no network hops between modules. Microservices would add service discovery, distributed
transactions and per-service deploys without any scaling need behind them. The module boundaries
mean a module (e.g. search or payments) could be extracted later if it ever needed independent
scaling.

**2. Why does Watch Party need Socket.IO?**
Playback sync is server-pushed, low-latency, ordered events to everyone in a room: host presses
play → every guest seeks to the same `currentTime`. HTTP polling would add latency and load.
Socket.IO gives rooms, reconnection and fallback transports. The server, not the client, decides
who may send control events (`watch-party.socket.ts`: only the host's play/pause/seek are relayed).

**3. LiveKit vs Socket.IO?**
Socket.IO = small state messages through my server. LiveKit = audio/video over WebRTC through an
SFU, which forwards media without my Node process touching it. My server only mints the LiveKit
JWT (`/api/livekit/token`), and only for an admitted participant, with identity taken from the
DB row.

**4. Two requests add TCoin at the same time — what can go wrong?**
Lost update: both read balance 100, both write 150 → one credit vanishes. Avoided with an atomic
`increment` in SQL (`balance = balance + x`). The second risk is **double credit** — the same
order credited twice. I found that `markOrderPaid` relied on a non-locking read; it now does a
conditional `updateMany(where status = PENDING)`, which takes the row lock and re-checks the
condition, so only one caller transitions the order and credits, in the same transaction.

**5. How do you stop a webhook crediting twice?**
SePay retries on 5xx, and the same order can also be confirmed by the API poll, the reconcile
cron or an admin. Idempotency lives in one place (`markOrderPaid`): already `PAID` → no-op;
lost the race → no-op; `matchedBankTxnId` is `@unique`; every raw payload is logged in
`BankWebhookLog` before processing. The webhook returns 200 for duplicates so SePay stops
retrying. Next: a partial unique index on `wallet_transactions(reference_id) WHERE type='TOPUP'`
as a database-level guarantee.

**6. What happens when Redis goes down?**
Now: Redis is optional. The watch-party room-code pool falls back to generating codes directly;
rate limiting is in-memory anyway. Search depends on Elasticsearch, not Redis, and falls back to
Prisma when ES is down. Next: if Redis became the Socket.IO adapter, losing it would break
cross-instance rooms, so it would need a health check and alerting.

**7. A Watch Party guest loses network and reconnects — then what?**
Socket.IO reconnects automatically; the client re-emits `wp:join`, the server re-verifies the
participant in the DB and sends the current state; the host is asked for its exact time
(`wp:request-time`) and the guest seeks to it. If the host disconnects, host status moves to
another connected participant.

**8. Why Elasticsearch and not only PostgreSQL?**
Vietnamese titles with and without diacritics, typo tolerance, relevance ranking across title,
original title, cast and subtitles, and fast suggest. PostgreSQL `LIKE` does none of that well.
The trade-off is one more service; it is optional — on failure the search service answers from
Prisma and labels the source `prisma_fallback`. Next: PostgreSQL full-text + `pg_trgm` would be a
reasonable single-database alternative at this scale.

**9. How do you make sure a normal user can't call admin APIs?**
Every route under `app/api/admin/` calls `requireAdmin(permission)`: session → dashboard access →
specific permission, resolved server-side from role + DB overrides, never from the request. On
top of the permission, resource rules check the target: an actor can only manage users strictly
below them (`canManageUser`) — I added that after finding an ADMIN could reset a peer ADMIN's
password. Tests: `security-rbac.test.ts`, `admin-user-hierarchy.test.ts`.

**10. 10,000 concurrent users — where are the bottlenecks?**
Honestly, today's deployment (Render free + Neon, `connection_limit=5`, one process) would not
take it. In order: (1) DB connections — pooled through PgBouncer but only 5 per instance;
(2) one Node process does SSR, API and Socket.IO; (3) Socket.IO and rate limits are per-process;
(4) `/api/hls-proxy` relays video bytes through Node. Next: a CDN for images/segments, stop
proxying HLS where the source allows CORS, several instances behind a load balancer with sticky
sessions + Socket.IO Redis adapter, read replicas for catalog reads, caching home/catalog pages.

## Frontend

11. **Server vs Client Components here?** Catalog, movie detail and home are rendered on the
    server (data fetched in the component, no client bundle for it); the player, Watch Party,
    search box and dashboard charts are client components because they need state, effects and
    browser APIs (hls.js, WebRTC).
12. **State management?** No global store. Server data via SWR (cache + revalidate), local UI
    state in components, realtime state pushed over Socket.IO into hooks (`useWatchParty`).
13. **How does HLS playback work?** `hls.js` plays `.m3u8`; when a source blocks CORS the
    playlist and segments go through `/api/hls-proxy`, which allow-lists hosts and re-checks
    every redirect. Progress is saved to `watch-history` for resume.
14. **Image performance?** `/api/img` resizes allow-listed catalog images to fixed widths as WebP
    with immutable caching (home page dropped from 8.9 MB to 2.6 MB of images — measured in the
    `perf(images)` commit).
15. **Caching?** SWR on the client; an in-memory LRU for resized images; route-level caching for
    public data.

## Backend

16. **Layering?** Route file → controller (parse/validate/guard) → service (business rules) →
    repository (Prisma). A small DI container (`src/be/shared/di`) resolves services, which makes
    them mockable in tests.
17. **Validation?** zod schemas at the controller (`parseAndValidate`), returning 400 with field
    errors.
18. **Error handling?** `withErrorHandler` / helpers (`ok`, `badRequest`, `forbidden`, …) in
    `api-handler.ts` give one response shape; pino logs with module child loggers; secrets
    (webhook auth header) are never logged.
19. **Authentication?** NextAuth v4, JWT session strategy, email/password (Credentials) + Google, bcrypt
    hashes, email verification and reset tokens. Account status (banned/suspended) is re-checked
    and cached, and invalidated when an admin changes it.
20. **RBAC model?** Five roles (SUPER_ADMIN, ADMIN, STAFF, EDITOR, USER), a role → permission
    matrix with per-user allow/deny overrides and scope (`all` / `own`).

## Database

21. **Why Prisma?** Typed queries generated from the schema, migrations, and a migration-drift
    check in CI. Since Prisma 7 there is no native query engine: the client talks to PostgreSQL
    through `@prisma/adapter-pg` (a `pg` pool sized from `connection_limit`), and CLI settings
    live in `prisma.config.ts`. Trade-off: no `SELECT … FOR UPDATE` without raw SQL, so concurrency is handled
    with atomic updates and conditional `updateMany`.
22. **Key constraints?** `TopupOrder.code` and `matchedBankTxnId` unique; wallet per user;
    indexes on foreign keys used in lists (e.g. `TopupOrder.userId`).
23. **Transactions?** Interactive `$transaction` for order + wallet credit. Lesson learned: never
    open a nested `$transaction` inside one — it commits separately and needs a second connection.
24. **Pagination?** Offset pagination with a 100-row cap (`parsePagination`). Next: cursor
    pagination for long feeds (shorts, comments).
25. **N+1?** `dataloader` batches lookups (`src/be/shared/db/loaders.ts`); list endpoints use `include`/`select`
    rather than per-row queries.

## Realtime

26. **How are sockets authenticated?** The handshake reads the NextAuth session
    (`socket-auth.ts`); handlers use that identity and ignore user ids in payloads.
27. **Rooms?** `movie:<id>` for live viewer counts, `admin` for dashboard events, watch-party
    room codes — a socket must be verified before it joins.

## DevOps

28. **Docker?** `docker-compose.yml` for app + Postgres + Redis + Elasticsearch + Mailpit;
    `Dockerfile.prod` / `Dockerfile.render` for deployment; `/api/health` and `/api/health/live`.
29. **CI?** GitHub Actions: gitleaks, `prisma validate`, `tsc`, lint, tests, build, and a job that
    applies all migrations to Postgres 16 and fails on schema drift. Dependabot for updates.
30. **Environment safety?** `lib/env.ts` refuses to boot in production without required secrets
    (auth URLs, `CRON_SECRET`, payment keys); webhooks fail closed in production.
31. **Production troubleshooting?** Structured pino logs per module, `BankWebhookLog` for every
    payment callback, `/api/payments/sepay/webhook` GET status for staff, health endpoints.

## Security

32. **IDOR?** User-owned resources are queried by `(id, session userId)`, e.g. deleting watch
    history. Admin targets also pass the hierarchy rule.
33. **SSRF?** Image and HLS proxies allow-list hosts and validate every redirect hop.
34. **Secrets?** Only `.env.example` files are tracked; gitleaks runs in pre-commit and CI; an
    earlier audit found old leaks in history; the fix for those is rotating the keys, not
    rewriting history.
35. **Rate limiting?** In-memory sliding window on register, forgot/reset password, search,
    interactions and shorts. Honest limits: per process, and the NextAuth sign-in itself is not
    behind this limiter yet (Next: add it to the credentials `authorize` path).

## System design follow-ups to expect

- "Draw the payment flow" → `ARCHITECTURE.md` TCoin sequence.
- "What would you change first?" → nodemailer major upgrade, Postgres-backed concurrency test,
  Socket.IO Redis adapter, graceful shutdown.
- "What was hardest?" → keeping Watch Party consistent: host authority, late joiners, reconnects,
  plus authorizing LiveKit tokens against the same participant model.
