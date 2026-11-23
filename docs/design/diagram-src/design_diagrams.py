import os, sys
sys.path.insert(0, os.path.dirname(__file__))
from uml import Canvas, sequence, EDGE

OUT = sys.argv[1]
os.makedirs(OUT, exist_ok=True)
NL = "\n"
P = lambda n: os.path.join(OUT, n)

# ═════════════════ 1. Kiến trúc hệ thống ═════════════════
c = Canvas(30, 22)
# client
c.rect(0.5, 18.2, 20.5, 3.3, fill="#eef6ee", round_=True)
c.text(0.9, 21.15, "TẦNG TRÌNH BÀY – Trình duyệt (web responsive)", size=9, bold=True, ha="left")
cl = [c.box(3.6, 19.3, 5.4, 1.2, "Giao diện React 19" + NL + "Tailwind, shadcn/ui", fill="white", size=7.6),
      c.box(9.6, 19.3, 5.0, 1.2, "Trình phát HLS.js" + NL + "(xem phim, phụ đề)", fill="white", size=7.6),
      c.box(15.0, 19.3, 4.6, 1.2, "Socket.IO client" + NL + "LiveKit client", fill="white", size=7.6)]
# server
c.rect(0.5, 6.3, 20.5, 10.9, fill="#eef3fa", round_=True)
c.text(0.9, 16.85, "MÁY CHỦ ỨNG DỤNG – Node.js (server.ts), Docker", size=9, bold=True, ha="left")
c.box(10.75, 15.4, 19.0, 1.0, "proxy.ts – xác thực phiên (NextAuth JWT), phân quyền theo vai trò, CSRF, giới hạn tần suất", fill="#fff7e0", size=7.6)
c.box(4.0, 13.4, 6.4, 1.6, "Next.js App Router" + NL + "Trang SSR (app/*)", fill="white", size=7.8)
c.box(10.9, 13.4, 6.4, 1.6, "API Routes REST" + NL + "/api/v1, /api/admin, /api/tcoin", fill="white", size=7.8)
c.box(17.2, 13.4, 5.2, 1.6, "Socket.IO server" + NL + "wp:*, watch:*, notification:*", fill="white", size=7.4)
c.rect(1.0, 8.45, 19.5, 3.65, fill="white", round_=True)
c.text(1.3, 11.8, "Tầng nghiệp vụ – src/be/modules  (Controller → Service → Repository)", size=8.2, bold=True, ha="left")
mods = ["auth", "movies", "recommendation*", "search", "watch", "watch-party", "reviews",
        "notifications", "tcoin / payments", "admin", "pipeline / sync", "analytics"]
