# Báo cáo kiểm thử — bảo vệ bằng license (23/11/2026)

Môi trường: Windows 11, Node 24.20, PostgreSQL 18.6 local (cluster dùng một lần, chỉ
127.0.0.1), Chromium 1248. Nhánh `feat/license-protection`. Mọi con số dưới đây đều từ lần
chạy thật; không có số nào được suy đoán.

## Các cổng chất lượng

| Cổng | Trước (`main` @ 654c497) | Sau | Lệnh |
|---|---|---|---|
| Typecheck | 0 lỗi | **0 lỗi** | `npx tsc --noEmit` |
| Lint | 0 lỗi | **0 lỗi** | `npm run lint` |
| Unit + integration | 54 file / 525 test | **60 file / 591 test, tất cả pass** | `npm test` |
| Test DB (PostgreSQL thật) | 2 file / 11 test (CI) | **3 file / 18 test, tất cả pass** (PG 18.6 local) | `npm run test:db` |
| Migration | 3 đã áp | **4 đã áp, `migrate diff` = không khác biệt** | `prisma migrate deploy` + `migrate diff --exit-code` |
| Build production | pass | **pass** (với giá trị secret canary) | `npm run build` |
| Quét bundle client | — | **pass** — 81 file, 0 secret / khoá riêng / mã giao thức license; canary cài thử bị phát hiện đúng | `npm run license:check-bundle` |
| E2E trình duyệt | 4 test (CI) | **4/4 pass trên máy** với nhánh này, không có credential TMDB/LiveKit | `npm run test:e2e` |
| Demo license | — | **pass** (cả 6 cảnh chạy đúng kỳ vọng) | `npm run license:demo` |
| Dịch vụ đã bundle trên PostgreSQL thật | — | **pass** — xem "Smoke test" | bundle esbuild + CLI |
| Dashboard trong trình duyệt | — | **pass** — đăng ký MFA → mở khoá → tạo → duyệt → audit, không lỗi console, không tràn ngang ở 390 px | script Playwright |
| Kiểm tra đột biến các lớp bảo mật | — | **9/9 bị bắt** — tắt từng lớp thì ít nhất một test fail | xem bên dưới |

## Các trường hợp bắt buộc

| ID | Trường hợp | Kết quả | Bằng chứng |
|---|---|---|---|
| T01 | Clone không có license | PASS — gateway trả 401 khi không có token; endpoint token từ chối deployment lạ/chưa duyệt | `license-gateway.test.ts` (T04, T10, PENDING), cảnh 1–2 của demo |
| T02 | Demo không cần credential production | PASS — E2E 4/4 và app chạy không có key TMDB/LiveKit/SePay; `demo:setup` từ chối DB không phải local | lần chạy E2E, kiểm tra `demo:setup` |
| T03 | Đổi env sang production không tạo thêm quyền | PASS — production từ chối store memory, upstream mock, issuer http, tắt MFA; quyết định của gateway không phụ thuộc env bên gọi | `license-primitives.test.ts` |
| T04 | Xoá `verifyLicense()` ở bản local | PASS — token tự ký + DPoP hợp lệ → 401 `invalid_token` | `license-gateway.test.ts`, cảnh 5 của demo |
| T05 | JWT giả | PASS — 401 `invalid_token` | như trên |
| T06 | JWT hết hạn | PASS — 401 `token_expired` | như trên |
| T07 | Sai audience | PASS — 401 `invalid_token` | như trên |
| T08 | Phát lại / token bị đánh cắp | PASS — `dpop_replay`, `dpop_key_mismatch`, `dpop_required`, `dpop_mismatch` | như trên, cảnh 4 của demo |
| T09 | License bị thu hồi | PASS — bị từ chối trong TTL trạng thái; token mới bị từ chối | như trên, smoke test, cảnh 6 của demo |
| T10 | Deployment chưa đăng ký | PASS — 401 `unknown_deployment` | như trên |
| T11 | Có license nhưng thiếu quyền | PASS — gateway `insufficient_scope` (kể cả khi scope bị gỡ sau khi đã cấp token); cầu nối dashboard 403 khi không có `license.manage` | `license-gateway.test.ts`, `license-admin-api.test.ts` |
| T12 | Webhook giả | PASS (có sẵn) — 401 khi thiếu/sai khoá, đóng khi thiếu cấu hình ở production | `sepay-webhook.test.ts` (unit + integration) |
| T13 | Webhook gửi hai lần | PASS (có sẵn) — 5 lần gửi đồng thời × 10 vòng → đúng một lần cộng tiền trên PostgreSQL thật | `tests/db/payments.test.ts` |
| T14 | Tham gia Watch Party trái phép | PASS (có sẵn) — phòng khoá từ chối tham gia trực tiếp; yêu cầu đang chờ không cho vào; token LiveKit chỉ cho thành viên đã được nhận (trong code route). Mới: không với tới được namespace phòng của deployment khác | `watch-party-waitlist.test.ts` |
| T15 | Database production không truy cập được | PASS (cấu hình) — không publish cổng cho db/redis/es/license-db, mạng nội bộ cho DB license, có đối chứng dương cho bộ phân tích | `infra-policy.test.ts`. Chưa kiểm trên server thật (không có quyền truy cập). |
| T16 | Không có khoá riêng trong bundle client | PASS | quét bundle (ở trên) |
| T17 | Không có credential đang hiệu lực trong lịch sử git | **FAIL — cần chủ sở hữu xử lý**: TMDB key + read token trong lịch sử khớp với giá trị đang dùng; khoá cũ đã bị lộ và một bản dump DB cũng nằm trong lịch sử (repo đang private) | `docs/security/CURRENT_STATE_AUDIT.md` F1, `docs/SECURITY.md` mục Lịch sử git |
| T18 | Không hồi quy | PASS — toàn bộ 525 test có sẵn vẫn pass; E2E 4/4; dashboard hiển thị đúng | các lần chạy ở trên |
| T19 | Typecheck + build | PASS | các cổng ở trên |
| T20 | License server gặp sự cố | PASS — chỉ dùng trạng thái cache trong thời gian tối đa, sau đó 503; deployment chưa từng thấy bị từ chối ngay; không cấp token khi server sập | `license-gateway.test.ts` (T20), smoke test |

