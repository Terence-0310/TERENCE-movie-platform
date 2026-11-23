# Triển khai — license server và gateway (Vultr / Ubuntu, Docker, Nginx, Cloudflare)

Bản thân app TERENCE vẫn triển khai như trước (`README_DEPLOY_ORACLE.md`,
`docs/DEPLOY_RENDER_FREE.md`, README Mục 17). Hướng dẫn này bổ sung cụm license do chủ
sở hữu vận hành. **Chưa có bước nào dưới đây được áp dụng lên server nào** — mọi bước đều
do chủ sở hữu thực hiện.

Tên miền mục tiêu (kiểm tra DNS và Cloudflare trước khi dùng):

| Host | Phục vụ |
|---|---|
| `terence.com.vn` | app TERENCE |
| `license.terence.com.vn` | license server (chỉ phần công khai) |
| `api.terence.com.vn` | gateway được bảo vệ |
| `rtc.terence.com.vn` | LiveKit (tự host) hoặc URL LiveKit Cloud |

## 1. Chuẩn bị server (Ubuntu 24.04)

```bash
sudo apt update && sudo apt -y upgrade
sudo apt -y install docker.io docker-compose-v2 nginx ufw
sudo ufw default deny incoming && sudo ufw allow OpenSSH && sudo ufw allow 443/tcp && sudo ufw allow 80/tcp
sudo ufw enable
```

Chỉ mở 22/80/443 (cộng các cổng RTC của LiveKit nếu tự host LiveKit trên cùng máy).
Không bao giờ mở cổng PostgreSQL.

## 2. Secret (trên server, không bao giờ đưa vào git)

```bash
cd /opt/terence && mkdir -p deploy/license/secrets && chmod 700 deploy/license/secrets
npm run license -- signing-key  --kid k$(date +%Y%m) --out deploy/license/secrets/signing-keys.json
npm run license -- service-key  --id gateway       --roles status:read,events:write --out deploy/license/secrets/gateway-service-key.json
npm run license -- service-key  --id terence-admin --roles admin                    --out .license/terence-admin.json
# Ghép trusted-services.json từ hai mục công khai được in ra:
#   [ {"id":"gateway",...}, {"id":"terence-admin",...} ]  → deploy/license/secrets/trusted-services.json
cp deploy/license/env.license.example deploy/license/.env.license && chmod 600 deploy/license/.env.license
# điền LICENSE_ISSUER, GATEWAY_PUBLIC_URL, LICENSE_DB_PASSWORD (openssl rand -hex 32),
# LIVEKIT_* và TMDB_* (đây là nơi DUY NHẤT chứa các secret nhà cung cấp này)
```

(Chạy CLI cần Node 24 và `npm ci`; hoặc tạo khoá trên một máy trạm tin cậy rồi chép file
bằng `scp`.)

## 3. Khởi động cụm dịch vụ

```bash
docker compose -f deploy/license/docker-compose.license.yml --env-file deploy/license/.env.license build
docker compose -f deploy/license/docker-compose.license.yml --env-file deploy/license/.env.license up -d
docker compose -f deploy/license/docker-compose.license.yml ps          # tất cả healthy
curl -fsS http://127.0.0.1:4100/health && curl -fsS http://127.0.0.1:4200/health
```

License server tự áp migration SQL khi khởi động (có advisory lock, chỉ chạy tiến). Đặt
`LICENSE_AUTO_MIGRATE=false` nếu muốn chạy migration thành một bước riêng.

## 4. Nginx + TLS + Cloudflare

1. Cloudflare → SSL/TLS → **Full (strict)**; tạo Origin Certificate cho `license.` và `api.`;
   cài thành `/etc/ssl/cloudflare/origin.{pem,key}` (quyền 600).
2. DNS: bản ghi A/AAAA có proxy (đám mây cam) cho `license` và `api`.
3. `sudo cp deploy/license/nginx-license.conf /etc/nginx/sites-available/terence-license`,
   thay `example.com`, bật site, `sudo nginx -t && sudo systemctl reload nginx`.
4. Chỉ cho phép dải IP của Cloudflare tới origin (danh sách `real_ip_from` + tường lửa) để
   rate limit thấy đúng IP client và không ai vòng qua được Cloudflare.
5. Tuỳ chọn: luật WAF Cloudflare giới hạn tần suất `POST /v1/activations`.

## 5. Kết nối app TERENCE của chủ sở hữu

Trên server app (`.env.production` / env của Render):

```dotenv
TERENCE_LICENSE_ADMIN_URL=http://127.0.0.1:4100       # hoặc URL mạng riêng; KHÔNG dùng vhost công khai (nó trả 404 cho /admin)
TERENCE_LICENSE_ADMIN_KEY=<nội dung .license/terence-admin.json>
MFA_ENCRYPTION_KEY=<openssl rand -hex 32>
```

Áp migration của app (`npm run db:deploy`, sau khi sao lưu — nó chỉ thêm bảng
`AdminMfaFactor`). Sau đó đăng nhập SUPER_ADMIN → `/dashboard/licenses` → đăng ký TOTP.

Để chạy chính app của chủ sở hữu **ở chế độ gateway** (khuyến nghị: khi đó app không giữ
secret LiveKit/TMDB nào), hãy kích hoạt nó như mọi deployment khác (`docs/ACTIVATION_FLOW.md`),
duyệt, đặt 4 biến `TERENCE_*`, và xoá `LIVEKIT_API_SECRET`, `TMDB_API_KEY`,
`TMDB_READ_ACCESS_TOKEN` khỏi env của app.

## 6. CI/CD

CI (`.github/workflows/ci.yml`) build và khởi động image license, chạy test license, chạy demo
và quét canary trong bundle client. CI **không có secret production nào**. Việc deploy vẫn là
bước thủ công, có review trên server (`git pull` một bản release đã gắn tag → `docker compose build`
→ `up -d`), nên CI bị chiếm quyền cũng không chạm được tới production.

## 7. Vận hành

| Việc | Lệnh |
|---|---|
| Log | `docker compose -f deploy/license/docker-compose.license.yml logs -f license-server gateway` (JSON) |
| Health | `/health` (sống), `/health/ready` (DB license) — nối vào công cụ giám sát uptime |
| Sao lưu | chạy `deploy/license/backup-license-db.sh` hằng ngày (cron), chép ra ngoài máy |
| Xoay khoá ký | `docs/LICENSE_SYSTEM.md` mục Xoay khoá |
| Nâng cấp | build tag mới → `LICENSE_IMAGE_TAG=<tag> … up -d` (cuốn chiếu: gateway chịu được license server khởi động lại trong thời gian cache tối đa) |
| Rollback | `docs/ROLLBACK.md` |

## Checklist trước khi chạy thật

- [ ] `NODE_ENV=production` (image đã đặt sẵn) — thiết lập không an toàn bị từ chối lúc khởi động
- [ ] `LICENSE_ISSUER` và `GATEWAY_PUBLIC_URL` là URL https công khai
- [ ] file secret quyền 600, chủ sở hữu root; `.env.license` quyền 600
- [ ] `docker compose … config` không có `ports` trên `license-db`
- [ ] vhost công khai: `curl https://license.<domain>/admin/v1/overview` → 404
- [ ] đã cài job sao lưu và thử khôi phục một lần
- [ ] đã dọn lịch sử và rotate credential trước khi công khai repository (`SECURITY.md` mục Lịch sử git)
