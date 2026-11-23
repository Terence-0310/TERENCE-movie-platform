# Tham chiếu API — license server, gateway, cầu nối dashboard

Mọi body là JSON (`Content-Type: application/json`, ≤ 32 KB). Lỗi có dạng
`{ "error": "<mã_cố_định>", "message": "…", "requestId": "…" }`. API của ứng dụng
TERENCE (`/api/v1/*`, `/api/admin/*`) được mô tả trong `README.md` Mục 8.

## License server

### Công khai (dành cho deployment)

| Method & path | Xác thực | Body → Response |
|---|---|---|
| `GET /health` | — | `{status:"ok"}` |
| `GET /health/ready` | — | `{status:"ready"}` hoặc 503 (ping DB) |
| `GET /.well-known/jwks.json` | — | `{keys:[{kty:"OKP",crv:"Ed25519",x,kid,alg:"EdDSA",use:"sig"}]}` (cache 5 phút) |
| `GET /.well-known/terence-license` | — | `{issuer, jwks_uri, activation_endpoint, challenge_endpoint, token_endpoint, token_type:"DPoP", scopes_supported}` |
| `POST /v1/activations` | chữ ký (khoá nhúng) | `{request: JWS}` → **202** `{licenseId, deploymentId, status:"PENDING", jkt}`; 409 `key_already_registered` / `replay`. 10 / giờ / IP |
| `POST /v1/activations/status` | chữ ký (khoá đã đăng ký) | `{assertion: JWS typ terence-status-request+jwt}` → `{deploymentId, deploymentStatus, licenseId, licenseStatus, scopes, expiresAt}` |
| `POST /v1/token/challenge` | — | `{deploymentId}` → `{nonce, expiresIn:60}`. 60 / phút / IP |
| `POST /v1/token` | chữ ký (khoá đã đăng ký) | `{assertion: JWS typ terence-token-request+jwt, kid=deploymentId, claims {iss:deploymentId, aud:issuer, nonce, scope?}}` → `{access_token, token_type:"DPoP", expires_in, scope}`; 401 `unknown_deployment`/`invalid_signature`/`invalid_nonce`, 403 `deployment_not_active`/`license_not_active`/`invalid_scope` |

Claim của JWS kích hoạt (`typ: terence-activation+jwt`, header `jwk` = khoá công khai):
`aud` (issuer), `iat`, `jti`, `name`, `contactEmail`, `environment`
(`production|staging|development|demo`), `domain?`, `requestedScopes[]`.

### Nội bộ (dịch vụ tin cậy) — `Authorization: TerenceService <assertion>`

Assertion: JWS `typ: terence-service+jwt`, `kid` = id dịch vụ, claim `iss` = id dịch vụ,
`aud` = issuer, `iat`, `exp` (≤ 120 giây), `jti` (dùng một lần), `htm`, `htp` (path + query),
`bh` (base64url SHA-256 của body thô), `act?` (người thực hiện là admin `{id,email,role,amr}`).

| Method & path | Role | Response |
|---|---|---|
| `GET /internal/v1/licenses/:lid/deployments/:did/status` | `status:read` | `{licenseId, deploymentId, licenseStatus, deploymentStatus, scopes, quota:{requestsPerMinute,requestsPerDay}, expiresAt, checkedAt}` |
| `POST /internal/v1/security-events` | `events:write` | `{events:[{code,status,path,ip,licenseId?,deploymentId?}] (≤50)}` → 202 |

### Quản trị — role `admin`, bắt buộc có người thực hiện, `amr` phải chứa `otp`

