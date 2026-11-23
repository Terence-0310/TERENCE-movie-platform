"""Mini UML drawing helpers on top of matplotlib (use case, class, sequence, ERD, boxes)."""
import math
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Ellipse, FancyBboxPatch, Rectangle, Polygon

FONT = "Arial"
plt.rcParams["font.family"] = FONT
EDGE = "#1f2d3d"
UC_FILL = "#fdf6d8"
CLS_FILL = "#e8f1fb"
CLS_HEAD = "#c9def5"
NEW_FILL = "#e3f6e5"
NEW_HEAD = "#bfe8c4"


def trim_whitespace(path, margin=40):
    """Crop the white border around the drawing, keeping a small margin."""
    from PIL import Image, ImageChops
    im = Image.open(path).convert("RGB")
    bbox = ImageChops.difference(im, Image.new("RGB", im.size, "white")).getbbox()
    if bbox:
        l, t, r, b = bbox
        im.crop((max(0, l - margin), max(0, t - margin), min(im.width, r + margin), min(im.height, b + margin))).save(path)


class Canvas:
    def __init__(self, w, h, scale=0.62):
        self.w, self.h = w, h
        self.fig = plt.figure(figsize=(w * scale, h * scale), dpi=200)
        self.ax = self.fig.add_axes([0, 0, 1, 1])
        self.ax.set_xlim(0, w)
        self.ax.set_ylim(0, h)
        self.ax.axis("off")
        self.ax.set_aspect("equal")

    def save(self, path):
        self.fig.savefig(path, dpi=200, facecolor="white")
        plt.close(self.fig)
        trim_whitespace(path)

    # ── primitives ───────────────────────────────────────────────
    def text(self, x, y, s, size=9, bold=False, ha="center", va="center", color=EDGE, italic=False, **kw):
        self.ax.text(x, y, s, fontsize=size, fontweight="bold" if bold else "normal", ha=ha, va=va,
                     color=color, style="italic" if italic else "normal", zorder=6, **kw)

    def rect(self, x, y, w, h, fill="white", lw=1.0, ls="-", round_=False, z=1, ec=EDGE):
        if round_:
            p = FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0,rounding_size=0.25", fc=fill, ec=ec, lw=lw, ls=ls, zorder=z)
        else:
            p = Rectangle((x, y), w, h, fc=fill, ec=ec, lw=lw, ls=ls, zorder=z)
        self.ax.add_patch(p)

    def frame(self, x, y, w, h, title, size=10):
        """System boundary / package frame with title at top-left."""
        self.rect(x, y, w, h, fill="#fbfcfe", lw=1.2, z=0)
        self.text(x + 0.3, y + h - 0.35, title, size=size, bold=True, ha="left", va="top")

    def arrow(self, p1, p2, style="-", head="open", lw=1.0, label=None, label_size=7.5, color=EDGE, label_off=(0, 0.18), label_t=0.5):
        (x1, y1), (x2, y2) = p1, p2
        self.ax.plot([x1, x2], [y1, y2], ls="--" if style == "--" else "-", color=color, lw=lw, zorder=3)
        ang = math.atan2(y2 - y1, x2 - x1)
        L = 0.28
        if head == "open":
            for s in (1, -1):
                a = ang + math.pi - s * 0.42
                self.ax.plot([x2, x2 + L * math.cos(a)], [y2, y2 + L * math.sin(a)], color=color, lw=lw, zorder=3)
        elif head == "filled":
            pts = [(x2, y2)] + [(x2 + L * math.cos(ang + math.pi - s * 0.35), y2 + L * math.sin(ang + math.pi - s * 0.35)) for s in (1, -1)]
            self.ax.add_patch(Polygon(pts, closed=True, fc=color, ec=color, zorder=4))
        elif head == "triangle":
            L = 0.38
            pts = [(x2, y2)] + [(x2 + L * math.cos(ang + math.pi - s * 0.45), y2 + L * math.sin(ang + math.pi - s * 0.45)) for s in (1, -1)]
            self.ax.add_patch(Polygon(pts, closed=True, fc="white", ec=color, lw=lw, zorder=4))
        if label:
            mx = x1 + (x2 - x1) * label_t + label_off[0]
            my = y1 + (y2 - y1) * label_t + label_off[1]
            self.text(mx, my, label, size=label_size, italic=True,
                      bbox=dict(fc="white", ec="none", pad=0.6))

    # ── use case ─────────────────────────────────────────────────
    def actor(self, x, y, label, size=9):
        ax = self.ax
        ax.add_patch(Ellipse((x, y + 0.95), 0.42, 0.42, fc="white", ec=EDGE, lw=1.2, zorder=4))
        ax.plot([x, x], [y + 0.74, y + 0.25], color=EDGE, lw=1.2, zorder=4)
        ax.plot([x - 0.4, x + 0.4], [y + 0.58, y + 0.58], color=EDGE, lw=1.2, zorder=4)
        ax.plot([x, x - 0.32], [y + 0.25, y - 0.2], color=EDGE, lw=1.2, zorder=4)
        ax.plot([x, x + 0.32], [y + 0.25, y - 0.2], color=EDGE, lw=1.2, zorder=4)
        self.text(x, y - 0.45, label, size=size, bold=True, va="top")
        return Node("actor", x, y + 0.45, 0.55, 0.75)

    def usecase(self, x, y, label, w=3.6, h=0.9, size=8, fill=UC_FILL):
        self.ax.add_patch(Ellipse((x, y), w, h, fc=fill, ec=EDGE, lw=1.0, zorder=4))
        self.text(x, y, label, size=size, wrap=True)
        return Node("ellipse", x, y, w / 2, h / 2)

    def box(self, x, y, w, h, label, fill="#eef3fa", size=8.5, bold=False, round_=True, ls="-"):
        self.rect(x - w / 2, y - h / 2, w, h, fill=fill, round_=round_, z=4, ls=ls)
        self.text(x, y, label, size=size, bold=bold)
        return Node("rect", x, y, w / 2, h / 2)

    def link(self, a, b, style="-", head=None, label=None, tip=False, **kw):
        p1 = a.edge_toward(b.cx, b.cy)
        p2 = b.edge_toward(a.cx, a.cy)
        if tip:  # attach to the near horizontal tip of b (avoids crossing neighbours)
            p2 = (b.cx - b.rx, b.cy) if a.cx < b.cx else (b.cx + b.rx, b.cy)
        if head is None:
            self.ax.plot([p1[0], p2[0]], [p1[1], p2[1]], ls=style, color=EDGE, lw=1.0, zorder=3)
            if label:
                self.text((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2 + 0.18, label, size=7, italic=True,
                          bbox=dict(fc="white", ec="none", pad=0.5))
        else:
            self.arrow(p1, p2, style=style, head=head, label=label, **kw)

    # ── class box ────────────────────────────────────────────────
    def cls(self, x, y, name, attrs, methods=(), w=4.2, size=7.2, new=False, stereo=None):
        """x,y = top-left. Returns Node."""
        lh = 0.36
        head_h = 0.55 + (0.3 if stereo else 0)
        h = head_h + lh * max(1, len(attrs)) + 0.15 + (lh * len(methods) + 0.15 if methods else 0)
        fill, head = (NEW_FILL, NEW_HEAD) if new else (CLS_FILL, CLS_HEAD)
        self.rect(x, y - h, w, h, fill=fill, z=4, lw=1.0)
        self.rect(x, y - head_h, w, head_h, fill=head, z=4, lw=1.0)
        if stereo:
            self.text(x + w / 2, y - 0.25, f"«{stereo}»", size=size - 0.5, italic=True)
            self.text(x + w / 2, y - 0.6, name, size=size + 1, bold=True)
        else:
            self.text(x + w / 2, y - head_h / 2, name, size=size + 1, bold=True)
        cy = y - head_h - 0.08
        for a in attrs:
            self.text(x + 0.12, cy - lh / 2, a, size=size, ha="left")
            cy -= lh
        if methods:
            cy -= 0.08
            self.ax.plot([x, x + w], [cy, cy], color=EDGE, lw=0.8, zorder=5)
            cy -= 0.07
            for m in methods:
                self.text(x + 0.12, cy - lh / 2, m, size=size, ha="left")
                cy -= lh
        return Node("rect", x + w / 2, y - h / 2, w / 2, h / 2)

    def rel(self, a, b, kind="assoc", m1=None, m2=None, label=None, via=None):
        """Orthogonal-ish relation between class nodes. kind: assoc|comp|gen|dep."""
        p1 = a.edge_toward(*(via[0] if via else (b.cx, b.cy)))
        p2 = b.edge_toward(*(via[-1] if via else (a.cx, a.cy)))
        pts = [p1] + (via or []) + [p2]
        ls = "--" if kind == "dep" else "-"
        for i in range(len(pts) - 1):
            self.ax.plot([pts[i][0], pts[i + 1][0]], [pts[i][1], pts[i + 1][1]], ls=ls, color=EDGE, lw=0.9, zorder=3)
        if kind == "comp":
            self._diamond(pts[0], pts[1])
        elif kind == "gen":
            self.arrow(pts[-2], pts[-1], head="triangle", style="-")
        elif kind == "dep":
            self.arrow(pts[-2], pts[-1], head="open", style="--")
        if m1:
            self._mult(pts[0], pts[1], m1, dist=0.85 if kind == "comp" else 0.45)
        if m2:
            self._mult(pts[-1], pts[-2], m2)
        if label:
            mx = (pts[0][0] + pts[-1][0]) / 2
            my = (pts[0][1] + pts[-1][1]) / 2
            self.text(mx, my + 0.15, label, size=6.8, italic=True, bbox=dict(fc="white", ec="none", pad=0.4))

    def _diamond(self, p, toward):
        ang = math.atan2(toward[1] - p[1], toward[0] - p[0])
        L, W = 0.42, 0.16
        a = (p[0], p[1])
        b = (p[0] + L / 2 * math.cos(ang) - W * math.sin(ang), p[1] + L / 2 * math.sin(ang) + W * math.cos(ang))
        c = (p[0] + L * math.cos(ang), p[1] + L * math.sin(ang))
        d = (p[0] + L / 2 * math.cos(ang) + W * math.sin(ang), p[1] + L / 2 * math.sin(ang) - W * math.cos(ang))
        self.ax.add_patch(Polygon([a, b, c, d], closed=True, fc=EDGE, ec=EDGE, zorder=5))

    def _mult(self, p, toward, s, dist=0.45):
        ang = math.atan2(toward[1] - p[1], toward[0] - p[0])
        ox = p[0] + dist * math.cos(ang) - 0.22 * math.sin(ang)
        oy = p[1] + dist * math.sin(ang) + 0.22 * math.cos(ang)
        self.text(ox, oy, s, size=7)


class Node:
    def __init__(self, kind, cx, cy, rx, ry):
        self.kind, self.cx, self.cy, self.rx, self.ry = kind, cx, cy, rx, ry

    def edge_toward(self, tx, ty):
        dx, dy = tx - self.cx, ty - self.cy
        if dx == 0 and dy == 0:
            return self.cx, self.cy
        if self.kind == "ellipse":
            t = 1 / math.sqrt((dx / self.rx) ** 2 + (dy / self.ry) ** 2)
            return self.cx + dx * t, self.cy + dy * t
        # rect / actor
        tx_ = self.rx / abs(dx) if dx else math.inf
        ty_ = self.ry / abs(dy) if dy else math.inf
        t = min(tx_, ty_)
        return self.cx + dx * t, self.cy + dy * t

    def side(self, where, offset=0.0):
        if where == "top":
            return (self.cx + offset, self.cy + self.ry)
        if where == "bottom":
            return (self.cx + offset, self.cy - self.ry)
        if where == "left":
            return (self.cx - self.rx, self.cy + offset)
        return (self.cx + self.rx, self.cy + offset)


# ── sequence diagram ─────────────────────────────────────────────
def sequence(path, participants, steps, title=None, col_w=4.2, row_h=0.62, size=7.6):
    """participants: list of (key, label, kind) kind in actor|box.
    steps: list of tuples:
      ("msg", from, to, label)          solid sync arrow
      ("ret", from, to, label)          dashed return
      ("self", who, label)              self call
      ("frag", kind, label, start_idx_marker)  handled via ("frag_start", kind, cond) / ("frag_else", cond) / ("frag_end",)
      ("note", who, text)
    """
    n = len(participants)
    weight = {"self": 2, "frag_start": 0.75, "frag_else": 0.75, "frag_end": 0.35}
    rows = sum(weight.get(s[0], 1) for s in steps) + 1.2
    W = n * col_w + 0.6
    H = rows * row_h + 2.4 + (0.6 if title else 0)
    c = Canvas(W, H, scale=0.55)
    xs = {p[0]: 0.3 + col_w * (i + 0.5) for i, p in enumerate(participants)}
    top = H - 0.3 - (0.6 if title else 0)
    if title:
        c.text(W / 2, H - 0.35, title, size=10, bold=True)
    head_h = 1.0
    for key, label, kind in participants:
        x = xs[key]
        if kind == "actor":
            c.actor(x, top - 1.05, "", size=8)
            c.text(x, top - 1.35, label, size=8, bold=True, va="top")
            ly = top - 1.75
        else:
            c.rect(x - col_w * 0.42, top - head_h, col_w * 0.84, head_h, fill=CLS_HEAD, z=4)
            c.text(x, top - head_h / 2, label, size=8, bold=True)
            ly = top - head_h
        c.ax.plot([x, x], [ly, 0.25], ls=(0, (4, 3)), color="#7a8794", lw=0.8, zorder=1)
    y = top - 2.15
    frag_stack = []
    for s in steps:
        k = s[0]
        if k in ("msg", "ret"):
            _, a, b, label = s
            x1, x2 = xs[a], xs[b]
            c.arrow((x1, y), (x2, y), style="--" if k == "ret" else "-", head="open" if k == "ret" else "filled", lw=0.9)
            c.text((x1 + x2) / 2, y + 0.17, label, size=size, va="bottom")
            y -= row_h
        elif k == "self":
            _, a, label = s
            x = xs[a]
            c.ax.plot([x, x + 0.6, x + 0.6], [y, y, y - row_h * 0.8], color=EDGE, lw=0.9, zorder=3)
            c.arrow((x + 0.6, y - row_h * 0.8), (x + 0.05, y - row_h * 0.8), head="filled", lw=0.9)
            c.text(x + 0.75, y - row_h * 0.4, label, size=size, ha="left")
            y -= row_h * 2
        elif k == "note":
            _, a, text_ = s
            x = xs[a]
            c.rect(x + 0.2, y - 0.42, col_w * 1.6, 0.6, fill="#fff8c4", z=4, lw=0.7)
            c.text(x + 0.3, y - 0.12, text_, size=size - 0.4, ha="left", italic=True)
            y -= row_h
        elif k == "frag_start":
            _, kind, cond = s
            frag_stack.append({"y": y + 0.2, "kind": kind, "cond": cond, "elses": []})
            y -= row_h * 0.75
        elif k == "frag_else":
            frag_stack[-1]["elses"].append((y + 0.25, s[1]))
            y -= row_h * 0.75
        elif k == "frag_end":
            f = frag_stack.pop()
            x0 = 0.35 + 0.1 * len(frag_stack)
            x1 = W - 0.35 - 0.1 * len(frag_stack)
            y1 = y + 0.25
            c.rect(x0, y1, x1 - x0, f["y"] - y1, fill="none", lw=0.9, z=2)
            c.rect(x0, f["y"] - 0.42, 1.25, 0.42, fill="#dfe6ee", z=3, lw=0.8)
            c.text(x0 + 0.62, f["y"] - 0.21, f["kind"], size=7.5, bold=True)
            c.text(x0 + 1.4, f["y"] - 0.21, f"[{f['cond']}]", size=7.2, ha="left", italic=True)
            for ey, cond in f["elses"]:
                c.ax.plot([x0, x1], [ey, ey], ls=(0, (5, 3)), color=EDGE, lw=0.8, zorder=2)
                c.text(x0 + 0.2, ey - 0.2, f"[{cond}]", size=7.2, ha="left", italic=True)
            y -= row_h * 0.35
    c.save(path)
