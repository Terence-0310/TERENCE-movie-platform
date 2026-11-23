# Demo trên máy (không cần credential production)

Hai bản demo độc lập. Không cái nào kết nối tới bất cứ thứ gì chủ sở hữu vận hành.

## A. Hệ thống license trong một lệnh (≈ 5 giây, không cần database, không cần Docker)

```bash
npm ci --legacy-peer-deps
npm run license:demo
```

Khởi động một license server thật (lưu trong bộ nhớ) và một gateway thật (upstream giả lập)
trên các cổng local ngẫu nhiên với khoá dùng một lần, rồi chạy lần lượt: bản clone mới bị từ
chối → gửi yêu cầu kích hoạt (PENDING, vẫn bị từ chối) → chủ sở hữu đã qua MFA duyệt → các lời
gọi gắn DPoP thành công (token Watch Party trong phòng có namespace, dữ liệu catalog) → token bị
đánh cắp bị từ chối → token giả bị từ chối → thu hồi → bị từ chối.

## B. Toàn bộ app TERENCE

Yêu cầu: Node 24, PostgreSQL ≥ 16 chạy local (Docker: `docker compose up -d db`).

```bash
cp .env.demo.example .env            # rồi đặt NEXTAUTH_SECRET=$(openssl rand -hex 32)
docker compose up -d db              # PostgreSQL ở localhost:5433 (hoặc dùng PG local của bạn)
npm run demo:setup                   # từ chối mọi DATABASE_URL không phải local; migrate + seed
npm run dev:socket                   # http://localhost:3000 (Next.js + Socket.IO)
```

| Thử | Cách làm |
|---|---|
| Duyệt / tìm kiếm / chi tiết / player | catalog đã seed; luồng phim rơi về `DEMO_HLS_URL` (luồng thử nghiệm có giấy phép mở) |
| Đăng nhập | `user@terence.vn` / `User@12345` (USER) — mật khẩu seed mặc định chỉ có ngoài production |
| Dashboard quản trị | `admin@terence.vn` / `Admin@12345` (SUPER_ADMIN, chỉ local) → `/dashboard` |
| Nạp TCoin (giả lập) | `/tcoin` → tạo đơn nạp qua ngân hàng → `npm run demo:pay -- <MÃ_ĐƠN>` gửi đúng webhook SePay sẽ gửi; gửi lại lần nữa không cộng tiền hai lần |
| Watch Party | tạo phòng, mở link mời ở một profile trình duyệt khác; đồng bộ + chat chạy qua Socket.IO không cần LiveKit (gọi video cần URL LiveKit) |
| Email | `docker compose up -d mailpit` → http://localhost:8025 |
| Dashboard license | cần một license server: chạy `npm run license:server` với `LICENSE_STORE=memory`, `LICENSE_ISSUER=http://127.0.0.1:4100`, `LICENSE_TRUSTED_SERVICES=[<mục terence-admin>]`, và đặt `TERENCE_LICENSE_ADMIN_URL` / `TERENCE_LICENSE_ADMIN_KEY` trong `.env` (khoá lấy từ `npm run license -- service-key --id terence-admin --roles admin`) |

### Kiểm thử

```bash
npm test                     # unit + integration (không cần DB)
TEST_DATABASE_URL=postgresql://…@localhost:5432/<db> npm run test:db    # PG local đã migrate
E2E_DATABASE_URL=postgresql://…@localhost:5432/<db> npm run test:e2e   # sau khi npm run build
```

## Demo không phải là gì

Chế độ demo chỉ để tiện đánh giá, **không** phải cơ chế bảo mật. Sửa demo hay env của nó không
thay đổi gì đối với dịch vụ của chủ sở hữu: những dịch vụ đó được bảo vệ bởi license server và
gateway, mà bản local không có khoá để dùng.