| Method & path | Body | Ghi chú |
|---|---|---|
| `GET /admin/v1/overview` | — | số lượng theo trạng thái, deployment, sự kiện bảo mật 24 giờ, danh mục scope |
| `GET /admin/v1/licenses?status&q&limit&offset` | — | tìm theo id / tên / email chủ sở hữu |
| `POST /admin/v1/licenses` | `{name, ownerEmail, scopes?, notes?, quotaPerMinute?, quotaPerDay?}` | → 201, PENDING |
| `GET /admin/v1/licenses/:id` | — | `{license, deployments (chỉ fingerprint), audit (50 mục gần nhất)}` |
| `PATCH /admin/v1/licenses/:id` | `{scopes?, notes?, expiresAt?, quotaPerMinute?, quotaPerDay?}` | không áp dụng cho REVOKED |
| `POST /admin/v1/licenses/:id/approve` | `{expiresAt?, scopes?, quotaPerMinute?, quotaPerDay?}` | PENDING → ACTIVE, kích hoạt các deployment đang chờ |
| `POST …/reject` · `…/suspend` · `…/revoke` | `{reason}` (3–500 ký tự) | reject/revoke cũng thu hồi các deployment |
| `POST …/reactivate` | — | SUSPENDED → ACTIVE (không áp dụng nếu đã hết hạn) |
| `POST …/renew` | `{expiresAt}` (trong tương lai, ≤ 3 năm) | ACTIVE/EXPIRED → ACTIVE; SUSPENDED vẫn bị tạm dừng |
| `GET /admin/v1/deployments?licenseId&status&q` | — | |
| `POST /admin/v1/deployments/:id/revoke` | `{reason}` | |
| `GET /admin/v1/audit?licenseId&deploymentId&result` | — | mới nhất trước |

Chuyển trạng thái không hợp lệ → 409 `invalid_transition`.

## Gateway

Mọi lời gọi được bảo vệ: `Authorization: DPoP <access_token>` và `DPoP: <proof>`
(claim của proof: `htm`, `htu` = URL công khai của gateway + path, `ath`, `iat`, `jti`;
header `jwk` = khoá công khai của deployment). Response 401 kèm `WWW-Authenticate: DPoP error="…"`.

| Method & path | Scope | Body → Response |
|---|---|---|
| `GET /health` | — | `{status:"ok"}` |
| `GET /v1/whoami` | bất kỳ | `{deploymentId, licenseId, scopes}` |
| `POST /v1/rtc/token` | `rtc:token` | `{room, identity, name, ttlSeconds? (60–14400), canPublish?}` → `{token, room:"d<16hex>__<room>", expiresIn}` |
| `POST /v1/rtc/data` | `rtc:data` | `{room, payload (≤16 KB), destinationIdentities?, topic?}` → `{delivered, room}` |
| `GET /v1/catalog/tmdb/<path>?<query>` | `catalog:read` | JSON của TMDB; path trong danh sách cho phép `movie|tv|person|search|trending|discover|genre|collection|configuration|find`, `api_key` bị loại bỏ |

Từ chối: 401 `invalid_token`, `token_expired`, `dpop_required`, `invalid_dpop_proof`,
`dpop_key_mismatch`, `dpop_mismatch`, `dpop_replay`; 403 `unknown_deployment`,
`deployment_not_active`, `license_not_active`, `insufficient_scope`; 429 `rate_limited`,
`quota_exceeded`; 503 `license_status_unavailable`, `upstream_not_configured`.

## Cầu nối dashboard (app TERENCE)

Cookie phiên + `license.manage` + kiểm tra origin chống CSRF (`proxy.ts`).

| Method & path | Ghi chú |
|---|---|
| `GET /api/admin/licenses/mfa` | `{enrolled, pendingEnrollment, stepUp}` |
| `POST /api/admin/licenses/mfa` `{action:"enroll"}` | `{secret, otpauthUri}` một lần duy nhất; 409 nếu đã đăng ký |
| `POST /api/admin/licenses/mfa` `{action:"verify", code}` | đặt cookie xác thực bổ sung; 401 `invalid_code`, 429 sau 5 lần thử / 5 phút |
| `DELETE /api/admin/licenses/mfa` | xoá xác thực bổ sung |
| `GET/POST/PATCH /api/admin/licenses/<admin path>` | chuyển tiếp các thao tác quản trị trong danh sách cho phép ở trên (cần xác thực bổ sung), ví dụ `licenses/lic_…/approve` |
