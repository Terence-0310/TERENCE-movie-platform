import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from uml import Canvas

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
NL = "\n"

# ═════════════════ 1. Use case tổng quát ═════════════════
c = Canvas(39, 24)
c.frame(6.2, 0.6, 26.6, 22.8, "Hệ thống TERENCE – Nền tảng xem phim trực tuyến")
left = [
    "F01 Đăng ký / đăng nhập", "F02 Duyệt và lọc phim", "F03 Tìm kiếm phim",
    "F04 Xem chi tiết phim", "F05 Xem phim", "F08 Xem phim tương tự", "F19 Đọc tin tức phim",
    "F06 Quản lý lịch sử, yêu thích", "F07 Nhận gợi ý 'Dành cho bạn'", "F10–F11 Tham gia Watch Party",
    "F12 Bình luận, biểu cảm trực tiếp", "F13 Nhận thông báo realtime", "F14 Đánh giá, bình luận phim",
    "F18 Nạp và tiêu TCoin",
]
right = [
    ("F15 Quản lý phim, tập phim", "bt"), ("F19 Quản lý tin tức", "bt"), ("F14 Kiểm duyệt đánh giá", "bt"),
    ("Xử lý báo lỗi phim", "bt"),
    ("F15 Quản lý người dùng, phân quyền", "qt"), ("F16 Đồng bộ dữ liệu phim", "qt"),
    ("F17 Xem dashboard thống kê", "qt"), ("F09 Xem chất lượng gợi ý", "qt"), ("Cấu hình hệ thống", "qt"),
]
ys = [21.9 - i * 1.5 for i in range(len(left))]
L = [c.usecase(11.2, y, t, w=6.4, h=1.1, size=8.3) for t, y in zip(left, ys)]
ry = [21.2 - i * 2.25 for i in range(len(right))]
R = [(c.usecase(28.0, y, t, w=6.6, h=1.1, size=8.3), who) for (t, who), y in zip(right, ry)]
auth = c.usecase(19.6, 11.4, "Kiểm tra đăng nhập," + NL + "phân quyền", w=4.6, h=1.6, size=8.3, fill="#e3f6e5")
khach = c.actor(2.6, 17.0, "Khách")
tv = c.actor(2.6, 6.0, "Thành viên")
bt = c.actor(36.4, 16.5, "Biên tập viên /" + NL + "Nhân viên")
qt = c.actor(36.4, 5.5, "Quản trị viên")
for u in L[:7]:
    c.link(khach, u, tip=True)
for u in L[7:]:
    c.link(tv, u, tip=True)
for u, who in R:
    c.link(bt if who == "bt" else qt, u, tip=True)
# «include» từ các use case cần đăng nhập tới use case dùng chung ở giữa
for u in L[7:]:
    p1 = (u.cx + u.rx, u.cy)
    c.arrow(p1, auth.edge_toward(*p1), style="--", head="open", lw=0.8, label="«include»", label_size=6.5, label_t=0.22, label_off=(0, 0.16))
for u, _ in R:
    p1 = (u.cx - u.rx, u.cy)
    c.arrow(p1, auth.edge_toward(*p1), style="--", head="open", lw=0.8, label="«include»", label_size=6.5, label_t=0.22, label_off=(0, 0.16))
c.arrow((2.6, 7.3), (2.6, 15.9), head="triangle")
c.arrow((36.4, 6.8), (36.4, 15.2), head="triangle")
c.save(os.path.join(OUT, "UC00_TongQuat.png"))

