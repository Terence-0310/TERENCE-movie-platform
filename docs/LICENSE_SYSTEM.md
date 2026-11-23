# Hệ thống license

## Bảo vệ cái gì — và không bảo vệ cái gì

Mã nguồn TERENCE được công khai để bất kỳ ai cũng đọc được. Ai cũng có thể clone,
chạy, sửa và trỏ nó tới database, project LiveKit hay TMDB key **của chính họ**;
không có cơ chế phần mềm nào ngăn được điều đó, và hệ thống này cũng không cố làm vậy.

Thứ hệ thống license kiểm soát là quyền truy cập **các dịch vụ do chủ sở hữu vận hành
và trả phí**: project LiveKit của chủ sở hữu (gọi video/thoại trong Watch Party) và
credential TMDB của chủ sở hữu (metadata phim). Các secret đó chỉ nằm ở **gateway được
bảo vệ**. Deployment chỉ nhận *năng lực* từ gateway — "token cho phòng X", "metadata
phim 550" — không bao giờ nhận secret, và chỉ khi có license đã được chủ sở hữu duyệt
và đang ở trạng thái ACTIVE.

Kho dữ liệu production (PostgreSQL, Redis, Elasticsearch) không đi qua gateway: chúng
được bảo vệ bằng cách hoàn toàn không truy cập được từ ngoài (mạng Docker riêng, không
publish cổng, credential riêng). Xem `SECURITY.md`.

## Thành phần

```
                 ┌──────────────────────────── chủ sở hữu kiểm soát ─────────────────────────┐
                 │                                                                          │
 Deployment      │   License server (services/license-server)      Gateway (services/gateway)
 TERENCE         │   • yêu cầu kích hoạt, duyệt, gia hạn            • xác thực token + DPoP
 (bản clone bất  │   • challenge → access token EdDSA ngắn hạn      • trạng thái trực tiếp, scope, quota
 kỳ) chỉ giữ:    │   • JWKS, audit log, PostgreSQL riêng            • giữ secret LiveKit/TMDB
 • deployment id │                │  ▲ trạng thái (lời gọi dịch vụ có ký)  │
 • khoá riêng ───┼─ kích hoạt ───▶│  └───────────────────────────────────┤
                 │─ challenge/token ▶│                                     │
                 │───── lời gọi gắn DPoP ───────────────────────────────▶│──▶ LiveKit / TMDB
                 │                                                          │
                 │   Dashboard (/dashboard/licenses) ── lời gọi admin có ký ──▶ license server
                 └──────────────────────────────────────────────────────────────────────────┘
```

| Thành phần | Mã nguồn | Giữ |
|---|---|---|
| License server | `services/license-server/src` | khoá ký (riêng), database license |
| Gateway | `services/gateway/src` | khoá dịch vụ của nó, secret LiveKit/TMDB |
| Giao thức dùng chung | `services/shared` (khoá, JWS, DPoP, client) | — |
| Tích hợp vào app | `src/be/modules/licensing`, `lib/livekit.ts`, `tmdb/legacy/client.ts` | khoá riêng của deployment |
| Dashboard | `app/dashboard/licenses`, `app/api/admin/licenses` | khoá dịch vụ admin, secret MFA (đã mã hoá) |

## Danh tính và khoá (đều là Ed25519)

| Khoá | Nửa riêng nằm ở | Nửa công khai đăng ký tại | Dùng cho |
|---|---|---|---|
| Khoá deployment | env của deployment `TERENCE_DEPLOYMENT_KEY` | DB license (`deployments.public_jwk`, thumbprint duy nhất) | kích hoạt, xin token, DPoP proof |
| Khoá ký license | file secret của license server | JWKS `/.well-known/jwks.json` | ký access token |
| Khoá dịch vụ gateway | file secret của gateway | `LICENSE_TRUSTED_SERVICES` (role `status:read`, `events:write`) | tra trạng thái, gửi sự kiện bảo mật |
| Khoá dịch vụ admin | env app của chủ sở hữu `TERENCE_LICENSE_ADMIN_KEY` | `LICENSE_TRUSTED_SERVICES` (role `admin`) | dashboard → admin API |

