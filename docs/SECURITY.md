# Mô hình bảo mật

Tóm tắt: **mã nguồn công khai, tài nguyên production thì không.** Bảo mật dựa trên các
secret và ranh giới mạng do chủ sở hữu kiểm soát, không bao giờ dựa vào việc giấu mã
nguồn. Báo cáo lỗ hổng: xem `/SECURITY.md`.

## Các lớp bảo vệ

| Lớp | Biện pháp | Vị trí |
|---|---|---|
| Người dùng | Session NextAuth, bcrypt, xác minh email, token đặt lại mật khẩu | `src/be/modules/auth` |
| Quản trị viên | RBAC (5 role, ma trận quyền, ghi đè theo user không vượt quá quyền người cấp), kiểm tra thứ bậc, kiểm tra origin chống CSRF trên `/api/admin/*` | `src/lib/permissions`, `proxy.ts` |
| Quản trị license | `license.manage` + TOTP gắn với phiên; license server kiểm lại `amr: otp` | `src/be/modules/licensing/mfa` |
| Dịch vụ trả phí của chủ sở hữu | Gateway có license: token EdDSA gắn khoá deployment (DPoP), trạng thái trực tiếp, scope, quota, đóng khi có sự cố | `services/` — xem `LICENSE_SYSTEM.md` |
| Thanh toán | Khoá webhook SePay (so sánh thời gian hằng, đóng khi thiếu cấu hình ở production), số tiền lấy từ đơn đã lưu, `PENDING→PAID` idempotent trong một transaction, mã giao dịch ngân hàng duy nhất | `src/be/modules/payments` |
| Realtime | Xác thực handshake Socket.IO, thành viên được kiểm trong DB, chỉ host điều khiển phát; token LiveKit chỉ cho thành viên đã được nhận, phòng có namespace khi dùng gateway | `src/be/modules/watch-party` |
| Mạng | PostgreSQL/Redis/Elasticsearch/DB license nằm trên mạng Docker riêng, không publish cổng; app và dịch vụ license sau reverse proxy | `docker-compose.prod.yml`, `deploy/license` |
| Chuỗi cung ứng | `npm ci` theo lockfile, Dependabot, rà `npm audit`, image CI được ghim phiên bản | `.github/` |
| Secret | `.env*` và thư mục khoá bị git-ignore và loại khỏi mọi Docker context; CI build với secret "canary" và fail nếu có giá trị lọt vào bundle client; gitleaks trong CI | `scripts/check-client-bundle.mjs` |

## Database production

- Không bao giờ publish: không có `ports:` trên `db`, `redis`, `elasticsearch` hay `license-db` (được kiểm bởi `tests/unit/infra-policy.test.ts`).
- Database license là một PostgreSQL **riêng** trên mạng `internal: true`; chỉ license server truy cập được.
- Quyền tối thiểu (khuyến nghị, chủ sở hữu thực hiện): chạy migration bằng role chủ, chạy license server bằng role chỉ có `SELECT, INSERT, UPDATE` trên các bảng và không có `DELETE` trên `audit_log`; audit log còn được trigger chặn `UPDATE/DELETE/TRUNCATE`.
- Sao lưu: `deploy/oracle/backup-postgres.sh` (app), `deploy/license/backup-license-db.sh` (license). Diễn tập khôi phục: `docs/ROLLBACK.md`.

## Quy tắc xử lý secret

1. Secret nằm trong file env trên server (quyền 600) hoặc Docker secret — không bao giờ trong git, image, log hay bundle client.
2. Giá trị `NEXT_PUBLIC_*` theo định nghĩa là công khai; không bao giờ đặt secret vào đó.
3. Log: license server và gateway không bao giờ log body hay header của request (logger pino của chúng còn che `authorization`/`dpop` nếu sau này có dòng log chứa chúng); audit license không lưu token hay khoá (bộ lọc bỏ các khoá trông giống credential; đã kiểm thử).
4. Dashboard không bao giờ hiển thị khoá riêng hay token đầy đủ — chỉ fingerprint khoá và id token.

## Lịch sử git {#history}

`origin` hiện đang **private**. Lịch sử của nó chứa những thứ không được phép trở thành
công khai (chi tiết, không kèm giá trị, ở `docs/security/CURRENT_STATE_AUDIT.md` mục F1):

- TMDB API key và read-access token — **vẫn là giá trị đang dùng** trong file env của chủ sở hữu.
- Các credential cũ đã được báo là bị lộ (Google OAuth client secret, project LiveKit cũ, giá trị Gemini/GNews/SePay/CRON).
- Một bản dump database tháng 4/2026 (8 địa chỉ email, 7 hash bcrypt, dữ liệu catalog).

**Trước khi công khai bất kỳ repository nào** (chủ sở hữu thực hiện, theo thứ tự):

1. Rotate: TMDB (themoviedb.org → Settings → API → tạo lại key và read token), sau đó xác nhận trong Google Cloud, LiveKit, Google AI Studio, GNews, SePay rằng các giá trị cũ trong báo cáo trước đã bị thu hồi; cập nhật `.env` / Render / env của server.
2. Buộc đổi mật khẩu cho các tài khoản có hash nằm trong bản dump (hoặc vô hiệu hoá các hash đó).
3. Công khai với **lịch sử sạch**: tạo repository public từ một commit orphan mới của cây mã hiện tại (đơn giản nhất, giữ repo private làm kho lưu trữ đầy đủ), *hoặc* viết lại lịch sử bằng `git filter-repo` trên một bản mirror rồi force-push — việc này viết lại lịch sử đã push và cần quyết định có chủ đích.
4. Chạy gitleaks trên toàn bộ lịch sử của repository mới (`gitleaks git . --log-opts=--all`) và trên cây mã trước lần push đầu tiên.

Rotate mới là cách khắc phục; dọn lịch sử chỉ ngăn việc lan rộng thêm.