# ═════════════════ 2. Use case chi tiết: Xem phim & gợi ý ═════════════════
c = Canvas(30, 17.5)
c.frame(5.8, 0.4, 18.4, 16.7, "Gói chức năng: Xem phim và gợi ý thông minh")
khach = c.actor(2.4, 11.5, "Khách")
tv = c.actor(2.4, 3.5, "Thành viên")
c.arrow((2.4, 4.8), (2.4, 10.4), head="triangle")
xem = c.usecase(10.5, 14.6, "F05 Xem phim (HLS)", w=5.2)
tuongtu = c.usecase(10.5, 12.0, "F08 Xem phim tương tự", w=5.2)
phobien = c.usecase(10.5, 9.4, "Nhận gợi ý phim phổ biến" + NL + "(cold start)", w=5.4)
danhchoban = c.usecase(10.5, 6.2, "F07 Nhận gợi ý 'Dành cho bạn'", w=5.6)
yeuthich = c.usecase(10.5, 3.6, "F06 Thêm / bỏ yêu thích", w=5.2)
lichsu = c.usecase(10.5, 1.6, "F06 Xem lịch sử xem", w=5.2)
nguon = c.usecase(19.8, 15.4, "Lấy nguồn phát" + NL + "(chọn server, dự phòng)", w=5.6)
chontap = c.usecase(19.8, 13.0, "Chọn tập, phụ đề", w=5.0)
xemtiep = c.usecase(19.8, 10.6, "Xem tiếp từ vị trí đã dừng", w=5.6)
tiendo = c.usecase(19.8, 8.2, "Lưu tiến độ xem", w=5.0)
phanhoi = c.usecase(19.8, 5.2, "F09 Ghi nhận phản hồi ngầm" + NL + "(nhấn, thời lượng, bỏ qua)", w=6.0)
for u in (xem, tuongtu, phobien):
    c.link(khach, u, tip=True)
for u in (danhchoban, yeuthich, lichsu):
    c.link(tv, u, tip=True)
c.link(xem, nguon, style="--", head="open", label="«include»")
c.link(chontap, xem, style="--", head="open", label="«extend»")
c.link(xemtiep, xem, style="--", head="open", label="«extend»")
c.link(xem, tiendo, style="--", head="open", label="«include»")
c.link(tiendo, phanhoi, style="--", head="open", label="«include»", label_off=(0.8, 0.0))
c.link(phobien, danhchoban, style="--", head="open", label="«extend» (chưa có lịch sử)", label_off=(2.4, 0.0))
c.link(danhchoban, phanhoi, style="--", head="open", label="«include»")
ext = c.box(27.6, 15.4, 3.6, 1.3, "«hệ thống ngoài»" + NL + "OPhim / KKPhim", fill="#f1f1f1", size=7.5)
c.link(nguon, ext)
c.save(os.path.join(OUT, "UC01_XemPhim_GoiY.png"))

# ═════════════════ 3. Use case chi tiết: Watch Party ═════════════════
c = Canvas(30, 18)
c.frame(5.8, 1.5, 18.4, 16.0, "Gói chức năng: Watch Party và tương tác thời gian thực")
tv = c.actor(2.4, 10.5, "Thành viên")
host = c.actor(27.6, 10.5, "Chủ phòng")
tao = c.usecase(10.5, 15.4, "Tạo phòng Watch Party", w=5.4)
thamgia = c.usecase(10.5, 13.0, "Tham gia phòng (mã / link)", w=5.6)
chat = c.usecase(10.5, 10.6, "Chat trong phòng", w=5.0)
binhluan = c.usecase(10.5, 8.0, "F12 Bình luận, biểu cảm" + NL + "theo mốc thời gian", w=5.6)
goi = c.usecase(10.5, 3.6, "F11 Gọi voice / video", w=5.0)
duyet = c.usecase(19.8, 15.4, "Duyệt yêu cầu tham gia", w=5.2)
dieukhien = c.usecase(19.8, 12.6, "Điều khiển phát" + NL + "(play / pause / tua)", w=5.4)
dongbo = c.usecase(19.8, 9.6, "Đồng bộ thời điểm phát" + NL + "(lệch ≤ 2 giây)", w=5.6)
chuyen = c.usecase(19.8, 6.2, "Chuyển chủ phòng", w=5.0)
khoa = c.usecase(19.8, 3.8, "Khóa phòng / mời ra", w=5.0)
for u in (tao, thamgia, chat, binhluan, goi):
    c.link(tv, u, tip=True)
