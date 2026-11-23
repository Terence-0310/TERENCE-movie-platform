# Luồng kích hoạt

Từng bước cho người muốn một deployment TERENCE được dùng dịch vụ được bảo vệ của chủ sở
hữu. Nên chạy thử toàn bộ luồng không cần credential trước: `npm run license:demo`.

## 1. Người vận hành deployment — tạo danh tính

```bash
npm run license -- keygen
# → .license/deployment-key.json   (khoá riêng, quyền 600, đã git-ignore)
#   in ra JWK công khai và thumbprint của nó
```

Khoá riêng không bao giờ rời máy này. Hãy sao lưu trong kho secret của bạn; mất khoá
nghĩa là phải kích hoạt lại.

## 2. Người vận hành deployment — gửi yêu cầu kích hoạt

```bash
npm run license -- request \
  --server https://license.example.com \
  --name "Acme staging" --email ops@acme.example \
  --env staging --domain staging.acme.example \
  --scopes "rtc:token rtc:data catalog:read"
# → trạng thái PENDING, deploymentId dep_…, licenseId lic_…  (lưu vào .license/deployment.json)
```

Yêu cầu là một JWS được ký bằng khoá mới, với khoá đó nhúng trong header, nên license
server đăng ký đúng khoá vừa chứng minh quyền sở hữu. Mỗi khoá chỉ đăng ký được một lần
(thumbprint duy nhất).

## 3. Chủ sở hữu — duyệt

`/dashboard/licenses` (SUPER_ADMIN + TOTP) → *Chờ duyệt* → mở yêu cầu → chọn scope và ngày
hết hạn → **Phê duyệt**. Hoặc từ chối kèm lý do. Mọi thao tác đều được ghi audit kèm id admin.

## 4. Người vận hành deployment — cấu hình app

```bash
npm run license -- status            # deploymentStatus / licenseStatus phải là ACTIVE
```

```dotenv
TERENCE_LICENSE_SERVER_URL=https://license.example.com
TERENCE_GATEWAY_URL=https://api.example.com
TERENCE_DEPLOYMENT_ID=dep_…
# base64url của .license/deployment-key.json, ví dụ:
#   node -e "console.log(Buffer.from(require('fs').readFileSync('.license/deployment-key.json')).toString('base64url'))"
TERENCE_DEPLOYMENT_KEY=…
NEXT_PUBLIC_LIVEKIT_URL=wss://rtc.example.com   # URL LiveKit của chủ sở hữu (công khai)
# không cần LIVEKIT_API_KEY / LIVEKIT_API_SECRET / TMDB_API_KEY
```

## 5. Khi chạy (tự động)

```
app ──POST /v1/token/challenge {deploymentId}──────────────▶ license server
app ◀───────────────────────── { nonce, expiresIn: 60 } ──────
app ──POST /v1/token { JWS(kid=dep, {iss:dep, aud:issuer, nonce}) } ▶  kiểm chữ ký bằng khoá ĐÃ ĐĂNG KÝ,
                                                                      tiêu thụ nonce (dùng một lần),
                                                                      license + deployment ACTIVE?
app ◀──────── { access_token (≤300 giây, cnf.jkt), token_type: DPoP, scope } ──

app ──POST /v1/rtc/token  Authorization: DPoP <at>  DPoP: <proof> ─▶ gateway
                                    gateway: token ✓ DPoP ✓ trạng thái ✓ scope ✓ quota ✓
app ◀──────────────────────────── { token, room: d<ns>__ROOM } ─────
```

`lib/livekit.ts` và `tmdbFetch` thực hiện việc này qua `DeploymentClient`
(`services/shared/deployment-client.ts`), tự gia hạn token 60 giây trước khi hết hạn.

## 6. Gia hạn, tạm dừng, thu hồi

| Thao tác của chủ sở hữu | Ảnh hưởng tới deployment |
|---|---|
| Gia hạn (ngày hết hạn mới) | Không thấy gì khác — token vẫn được cấp |
| Sửa scope / quota | Áp dụng ngay cho token mới và cho token đang có trong khoảng TTL trạng thái của gateway (30 giây) |
| Tạm dừng | Xin token → 403 `license_not_active`; gateway từ chối trong 30 giây; Kích hoạt lại thì khôi phục |
| Thu hồi license / deployment | Như trên, vĩnh viễn |
| Quá ngày hết hạn | License thành EXPIRED (khi được truy cập và bởi lượt quét mỗi 60 giây); gia hạn để khôi phục |

## Các lỗi có thể gặp

| Mã | Ý nghĩa |
|---|---|
| `deployment_not_active` / `license_not_active` | đang chờ duyệt, bị tạm dừng, thu hồi hoặc hết hạn |
| `unknown_deployment` | sai `TERENCE_DEPLOYMENT_ID` hoặc deployment chưa từng được đăng ký |
| `invalid_signature` | `TERENCE_DEPLOYMENT_KEY` không phải khoá đã đăng ký |
| `invalid_nonce` | challenge đã hết hạn (60 giây) hoặc đã dùng |
| `insufficient_scope` | license không cấp năng lực này |
| `rate_limited` / `quota_exceeded` | vượt quota mỗi phút / mỗi ngày của license |
| `license_status_unavailable` (503) | gateway tạm thời không xác nhận được license — thử lại sau |
