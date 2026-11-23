# Tài liệu đặc tả và thiết kế – ĐACN nhóm 08

| Tệp | Nội dung |
|---|---|
| `DACN_N08_DacTa.pdf` | Đặc tả yêu cầu (tuần 2): tác nhân, 19 use case, 4 sơ đồ use case, đặc tả 5 use case chính, 12 yêu cầu phi chức năng |
| `DACN_N08_ThietKe.pdf` | Thiết kế (tuần 3, Mốc 1): kiến trúc, sơ đồ lớp, sơ đồ tuần tự, ERD, bảng mới, thuật toán gợi ý lai, API, phân quyền |
| `diagrams/` | Ảnh các sơ đồ: `UC*` (use case), `TK*` (thiết kế) |
| `diagram-src/` | Mã nguồn sinh sơ đồ (Python + matplotlib) |
| `mockups/` | Mockup 4 màn hình chính (tuần 4): `MK01` trang chủ có hàng “Dành cho bạn”, `MK02` trang xem có bình luận trực tiếp, `MK03` Watch Party, `MK04` dashboard chất lượng gợi ý — HTML/CSS + ảnh PNG |

Sinh lại sơ đồ (cần Python 3 và matplotlib):

```bash
python docs/design/diagram-src/usecase_diagrams.py docs/design/diagrams
python docs/design/diagram-src/design_diagrams.py docs/design/diagrams
```

Chụp lại ảnh mockup (Chrome headless, khung 1440 px):

```bash
cd docs/design/mockups
chrome --headless=new --hide-scrollbars --window-size=1440,900 --screenshot=MK02_TrangXem.png MK02_TrangXem.html
```
