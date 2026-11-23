# Audit hiện trạng — 23/11/2026

Mốc ban đầu cho công việc bảo vệ bằng license, lấy trên `feat/license-protection` tách từ
`main` @ `654c497` (các thay đổi chưa commit của `chore/cleanup-dead-code` trong thư mục chính
được giữ nguyên; công việc làm trong một git worktree riêng).

## Những gì đang có (đã kiểm trong code, không giả định)

| Mảng | Cài đặt | Bằng chứng |
|---|---|---|
| Frontend | Next.js 16.4.6 App Router, React 19, Tailwind 4, component shadcn/Radix | `package.json`, `app/`, `src/fe/components/ui` |
| Backend | 148 route handler trong `app/api/**`, service trong `src/be/modules/*`, server tuỳ biến `server.ts` (Next + Socket.IO) | `find app/api -name route.ts` |
| Xác thực | NextAuth 4 (credentials + Google tuỳ chọn), chiến lược JWT, cookie `terence_session` riêng, xác minh email, đặt lại mật khẩu | `lib/auth.ts`, `src/be/modules/auth` |
| RBAC | Role SUPER_ADMIN > ADMIN > STAFF > EDITOR > USER, ma trận quyền + ghi đè theo user, kiểm tra thứ bậc `canManageUser` | `src/lib/permissions/*`, `src/constants/*` |
| Khu quản trị | `/dashboard` (20 trang), 65 route admin API đều sau `requireAdmin(<permission>)`; `proxy.ts` kiểm cookie phiên + origin chống CSRF | `docs/portfolio/SECURITY_AUDIT.md` |
| Thanh toán | Webhook SePay (so sánh khoá thời gian hằng, đóng khi thiếu cấu hình ở prod), `PENDING→PAID` idempotent bằng cập nhật có điều kiện, cộng tiền trong cùng transaction, mã giao dịch ngân hàng duy nhất | `src/be/modules/payments`, `tests/db/payments.test.ts` |
| TCoin | Ví + giao dịch dạng chỉ-thêm có `balanceBefore/After`, trừ tiền nguyên tử, bảng giá phía server | `src/be/modules/tcoin` |
| Watch Party | Socket.IO xác thực handshake, thành viên kiểm trong DB, chỉ host điều khiển phát; token LiveKit chỉ cho thành viên đã được nhận | `src/be/modules/watch-party`, `app/api/livekit/token` |
| Streaming | Player HLS.js, `/api/hls-proxy` có danh sách host cho phép và kiểm từng bước redirect; nguồn bên thứ ba (OPhim/KKPhim) | `app/api/hls-proxy` |
| Dữ liệu | PostgreSQL qua Prisma 7 + `@prisma/adapter-pg`, 3 migration (47 model Prisma), Redis (cache/rate limit/mã phòng), Elasticsearch (tìm kiếm, có fallback PG) | `src/dta/prisma` |
| Hạ tầng | `docker-compose.prod.yml` (Oracle A1: Caddy, app, PG 16, Redis, ES, LiveKit — kho dữ liệu trên mạng riêng), blueprint Render, hướng dẫn PM2 + nginx | `deploy/oracle`, `render.yaml`, `deploy/nginx` |
| CI | gitleaks, tsc, lint, Vitest, build, kiểm drift migration trên PG 16, test DB, Playwright E2E | `.github/workflows/ci.yml` |

Cổng chất lượng ban đầu trên nhánh chưa sửa: `tsc` 0 lỗi · `eslint` 0 lỗi · Vitest
**54 file / 525 test** pass · `next build` pass.

## Những gì còn thiếu so với mục tiêu

- Không có cách **cấp, gia hạn hay thu hồi** quyền dùng dịch vụ do chủ sở hữu vận hành cho bên khác.
- Secret nhà cung cấp (LiveKit API secret, TMDB key) phải nằm trong **mọi** deployment muốn dùng
  tính năng — giao một deployment cho ai là giao luôn secret.
- Không có danh tính deployment, không có audit ai đã dùng năng lực của chủ sở hữu.
- Không có MFA ở bất kỳ đâu trong khu quản trị.
- Không có cơ chế đảm bảo secret phía server không lọt vào bundle client.
- Không có bản demo độc lập, không cần credential, cho mô hình bảo mật.

## Phát hiện

| # | Mức độ | Phát hiện | Trạng thái |
|---|---|---|---|
| F1 | **Nghiêm trọng (đối với việc công khai)** | Lịch sử git (với tới được từ `origin/*`, repo hiện **private**) chứa TMDB API key + read token **vẫn là giá trị đang dùng** trong file env local (so sánh hash, không in giá trị), các khoá cũ đã bị lộ (Google OAuth secret, LiveKit, Gemini/GNews/SePay/CRON — đã được báo trong audit trước ở `chore/deep-cleanup-security`), và một bản dump database (email, 7 hash bcrypt). | **Còn mở — chủ sở hữu xử lý** (rotate + công khai lịch sử sạch). Xem `docs/SECURITY.md` mục Lịch sử git. |
| F2 | Thấp | `.env.example` có `LIVEKIT_URL=LIVEKIT_URL=wss://<project thật>` — sai cú pháp và lộ host của project. | Đã sửa (`b6ccf8f`). |
| F3 | Cao (công cụ dev) | `effect` ReDoS (GHSA-7589-6fvf-x4pw) qua `@prisma/config` — chỉ bị chạm tới khi Prisma CLI đọc cấu hình của chính chúng ta; cách sửa npm đề xuất là hạ xuống Prisma 6. | Còn mở, chấp nhận rủi ro — kiểm lại ở bản Prisma kế tiếp. |
| F4 | Thấp | Cảnh báo XSS của quill 2.0.3 (chưa có bản vá; HTML của editor không bao giờ được render thành HTML). | Đã chấp nhận từ trước (`docs/portfolio/SECURITY_AUDIT.md`). |
| F5 | Thông tin | Rate limit nằm trong bộ nhớ theo từng tiến trình (app, license server, gateway). | Đã ghi thành giới hạn; dùng Redis/Cloudflare khi chạy nhiều instance. |

## Thành phần bị thay đổi (rủi ro hồi quy)

| Thành phần | Thay đổi | Rủi ro / cách giảm |
|---|---|---|
| `lib/livekit.ts` | Nhánh gateway khi không có key LiveKit local và đã cấu hình chế độ gateway | Chế độ trực tiếp không đổi (cùng đường code khi có key); E2E Watch Party pass |
| `src/be/modules/tmdb/legacy/client.ts` | Nhánh gateway chỉ khi không có credential TMDB và đã cấu hình chế độ gateway | Cùng kiểu lỗi (`TmdbApiError`) nên mọi fallback hiện có vẫn chạy |
| `src/constants/permissions.ts` | Thêm `license.manage` | Mặc định chỉ SUPER_ADMIN; ghi đè tuân theo quy tắc sẵn có "không cấp được quyền mình không có" |
| Prisma schema | Thêm bảng `AdminMfaFactor` (migration chỉ thêm) | Không chạm bảng có sẵn; rollback = xoá bảng |
| `app/dashboard/layout.tsx` | Một mục sidebar, ẩn khi không có quyền | — |

## Không truy cập được trong quá trình làm (do đó chưa kiểm chứng)

Server production (Vultr/Oracle/Render), DNS và Cloudflare, database production, LiveKit Cloud,
SePay, Google Cloud, cài đặt tài khoản TMDB, cài đặt repository GitHub. Không có gì được deploy,
rotate, push hay thay đổi ngoài repository này.
