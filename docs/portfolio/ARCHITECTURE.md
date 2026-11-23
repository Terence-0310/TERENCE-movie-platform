# Architecture

TERENCE is a **modular monolith**: one Next.js 16 application (App Router) started by a custom
Node server (`server.ts`) that also hosts Socket.IO. Backend code is split by business module
under `src/be/modules/*`, each with a controller → service → repository layering. The README
(sections 2, 7, 9–13) has the full class diagrams and ERD; this page shows the flows that matter
most in an interview, each checked against the code.

## System

```mermaid
flowchart LR
  B[Browser<br/>React 19 client components] -->|HTTP| N[Next.js 16<br/>App Router + proxy.ts]
  B <-->|WebSocket| S[Socket.IO<br/>in server.ts]
  B <-->|WebRTC| LK[LiveKit<br/>voice/video]
  N --> M[src/be/modules/*<br/>controller → service → repository]
  S --> M
  M --> P[(PostgreSQL<br/>Prisma, 47 models)]
  M -.optional.-> R[(Redis<br/>room-code pool, caches)]
  M -.optional.-> E[(Elasticsearch<br/>search)]
  M --> X[External APIs<br/>TMDB · OPhim/KKPhim · SePay]
  N -->|/api/livekit/token| LK
```

- **One process, one deploy unit.** `server.ts` creates the HTTP server, mounts Next.js and
  attaches Socket.IO to the same port.
- **Optional infrastructure degrades, it does not crash.** Elasticsearch down → search falls back
  to a Prisma `LIKE` query (`movie-search-service.ts`, with a negative-TTL so ES is not retried on
  every request). Redis down → room codes are generated without the pool.
- **Single instance today.** There is no Socket.IO Redis adapter and the rate limiter is
  in-memory, so horizontal scaling needs both moved to Redis first (see *Limits*).

## Request authorization (admin API)

```mermaid
sequenceDiagram
  participant C as Client
  participant R as app/api/admin/... route
  participant G as requireAdmin(permission)
  participant A as access-control.ts
  participant DB as PostgreSQL
  C->>R: request + session cookie (NextAuth JWT)
  R->>G: requireAdmin('users.edit')
  G->>G: AuthService.getCurrentUser() → 401 if none
  G->>A: canAccessDashboard + hasPermission
  A->>DB: rolePermission (role) + userPermission (overrides)
  A-->>G: allowed? (SUPER_ADMIN short-circuits)
  G-->>R: user or 403
  R->>R: resource rule, e.g. canManageUser(actor, target.role)
```

Two layers: a **permission** (may this role call this endpoint?) and a **resource rule** (may this
actor act on *this* target?). The second layer is what stops an ADMIN from editing a peer ADMIN.

## TCoin top-up (bank transfer via SePay)

```mermaid
sequenceDiagram
  participant U as User
  participant API as /api/tcoin/topup/create-bank-order
  participant DB as PostgreSQL
  participant Bank as Bank / SePay
  participant WH as /api/payments/sepay/webhook
  U->>API: choose package
  API->>DB: TopupOrder PENDING, random code TCOINxxxxxxxx, expiresAt
  API-->>U: VietQR with code in transfer content
  U->>Bank: transfer
  Bank->>WH: POST (API key header)
  WH->>WH: verifySePayAuth (constant-time) → 401
  WH->>DB: BankWebhookLog (raw payload, secret redacted)
  WH->>DB: find order by code, check amount
  Note over WH,DB: markOrderPaid — ONE transaction
  WH->>DB: updateMany(status=PENDING → PAID)  count 0 ⇒ duplicate, stop
  WH->>DB: wallet.balance += coin+bonus, WalletTransaction
  WH-->>U: Socket.IO tcoin:paid + receipt email (best effort)
```

The same `markOrderPaid` is reached from four places — webhook, the legacy webhook path, the
SePay API poll / reconcile cron, and admin manual confirm — so idempotency lives there, not in
each caller: the conditional `PENDING → PAID` update lets exactly one of any concurrent calls
credit the wallet. Spending uses an atomic `decrement` that rolls back if the balance would go
negative.

## Watch Party realtime

```mermaid
sequenceDiagram
  participant H as Host browser
  participant G as Guest browser
  participant API as /api/watch-party/*
  participant S as Socket.IO (watch-party.socket.ts)
  participant DB as PostgreSQL
  participant LK as LiveKit
  H->>API: create room → WatchPartyRoom + HOST participant
  G->>API: join / request → participant (host approves if room is private)
  G->>S: wp:join {roomCode, participantId}
  S->>DB: verify participant: room ACTIVE, participant ACTIVE, bound to socket's user
  S-->>G: joined + current state; host asked for exact time
  H->>S: wp:play / wp:pause / wp:seek
  S->>S: accept only from the room's host
  S-->>G: wp:play {currentTime}
  G->>API: /api/livekit/token → JWT only for an admitted participant
  G<<->>LK: voice / video (WebRTC)
```

- **Socket.IO** carries *state* (play/pause/seek/time sync, chat, presence): small, ordered
  messages that must reach everyone in the room.
- **LiveKit** carries *media* (voice/video): WebRTC through an SFU. Mixing the two would mean
  either routing audio through Socket.IO (wrong tool) or syncing playback over WebRTC data
  channels without server-side authorization.
- Identity comes from the socket handshake, never from event payloads.

## Movie data pipeline

```mermaid
flowchart LR
  O[OPhim / KKPhim APIs] -->|sync:*:catalog / movie| SY[catalog-sync<br/>src/be/shared/catalog-sync]
  T[TMDB API] -->|enrich:tmdb| SY
  SY --> P[(PostgreSQL<br/>Movie, Episode, VideoSource)]
  P -->|search:reindex| E[(Elasticsearch)]
  A[Admin CMS<br/>/api/admin/sync/*] --> SY
```

TMDB-only titles are stored as **draft** until they have a playable source, so the public catalog
only lists titles that can actually be watched.

## Recommendations

`src/be/modules/recommendations/hybrid.ts` blends popularity, genre affinity and content
similarity using weighted implicit feedback (watch progress, likes, favourites; impressions carry
no preference). `evaluation.ts` compares the four configs (`popular`, `genre`, `content`,
`hybrid`) offline with Precision@10 / Recall@10 on a time-based split.

## Limits (honest)

| Limit | Consequence | Path forward |
|---|---|---|
| Socket.IO without a Redis adapter | Room events only reach sockets on the same process | `@socket.io/redis-adapter` + sticky sessions |
| In-memory rate limiter | Resets on restart, not shared | Redis counters |
| No graceful-shutdown handler in `server.ts` | In-flight requests/sockets are cut on redeploy | SIGTERM → stop accepting, drain, close Prisma |
| Free-tier hosting (Render free + Neon) | Cold starts, `connection_limit=5` | Paid instance or a VPS (see `deploy/oracle`) |