## Kiểm tra đột biến (test có bắt được lớp bảo vệ bị hỏng không?)

Mỗi lớp bảo vệ được tắt trong mã nguồn, chạy test license, rồi hoàn tác:

| Lớp bị tắt | Số test fail |
|---|---|
| Xác thực DPoP | 1 |
| Kiểm tra trạng thái deployment ở gateway | 2 |
| Kiểm tra trạng thái license ở gateway | 2 |
| Kiểm tra scope | 1 |
| Challenge dùng một lần | 1 |
| MFA admin ở license server (`amr: otp`) | 1 |
| Đóng khi sự cố (dùng trạng thái cũ mãi mãi) | 1 |
| Cache chống phát lại DPoP | 1 |
| Kiểm tra xác thực bổ sung ở dashboard | 1 |

Lần kiểm tra đột biến đã phát hiện hai test pass vì lý do sai (endpoint token từ chối trước khi
gateway được kiểm); chúng đã được sửa để giữ một token hợp lệ trước.

## Smoke test các thành phần triển khai được

Các bundle esbuild mà `Dockerfile.license` build ra được chạy bằng `node` với PostgreSQL
(migration được áp khi khởi động), cấu hình qua CLI đúng như `docs/DEPLOYMENT.md` mô tả: keygen →
yêu cầu kích hoạt (PENDING) → duyệt khi admin không có `otp` bị từ chối (403) → duyệt có MFA →
`whoami` và `rtc:token` OK → `rtc:data` bị từ chối (scope) → thu hồi → bị từ chối; các lần từ
chối của gateway được ghi vào audit log của license server dưới dạng sự kiện bảo mật; khi dừng
license server thì không lấy được token nào.

## Chưa kiểm chứng ở đây

| Hạng mục | Lý do | Được bù bởi |
|---|---|---|
| `docker build -f Dockerfile.license` và khởi động container | máy này không có Docker daemon | job CI mới `license-image` (build, khởi động cả hai dịch vụ, kiểm tra chạy non-root và không có `node_modules`) |
| LiveKit / TMDB thật qua gateway | cần credential thật của chủ sở hữu | upstream giả lập + unit test; `rtc:token` dùng cùng lời gọi `livekit-server-sdk` như chế độ trực tiếp |
| nginx / Cloudflare / TLS / Vultr | không có quyền truy cập server | file cấu hình + `infra-policy.test.ts` |
| Gateway chạy nhiều instance | cache chống phát lại và bộ đếm nằm trong bộ nhớ | đã ghi thành giới hạn |
| gitleaks | chưa cài, Docker tắt | bộ quét lịch sử riêng (mẫu + so sánh hash, không in giá trị); job gitleaks trong CI giữ nguyên |
