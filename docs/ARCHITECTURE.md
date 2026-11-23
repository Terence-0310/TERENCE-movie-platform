# Kiến trúc

Kiến trúc chi tiết của ứng dụng (phân tầng, module, mô hình dữ liệu, realtime, pipeline) nằm ở
`docs/portfolio/ARCHITECTURE.md` và README Mục 2. Trang này là bản đồ tổng, bao gồm hệ thống
license được bổ sung vào tháng 11/2026.

```
 Trình duyệt ──HTTPS──▶ Cloudflare ──▶ reverse proxy (Caddy / nginx)
                                        │
             ┌──────────────────────────┴───────────────────────────┐
             ▼                                                      ▼
   App TERENCE (server.ts)                                 Cụm license (chủ sở hữu vận hành)
   Next.js 16 App Router + Socket.IO                       ┌────────────────────────┐
   ├─ app/            trang, route handler (148 + 2)       │ license server :4100   │
   ├─ src/be/modules  auth, movies, payments, tcoin,       │  kích hoạt, token,     │
   │                  watch-party, licensing, …            │  JWKS, admin API,      │
   ├─ src/fe          component, feature                   │  audit ── DB license   │
   └─ lib/            env, livekit, mail, player           │ gateway :4200          │
             │                                             │  DPoP + trạng thái     │
             │ mạng riêng                                  │  + scope ── LiveKit,   │
   PostgreSQL · Redis · Elasticsearch                      │  TMDB                  │
             │                                             └────────────────────────┘
             │                                                      ▲
             └──── chế độ gateway (tuỳ chọn): lời gọi ký bằng DPoP ─┘
```

## Các đường đi request quan trọng về bảo mật

| Đường đi | Lớp kiểm tra |
|---|---|
| Trang công khai & `/api/v1/*` | session khi cần, rate limit theo route, kiểm tra zod |
| `/dashboard`, `/api/admin/*` | `proxy.ts` (cookie phiên + origin chống CSRF) → `requireAdmin(permission)` → service |
| `/api/admin/licenses/*` | như trên + `license.manage` + xác thực bổ sung TOTP → lời gọi có ký → license server kiểm lại MFA |
| Webhook SePay | API key (so sánh thời gian hằng) → tra đơn → `PENDING→PAID` có điều kiện + cộng tiền trong một transaction |
| Watch Party | xác thực handshake Socket.IO → thành viên được kiểm trong DB → chỉ host điều khiển; token LiveKit chỉ cho thành viên đã được nhận (ký tại chỗ hoặc qua gateway) |
| Năng lực có license | khoá deployment → challenge → token (≤ 5 phút, gắn khoá) → pipeline của gateway (`LICENSE_SYSTEM.md`) |

## Bố cục mã nguồn của hệ thống license

```
services/
  shared/          keys.ts (JWK Ed25519), jws.ts (request có ký, DPoP, service assertion),
                   protocol.ts, deployment-client.ts, http.ts (router nhỏ), replay-cache.ts, rate-limiter.ts
  license-server/  src/{service.ts (máy trạng thái), app.ts (route), pg-store.ts, memory-store.ts,
                   signing-keys.ts, config.ts, migrate.ts, server.ts}, migrations/001_init.sql
  gateway/         src/{authorize.ts (pipeline), status-client.ts, upstreams.ts, events.ts, app.ts, config.ts, server.ts}
src/be/modules/licensing/   deployment.ts (chế độ gateway), admin-client.ts, admin-guard.ts, mfa/
app/dashboard/licenses/     giao diện dashboard
app/api/admin/licenses/     MFA + cầu nối có danh sách cho phép
```

Các lựa chọn thiết kế đáng trình bày khi phỏng vấn:

- **Dịch vụ riêng, database riêng.** Bên cấp license không được chung miền lỗi hay miền bị xâm
  nhập với app mà nó cấp license.
- **`node:http` + router ~240 dòng thay cho framework.** Bề mặt tấn công nhỏ, dòng nào cũng
  review được; các dịch vụ chỉ có khoảng 20 route.
- **`jose` thay vì tự viết JWT.** Đã có sẵn trong cây phụ thuộc; đã được kiểm định.
- **Ed25519 ở mọi nơi.** Khoá nhỏ, nhanh, không có tham số dễ chọn sai; thumbprint JWK cho danh
  tính ổn định.
- **DPoP thay cho mTLS.** Hoạt động qua Cloudflare và reverse proxy thông thường, đối tác không
  phải quản lý chứng chỉ.
- **Cập nhật SQL có điều kiện cho chuyển trạng thái** thay vì đọc-sửa-ghi: không có race mà không
  cần khoá tường minh.
- **Interface store với hai cách cài đặt** (Postgres, bộ nhớ): cùng logic service được kiểm thử
  nhanh trong bộ nhớ và kiểm thử thật trên PostgreSQL.
