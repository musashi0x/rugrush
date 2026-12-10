"""gen_wanted_fx -- standalone procedural One Piece wanted-poster art & animated FX sprite generator.

Pure numpy + Pillow (no external claude-drawing dependency required) matching the exact RugRush
cel-shaded anime palette, brush-ink line weights, hard cel shadows, and sprite_common packing contract.

Generates:
  Statics (-> assets/art/):
    poster-wanted.png       640 x 900   Weathered One Piece parchment poster sheet (torn edges, creases, sepia rule)
    mugshot-bg.png          480 x 320   Vintage sepia halftone bounty portrait backdrop
    bounty-emblem.png       128 x 128   Hand-inked Berry-inspired SOL bounty currency glyph

  Sprites (-> assets/art/sprites/<name>.png + .json):
    fx-wind-gust            540 x 360 x 10 @ 20fps  Anime wind gust ribbons, curls & paper specks
    fx-poster-slam          420 x 260 x  8 @ 22fps  Pin-tack impact flash, ink ticks & dust puffs
    fx-speedlines-burst     480 x 640 x  8 @ 24fps  Boiling manga radial speedlines flash

Usage:
    python3 gen_wanted_fx.py
    RR_PREVIEW_DIR=/tmp/preview python3 gen_wanted_fx.py
"""
import json
import math
import os
import sys

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '..', 'assets', 'art'))
SPRITES = os.path.join(OUT, 'sprites')
MAX_SIDE = 2048

# Exact RugRush pirateTheme palette + authentic One Piece weathered kraft-sepia tones
SEA = '#0B1A33'
PARCH = '#E9D3A3'       # Warm aged One Piece kraft-parchment base
PARCH_LIGHT = '#F2E0B6' # Sun-bleached center highlight
PARCH_EDGE = '#D5B57B'  # Weathered tan border tone
PARCH_DEEP = '#B99256'  # Aged toasted kraft edge burn
PARCH_STAIN = '#9C733E' # Water/sea-spray sepia stain
SEPIA_INK = '#331F12'   # Authentic One Piece dark umber-sepia print ink
INK = '#14110F'
GOLD = '#FFB800'
GOLD_D = '#D98A00'
RED = '#D92B2B'
CYAN = '#38BDF8'
CYAN_D = '#1C8ED0'
IVORY = '#FFF9EC'
IVORY_D = '#E4D3AE'

SERIF_BOLD_CANDIDATES = (
    '/System/Library/Fonts/Supplemental/Times New Roman Bold.ttf',
    '/System/Library/Fonts/Supplemental/Georgia Bold.ttf',
    '/System/Library/Fonts/Supplemental/Baskerville.ttc',
)

TAU = 2.0 * math.pi


def hexc(h):
    h = h.lstrip('#')
    return np.array([int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4)], np.float32)


