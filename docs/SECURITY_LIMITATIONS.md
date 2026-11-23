# Giới hạn bảo vệ đối với mã nguồn công khai

Nói thẳng, để không ai nhầm hệ thống license với thứ nó không phải.

1. **Mã nguồn công khai có thể bị sao chép và chạy.** Bất kỳ ai cũng có thể clone repository,
   xoá mọi đoạn kiểm tra license, và chạy TERENCE với database, project LiveKit và TMDB key
   của chính họ. Hệ thống license không thể và không ngăn điều đó.
2. **Thứ *được* bảo vệ là hạ tầng của chủ sở hữu.** Secret của chủ sở hữu chỉ nằm ở gateway
   và license server; bản sao mã nguồn không chứa cái nào. Quyền truy cập được quyết định trên
   server của chủ sở hữu, nên sửa bản sao không thay đổi được gì.
3. **Không dùng obfuscation.** Nó chỉ làm việc review khó hơn mà không bảo vệ được gì.
4. **Đối tác có license được tin cậy với người dùng của chính họ.** Gateway xác thực
   *deployment*; nó không thấy session người dùng TERENCE. Một deployment đối tác khai sai
   người dùng nào xin token phòng thì cũng chỉ ảnh hưởng tới các phòng trong namespace của chính nó.
5. **Thu hồi không tức thì.** Token đã cấp còn dùng được tối đa bằng TTL trạng thái của gateway
   (30 giây) sau khi thu hồi, và khi license server gặp sự cố, trạng thái ACTIVE đã cache được
   chấp nhận tối đa 120 giây. Cả hai đều cấu hình được.
6. **Giả định chạy một instance.** Cache chống phát lại, rate limit và quota nằm trong bộ nhớ.
   Chạy nhiều instance gateway cần kho dùng chung (Redis) — nếu không, cửa sổ phát lại hoặc
   quota sẽ tính riêng cho từng instance.
7. **Dữ liệu chủ sở hữu không kiểm soát** (nguồn phim bên thứ ba, nội dung TMDB) thì TERENCE
   hoàn toàn không bảo vệ được.
8. **Quyền.** Công khai mã nguồn trên GitHub chỉ cho người khác các quyền theo Điều khoản Dịch vụ
   của GitHub (xem, fork trên GitHub). Việc đó không cấp giấy phép để dùng lại, sửa đổi hay triển
   khai mã nguồn; chưa có giấy phép mã nguồn mở nào được chọn. Quyền truy cập dịch vụ của chủ sở
   hữu là một quyền riêng, được cấp cho từng deployment qua hệ thống này.
9. **Lịch sử git quan trọng.** Mọi thứ từng được commit vẫn đọc được trừ khi lịch sử được viết lại;
   secret tìm thấy ở đó phải được rotate (`SECURITY.md` mục Lịch sử git).
