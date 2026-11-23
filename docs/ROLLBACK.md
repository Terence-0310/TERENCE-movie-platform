# Rollback

Quy trình deploy/rollback của app nằm ở `docs/DEPLOY_ROLLBACK.md` và
`deploy/oracle/rollback.sh`. Trang này chỉ bàn phần do công việc license bổ sung.

## Tính năng license là tuỳ chọn

| Thành phần | Tắt bằng cách | Ảnh hưởng |
|---|---|---|
| Chế độ gateway của một app | bỏ 4 biến `TERENCE_*` của deployment và đặt lại `LIVEKIT_API_KEY/SECRET`, `TMDB_*` | app quay về chế độ trực tiếp (giống hệt đường code trước khi có license) |
| Dashboard license | bỏ `TERENCE_LICENSE_ADMIN_KEY` | trang báo "chưa cấu hình"; không có gì khác thay đổi |
| Cụm license | `docker compose -f deploy/license/docker-compose.license.yml down` | các deployment ở chế độ gateway mất năng lực LiveKit/TMDB; app chế độ trực tiếp không ảnh hưởng |

## Migration database app `20261123090000_admin_mfa_factor`

Chỉ thêm: một bảng mới, không sửa bảng nào có sẵn. Để huỷ:

```sql
-- sau khi sao lưu; chỉ mất các factor MFA đã đăng ký
DROP TABLE "AdminMfaFactor";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261123090000_admin_mfa_factor';
```

rồi deploy bản app trước đó. Các bản app cũ bỏ qua bảng này, nên rollback code mà không xoá
bảng cũng an toàn.

## Database license

Migration chỉ chạy tiến và chỉ thêm. Rollback = khôi phục bản sao lưu trước khi nâng cấp:

```bash
docker compose -f deploy/license/docker-compose.license.yml stop license-server gateway
docker compose -f deploy/license/docker-compose.license.yml exec -T license-db \
  pg_restore -U license -d terence_license --clean --if-exists < backups/license/<file>.dump
LICENSE_IMAGE_TAG=<bản trước> docker compose -f deploy/license/docker-compose.license.yml up -d
```

Khôi phục bản sao lưu cũ có thể làm sống lại các license đã bị thu hồi sau thời điểm sao lưu —
hãy áp lại các lần thu hồi đó (theo bản xuất audit) trước khi mở lại gateway.

## Rollback image

Image được gắn tag theo từng bản release (`LICENSE_IMAGE_TAG`); `up -d` với tag trước đó. Khoá ký
là cấu hình, không nằm trong image, nên token vẫn xác thực được qua các lần rollback image.

## Khẩn cấp: cắt mọi quyền truy cập có license ngay

```bash
docker compose -f deploy/license/docker-compose.license.yml stop gateway
```

Mọi năng lực được bảo vệ dừng ngay (mặc định từ chối); license server, dashboard và mọi app chế
độ trực tiếp vẫn chạy.