for u in (duyet, dieukhien, chuyen, khoa):
    c.link(host, u, tip=True)
c.link(duyet, thamgia, style="--", head="open", label="«extend» (phòng khóa)")
c.link(thamgia, dongbo, style="--", head="open", label="«include»", label_off=(0.6, 0.25))
c.link(dieukhien, dongbo, style="--", head="open", label="«include»", label_off=(1.0, 0.0))
lk = c.box(3.2, 3.6, 3.4, 1.3, "«hệ thống ngoài»" + NL + "LiveKit (WebRTC)", fill="#f1f1f1", size=7.5)
c.ax.plot([lk.cx + lk.rx, goi.cx - goi.rx], [3.6, 3.6], color="#1f2d3d", lw=1.0, zorder=3)
# Chủ phòng kế thừa Thành viên: đường gấp khúc đi dưới khung hệ thống
c.ax.plot([27.6, 27.6, 0.7, 0.7], [9.6, 0.7, 0.7, 10.9], color="#1f2d3d", lw=1.0, zorder=3)
c.arrow((0.7, 10.9), (1.9, 10.9), head="triangle")
c.save(os.path.join(OUT, "UC02_WatchParty.png"))

# ═════════════════ 4. Use case chi tiết: Quản trị ═════════════════
c = Canvas(30, 17)
c.frame(5.8, 0.5, 18.4, 16.0, "Gói chức năng: Quản trị nội dung và hệ thống")
bt = c.actor(2.4, 11.5, "Biên tập viên /" + NL + "Nhân viên")
qt = c.actor(2.4, 3.2, "Quản trị viên")
c.arrow((2.4, 4.5), (2.4, 10.4), head="triangle")
qlphim = c.usecase(10.5, 14.8, "F15 Quản lý phim, tập phim", w=5.6)
qltin = c.usecase(10.5, 12.7, "F19 Quản lý tin tức", w=5.2)
kd = c.usecase(10.5, 10.6, "F14 Kiểm duyệt đánh giá", w=5.4)
baoloi = c.usecase(10.5, 8.5, "Xử lý báo lỗi phim", w=5.0)
qlnd = c.usecase(10.5, 6.2, "F15 Quản lý người dùng," + NL + "phân quyền", w=5.6)
dongbo = c.usecase(10.5, 4.0, "F16 Đồng bộ dữ liệu phim", w=5.6)
tk = c.usecase(10.5, 1.9, "F17 Xem dashboard thống kê", w=5.6)
nhatky = c.usecase(19.8, 14.0, "Ghi nhật ký thao tác", w=5.0)
tb = c.usecase(19.8, 10.6, "F13 Gửi thông báo" + NL + "kết quả duyệt", w=5.2)
tmdb = c.usecase(19.8, 4.0, "Bổ sung metadata TMDB", w=5.2)
cl = c.usecase(19.8, 1.9, "F09 Xem chất lượng gợi ý" + NL + "(Precision@10, Recall@10)", w=6.0)
for u in (qlphim, qltin, kd, baoloi):
    c.link(bt, u, tip=True)
for u in (qlnd, dongbo, tk):
    c.link(qt, u, tip=True)
c.link(qlphim, nhatky, style="--", head="open", label="«include»")
c.link(kd, tb, style="--", head="open", label="«include»")
c.link(dongbo, tmdb, style="--", head="open", label="«include»")
c.link(cl, tk, style="--", head="open", label="«extend»")
src = c.box(27.4, 4.0, 3.6, 1.3, "«hệ thống ngoài»" + NL + "OPhim, KKPhim, TMDB", fill="#f1f1f1", size=7.2)
c.link(tmdb, src)
c.save(os.path.join(OUT, "UC03_QuanTri.png"))
print("ok")