Domain, IP và dấu vân tay phần cứng chỉ được ghi lại để người vận hành tham khảo;
**không có gì được cấp quyền dựa trên chúng**. Bằng chứng danh tính duy nhất là chữ ký
bằng khoá đã đăng ký.

## Vòng đời license

```
            duyệt                   tạm dừng
 PENDING ───────────▶ ACTIVE ◀────────────────▶ SUSPENDED
    │                 │   ▲     kích hoạt lại        │
    │ từ chối         │   │ gia hạn                  │
    │                 ▼   │                          │
    │              EXPIRED (đến expiresAt)           │
    ▼                 │                              │
 REVOKED ◀────────────┴────────── thu hồi ───────────┘   trạng thái cuối
```

Mọi chuyển trạng thái là một `UPDATE … WHERE status = ANY(allowed)` có điều kiện, nên
các thao tác admin đồng thời không thể tạo ra trạng thái sai (đã kiểm thử trên PostgreSQL
thật: tranh chấp duyệt/từ chối, `tests/db/license-store.test.ts`). Deployment chuyển
`PENDING → ACTIVE` khi được duyệt và có thể bị `REVOKED` riêng lẻ (ví dụ lộ khoá) mà
không ảnh hưởng các deployment khác của cùng chủ.

Mỗi license có: scope (`rtc:token`, `rtc:data`, `catalog:read`), quota mỗi phút (theo
deployment) và mỗi ngày (theo license), ngày hết hạn (≤ 3 năm), ghi chú.

## Token

Access token (JWT, `typ: at+jwt`, EdDSA, `kid` của khoá ký hiện tại):

| Claim | Ý nghĩa |
|---|---|
| `iss` | URL issuer của license server |
| `aud` | `terence-gateway` |
| `sub`, `did` | id deployment |
| `lid` | id license |
| `scope` | scope được cấp ∩ scope yêu cầu |
| `iat`, `nbf`, `exp` | thời hạn ≤ 300 giây (cấu hình 30–900 giây, không vượt ngày hết hạn license) |
| `jti` | id duy nhất (được ghi audit) |
| `cnf.jkt` | thumbprint RFC 7638 của khoá deployment — token vô dụng nếu không có khoá đó |

Gia hạn = lặp lại challenge-response; client tự làm 60 giây trước khi hết hạn. Không có
refresh token để bị đánh cắp.

Mỗi lời gọi gateway mang một **DPoP proof** (RFC 9449): JWT mới, ký bằng khoá deployment,
chứa `htm`, `htu`, `ath` (hash của access token), `iat` và `jti` duy nhất. Gateway từ chối
proof có khoá không khớp `cnf.jkt`, sai method/URL/hash token, cũ hơn 60 giây, hoặc có
`jti` đã dùng.

## Quyết định của gateway (mặc định từ chối)

Theo thứ tự — sai ở bước nào dừng ở bước đó (`services/gateway/src/authorize.ts`):

1. `Authorization: DPoP <token>` (bearer thường → 401 `dpop_required`)
2. chữ ký token (JWKS của license server, chỉ EdDSA), `iss`, `aud`, `typ`, `exp`, `nbf`, tuổi tối đa
3. gắn với deployment: `sub == did`, có `cnf.jkt`
4. DPoP proof (gắn khoá, htm/htu/ath, độ mới, chống phát lại)
5. **trạng thái trực tiếp** từ license server: license ACTIVE, deployment ACTIVE, chưa hết hạn
6. scope có trong token **và** license vẫn đang cấp scope đó
7. rate limit theo deployment, quota theo ngày theo license

Xác thực và phân quyền người dùng vẫn nằm ở deployment: route handler của TERENCE vẫn
kiểm tra session và việc người gọi là thành viên đã được nhận vào Watch Party trước khi
xin token từ gateway. Gateway bổ sung một quy tắc **sở hữu tài nguyên** riêng: tên phòng
được gắn tiền tố namespace sinh ra từ id deployment, nên một deployment có license không
bao giờ lấy được token cho phòng, hay gửi tin vào phòng, của deployment khác.

### Thu hồi và sự cố

