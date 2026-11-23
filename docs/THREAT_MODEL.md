# Mô hình mối đe doạ — hệ thống license và mã nguồn công khai

Tài sản cần bảo vệ: project LiveKit và hạn mức TMDB của chủ sở hữu (chi phí + uy tín),
database license (ai được dùng gì), dữ liệu người dùng trong database production, tính
toàn vẹn của thanh toán (số dư TCoin).

## Các tác nhân

| Tác nhân | Có trong tay | Muốn |
|---|---|---|
| Nhà tuyển dụng / người đánh giá | repo công khai | đọc và chạy mã nguồn trên máy |
| Người clone | repo công khai, hạ tầng riêng | dùng miễn phí dịch vụ của chủ sở hữu |
| Đối tác có license | khoá deployment đã được duyệt | vượt scope / quota được cấp, hoặc giữ quyền sau khi bị thu hồi |
| Kẻ tấn công mạng | lưu lượng quan sát hoặc phát lại được | dùng lại token bắt được |
| Deployment bị chiếm quyền | máy chủ của một deployment | lan sang deployment khác hoặc sang quyền quản trị license |
| Phiên admin độc hại / bị chiếm | một phiên dashboard | duyệt deployment giả mạo |

## Mối đe doạ và biện pháp (theo kiểu STRIDE)

| # | Mối đe doạ | Biện pháp | Kiểm thử |
|---|---|---|---|
| T-1 | Người clone gọi gateway không có credential hoặc tự tạo credential | Token phải xác thực được bằng JWKS của license server; mặc định từ chối | T04, T05, T10 |
| T-2 | Người clone xoá các hàm kiểm tra kiểu `verifyLicense()` ở bản local | Không có tác dụng: mọi quyết định do gateway đưa ra, không phải app | T04 |
| T-3 | Người clone đặt `NODE_ENV=production` hoặc sửa cờ env | Cờ chỉ làm yếu *server của chính họ*; production từ chối thiết lập không an toàn; gateway không tin bất cứ thứ gì từ env của bên gọi | T03 |
| T-4 | Dùng lại access token bị đánh cắp | DPoP: token gắn `cnf.jkt`; proof cần khoá riêng; proof dùng một lần, 60 giây, gắn method+URL+hash token | T08 |
| T-5 | Phát lại yêu cầu xin token | Challenge dùng một lần, 60 giây, được tiêu thụ nguyên tử bằng SQL | test nonce, test tranh chấp DB |
| T-6 | Token giả / bị sửa, sai audience, hết hạn | Chỉ EdDSA, kiểm `typ`, `iss`, `aud`, `exp`, tuổi tối đa | T05–T07 |
| T-7 | Đối tác vẫn truy cập sau khi bị thu hồi | Trạng thái kiểm lại ≤ 30 giây; token ≤ 300 giây; token mới bị từ chối ngay | T09 |
| T-8 | Đối tác vượt scope hoặc quota | Scope phải có trong token VÀ license hiện tại; rate/quota theo deployment/license | T11, test quota |
| T-9 | Đối tác vào phòng của deployment khác | Namespace phòng sinh từ id deployment; tên phòng được kiểm | test namespace |
| T-10 | Lợi dụng sự cố license server để vượt kiểm tra | Đóng sau thời gian cache giới hạn; không bao giờ "cho phép" | T20 |
| T-11 | Chiếm phiên admin để duyệt deployment giả | TOTP gắn với phiên, mã dùng một lần, giới hạn số lần thử; license server yêu cầu `amr: otp`; audit đầy đủ | test admin API |
| T-12 | Truy cập admin API trực tiếp từ Internet | nginx trả 404 cho `/admin` và `/internal`; service assertion có ký, dùng một lần, gắn body | test hạ tầng + assertion |
| T-13 | Sửa audit log | Trigger chỉ cho phép thêm (chặn UPDATE/DELETE/TRUNCATE) | test DB |
| T-14 | Lộ secret qua bundle client / image / git | Quét canary trong CI, dockerignore dạng allow-list, gitignore | T16, test hạ tầng |
| T-15 | Webhook SePay giả / phát lại | Khoá so sánh thời gian hằng, đóng khi thiếu cấu hình, cập nhật có điều kiện idempotent, mã giao dịch ngân hàng duy nhất | T12, T13 |
| T-16 | Database production truy cập được từ Internet | Không publish cổng, mạng nội bộ | T15 |
| T-17 | Spam yêu cầu kích hoạt | 10 / giờ / IP ở server, giới hạn nginx, Cloudflare; yêu cầu vô hại cho tới khi được duyệt | — (vận hành) |
| T-18 | Lộ khoá của một deployment | Thu hồi riêng deployment đó; deployment khác không bị ảnh hưởng | test thu hồi một deployment |
| T-19 | Lộ khoá ký | Xoay khoá có giai đoạn chồng lấn; `kid` trong JWKS; thời hạn token ngắn giới hạn rủi ro ≤ 15 phút sau khi gỡ khoá | — (quy trình) |

## Ngoài phạm vi (có chủ đích)

- Ngăn ai đó chạy mã nguồn công khai với dịch vụ **của chính họ**.
- Bảo vệ luồng phim của bên thứ ba (nguồn tổng hợp OPhim/KKPhim) — chủ sở hữu không kiểm soát chúng.
- Cấp license theo phần cứng/IP — không dùng làm yếu tố bảo mật.
- DDoS — giao cho Cloudflare và nhà cung cấp hạ tầng.