def smoothstep(a, b, x):
    t = np.clip((x - a) / max(b - a, 1e-6), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def shift(arr, dx, dy):
    dx, dy = int(round(dx)), int(round(dy))
    out = np.zeros_like(arr)
    H, W = arr.shape[:2]
    sx0, sx1 = max(0, -dx), min(W, W - dx)
    sy0, sy1 = max(0, -dy), min(H, H - dy)
    dx0, dx1 = max(0, dx), min(W, W + dx)
    dy0, dy1 = max(0, dy), min(H, H + dy)
    if sx1 > sx0 and sy1 > sy0:
        out[dy0:dy1, dx0:dx1] = arr[sy0:sy1, sx0:sx1]
    return out


def blur_f(arr, radius):
    if radius <= 0.1:
        return arr
    im = Image.fromarray(np.clip(arr * 255.0, 0, 255).astype(np.uint8), 'L')
    im = im.filter(ImageFilter.GaussianBlur(radius=radius))
    return np.asarray(im, np.float32) / 255.0


def fbm1d(n, freq, octaves, seed):
    rng = np.random.default_rng(seed)
    t = np.linspace(0, TAU, n, endpoint=False)
    acc = np.zeros(n, np.float32)
    amp = 1.0
    total = 0.0
    for o in range(octaves):
        k = max(1, int(round(freq * (2 ** o) / (2 ** (octaves - 1)))))
        ph = rng.uniform(0, TAU)
        acc += amp * np.sin(k * t + ph)
        total += amp
        amp *= 0.55
    return acc / max(total, 1e-6)


def value_noise2d(H, W, cell, seed):
    rng = np.random.default_rng(seed)
    gh = max(2, int(math.ceil(H / cell)) + 2)
    gw = max(2, int(math.ceil(W / cell)) + 2)
    grid = rng.random((gh, gw), dtype=np.float32)
    im = Image.fromarray((grid * 255).astype(np.uint8), 'L').resize((W, H), Image.BICUBIC)
    return np.asarray(im, np.float32) / 255.0


def to_image(rgb, a, s=1):
    """Premultiplied float layers -> RGBA PIL image, box-downsampled by s with clean zero alpha."""
    if s > 1:
        H, W = a.shape
        rgb = rgb.reshape(H // s, s, W // s, s, 3).mean((1, 3))
        a = a.reshape(H // s, s, W // s, s).mean((1, 3))
    a = np.clip(a, 0.0, 1.0)
    a8 = np.rint(a * 255.0).astype(np.uint8)
    col = np.where(a[..., None] > 1e-4, rgb / np.maximum(a[..., None], 1e-4), 0.0)
    out = np.dstack([np.rint(np.clip(col, 0.0, 1.0) * 255.0).astype(np.uint8), a8])
    out[a8 == 0] = 0
    return Image.fromarray(out, 'RGBA')


def clear_margin(img, m=4):
    if not m:
        return img
    A = np.array(img)
    A[:m] = 0
    A[-m:] = 0
    A[:, :m] = 0
    A[:, -m:] = 0
    return Image.fromarray(A, 'RGBA')


def empty_frame(W, H):
    return Image.new('RGBA', (W, H), (0, 0, 0, 0))


class CelCanvas:
    """Supersampled cel-shaded renderer with opaque flat fills, cel shade crescents, and hand-inked strokes."""

    def __init__(self, W, H, s=3, seed=1):
        self.w0, self.h0, self.s = W, H, s
        self.W, self.H = W * s, H * s
        self.rng = np.random.default_rng(seed)
        self.rgb = np.zeros((self.H, self.W, 3), np.float32)
        self.a = np.zeros((self.H, self.W), np.float32)

    def _over(self, mask, colour, alpha=1.0):
        m = np.clip(mask * alpha, 0.0, 1.0)
        c = hexc(colour) if isinstance(colour, str) else np.asarray(colour, np.float32)
        self.rgb = self.rgb * (1.0 - m[..., None]) + c[None, None, :] * m[..., None]
        self.a = self.a * (1.0 - m) + m

    def poly_mask(self, pts):
        im = Image.new('L', (self.W, self.H), 0)
        d = ImageDraw.Draw(im)
        P = [(float(x) * self.s, float(y) * self.s) for x, y in pts]
        if len(P) >= 3:
            d.polygon(P, fill=255)
        return np.asarray(im, np.float32) / 255.0

    def stroke_mask(self, pts, w0, w1=None, closed=False, jitter=0.35):
        """Variable-width brush stroke along polyline (design units)."""
        P = np.asarray(pts, np.float32)
        if len(P) < 2:
            return np.zeros((self.H, self.W), np.float32)
        if closed:
            P = np.vstack([P, P[:1]])
        # Resample densely so width taper and jitter stay silky smooth
        seg = np.hypot(np.diff(P[:, 0]), np.diff(P[:, 1]))
        total = float(seg.sum())
        if total < 1e-4:
            return np.zeros((self.H, self.W), np.float32)
        steps = max(12, int(math.ceil(total * 1.4)))
        cum = np.concatenate([[0.0], np.cumsum(seg)])
        u = np.linspace(0.0, total, steps)
        xs = np.interp(u, cum, P[:, 0])
        ys = np.interp(u, cum, P[:, 1])
        Q = np.stack([xs, ys], 1)

        if jitter > 0:
            t = np.linspace(0.0, 1.0, steps)
            d = np.gradient(Q, axis=0)
            ln = np.hypot(d[:, 0], d[:, 1])[:, None] + 1e-6
            nrm = np.stack([-d[:, 1], d[:, 0]], 1) / ln
            ph1, ph2 = self.rng.uniform(0, TAU), self.rng.uniform(0, TAU)
            wob = (np.sin(TAU * 2.5 * t + ph1) * 0.6 + np.sin(TAU * 6.0 * t + ph2) * 0.4) * jitter
            Q = Q + nrm * wob[:, None]

        im = Image.new('L', (self.W, self.H), 0)
        d = ImageDraw.Draw(im)
        s = self.s
        for i in range(steps):
            frac = i / max(1, steps - 1)
            if callable(w0):
                w = float(w0(frac))
            elif w1 is not None:
                w = w0 + (w1 - w0) * frac
            else:
                # Slight organic brush pressure modulation
                w = w0 * (0.92 + 0.16 * math.sin(math.pi * frac + 0.4))
            r = max(0.5, w * 0.5 * s)
            x, y = float(Q[i, 0]) * s, float(Q[i, 1]) * s
            d.ellipse([x - r, y - r, x + r, y + r], fill=255)
        return np.asarray(im, np.float32) / 255.0

    def fill_shape(self, pts, fill, shade=None, shade_off=(4, 5), ink=INK, ink_w=4.5, closed=True):
        m = self.poly_mask(pts)
        self._over(m, fill)
        if shade:
            sh = m * (1.0 - shift(m, shade_off[0] * self.s, shade_off[1] * self.s))
            self._over(sh, shade)
        if ink and ink_w > 0:
            ol = self.stroke_mask(pts, ink_w, closed=closed, jitter=0.35)
            self._over(ol, ink)
        return m

    def fill_mask(self, m, fill, shade=None, shade_off=(4, 5), ink=INK, ink_w=4.5):
        self._over(m, fill)
        if shade:
            sh = m * (1.0 - shift(m, shade_off[0] * self.s, shade_off[1] * self.s))
            self._over(sh, shade)
        if ink and ink_w > 0:
            # Dilated silhouette minus interior = crisp uniform ink border
            r = max(1, int(round(ink_w * 0.5 * self.s)))
            im = Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8), 'L')
            dil = np.asarray(im.filter(ImageFilter.MaxFilter(2 * r + 1)), np.float32) / 255.0
            ero = np.asarray(im.filter(ImageFilter.MinFilter(max(3, 2 * max(1, r // 2) + 1))), np.float32) / 255.0
            rim = np.clip(dil - ero * 0.95, 0.0, 1.0)
            self._over(rim, ink)
        return m

    def stroke(self, pts, w0, w1=None, colour=INK, closed=False, jitter=0.35, alpha=1.0):
        m = self.stroke_mask(pts, w0, w1=w1, closed=closed, jitter=jitter)
        self._over(m, colour, alpha=alpha)

    def render(self, drop=None, drop_col=INK, margin=0):
        rgb, a = self.rgb.copy(), self.a.copy()
        if drop:
            sa = shift(a, drop[0] * self.s, drop[1] * self.s)
            sa = smoothstep(0.35, 0.65, sa)
            rgb = rgb + hexc(drop_col)[None, None, :] * (sa * (1.0 - a))[..., None]
            a = a + sa * (1.0 - a)
        img = to_image(rgb, a, self.s)
        return clear_margin(img, margin) if margin else img


def ribbon_poly(centerline, half_widths):
    """Turn centerline + half-width array into a closed polygon."""
    C = np.asarray(centerline, np.float32)
    hw = np.asarray(half_widths, np.float32)[:, None]
    T = np.gradient(C, axis=0)
    L = np.hypot(T[:, 0], T[:, 1])[:, None] + 1e-6
    N = np.stack([-T[:, 1], T[:, 0]], 1) / L
    left = C + N * hw
    right = (C - N * hw)[::-1]
    return np.vstack([left, right])


def quad_bezier(p0, p1, p2, n=32):
    t = np.linspace(0.0, 1.0, n)[:, None]
    p0, p1, p2 = np.asarray(p0, np.float32), np.asarray(p1, np.float32), np.asarray(p2, np.float32)
    return (1 - t) ** 2 * p0 + 2 * (1 - t) * t * p1 + t ** 2 * p2


def cubic_bezier(p0, p1, p2, p3, n=40):
    t = np.linspace(0.0, 1.0, n)[:, None]
    p0, p1, p2, p3 = (np.asarray(p, np.float32) for p in (p0, p1, p2, p3))
    return ((1 - t) ** 3 * p0 + 3 * (1 - t) ** 2 * t * p1 +
            3 * (1 - t) * t ** 2 * p2 + t ** 3 * p3)


def spiral_tail(cx, cy, r_start, r_end, ang_start, ang_end, n=36):
    t = np.linspace(0.0, 1.0, n)
    r = r_start + (r_end - r_start) * (t ** 0.85)
    a = ang_start + (ang_end - ang_start) * t
    return np.stack([cx + r * np.cos(a), cy + r * np.sin(a)], 1).astype(np.float32)


def disc_pts(cx, cy, rx, ry=None, rot=0.0, n=36):
    ry = rx if ry is None else ry
    th = np.linspace(0.0, TAU, n, endpoint=False)
    x = rx * np.cos(th)
    y = ry * np.sin(th)
    r = math.radians(rot)
    cr, sr = math.cos(r), math.sin(r)
    return np.stack([cx + x * cr - y * sr, cy + x * sr + y * cr], 1).astype(np.float32)


def puff_mask(c, cx, cy, r, lobes=6, rot=0.0, seed=1):
    """Authentic anime smoke/cloud puff built from an overlapping union of smooth circles."""
    rng = np.random.default_rng(seed)
    im = Image.new('L', (c.W, c.H), 0)
    d = ImageDraw.Draw(im)
    s = c.s
    def disc(x, y, rad):
        d.ellipse([(x - rad) * s, (y - rad) * s, (x + rad) * s, (y + rad) * s], fill=255)
    disc(cx, cy, r * 0.68)
    for k in range(lobes):
        a = math.radians(rot) + (k + rng.uniform(-0.18, 0.18)) * TAU / lobes
        lr = r * rng.uniform(0.38, 0.54)
        dist = r * rng.uniform(0.42, 0.56)
        disc(cx + dist * math.cos(a), cy + dist * 0.82 * math.sin(a), lr)
    return np.asarray(im, np.float32) / 255.0


def cumulus_mask(c, cx, base_y, width, height, seed=1):
    """Classic One Piece Grand Line cumulus cloud: flat base along the horizon, billowing domes on top."""
    rng = np.random.default_rng(seed)
    im = Image.new('L', (c.W, c.H), 0)
    d = ImageDraw.Draw(im)
    s = c.s
    # Main overlapping domes arranged in an arch
    specs = [
        (-0.36, 0.18, 0.24),
        (-0.16, 0.42, 0.31),
        (0.06, 0.54, 0.34),
        (0.26, 0.36, 0.27),
        (0.40, 0.16, 0.20),
    ]
    for ox, oy, rr in specs:
        px = cx + ox * width + rng.uniform(-4, 4)
        py = base_y - oy * height + rng.uniform(-3, 3)
        rad = rr * width * rng.uniform(0.92, 1.08)
        d.ellipse([(px - rad) * s, (py - rad) * s, (px + rad) * s, (py + rad) * s], fill=255)
    # Flat bottom clip along base_y
    m = np.asarray(im, np.float32) / 255.0
    yy = np.arange(c.H, dtype=np.float32)[:, None]
    m *= (yy <= base_y * s).astype(np.float32)
    return m


def star4_pts(cx, cy, r, rot=0.0, n=64):
    t = np.linspace(0.0, TAU, n, endpoint=False)
    c, s = np.cos(t), np.sin(t)
    x = np.sign(c) * (np.abs(c) ** 3) * r * 0.85
    y = np.sign(s) * (np.abs(s) ** 3) * r * 1.15
    a = math.radians(rot)
    ca, sa = math.cos(a), math.sin(a)
    return np.stack([cx + x * ca - y * sa, cy + x * sa + y * ca], 1).astype(np.float32)


# ==============================================================================
# 1. poster-wanted.png  (640 x 900) — Authentic One Piece aged parchment sheet
# ==============================================================================
def worn_rect_pts(x0, y0, x1, y1, amp=2.8, tears=None, seed=7):
    """Perimeter of a weathered paper rectangle with organic wobble and notched paper tears."""
    # Sample perimeter evenly
    step = 4.0
    top = np.stack([np.arange(x0, x1, step), np.full(int(math.ceil((x1 - x0) / step)), y0)], 1)
    right = np.stack([np.full(int(math.ceil((y1 - y0) / step)), x1), np.arange(y0, y1, step)], 1)
    bot = np.stack([np.arange(x1, x0, -step), np.full(int(math.ceil((x1 - x0) / step)), y1)], 1)
    left = np.stack([np.full(int(math.ceil((y1 - y0) / step)), x0), np.arange(y1, y0, -step)], 1)
    P = np.vstack([top, right, bot, left]).astype(np.float32)
    n = len(P)

    # Inward normal per side
    inw = np.zeros_like(P)
    n0 = len(top)
    n1 = n0 + len(right)
    n2 = n1 + len(bot)
    inw[:n0] = (0.0, 1.0)
    inw[n0:n1] = (-1.0, 0.0)
    inw[n1:n2] = (0.0, -1.0)
    inw[n2:] = (1.0, 0.0)

    disp = amp * (0.5 + 0.5 * fbm1d(n, 30, 4, seed))
    if tears:
        for frac, width_pts, depth in tears:
            idx = int(round(frac * n)) % n
            for k in range(-width_pts, width_pts + 1):
                fall = 1.0 - abs(k) / (width_pts + 1.0)
                disp[(idx + k) % n] += depth * (fall ** 1.3)
    return P + inw * disp[:, None]


def gen_poster_wanted():
    """Authentic One Piece kraft-parchment bounty poster sheet:
    raw weathered paper with NO outer rectangular border box (just like real One Piece posters!),
    subtle horizontal parchment grain, toasted sepia vignette, corner creases, and natural torn nicks.
    """
    W, H, s = 640, 900, 2
    c = CelCanvas(W, H, s=s, seed=101)
    e0, e1x, e1y = 11, W - 17, H - 17

    # Authentic weathered One Piece paper silhouette with organic tattered edge bites
    tears = [
        (0.05, 5, 13.0),    # top-left ragged tear
        (0.16, 3, 7.5),     # top-right small nick
        (0.28, 4, 11.0),    # right upper bite
        (0.44, 6, 15.0),    # right lower rip
        (0.56, 4, 10.0),    # bottom-right nick
        (0.68, 6, 14.5),    # bottom center-left rip
        (0.82, 5, 12.0),    # left lower tear
        (0.92, 4, 9.0),     # left upper nick
    ]
    outer = worn_rect_pts(e0, e0, e1x, e1y, amp=3.4, tears=tears, seed=17)
    sheet_m = c.poly_mask(outer)

    # Warm sun-bleached center graduating to richer kraft-tan parchment
    yy, xx = np.mgrid[0:c.H, 0:c.W].astype(np.float32)
    u = xx / c.W
    v = yy / c.H
    radial = np.hypot((u - 0.5) * 1.9, (v - 0.48) * 1.85)
    c._over(sheet_m, PARCH)
    c._over(sheet_m * (1.0 - smoothstep(0.15, 0.95, radial)), PARCH_LIGHT, alpha=0.55)

    # Subtle horizontal kraft paper-fiber streaks + organic parchment mottling
    n_big = value_noise2d(c.H, c.W, 92 * s, seed=201)
    n_med = value_noise2d(c.H, c.W, 28 * s, seed=202)
    # Horizontal fiber grain (wider x cells than y cells)
    rng_f = np.random.default_rng(209)
    fiber_grid = rng_f.random((max(4, c.H // (4 * s)), max(4, c.W // (48 * s))), dtype=np.float32)
    fiber = np.asarray(
        Image.fromarray((fiber_grid * 255).astype(np.uint8), 'L').resize((c.W, c.H), Image.BICUBIC),
        np.float32,
    ) / 255.0
    mottle = np.clip(0.50 * n_big + 0.28 * n_med + 0.22 * fiber, 0.0, 1.0)
    c._over(sheet_m * smoothstep(0.38, 0.84, mottle), PARCH_EDGE, alpha=0.52)
    c._over(sheet_m * smoothstep(0.62, 0.94, n_big * 0.7 + fiber * 0.3), PARCH_DEEP, alpha=0.22)

    # Soft weathered toasted kraft rim around all four edges (classic One Piece aged edge burn)
    inner_wide = worn_rect_pts(e0 + 42, e0 + 44, e1x - 42, e1y - 44, amp=16.0, seed=27)
    wide_ring = sheet_m * (1.0 - blur_f(c.poly_mask(inner_wide), 18.0 * s))
    c._over(wide_ring, PARCH_EDGE, alpha=0.68)

    inner_tight = worn_rect_pts(e0 + 14, e0 + 14, e1x - 14, e1y - 14, amp=6.5, seed=31)
    edge_burn = sheet_m * (1.0 - blur_f(c.poly_mask(inner_tight), 5.0 * s))
    c._over(edge_burn, PARCH_DEEP, alpha=0.65)

    # Organic sea-spray / coffee age stains near corners and edges
    stains = [
        (58, 56, 56, 36, -16, 0.34),
        (W - 62, 72, 46, 52, 20, 0.30),
        (56, H - 70, 52, 58, 14, 0.36),
        (W - 72, H - 60, 62, 38, -12, 0.38),
        (W * 0.5, 24, 52, 20, 0, 0.24),
        (W - 36, H * 0.45, 24, 54, 6, 0.26),
        (34, H * 0.62, 22, 48, -8, 0.24),
    ]
    for idx, (sx, sy, rx, ry, rot, al) in enumerate(stains):
        pts = disc_pts(sx, sy, rx, ry, rot=rot, n=48)
        ctr = np.array([sx, sy], np.float32)
        d = pts - ctr
        wob = 1.0 + 0.18 * fbm1d(len(pts), 9, 3, 50 + idx)
        sm = blur_f(c.poly_mask(ctr + d * wob[:, None]), 5.5 * s) * sheet_m
        c._over(sm, PARCH_STAIN, alpha=al)

    # Subtle crumpled paper fold lines (upper-left corner fold + lower-right crease + faint mid fold)
    c.stroke([(22, 188), (118, 92), (218, 20)], 2.4, colour=PARCH_STAIN, alpha=0.34, jitter=0.5)
    c.stroke([(24, 191), (120, 95), (220, 23)], 1.5, colour=PARCH_LIGHT, alpha=0.42, jitter=0.3)
    c.stroke([(W - 220, H - 20), (W - 115, H - 118), (W - 22, H - 216)], 2.4, colour=PARCH_STAIN, alpha=0.34, jitter=0.5)
    c.stroke([(W - 218, H - 17), (W - 113, H - 115), (W - 20, H - 213)], 1.5, colour=PARCH_LIGHT, alpha=0.38, jitter=0.3)
    # Very faint horizontal mid-poster fold line (posters were folded in News Coo delivery!)
    c.stroke([(24, H * 0.52), (W * 0.5, H * 0.524), (W - 26, H * 0.518)], 1.8, colour=PARCH_STAIN, alpha=0.16, jitter=0.4)

    # Tiny paper tear cracks starting cleanly from the biggest outer notches
    c.stroke([(e1x - 10, 396), (e1x - 30, 404)], 2.0, colour=SEPIA_INK, alpha=0.55, jitter=0.25)
    c.stroke([(196, e1y - 9), (206, e1y - 28)], 2.0, colour=SEPIA_INK, alpha=0.55, jitter=0.25)
    c.stroke([(e0 + 8, 668), (e0 + 26, 674)], 1.8, colour=SEPIA_INK, alpha=0.48, jitter=0.25)

    # Bold anime cel-shaded outer paper outline + hard cel drop shadow (NO inner box!)
    c.stroke(outer, 6.2, colour=INK, closed=True, jitter=0.42)

    return c.render(drop=(6, 7), drop_col=INK)


# ==============================================================================
# 1b. Authentic One Piece distressed woodblock Roman-serif lettering PNGs
# ==============================================================================
def _load_serif_font(px_size):
    for path in SERIF_BOLD_CANDIDATES:
        if os.path.exists(path):
            return ImageFont.truetype(path, int(round(px_size)))
    return ImageFont.load_default()


def _render_woodblock_text(text, W, H, font_px, stretch_y=1.36, tracking=0.0, colour=SEPIA_INK, seed=701):
    """Render classic One Piece vertically-stretched Roman serif lettering with subtle weathered
    woodblock ink grain so it looks genuinely printed onto aged kraft parchment."""
    s = 3
    Ww, Hw = W * s, H * s
    font = _load_serif_font(font_px * s)

    # Measure individual glyphs with custom tracking
    tmp = Image.new('L', (Ww * 2, Hw * 2), 0)
    td = ImageDraw.Draw(tmp)
    chars = list(text)
    advs = [td.textlength(ch, font=font) for ch in chars]
    track_px = tracking * font_px * s
    total_w = sum(advs) + track_px * max(0, len(chars) - 1)

    # Draw unstretched on tall scratch canvas
    raw_h = int(round(Hw * 1.4))
    raw_w = max(Ww, int(math.ceil(total_w)) + 60 * s)
    canvas = Image.new('L', (raw_w, raw_h), 0)
    cd = ImageDraw.Draw(canvas)
    x = (raw_w - total_w) * 0.5
    y = raw_h * 0.5
    for ch, adv in zip(chars, advs):
        cd.text((x, y), ch, font=font, fill=255, anchor='lm')
        x += adv + track_px

    # Crop tight around rendered ink
    arr = np.asarray(canvas, np.float32) / 255.0
    ys, xs = np.nonzero(arr > 0.05)
    y0, y1 = int(ys.min()), int(ys.max()) + 1
    x0, x1 = int(xs.min()), int(xs.max()) + 1
    crop = Image.fromarray((arr[y0:y1, x0:x1] * 255).astype(np.uint8), 'L')

    # Apply iconic One Piece vertical stretch (Times Bold stretched tall!), then fit cleanly into (Ww, Hw)
    cw, ch_ = crop.size
    stretched_h = int(round(ch_ * stretch_y))
    pad_x, pad_y = 10 * s, 8 * s
    fit_scale = min((Ww - 2 * pad_x) / max(1, cw), (Hw - 2 * pad_y) / max(1, stretched_h))
    tw = max(1, int(round(cw * fit_scale)))
    th = max(1, int(round(stretched_h * fit_scale)))
    fitted = crop.resize((tw, th), Image.BICUBIC)

    placed = Image.new('L', (Ww, Hw), 0)
    placed.paste(fitted, ((Ww - tw) // 2, (Hw - th) // 2))
    m = np.asarray(placed, np.float32) / 255.0

    # Subtle weathered woodblock print tooth (micro ink breaks & uneven press, still super sharp!)
    tooth = value_noise2d(Hw, Ww, 3.2 * s, seed=seed)
    press = value_noise2d(Hw, Ww, 26.0 * s, seed=seed + 1)
    # Keep solid core (~86–98% ink coverage) with authentic dry-ink texture on edges/specks
    ink_cov = np.clip(0.84 + 0.24 * press + 0.14 * (tooth - 0.5), 0.72, 1.0)
    pits = smoothstep(0.10, 0.19, tooth)
    a = np.clip(m * ink_cov * (0.86 + 0.14 * pits), 0.0, 1.0)
    rgb = hexc(colour)[None, None, :] * a[..., None]
    return clear_margin(to_image(rgb, a, s), 3)


def gen_wanted_title():
    """Massive iconic One Piece W A N T E D woodblock serif masthead."""
    return _render_woodblock_text('WANTED', 600, 136, font_px=96, stretch_y=1.42, tracking=0.055, seed=711)


def gen_wanted_sub():
    """Classic One Piece DEAD OR ALIVE cadence -> PUMP OR DUMP in Roman serif capitals."""
    return _render_woodblock_text('PUMP OR DUMP', 560, 62, font_px=42, stretch_y=1.18, tracking=0.14, seed=721)


def gen_wanted_marine():
    """Classic One Piece MARINE-style bottom-right serif stamp -> RUGRUSH."""
    return _render_woodblock_text('RUGRUSH', 260, 44, font_px=28, stretch_y=1.12, tracking=0.18, seed=731)


# ==============================================================================
# 2. mugshot-bg.png  (480 x 320) — Vintage sepia bounty mugshot backdrop
# ==============================================================================
def gen_mugshot_bg():
    W, H, s = 480, 320, 2
    c = CelCanvas(W, H, s=s, seed=202)
    yy, xx = np.mgrid[0:c.H, 0:c.W].astype(np.float32)
    u = xx / c.W
    v = yy / c.H

    # Warm vintage sepia sky gradient
    top_col = hexc('#EAD5A6')
    bot_col = hexc('#CFA96D')
    grad = top_col[None, None, :] * (1.0 - v[..., None]) + bot_col[None, None, :] * v[..., None]
    c.rgb = grad
    c.a = np.ones((c.H, c.W), np.float32)

    # Subtle radial sunburst beams from upper-center (classic One Piece sky behind pirate portraits)
    cx, cy = c.W * 0.5, c.H * 0.56
    ang = np.arctan2(yy - cy, xx - cx)
    beams = smoothstep(0.15, 0.85, 0.5 + 0.5 * np.sin(ang * 14.0))
    dist = np.hypot((xx - cx) / (c.W * 0.55), (yy - cy) / (c.H * 0.65))
    beam_mask = beams * smoothstep(0.15, 0.95, dist) * (1.0 - smoothstep(0.75, 1.35, dist))
    c._over(beam_mask, '#F7E7C2', alpha=0.35)

    # Distant One Piece Grand Line cumulus clouds resting cleanly along the sea horizon
    horizon_y = H * 0.82
    for cx_c, cw, ch, sd in ((102, 195, 118, 11), (382, 215, 128, 13)):
        cm = cumulus_mask(c, cx_c, horizon_y, cw, ch, seed=sd)
        c._over(cm, '#F5E5C0', alpha=0.52)
        # Soft shaded belly along the lower third of each cloud
        sh = cm * (1.0 - shift(cm, 0, -14 * s))
        c._over(sh, '#D8B97F', alpha=0.36)
        # Subtle vintage outline along the cloud top
        im = Image.fromarray((np.clip(cm, 0, 1) * 255).astype(np.uint8), 'L')
        rim = (np.asarray(im.filter(ImageFilter.MaxFilter(5)), np.float32) -
               np.asarray(im.filter(ImageFilter.MinFilter(3)), np.float32)) / 255.0
        c._over(np.clip(rim, 0, 1), '#9B7544', alpha=0.30)

    # Distant calm sea horizon band at bottom 18%
    sea_m = (v > 0.82).astype(np.float32)
    c._over(sea_m, '#BE975B', alpha=0.46)
    c.stroke([(0, horizon_y), (W, horizon_y)], 2.2, colour='#8A6436', alpha=0.52, jitter=0.3)

    # Fine vintage halftone dot screen + paper grain
    grid_x = (xx % (6 * s)) / (6 * s) - 0.5
    grid_y = (yy % (6 * s)) / (6 * s) - 0.5
    dot = (np.hypot(grid_x, grid_y) < 0.24).astype(np.float32)
    vig = smoothstep(0.45, 1.15, np.hypot((u - 0.5) * 2.0, (v - 0.5) * 2.0))
    c._over(dot * vig, '#7A562C', alpha=0.16)

    # Soft sepia edge vignette
    c._over(vig, '#7A562C', alpha=0.32)

    # Crisp 2px transparent outer padding so check_assets sees clean zero corners
    img = c.render()
    return clear_margin(img, 2)


# ==============================================================================
# 3. bounty-emblem.png  (128 x 128) — Hand-inked One Piece Berry-style currency glyph
# ==============================================================================
def gen_bounty_emblem():
    W, H, s = 128, 128, 4
    c = CelCanvas(W, H, s=s, seed=303)

    # Classic One Piece Berry "B" silhouette with twin vertical currency bars + serif spurs,
    # rendered in rich dark sepia-ink with subtle aged gold highlight stroke inside so it pops
    # unmistakably like the Berry symbol on One Piece bounty posters!
    ink = SEPIA_INK

    # Left spine of the Berry B
    spine = [(38, 22), (38, 106)]
    c.stroke(spine, 13.5, colour=ink, jitter=0.22)
    # Top and bottom classic serif feet
    c.stroke([(24, 22), (56, 22)], 9.5, colour=ink, jitter=0.18)
    c.stroke([(24, 106), (56, 106)], 9.5, colour=ink, jitter=0.18)

    # Upper bowl of the Berry B
    upper = cubic_bezier((42, 22), (96, 20), (96, 60), (42, 61), n=36)
    c.stroke(upper, 11.5, colour=ink, jitter=0.22)

    # Lower bowl (slightly wider, iconic Berry proportion)
    lower = cubic_bezier((42, 61), (104, 60), (104, 107), (42, 106), n=40)
    c.stroke(lower, 12.2, colour=ink, jitter=0.22)

    # Twin vertical Berry currency bars cutting cleanly through top & bottom
    for bx in (53, 69):
        c.stroke([(bx, 9), (bx, 119)], 6.4, colour=ink, jitter=0.18)

    # Subtle hand-carved woodblock glint inside the spine so it feels printed, not sterile vector
    c.stroke([(35, 32), (35, 52)], 2.2, colour=PARCH, alpha=0.45, jitter=0.15)
    c.stroke([(35, 72), (35, 95)], 2.2, colour=PARCH, alpha=0.45, jitter=0.15)

    return c.render(margin=4)


# ==============================================================================
# 4. fx-wind-gust  (540 x 360, 10 frames @ 20fps, loop=False)
# ==============================================================================
def wind_gust_frame(f, total=10):
    W, H = 540, 360
    if f == total - 1:
        return empty_frame(W, H)

    c = CelCanvas(W, H, s=2, seed=4000 + f)
    u = f / (total - 2)  # 0.0 .. 1.0 across frames 0..8

    def draw_wind_ribbon(pts, max_w, fill=IVORY, shade=CYAN, ink_w=4.2):
        n = len(pts)
        t = np.linspace(0.0, 1.0, n)
        # Taper cleanly to pointed anime tips on both ends
        hw = max_w * 0.5 * (np.sin(math.pi * t) ** 0.72)
        poly = ribbon_poly(pts, hw)
        m = c.fill_shape(poly, fill, shade=shade, shade_off=(0, 3.2), ink=INK, ink_w=ink_w)
        return m

    # Main sweeping gust ribbon (enters crisply from the left, blooms into a dramatic One Piece spiral)
    x_head = 115 + 395 * smoothstep(0.0, 0.76, u)
    x_tail = 24 + 448 * smoothstep(0.24, 1.0, u)

    if x_head - x_tail > 28:
        y_base = 148 - 20 * math.sin(math.pi * u)
        ts = np.linspace(0.0, 1.0, 44)
        xs = x_tail + (x_head - x_tail) * ts
        ys = y_base + 22 * np.sin(ts * math.pi * 1.3 - u * 1.9) - 18 * ts
        main_pts = np.stack([xs, ys], 1)
        # Iconic One Piece wind-spiral curl at the leading head (frames 1..7)
        if 0.12 <= u <= 0.88:
            curl_r = 36.0 * math.sin(math.pi * (u - 0.12) / 0.76) ** 0.75
            hx, hy = main_pts[-1]
            cx_s, cy_s = hx - 4, hy - curl_r
            sp = spiral_tail(cx_s, cy_s, curl_r, curl_r * 0.16, math.pi * 0.5, -math.pi * 1.85, n=32)
            main_pts = np.vstack([main_pts, sp[1:]])
        w_main = 26.0 * math.sin(math.pi * np.clip(0.14 + u * 0.86, 0.08, 0.96)) ** 0.5
        draw_wind_ribbon(main_pts, max(7.0, w_main), fill=IVORY, shade=CYAN, ink_w=4.6)

    # Lower fast breeze ribbon (counter-curling downward spiral for dynamic anime balance)
    x2_head = 76 + 436 * smoothstep(0.06, 0.88, u)
    x2_tail = 20 + 468 * smoothstep(0.30, 1.0, u)
    if x2_head - x2_tail > 26:
        ts = np.linspace(0.0, 1.0, 36)
        xs = x2_tail + (x2_head - x2_tail) * ts
        ys = 244 + 18 * np.cos(ts * math.pi * 1.2 + u * 2.0) - 22 * ts
        pts2 = np.stack([xs, ys], 1)
        if 0.22 <= u <= 0.92:
            curl_r = 26.0 * math.sin(math.pi * (u - 0.22) / 0.70) ** 0.8
            hx, hy = pts2[-1]
            sp = spiral_tail(hx - 2, hy + curl_r, curl_r, curl_r * 0.18, -math.pi * 0.5, math.pi * 1.55, n=26)
            pts2 = np.vstack([pts2, sp[1:]])
        w2 = 19.0 * math.sin(math.pi * np.clip(0.1 + u * 0.9, 0.1, 0.96)) ** 0.55
        draw_wind_ribbon(pts2, max(5.5, w2), fill=IVORY, shade=IVORY_D, ink_w=4.0)

    # Mid thin speed-streak whip (frames 1..6)
    if 1 <= f <= 6:
        v = (f - 1) / 5.0
        sx0 = 40 + 260 * v
        sx1 = min(W - 22, sx0 + 185 * (1.0 - 0.35 * v))
        sy = 186 - 14 * v
        pts3 = quad_bezier((sx0, sy + 12), ((sx0 + sx1) * 0.5, sy - 14), (sx1, sy - 4), n=22)
        draw_wind_ribbon(pts3, 10.5 * (1.0 - 0.45 * v), fill=CYAN, shade=CYAN_D, ink_w=3.2)

    # Fluttering tiny parchment specks & wind dust dots tumbling with the gust
    specks = [
        (0.05, 85, 110, 390, 62, 13, 210),
        (0.12, 65, 250, 440, 172, 11, -180),
        (0.20, 110, 190, 485, 128, 9, 260),
        (0.08, 120, 290, 420, 235, 8, -240),
        (0.28, 150, 82, 498, 42, 10, 190),
    ]
    for t0, x0, y0, x1, y1, sz, spin in specks:
        su = (u - t0) / max(0.01, 0.78 - t0)
        if 0.0 < su < 1.0:
            px = x0 + (x1 - x0) * smoothstep(0.0, 1.0, su)
            py = y0 + (y1 - y0) * su - 24 * math.sin(math.pi * su)
            sc = math.sin(math.pi * su) ** 0.5
            ang = math.radians(spin * su)
            ca, sa = math.cos(ang), math.sin(ang)
            # Small fluttering paper diamond/scrap
            loc = np.array([[-sz * 0.7, -sz * 0.4], [sz * 0.7, -sz * 0.3], [sz * 0.6, sz * 0.45], [-sz * 0.55, sz * 0.35]], np.float32) * sc
            rot = np.stack([px + loc[:, 0] * ca - loc[:, 1] * sa, py + loc[:, 0] * sa + loc[:, 1] * ca], 1)
            c.fill_shape(rot, PARCH, shade=PARCH_EDGE, shade_off=(2, 2), ink=INK, ink_w=2.8)

    # Crisp anime motion ticks trailing the breeze
    if 1 <= f <= 5:
        for k, (tx, ty, ln) in enumerate(((120 + f * 48, 72, 34), (170 + f * 52, 292, 40), (72 + f * 56, 168, 28))):
            if tx + ln < W - 16:
                c.stroke([(tx, ty), (tx + ln, ty - 6)], 3.4, 1.0, colour=INK, jitter=0.2)

    return c.render(drop=(3, 4), drop_col=INK, margin=4)


# ==============================================================================
# 5. fx-poster-slam  (420 x 260, 8 frames @ 22fps, loop=False)
# ==============================================================================
def poster_slam_frame(f, total=8):
    W, H = 420, 260
    if f == total - 1:
        return empty_frame(W, H)

    c = CelCanvas(W, H, s=2, seed=5000 + f)
    cx, cy = W * 0.5, 96.0  # Pin impact focal point near top-center

    # Frame 0..2: crisp pin-tack golden flash + radiating anime impact ticks
    if f == 0:
        # Bright impact burst behind pin
        c.fill_shape(star4_pts(cx, cy, 46, rot=12), GOLD, shade=GOLD_D, shade_off=(3, 3), ink=INK, ink_w=4.0)
        c.fill_shape(star4_pts(cx, cy, 24, rot=12), IVORY, ink=None, ink_w=0)
    elif f == 1:
        c.fill_shape(star4_pts(cx, cy, 34, rot=38), IVORY, ink=INK, ink_w=3.2)

    # Radiating manga impact ticks expanding outward
    if f <= 3:
        r0 = 32 + f * 22
        r1 = r0 + (34 - f * 7)
        angles = (-158, -125, -90, -55, -22, 18, 162)
        for idx, deg in enumerate(angles):
            a = math.radians(deg + (f * 3 if idx % 2 == 0 else -f * 2))
            p0 = (cx + r0 * math.cos(a), cy + r0 * 0.72 * math.sin(a))
            p1 = (cx + r1 * math.cos(a), cy + r1 * 0.72 * math.sin(a))
            if 12 < p1[0] < W - 12 and 12 < p1[1] < H - 12:
                c.stroke([p0, p1], 4.8 - f * 0.9, 1.2, colour=INK, jitter=0.25)

    # Twin cel-shaded paper-slam chalk-dust puffs bursting left & right along the poster top shoulders
    if f >= 1:
        u = (f - 1) / (total - 3)  # 0..1 over frames 1..6
        for sg in (-1, 1):
            # Main outer puff
            dist = 46 + 118 * (u ** 0.72)
            py = cy + 28 + 18 * math.sin(math.pi * u) + 12 * u
            pr = (28 + 14 * math.sin(math.pi * u)) * (1.0 - 0.62 * (u ** 1.6))
            if pr > 6.5:
                m = puff_mask(c, cx + sg * dist, py, pr, lobes=6, rot=sg * (15 + f * 12), seed=70 + f + sg)
                c.fill_mask(m, IVORY, shade=IVORY_D, shade_off=(3, 4), ink=INK, ink_w=4.0 if pr > 12 else 3.0)
            # Secondary smaller puff trailing lower
            if u >= 0.15:
                dist2 = 24 + 84 * ((u - 0.15) / 0.85) ** 0.8
                py2 = cy + 62 + 28 * u
                pr2 = 17.0 * (1.0 - 0.78 * u)
                if pr2 > 4.5:
                    m2 = puff_mask(c, cx + sg * dist2, py2, pr2, lobes=5, rot=-sg * f * 16, seed=90 + f + sg)
                    c.fill_mask(m2, PARCH, shade=PARCH_EDGE, shade_off=(2, 3), ink=INK, ink_w=3.0)

    # Pin gleam twinkle on frames 2..4
    if f in (2, 3, 4):
        sr = (14, 18, 9)[f - 2]
        c.fill_shape(star4_pts(cx + 22, cy - 22, sr, rot=8 if f < 4 else 45), IVORY, ink=INK, ink_w=2.6)

    return c.render(drop=(2, 3), drop_col=INK, margin=4)


# ==============================================================================
# 6. fx-speedlines-burst  (480 x 640, 8 frames @ 24fps, loop=False)
# ==============================================================================
def speedlines_burst_frame(f, total=8):
    W, H = 480, 640
    if f == total - 1:
        return empty_frame(W, H)

    s = 2
    Ww, Hw = W * s, H * s
    cx, cy = Ww * 0.5, Hw * 0.5
    rng = np.random.default_rng(6100 + f * 17)

    # Intensity envelope: hits hardest on frames 0..2, boils through 3..4, pulls back on 5..6
    reach = (0.98, 1.05, 0.94, 1.00, 0.86, 0.62, 0.34)[f]
    count = (96, 112, 104, 96, 82, 58, 34)[f]

    lay_ink = Image.new('L', (Ww, Hw), 0)
    lay_iv = Image.new('L', (Ww, Hw), 0)
    lay_gold = Image.new('L', (Ww, Hw), 0)
    draws = {'ink': ImageDraw.Draw(lay_ink), 'ivory': ImageDraw.Draw(lay_iv), 'gold': ImageDraw.Draw(lay_gold)}

    R_out = math.hypot(Ww * 0.5, Hw * 0.5) + 20 * s
    angles = (np.arange(count) + rng.uniform(0.1, 0.9, count)) / count * 360.0

    for a in angles:
        thick = rng.random() < 0.34
        half = rng.uniform(0.65, 1.55) if thick else rng.uniform(0.18, 0.52)
        half *= (0.7 + 0.35 * reach)
        # Keep the center poster zone cleanly open (elliptical safe window)
        rad = math.radians(a)
        ca, sa = math.cos(rad), math.sin(rad)
        # Distance to ellipse edge in direction `a`
        rx_safe = (165 + (1.0 - reach) * 65) * s
        ry_safe = (225 + (1.0 - reach) * 75) * s
        r_base = 1.0 / math.hypot(ca / rx_safe, sa / ry_safe)
        r_in = r_base + rng.uniform(0.0, 58.0 * s) * (1.0 if thick else 1.45)

        t0, t1 = math.radians(a - half), math.radians(a + half)
        poly = [
            (cx + r_in * ca, cy + r_in * sa),
            (cx + R_out * math.cos(t0), cy + R_out * math.sin(t0)),
            (cx + R_out * math.cos(t1), cy + R_out * math.sin(t1)),
        ]
        pick = rng.random()
        if pick < 0.14 and f <= 3:
            draws['gold'].polygon(poly, fill=255)
        elif pick < 0.44:
            draws['ivory'].polygon(poly, fill=255)
        else:
            draws['ink'].polygon(poly, fill=255)

    rgb = np.zeros((H, W, 3), np.float32)
    al = np.zeros((H, W), np.float32)
    for key, col in (('ivory', IVORY), ('gold', GOLD), ('ink', INK)):
        m = np.asarray(
            {'ink': lay_ink, 'ivory': lay_iv, 'gold': lay_gold}[key].resize((W, H), Image.BOX),
            np.float32,
        ) / 255.0
        rgb = rgb * (1.0 - m[..., None]) + hexc(col)[None, None, :] * m[..., None]
        al = al * (1.0 - m) + m

    img = to_image(rgb, al, 1)
    # Keep 4px margin completely transparent so sprite packing & check_assets pass cleanly
    return clear_margin(img, 4)


# ==============================================================================
# Sprite packer (exact sprite_common.pack contract)
# ==============================================================================
def _grid(n, fw, fh):
    best = None
    for cols in range(1, n + 1):
        rows = math.ceil(n / cols)
        if cols * fw > MAX_SIDE or rows * fh > MAX_SIDE:
            continue
        score = abs(cols * fw - rows * fh)
        if best is None or score < best[0]:
            best = (score, cols, rows)
    assert best, f'{n} frames of {fw}x{fh} exceed {MAX_SIDE}px'
    return best[1], best[2]


def pack_sprite(name, frames, fps, loop=False, loop_from=0, margin=3):
    fw, fh = frames[0].size
    for i, fr in enumerate(frames):
        assert fr.mode == 'RGBA' and fr.size == (fw, fh)
        A = np.asarray(fr)[..., 3]
        edge = max(int(A[:margin].max()), int(A[-margin:].max()), int(A[:, :margin].max()), int(A[:, -margin:].max()))
        assert edge == 0, f'{name} frame {i} has non-zero alpha {edge} inside {margin}px margin'
    cols, rows = _grid(len(frames), fw, fh)
    sheet = Image.new('RGBA', (cols * fw, rows * fh), (0, 0, 0, 0))
    for i, fr in enumerate(frames):
        sheet.paste(fr, ((i % cols) * fw, (i // cols) * fh))
    os.makedirs(SPRITES, exist_ok=True)
    png_path = os.path.join(SPRITES, f'{name}.png')
    sheet.save(png_path, optimize=True)
    side = {
        'name': name,
        'file': f'{name}.png',
        'frameWidth': fw,
        'frameHeight': fh,
        'columns': cols,
        'rows': rows,
        'frames': len(frames),
        'fps': fps,
        'loop': bool(loop),
        'loopFrom': int(loop_from),
    }
    with open(os.path.join(SPRITES, f'{name}.json'), 'w') as fh_:
        json.dump(side, fh_, indent=2)
        fh_.write('\n')
    print(f'sprite {name}: {len(frames)} frames {fw}x{fh} -> {cols}x{rows} ({sheet.size[0]}x{sheet.size[1]}) {os.path.getsize(png_path)} B')
    prev = os.environ.get('RR_PREVIEW_DIR')
    if prev:
        write_preview(name, frames, fps, prev)
    return side


def over_bg(img, colour):
    bg = Image.new('RGBA', img.size, colour)
    return Image.alpha_composite(bg, img).convert('RGB')


def write_preview(name, frames, fps, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    fw, fh = frames[0].size
    cols = min(len(frames), max(1, 1600 // fw))
    rows = math.ceil(len(frames) / cols)
    strip = Image.new('RGB', (cols * fw, rows * fh * 2), '#333333')
    for i, fr in enumerate(frames):
        x, y = (i % cols) * fw, (i // cols) * fh
        strip.paste(over_bg(fr, SEA), (x, y))
        strip.paste(over_bg(fr, PARCH), (x, rows * fh + y))
    strip.save(os.path.join(out_dir, f'{name}-strip.png'))


def save_static(img, filename):
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, filename)
    img.save(path, optimize=True)
    A = np.asarray(img)[..., 3]
    corners = [int(A[0, 0]), int(A[0, -1]), int(A[-1, 0]), int(A[-1, -1])]
    print(f'static {filename}: {img.size[0]}x{img.size[1]}  {os.path.getsize(path)} B  corners {corners}')


def main():
    targets = set(sys.argv[1:])
    all_targets = not targets

    if all_targets or 'poster-wanted' in targets:
        save_static(gen_poster_wanted(), 'poster-wanted.png')
    if all_targets or 'wanted-title' in targets:
        save_static(gen_wanted_title(), 'wanted-title.png')
    if all_targets or 'wanted-sub' in targets:
        save_static(gen_wanted_sub(), 'wanted-sub.png')
    if all_targets or 'wanted-marine' in targets:
        save_static(gen_wanted_marine(), 'wanted-marine.png')
    if all_targets or 'mugshot-bg' in targets:
        save_static(gen_mugshot_bg(), 'mugshot-bg.png')
    if all_targets or 'bounty-emblem' in targets:
        save_static(gen_bounty_emblem(), 'bounty-emblem.png')
    if all_targets or 'fx-wind-gust' in targets:
        pack_sprite('fx-wind-gust', [wind_gust_frame(f, 10) for f in range(10)], fps=20, loop=False)
    if all_targets or 'fx-poster-slam' in targets:
        pack_sprite('fx-poster-slam', [poster_slam_frame(f, 8) for f in range(8)], fps=22, loop=False)
    if all_targets or 'fx-speedlines-burst' in targets:
        pack_sprite('fx-speedlines-burst', [speedlines_burst_frame(f, 8) for f in range(8)], fps=24, loop=False)


if __name__ == '__main__':
    main()