for i, m in enumerate(mods):
    x = 2.6 + (i % 6) * 3.15
    y = 10.7 - (i // 6) * 1.25
    c.box(x, y, 2.95, 0.95, m, fill="#e3f6e5" if "*" in m else "#f3f5f8", size=7.2)
c.box(10.75, 6.95, 19.0, 0.8, "Prisma ORM · ioredis · Elasticsearch client · S3 client", fill="#fff7e0", size=7.6)
# data
c.rect(0.5, 0.4, 20.5, 5.0, fill="#fbf1f1", round_=True)
c.text(0.9, 5.05, "TẦNG DỮ LIỆU", size=9, bold=True, ha="left")
db = [c.box(3.4, 2.5, 5.0, 2.0, "PostgreSQL 16" + NL + "(Neon) – 45 bảng", fill="white", size=7.8),
      c.box(8.6, 2.5, 4.4, 2.0, "Redis (Upstash)" + NL + "cache, trạng thái" + NL + "phòng, rate limit", fill="white", size=7.4),
      c.box(13.5, 2.5, 4.4, 2.0, "Elasticsearch 8" + NL + "tìm kiếm," + NL + "More Like This", fill="white", size=7.4),
      c.box(18.2, 2.5, 4.0, 2.0, "Object Storage" + NL + "(ảnh tải lên)", fill="white", size=7.4)]
# external
c.rect(22.0, 0.4, 7.6, 21.1, fill="#f5f5f5", round_=True)
c.text(25.8, 21.0, "DỊCH VỤ BÊN NGOÀI", size=9, bold=True)
ext = [("LiveKit Cloud" + NL + "(WebRTC voice/video)", 18.6), ("OPhim / KKPhim" + NL + "(nguồn phát, danh mục)", 15.6),
       ("TMDB" + NL + "(metadata, diễn viên)", 12.6), ("SePay / VietQR" + NL + "(nạp TCoin)", 9.6),
       ("GNews + AI" + NL + "(tin tức)", 6.6), ("SMTP" + NL + "(email xác thực)", 3.6)]
for t, y in ext:
    c.box(25.8, y, 6.4, 1.7, t, fill="white", size=7.6)
# arrows
c.arrow((4.0, 18.65), (4.0, 14.25), head="filled", label="HTTPS (trang, REST)", label_t=0.2, label_off=(1.55, 0.0))
c.arrow((15.0, 18.65), (17.2, 14.25), head="filled", label="WebSocket", label_t=0.2, label_off=(1.25, 0.0))
c.arrow((10.75, 6.5), (10.75, 3.55), head="filled", label="SQL / TCP", label_t=0.45, label_off=(1.05, 0.0))
# máy chủ gọi các dịch vụ ngoài qua HTTPS (trục dọc bên phải khung máy chủ)
c.ax.plot([21.0, 21.5], [11.5, 11.5], color=EDGE, lw=1.0, zorder=3)
c.ax.plot([21.5, 21.5], [3.6, 15.6], color=EDGE, lw=1.0, zorder=3)
for _t, _y in ext[1:]:
    c.arrow((21.5, _y), (22.6, _y), head="filled")
c.text(21.2, 7.6, "HTTPS API", size=7.2, italic=True, rotation=90)
# luồng media WebRTC đi thẳng từ trình duyệt tới LiveKit, không qua máy chủ
c.arrow((17.3, 19.1), (22.6, 19.1), style="--", head="open", label="WebRTC media", label_t=0.62, label_off=(0, 0.2))
c.save(P("TK01_KienTruc.png"))

# ═════════════════ 2. Sơ đồ lớp – Nội dung, người dùng, gợi ý ═════════════════
c = Canvas(29, 33)
X = [0.4, 6.2, 12.0, 17.8, 23.6]
W = 5.3
genre = c.cls(X[0], 32.3, "Genre", ["- id: String", "- name: String", "- slug: String"], w=W)
country = c.cls(X[0], 29.35, "Country", ["- id: String", "- name: String", "- code: String"], w=W)
person = c.cls(X[0], 26.4, "Person", ["- id: String", "- name: String", "- tmdbId: Int"], w=W)
movie = c.cls(X[1] + 0.6, 32.3, "Movie", ["- id: String", "- slug: String", "- title: String", "- contentType: String",
                                          "- year: Int", "- rating: Float", "- viewCount: Int", "- isPublished: Boolean"],
              ["+ getEpisodes(): Episode[]", "+ isPlayable(): Boolean"], w=W + 1.0)
episode = c.cls(X[3] - 1.0, 32.3, "Episode", ["- id: String", "- episodeNumber: Int", "- serverName: String",
                                              "- streamUrl: String", "- duration: Int"], w=W)
vsrc = c.cls(X[4] - 0.1, 32.3, "VideoSource", ["- url: String", "- sourceType: String", "- priority: Int", "- isPrimary: Boolean"], w=W)
sub = c.cls(X[4] - 0.1, 27.6, "SubtitleTrack", ["- lang: String", "- url: String", "- isDefault: Boolean"], w=W)
wh = c.cls(X[0], 22.6, "WatchHistory", ["- progress: Float", "- currentTime: Int", "- isCompleted: Boolean", "- lastWatchedAt: DateTime"],
           ["+ resumePosition(): Int"], w=W)
fav = c.cls(X[1], 22.6, "Favorite", ["- createdAt: DateTime"], w=W)
rev = c.cls(X[2], 22.6, "Review", ["- rating: Float", "- content: String", "- status: ReviewStatus", "- isSpoiler: Boolean"],
            ["+ approve()", "+ reject()"], w=W)
ui = c.cls(X[3], 22.6, "UserInteraction", ["- eventType: String", "- watchSeconds: Int", "- completion: Float",
                                           "- weight: Float", "- createdAt: DateTime"], new=True, w=W)
lc = c.cls(X[4], 22.6, "LiveComment", ["- content: String", "- reaction: String", "- videoTime: Int",
                                       "- createdAt: DateTime"], new=True, w=W)
user = c.cls(X[1] + 0.6, 15.2, "User", ["- id: String", "- name: String", "- email: String", "- passwordHash: String",
                                        "- role: Role", "- status: UserStatus", "- isEmailVerified: Boolean"],
             ["+ register()", "+ login()", "+ resetPassword()"], w=W + 1.0)
notif = c.cls(X[3], 15.2, "Notification", ["- type: String", "- title: String", "- isRead: Boolean"], ["+ markRead()"], w=W)
role = c.cls(X[0], 15.2, "Role", ["SUPER_ADMIN", "ADMIN", "STAFF", "EDITOR", "USER"], w=4.6, stereo="enumeration")
c.rel(movie, genre, m1="*", m2="*")
c.rel(movie, country, m1="*", m2="*")
c.rel(movie, person, m1="*", m2="*", label="MoviePerson (vai trò)")
c.rel(movie, episode, kind="comp", m1="1", m2="*")
c.rel(episode, vsrc, kind="comp", m1="1", m2="1..*")
c.rel(episode, sub, kind="comp", m1="1", m2="*")
_mb = movie.cy - movie.ry
c.rel(movie, wh, m1="1", m2="*", via=[(7.6, _mb), (7.6, 23.2), (wh.cx, 23.2)])
for k in (fav, rev, ui, lc):
    c.rel(movie, k, m1="1", m2="*")
for k in (wh, fav, rev, ui, lc):
    c.rel(user, k, m1="1", m2="*")
c.rel(user, notif, kind="comp", m1="1", m2="*")
c.rel(user, role, kind="dep")
c.text(14.5, 8.6, "Lớp màu xanh lá: lớp bổ sung mới ở ĐACN (phản hồi ngầm cho gợi ý, bình luận trực tiếp theo mốc thời gian).",
       size=8, italic=True)
c.save(P("TK02_Lop_NoiDung.png"))

# ═════════════════ 3. Sơ đồ lớp – Watch Party & TCoin ═════════════════
c = Canvas(30, 21)
user = c.cls(12.4, 20.4, "User", ["- id: String", "- name: String", "- role: Role"], w=5.3)
room = c.cls(0.4, 14.6, "WatchPartyRoom", ["- roomCode: String", "- title: String", "- status: RoomStatus", "- maxMembers: Int",
                                           "- isLocked: Boolean"], ["+ transferHost(p)", "+ lock() / kick(p)"], w=5.6)
part = c.cls(7.4, 14.6, "WatchPartyParticipant", ["- displayName: String", "- role: PartyMemberRole", "- status: String",
                                                   "- isOnline: Boolean"], w=5.6)
state = c.cls(0.4, 6.6, "WatchPartyState", ["- playbackTime: Float", "- isPlaying: Boolean", "- playbackRate: Float",
                                            "- version: Int"], ["+ applyEvent(e)"], w=5.6)
msg = c.cls(7.4, 6.6, "WatchPartyMessage", ["- senderName: String", "- type: String", "- content: String"], w=5.6)
wallet = c.cls(17.4, 14.6, "Wallet", ["- balance: Int"], ["+ credit(n)", "+ debit(n)"], w=5.2)
tx = c.cls(24.0, 14.6, "WalletTransaction", ["- type: String", "- direction: String", "- amount: Int",
                                              "- balanceAfter: Int", "- status: String"], w=5.4)
order = c.cls(17.4, 7.6, "TopupOrder", ["- code: String", "- amountVnd: Int", "- coinAmount: Int", "- transferContent: String",
                                        "- status: PaymentStatus"], ["+ markPaid(txn)", "+ expire()"], w=5.2)
pkg = c.cls(24.0, 7.6, "TCoinPackage", ["- name: String", "- coinAmount: Int", "- bonusAmount: Int", "- priceVnd: Int"], w=5.4)
movie = c.cls(0.4, 20.4, "Movie", ["- id: String", "- title: String"], w=4.4)
c.rel(room, part, kind="comp", m1="1", m2="1..*")
c.rel(room, state, kind="comp", m1="1", m2="1")
c.rel(room, msg, kind="comp", m1="1", m2="*")
c.rel(user, part, m1="0..1", m2="*")
c.rel(user, room, m1="0..1", m2="*", label="host")
c.rel(room, movie, m1="*", m2="0..1")
c.rel(user, wallet, kind="comp", m1="1", m2="1")
c.rel(wallet, tx, kind="comp", m1="1", m2="*")
c.rel(user, order, m1="1", m2="*")
c.rel(order, pkg, m1="*", m2="1")
c.save(P("TK03_Lop_WatchParty_TCoin.png"))

# ═════════════════ 4. Sơ đồ lớp – Module gợi ý lai ═════════════════
c = Canvas(29, 19)
api = c.cls(0.4, 18.5, "RecommendationController", ["- route: /api/v1/movies/recommendations"],
            ["+ getForYou(req): MovieCard[]", "+ getSimilar(slug): MovieCard[]"], w=7.0)
svc = c.cls(9.6, 18.5, "RecommendationService", ["- alpha: Float", "- beta: Float", "- cacheTtl: Int"],
            ["+ forYou(userId, k): MovieCard[]", "+ similar(movieId, k): MovieCard[]", "- chooseStrategy(n): Strategy"], w=7.6, new=True)
prof = c.cls(19.8, 18.5, "UserProfileBuilder", ["- halfLifeDays: Int"],
             ["+ build(userId): UserProfile", "+ weightOf(i: UserInteraction): Float"], w=8.6, new=True)
iface = c.cls(9.9, 11.6, "Scorer", [], ["+ score(u: UserProfile, cands): Map<id, Float>"], w=7.0, stereo="interface")
cb = c.cls(0.4, 6.0, "ContentBasedScorer", ["- featureWeights (thể loại, quốc gia," , "   diễn viên, đạo diễn, tag)"],
           ["+ score(u, cands)", "- cosine(a, b): Float"], w=7.2, new=True)
cf = c.cls(10.0, 6.0, "ItemCFScorer", ["- neighbours: Int = 30", "- minCoUsers: Int = 2"],
           ["+ score(u, cands)", "+ buildSimilarity(): void"], w=6.8, new=True)
pop = c.cls(19.2, 6.0, "PopularityScorer", ["- windowDays: Int = 7"], ["+ score(u, cands)"], w=6.0)
rank = c.cls(19.8, 12.6, "HybridRanker", [], ["+ blend(cb, cf, pop, alpha, beta)", "+ diversify(list, maxPerGenre)"], w=8.6, new=True)
ev = c.cls(0.4, 12.6, "RecommendationEvaluator", ["- k: Int = 10"],
           ["+ precisionAtK(): Float", "+ recallAtK(): Float", "+ runOffline(split)"], w=7.4, new=True)
c.rel(api, svc, kind="dep")
c.rel(svc, prof, kind="dep")
c.rel(svc, iface, kind="dep", label="dùng 3 bộ chấm điểm")
c.rel(svc, rank, kind="dep")
c.rel(ev, svc, kind="dep")
for k in (cb, cf, pop):
    c.rel(k, iface, kind="gen")
c.text(14.5, 0.4, "Lớp màu xanh lá: thành phần xây mới ở ĐACN; PopularityScorer tái sử dụng logic phim thịnh hành hiện có.",
       size=8, italic=True)
c.save(P("TK04_Lop_GoiY.png"))

# ═════════════════ 5. Sequence diagrams ═════════════════
sequence(P("TK05_TuanTu_XemPhim.png"), [
    ("u", "Thành viên", "actor"), ("fe", "Trình phát (HLS.js)", "box"), ("api", "API /movies/[slug]/playback", "box"),
    ("svc", "PlaybackService", "box"), ("db", "PostgreSQL / Redis", "box"), ("src", "Nguồn OPhim/KKPhim", "box"),
    ("rt", "Socket.IO server", "box")], [
    ("msg", "u", "fe", "Chọn phim, chọn tập"),
    ("msg", "fe", "api", "GET playback?ep=..."),
    ("msg", "api", "svc", "resolvePlayback(movie, ep, user)"),
    ("msg", "svc", "db", "Lấy Episode, VideoSource, WatchHistory"),
    ("ret", "db", "svc", "nguồn phát + vị trí đã xem"),
    ("frag_start", "alt", "nguồn chính lỗi"),
    ("msg", "svc", "src", "Kiểm tra nguồn dự phòng"),
    ("ret", "src", "svc", "URL .m3u8 khả dụng"),
    ("frag_end",),
    ("ret", "svc", "api", "PlaybackInfo"),
    ("ret", "api", "fe", "200 {sources, subtitles, resumeAt}"),
    ("msg", "fe", "src", "Tải playlist + segment HLS"),
    ("self", "fe", "Phát từ resumeAt"),
    ("frag_start", "loop", "mỗi 10 giây khi đang phát"),
    ("msg", "fe", "rt", "watch:progress {time, duration}"),
    ("msg", "rt", "db", "Lưu WatchHistory + UserInteraction (≤ 1 lần/15s)"),
    ("frag_end",),
], col_w=4.3)

sequence(P("TK06_TuanTu_GoiY.png"), [
    ("u", "Thành viên", "actor"), ("fe", "Trang chủ", "box"), ("api", "API /recommendations", "box"),
    ("svc", "RecommendationService", "box"), ("cache", "Redis", "box"), ("prof", "UserProfileBuilder", "box"),
    ("sc", "Scorers + HybridRanker", "box"), ("db", "PostgreSQL", "box")], [
    ("msg", "u", "fe", "Mở trang chủ"),
    ("msg", "fe", "api", "GET ?type=for-you&k=12"),
    ("msg", "api", "svc", "forYou(userId, 12)"),
    ("msg", "svc", "cache", "get rec:{userId}"),
    ("frag_start", "alt", "có cache"),
    ("ret", "cache", "svc", "danh sách đã xếp hạng"),
    ("frag_else", "không có cache"),
    ("msg", "svc", "prof", "build(userId)"),
    ("msg", "prof", "db", "UserInteraction, WatchHistory, Favorite, Review"),
    ("ret", "prof", "svc", "UserProfile (n tương tác)"),
    ("self", "svc", "α = 0,6·min(1, n/20); chọn chiến lược"),
    ("msg", "svc", "db", "Lấy ~300 phim ứng viên chưa xem"),
    ("msg", "svc", "sc", "CB, CF, Popularity → blend()"),
    ("ret", "sc", "svc", "Top-12 đã đa dạng hóa"),
    ("msg", "svc", "cache", "set rec:{userId} (TTL 30 phút)"),
    ("frag_end",),
    ("ret", "svc", "api", "MovieCard[]"),
    ("ret", "api", "fe", "200 {items, strategy}"),
    ("msg", "fe", "api", "Ghi impression / click (phản hồi ngầm)"),
], col_w=4.0)

sequence(P("TK07_TuanTu_WatchParty.png"), [
    ("h", "Chủ phòng", "actor"), ("m", "Thành viên B", "actor"), ("api", "API /watch-party", "box"),
    ("io", "Socket.IO server", "box"), ("db", "PostgreSQL", "box")], [
    ("msg", "h", "api", "POST /create {movieId, episodeId}"),
    ("msg", "api", "db", "Tạo Room, State, Participant(HOST)"),
    ("ret", "api", "h", "roomCode, participantId"),
    ("msg", "m", "api", "POST /join {roomCode}"),
    ("frag_start", "alt", "phòng bị khóa"),
    ("msg", "api", "io", "wp:join-request → chủ phòng"),
    ("msg", "h", "io", "wp:approve-join"),
    ("frag_end",),
    ("ret", "api", "m", "participantId"),
    ("msg", "m", "io", "wp:join {roomCode, participantId}"),
    ("msg", "io", "db", "verifyParticipant()"),
    ("ret", "io", "m", "wp:state {playbackTime, isPlaying}"),
    ("msg", "h", "io", "wp:play / wp:pause / wp:seek {time}"),
    ("self", "io", "Chỉ chấp nhận từ host; cập nhật state"),
    ("msg", "io", "m", "phát lại sự kiện tới cả phòng"),
    ("frag_start", "loop", "định kỳ"),
    ("msg", "io", "m", "wp:sync-time {time, serverTs}"),
    ("self", "m", "Nếu lệch > 2 giây → seek lại"),
    ("frag_end",),
    ("msg", "io", "db", "persistState() (tối đa 1 lần/5s)"),
], col_w=5.0)

sequence(P("TK08_TuanTu_NapTCoin.png"), [
    ("u", "Thành viên", "actor"), ("fe", "Trang TCoin", "box"), ("api", "API /tcoin/topup", "box"),
    ("os", "TopupOrderService", "box"), ("bank", "Ngân hàng / SePay", "box"), ("wh", "Webhook /sepay", "box"),
    ("ws", "WalletService", "box"), ("io", "Socket.IO", "box")], [
    ("msg", "u", "fe", "Chọn gói TCoin"),
    ("msg", "fe", "api", "POST create-bank-order {packageId}"),
    ("msg", "api", "os", "createBankQrOrder(user, pkg)"),
    ("self", "os", "Sinh mã TCOIN_xxxx (CSPRNG), hạn 15 phút"),
    ("ret", "api", "fe", "QR VietQR + nội dung chuyển khoản"),
    ("msg", "u", "bank", "Quét QR, chuyển khoản"),
    ("msg", "bank", "wh", "POST giao dịch (API key)"),
    ("msg", "wh", "os", "findOrderByBankContent()"),
    ("frag_start", "alt", "khớp mã và số tiền, đơn PENDING"),
    ("msg", "wh", "os", "markOrderPaid() – idempotent"),
    ("msg", "os", "ws", "creditTopup(coin + bonus)"),
    ("msg", "ws", "io", "tcoin:paid, tcoin:updated"),
    ("ret", "io", "fe", "Cập nhật số dư realtime"),
    ("frag_else", "không khớp"),
    ("self", "wh", "Ghi BankWebhookLog (error)"),
    ("frag_end",),
], col_w=4.0)

# ═════════════════ 6. ERD ═════════════════
def erd(path, W, H, tables, rels, note=None):
    c = Canvas(W, H)
    nodes = {}
    for name, x, y, cols, new in tables:
        nodes[name] = c.cls(x, y, name, cols, w=5.0, size=7.0, new=new)
    for r in rels:
        a, b, ma, mb = r[:4]
        c.rel(nodes[a], nodes[b], m1=ma, m2=mb, via=r[4] if len(r) > 4 else None)
    if note:
        c.text(W / 2, 0.4, note, size=8, italic=True)
    c.save(path)

erd(P("TK09_ERD_NoiDung.png"), 29, 31, [
    ("Genre", 0.4, 30.5, ["PK id", "name (UQ)", "slug (UQ)"], False),
    ("MovieGenre", 6.2, 30.5, ["PK id", "FK movieId", "FK genreId"], False),
    ("Country", 0.4, 26.8, ["PK id", "name (UQ)", "code (UQ)"], False),
    ("MovieCountry", 6.2, 26.8, ["PK id", "FK movieId", "FK countryId"], False),
    ("Person", 0.4, 23.1, ["PK id", "name", "tmdbId (UQ)"], False),
    ("MoviePerson", 6.2, 23.1, ["PK id", "FK movieId", "FK personId", "role, character"], False),
    ("Movie", 12.0, 30.5, ["PK id", "slug (UQ)", "title, originalTitle", "contentType, year", "rating, viewCount",
                            "tags", "isPublished, status", "tmdbId, ophimId"], False),
    ("Episode", 17.8, 30.5, ["PK id", "FK movieId", "episodeNumber", "serverName", "streamUrl"], False),
    ("VideoSource", 23.6, 30.5, ["PK id", "FK episodeId", "url, sourceType", "priority"], False),
    ("SubtitleTrack", 23.6, 26.0, ["PK id", "FK episodeId", "lang, url"], False),
    ("WatchHistory", 0.4, 17.0, ["PK id", "FK userId", "FK movieId", "FK episodeId", "progress, currentTime"], False),
    ("Favorite", 6.2, 17.0, ["PK id", "FK userId", "FK movieId", "UQ(userId, movieId)"], False),
    ("Review", 12.0, 17.0, ["PK id", "FK userId", "FK movieId", "rating, content", "status"], False),
    ("UserInteraction", 17.8, 17.0, ["PK id", "FK userId", "FK movieId", "eventType", "watchSeconds", "completion, weight", "createdAt"], True),
    ("LiveComment", 23.6, 17.0, ["PK id", "FK userId", "FK movieId", "FK episodeId", "videoTime", "content, reaction"], True),
    ("User", 9.0, 7.6, ["PK id", "email (UQ)", "passwordHash", "role, status", "isEmailVerified"], False),
    ("Notification", 17.8, 7.6, ["PK id", "FK userId", "type, title", "isRead"], False),
], [
    ("MovieGenre", "Genre", "*", "1"), ("MovieGenre", "Movie", "*", "1"),
    ("MovieCountry", "Country", "*", "1"), ("MovieCountry", "Movie", "*", "1"),
    ("MoviePerson", "Person", "*", "1"), ("MoviePerson", "Movie", "*", "1"),
    ("Episode", "Movie", "*", "1"), ("VideoSource", "Episode", "*", "1"), ("SubtitleTrack", "Episode", "*", "1"),
    ("WatchHistory", "Movie", "*", "1", [(2.9, 18.9), (12.7, 18.9)]), ("Favorite", "Movie", "*", "1", [(8.7, 19.6), (13.3, 19.6)]), ("Review", "Movie", "*", "1"),
    ("UserInteraction", "Movie", "*", "1"), ("LiveComment", "Movie", "*", "1"),
    ("WatchHistory", "User", "*", "1"), ("Favorite", "User", "*", "1"), ("Review", "User", "*", "1"),
    ("UserInteraction", "User", "*", "1"), ("LiveComment", "User", "*", "1"), ("Notification", "User", "*", "1"),
], note="Bảng màu xanh lá: bảng mới bổ sung (migration tuần 4). Quan hệ ghi theo bội số 1 – * (một – nhiều).")

erd(P("TK10_ERD_WatchParty_TCoin.png"), 29, 21, [
    ("User", 11.8, 20.5, ["PK id", "email (UQ)", "role"], False),
    ("Movie", 0.4, 20.5, ["PK id", "slug (UQ)", "title"], False),
    ("WatchPartyRoom", 0.4, 15.2, ["PK id", "roomCode (UQ)", "FK hostUserId", "FK movieId", "FK episodeId",
                                      "status, isLocked"], False),
    ("WatchPartyParticipant", 6.2, 15.2, ["PK id", "FK roomId", "FK userId (null)", "role, status", "isOnline"], False),
    ("WatchPartyState", 0.4, 7.2, ["PK id", "FK roomId (UQ)", "playbackTime", "isPlaying, version"], False),
    ("WatchPartyMessage", 6.2, 7.2, ["PK id", "FK roomId", "senderName", "content"], False),
    ("Wallet", 17.8, 15.2, ["PK id", "FK userId (UQ)", "balance"], False),
    ("WalletTransaction", 23.6, 15.2, ["PK id", "FK walletId", "FK userId", "type, direction", "amount, balanceAfter"], False),
    ("TopupOrder", 17.8, 8.2, ["PK id", "code (UQ)", "FK userId", "FK packageId", "amountVnd, status",
                                 "matchedBankTxnId (UQ)"], False),
    ("TCoinPackage", 23.6, 8.2, ["PK id", "coinAmount", "bonusAmount", "priceVnd"], False),
], [
    ("WatchPartyRoom", "Movie", "*", "0..1"), ("WatchPartyRoom", "User", "*", "0..1"),
    ("WatchPartyParticipant", "WatchPartyRoom", "*", "1"), ("WatchPartyParticipant", "User", "*", "0..1"),
    ("WatchPartyState", "WatchPartyRoom", "1", "1"), ("WatchPartyMessage", "WatchPartyRoom", "*", "1"),
    ("Wallet", "User", "1", "1"), ("WalletTransaction", "Wallet", "*", "1"),
    ("TopupOrder", "User", "*", "1"), ("TopupOrder", "TCoinPackage", "*", "1"),
])
print("ok")