| Tình huống | Hành vi |
|---|---|
| License bị thu hồi/tạm dừng/hết hạn, deployment bị thu hồi | Token mới bị từ chối ngay; token đang có bị gateway từ chối trong khoảng TTL cache trạng thái (mặc định **30 giây**) |
| Không liên lạc được license server | Không cấp được token mới. Gateway dùng trạng thái ACTIVE đã cache tối đa `GATEWAY_STATUS_MAX_STALE_SEC` (mặc định **120 giây**), sau đó trả **503** — không bao giờ chuyển sang "cho phép". Deployment chưa từng thấy bị từ chối ngay. |
| Không lấy được JWKS | Khoá đã cache vẫn xác thực được; `kid` lạ không tải được → từ chối token |
| Gateway sập | Tính năng được bảo vệ (gọi video, catalog qua gateway) không dùng được; mọi phần khác của TERENCE vẫn chạy |

## Xoay khoá

- **Khoá ký**: `npm run license -- signing-key --prepend <file hiện tại>` tạo khoá mới đứng
  đầu danh sách; deploy; khoá cũ vẫn ở trong JWKS nên token còn hạn vẫn xác thực được; sau
  hơn 15 phút (thời hạn token tối đa) thì bỏ khoá cũ.
- **Khoá deployment** (nghi bị lộ): thu hồi deployment trên dashboard, tạo khoá mới, gửi yêu
  cầu kích hoạt mới, duyệt.
- **Khoá dịch vụ**: tạo khoá, thêm mục công khai mới vào `LICENSE_TRUSTED_SERVICES`, chuyển
  dịch vụ sang khoá mới, xoá mục cũ.

## Quyền quản trị

`/dashboard/licenses` cần quyền `license.manage` (mặc định chỉ SUPER_ADMIN) **và** xác thực
bổ sung TOTP (RFC 6238) cho mỗi phiên: secret được mã hoá AES-256-GCM bằng `MFA_ENCRYPTION_KEY`,
mỗi mã chỉ dùng một lần, tối đa 5 lần thử / 5 phút, cookie xác thực bổ sung có hạn 10 phút và
gắn với người dùng cùng cookie phiên. Server của dashboard ký mọi lời gọi admin (method, path,
hash body, người thực hiện, `amr`) và license server từ chối lời gọi admin không có `otp`
trong `amr` — nên dù dashboard có lỗi cũng không bỏ qua được MFA. Hệ thống license không có
tài khoản hay mật khẩu admin mặc định; reset khi mất thiết bị là CLI phía server
(`npm run license:mfa-reset -- --email … --confirm`).

## Tham chiếu cấu hình

License server: `LICENSE_ISSUER`, `LICENSE_PORT`, `LICENSE_STORE` (`postgres`|`memory`*),
`LICENSE_DATABASE_URL`, `LICENSE_SIGNING_KEYS[_FILE]`, `LICENSE_TRUSTED_SERVICES[_FILE]`,
`LICENSE_ACCESS_TOKEN_TTL`, `LICENSE_DEFAULT_DAYS`, `LICENSE_REQUIRE_ADMIN_MFA`*, `TRUST_PROXY`.

Gateway: `GATEWAY_PUBLIC_URL(S)`, `LICENSE_ISSUER`, `LICENSE_INTERNAL_URL`, `LICENSE_JWKS_URL`,
`GATEWAY_SERVICE_ID`, `GATEWAY_SERVICE_KEY[_FILE]`, `GATEWAY_STATUS_CACHE_TTL_SEC`,
`GATEWAY_STATUS_MAX_STALE_SEC`, `GATEWAY_UPSTREAM_MODE` (`live`|`mock`*), `LIVEKIT_API_KEY`,
`LIVEKIT_API_SECRET`, `LIVEKIT_HTTP_URL`, `TMDB_API_KEY`, `TMDB_READ_ACCESS_TOKEN`.

App TERENCE: `TERENCE_LICENSE_SERVER_URL`, `TERENCE_GATEWAY_URL`, `TERENCE_DEPLOYMENT_ID`,
`TERENCE_DEPLOYMENT_KEY`; dashboard: `TERENCE_LICENSE_ADMIN_URL`, `TERENCE_LICENSE_ADMIN_KEY`,
`MFA_ENCRYPTION_KEY`.

\* bị từ chối khi `NODE_ENV=production` (store memory, upstream mock, tắt MFA, issuer http).
