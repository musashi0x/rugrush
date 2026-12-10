"""gen_sprites_fx -- frame-by-frame animated scenes / effects and a few static textures for RugRush.

Everything is drawn procedurally with the repo's Cel renderer (claude-drawing skill, numpy + Pillow only).
Every frame is a NEW drawing: shapes are rebuilt from the animation state (squash, lean, arcs, smears),
then inked afresh with a per-frame seed, so the line "boils" the way hand-traced animation does.

    python3 gen_sprites_fx.py                # everything
    python3 gen_sprites_fx.py scene-win fog  # just these
    RR_PREVIEW_DIR=/some/scratch python3 gen_sprites_fx.py scene-win   # + gif / strip previews

Sprites (-> assets/art/sprites/<name>.png + .json)
    scene-win, scene-loss, scene-tie, scene-timeout   600 x 280 result scenes (intro, then idle loop)
    stamp-pump, stamp-dump                            480 x 240 rubber-stamp impact
    fx-pump, fx-dump                                  360 x 360 flare burst / water crown
    fog, fog-clear                                    240 x 360 sea fog column and its dispersal
    wave-crest                                        540 x 350 screen-wipe wave (bleed, solidFrom)
    sea-strip, sea-swell                              512 x 104 tab-bar sea, near crests / far swell (bleed, solidFrom)
    swash-front, swash-crest, swash-ripple            512 x 128 / 68 / 512 tab-change water: foam edge, fringe behind it, light on the water (bleed)
Statics (-> assets/art/)
    bg-seachart.png, rope.png, rope-burnt.png, pin.png, seal-verified.png

Design units: scenes are drawn at 1.5 x the output size (the 900 x 420 space of gen_modals.py, same line
weights LW / TH) on a 2 x supersampled sheet and box-downsampled by 3, so the ink weight matches the modal
art once both are shown ~300 dp wide.
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

from rr_common import (Cel, Cartoon, save, over, to_image, contours, hexc, blur, shift, noise2d, smoothstep, spline,
                       fbm1d, blob_pts, polygon_mask, load_font, text_mask, DROP,
                       SEA, HULL, HULL_HI, PARCH, PARCH_EDGE, INK, RED, GOLD, EMERALD, CRIMSON, CYAN, IVORY,
                       GOLD_D, RED_D, EMERALD_D, CRIMSON_D, CYAN_D, IVORY_D)
from cartoon import _closed_spline
from sprite_common import pack as _pack, SPRITES
from gen_modals import burst_pts, puff_pts, wave_pts, coin, gem

LW, TH = 7.0, 4.5
WOOD, WOOD_D = PARCH_EDGE, '#B8975A'
SLATE = '#A3B8D9'
TAU = 2 * np.pi

REG = {}


def pack(name, frames, fps, **kw):
    """sprite_common.pack, then put the exact flat colours back into a quantised sheet's palette"""
    side = _pack(name, frames, fps, **kw)
    if kw.get('colours'):
        snap_palette(os.path.join(SPRITES, name + '.png'), frames, side['columns'])
    return side


def snap_palette(path, frames, cols, top=28, least=300):
    """octree quantising gives a flat colour the average of its whole bucket, anti-aliased neighbours included
    (gold drifts to a dull #F2A900, ink to brown). The sheet's commonest opaque colours ARE the flats, so find
    the palette entry each one was given and set that entry back to the exact colour."""
    im = Image.open(path)
    if im.mode != 'P': return
    idx = np.asarray(im)
    pal = np.array(im.getpalette(), np.int32).reshape(-1, 3)
    tr = im.info.get('transparency')
    tr = bytearray(tr) if isinstance(tr, bytes) else None
    fw, fh = frames[0].size
    src = np.zeros(idx.shape + (4,), np.uint8)
    for i, f in enumerate(frames):
        src[(i // cols) * fh:(i // cols + 1) * fh, (i % cols) * fw:(i % cols + 1) * fw] = np.asarray(f)
    key = (src[..., 0].astype(np.int64) << 16) | (src[..., 1].astype(np.int64) << 8) | src[..., 2]
    opaque = src[..., 3] == 255
    u, cn = np.unique(key[opaque], return_counts=True)
    used = set()
    for i in np.argsort(-cn)[:top]:
        if cn[i] < least: break
        hit = idx[opaque & (key == u[i])]
        j = int(np.bincount(hit).argmax())                                     # the entry this flat was mapped to
        if j in used: continue
        pal[j] = ((u[i] >> 16) & 255, (u[i] >> 8) & 255, u[i] & 255); used.add(j)
        if tr is not None and j < len(tr): tr[j] = 255                         # and fully opaque again (the average was 254)
    im.putpalette(pal.astype(np.uint8).tobytes())
    if tr is not None: im.save(path, optimize=True, transparency=bytes(tr))
    else: im.save(path, optimize=True)


def sprite(name):
    def deco(fn):
        REG[name] = fn
        return fn
    return deco


class Fr(Cel):
    """one animation frame. Design units = output px * up; rendered at s x and box-downsampled by s * up."""

    def __init__(self, W, H, up=1.5, seed=1, line=LW, s=2):
        super().__init__(int(round(W * up)), int(round(H * up)), s=s, seed=seed, line=line)
        self.down = int(round(s * up))
        assert self.W == W * self.down and self.H == H * self.down, 'size must divide'

    def out(self, drop=DROP, drop_col=INK, margin=3, under=None):
        rgb, a = self.layers()
        if drop:
            sa = smoothstep(0.35, 0.65, shift(a, drop[0] * self.s, drop[1] * self.s))
            rgb = rgb + hexc(drop_col) * (sa * (1 - a))[..., None]
            a = a + sa * (1 - a)
        if under is not None:
            rgb = rgb + under[0] * (1 - a[..., None]); a = a + under[1] * (1 - a)
        return clear_margin(to_image(rgb, a, self.down), margin)

    def erase(self, mask):
        """wipe everything drawn so far inside a full-size mask (things that go behind something not yet drawn)"""
        keep = 1 - mask
        for t in self.created:
            if t in self.paint:
                pc, pa = self.paint[t]; pc *= keep[..., None]; pa *= keep
            if t in self.ink:
                self.ink[t] *= keep

    def tongues(self, specs, extra=(), web=2.2):
        """liquid thrown from a point: each spec = (root, tip, bow, root radius, neck radius, bead radius) in design
        units. A tongue tapers from its root to a neck and ends in a bead; neck < 1 = the bead has pinched off.
        extra = (x, y, rx, ry) ellipses joined in. Returns a full-size mask with webbed joins."""
        s = self.s
        im = Image.new('L', (self.W, self.H), 0)
        d = ImageDraw.Draw(im)
        disc = lambda q, r: d.ellipse([(q[0] - r) * s, (q[1] - r) * s, (q[0] + r) * s, (q[1] + r) * s], fill=255)
        for p0, p1, bow, r0, rn, r1 in specs:
            p0, p1 = np.asarray(p0, np.float32), np.asarray(p1, np.float32)
            dv = p1 - p0
            mid = (p0 + p1) / 2 + np.array([-dv[1], dv[0]]) * bow
            for t in np.linspace(0, 1, 70):
                q = (1 - t) ** 2 * p0 + 2 * t * (1 - t) * mid + t * t * p1
                r = rn + (r0 - rn) * (1 - t) ** 1.8
                if r >= 1.0: disc(q, r)
            if r1 >= 1.0: disc(p1, r1)
        for x, y, rx, ry in extra:
            d.ellipse([(x - rx) * s, (y - ry) * s, (x + rx) * s, (y + ry) * s], fill=255)
        m = np.asarray(im, np.float32) / 255
        return smoothstep(0.42, 0.58, blur(m, web * s) * 0.55 + blur(m, 0.8 * s) * 0.45)

    def tick(self, p0, p1, w=TH, taper=(3, 5)):
        """short straight ink stroke"""
        self.ink_line([p0, ((p0[0] + p1[0]) / 2, (p0[1] + p1[1]) / 2), p1], w, closed=False, sharp=True, taper=taper, jitter=0.3)

    def pops(self, cx, cy, r0, r1, angles, w=TH):
        """emphasis ticks radiating from a point (angles in degrees, 0 = right, 90 = down)"""
        for a in angles:
            t = np.deg2rad(a)
            self.tick((cx + r0 * np.cos(t), cy + r0 * np.sin(t)), (cx + r1 * np.cos(t), cy + r1 * np.sin(t)), w)


def clear_margin(img, m=3):
    if not m: return img
    A = np.array(img)
    A[:m] = 0; A[-m:] = 0; A[:, :m] = 0; A[:, -m:] = 0
    return Image.fromarray(A, 'RGBA')


def empty(W, H):
    return Image.new('RGBA', (W, H), (0, 0, 0, 0))


def ballistic(p0, p1, n, rise):
    """an arc from p0 to p1 in n frames that climbs `rise` above p0: returns pos(t), vel(t)"""
    D = p1[1] - p0[1]
    a = -(2 * rise / n) * (1 + np.sqrt(max(1 + D / rise, 0)))
    g = a * a / (2 * rise)
    vx = (p1[0] - p0[0]) / n
    return (lambda t: (p0[0] + vx * t, p0[1] + a * t + 0.5 * g * t * t)), (lambda t: (vx, a + g * t))


def ang_of(v):
    """screen-space direction -> the ccw-degrees convention of Cartoon.place / ellipse_pts"""
    return -np.degrees(np.arctan2(v[1], v[0]))


def rays(cx, cy, rx, ry, spikes, depth, rot, seed, ph=0.0, amp=0.10, lo=0.84):
    """a starburst whose spikes breathe: odd and even spikes swap length over one phase turn (shape, not scale)"""
    r = np.random.default_rng(seed)
    n = 2 * spikes
    th = np.linspace(0, TAU, n, endpoint=False) + np.deg2rad(rot) + r.uniform(-0.05, 0.05, n)
    tip = r.uniform(lo, 1.0, n)
    val = (1 - depth) * r.uniform(0.94, 1.04, n)
    k = np.arange(n) // 2
    beat = np.sin(TAU * ph + np.pi * k + r.uniform(-0.5, 0.5, n)[k])
    tip = tip * (1 + amp * beat)
    val = val * (1 - 0.35 * amp * beat)
    side = np.sin(TAU * ph + 1.3 * k) * 0.035                        # tips lean a little as they grow
    th = th + np.where(np.arange(n) % 2 == 0, side, 0)
    rr = np.where(np.arange(n) % 2 == 0, tip, val)
    return np.stack([cx + rx * rr * np.cos(th), cy + ry * rr * np.sin(th)], 1)


TWINKLE = (0.0, 0.42, 1.0, 0.72, 0.36, 0.0)                         # one sparkle's life over six frames


def twinkle(c, x, y, r, f, off, w=4.0, colour=IVORY):
    k = TWINKLE[(f + off) % 6]
    if k <= 0: return
    late = (f + off) % 6 >= 3
    c.star4(x, y, r * (0.3 + 0.7 * k), colour, w=w if k > 0.5 else 3, rot=45 if late else 8)   # turns into a small x as it dies


# =============================================================================================== scene-win
def chest_T(cx, by, k=1.3, sx=1.0, sy=1.0, lean=0.0):
    """chest-local coordinates (the 248 x 238 box of gen_modals.win, base line y = 238) -> scene"""
    def T(pts):
        P = (np.asarray(pts, np.float32) - (124, 238)) * (k * sx, k * sy)
        P[:, 0] += lean * P[:, 1] * -1.0                                  # lean > 0: the top goes right
        return P + (cx, by)
    return T


PILE = ((74, 122, 19), (176, 120, 19), (96, 104, 21), (152, 102, 21), (124, 88, 23), (124, 120, 22), (100, 134, 18), (150, 134, 18))


def chest_body(c, T, bulge=0.0):
    R = lambda x0, y0, x1, y1, r: T(Cartoon.rrect_pts(x0, y0, x1, y1, r, step=3))
    body = Cartoon.rrect_pts(22, 136, 226, 238, (6, 6, 14, 14), step=3)
    if bulge:                                                             # cheeks swell when it is squashed
        u = np.clip((body[:, 1] - 136) / 102, 0, 1)
        body[:, 0] += np.sign(body[:, 0] - 124) * bulge * np.clip(np.sin(np.pi * u), 0, 1) ** 0.8
    c.shape(T(body), RED, RED_D, off=(10, 11))
    c.ink_line(T([(30, 202), (124, 202 + bulge * 0.2), (218, 202)]), TH, closed=False, sharp=True, taper=(2, 2))
    for x0, x1 in ((22, 50), (198, 226)):
        sg = -1 if x0 < 124 else 1
        st = Cartoon.rrect_pts(x0, 150, x1, 238, 4, step=3)
        st[:, 0] += sg * bulge * np.clip(np.sin(np.pi * np.clip((st[:, 1] - 136) / 102, 0, 1)), 0, 1) ** 0.8
        c.shape(T(st), GOLD, GOLD_D, w=TH + 1, off=(5, 6))
        for yy in (222, 186):
            p = T([((x0 + x1) / 2 + sg * bulge * 0.8, yy)])[0]; c.blot(c.disc(p[0], p[1], 4.5))
    c.shape(R(22, 136, 226, 164, 4), GOLD, GOLD_D, w=TH + 1, off=(5, 7))


def chest_lock(c, T, hasp_top=None):
    R = lambda x0, y0, x1, y1, r: T(Cartoon.rrect_pts(x0, y0, x1, y1, r, step=3))
    if hasp_top is not None:
        c.shape(R(111, hasp_top, 137, 162, 6), GOLD, GOLD_D, w=TH, off=(4, 5))
    c.shape(R(102, 150, 146, 206, 8), GOLD, GOLD_D, w=TH + 1, off=(6, 7))
    p = T([(124, 172)])[0]
    c.blot(c.disc(p[0], p[1], 9.5)); c.blot(T([(120, 172), (128, 172), (131, 193), (117, 193)]))


def chest_closed(c, T, gap=0.0, bulge=0.0, glow=0.0):
    chest_body(c, T, bulge)
    if gap > 0:                                                           # the crack: gold light inside
        c.flat(T([(28, 138 - gap), (220, 138 - gap), (220, 140), (28, 140)]), HULL)
        c.flat(T([(40, 139 - gap * 0.7), (208, 139 - gap * 0.7), (208, 139), (40, 139)]), GOLD)
    lid = Cartoon.rrect_pts(18, 76 - gap, 230, 141 - gap, (38, 38, 4, 4), step=3)
    lm = c.M(T(lid))
    c.mshape(lm, RED, RED_D, off=(10, 11))
    for x0, x1 in ((24, 50), (198, 224)):
        sm = c.M(T([(x0, 60 - gap), (x1, 60 - gap), (x1, 141 - gap), (x0, 141 - gap)])) * lm
        c.flat(sm, GOLD, GOLD_D, off=(5, 6), pts=False)
        c.moutline(sm, TH + 1, smooth=2)
    c.ink_line(T([(52, 110 - gap), (124, 107 - gap), (196, 110 - gap)]), TH, closed=False, sharp=True, taper=(2, 2))
    c.gl(T([(62, 92 - gap), (96, 87 - gap)]), 6, taper=(4, 6))
    chest_lock(c, T, hasp_top=120 - gap)


def chest_open(c, T, lid_h=128, lid_in=0.0, pile=1.0, mid=None):
    """lid seen from inside (lid_h tall), the heap of coins (pile = vertical stretch); mid(c) draws between heap and body"""
    R = lambda x0, y0, x1, y1, r: T(Cartoon.rrect_pts(x0, y0, x1, y1, r, step=3))
    top = 150 - lid_h
    c.shape(R(34 + lid_in, top, 214 - lid_in, 150, (40, 40, 6, 6)), RED, RED_D, off=(10, 11))
    c.shape(R(50 + lid_in, top + 16, 198 - lid_in, 150, (28, 28, 2, 2)), HULL, w=TH + 1)
    if lid_h > 70:
        c.flat(R(60 + lid_in, top + 26, 188 - lid_in, top + 40, 7), HULL_HI)
    if mid: mid(c, 'back')
    Y = lambda y: 150 - (150 - y) * pile
    for x, y, r in PILE:
        p = T([(x, Y(y))])[0]
        coin(c, p[0], p[1], r * 1.3)
    g = T([(160, Y(84))])[0]; gem(c, g[0], g[1], 1.25, rot=-14)
    g = T([(84, Y(96))])[0]; gem(c, g[0], g[1], 1.0, CRIMSON, CRIMSON_D, rot=16)
    if mid: mid(c, 'front')
    chest_body(c, T)
    chest_lock(c, T)


# things thrown out of the chest: kind, landing spot, size, launch frame, flight frames, rise, rest rot
LOOT = (('coin', (262, 356), 27, 5, 4, 150, 0), ('coin', (246, 373), 27, 5, 5, 108, 0), ('coin', (634, 358), 27, 5, 4, 132, 0),
        ('coin', (674, 355), 27, 5, 5, 158, 0), ('coin', (652, 374), 27, 6, 4, 92, 0), ('gem', (204, 372), 1.0, 6, 4, 120, 10),
        ('coin', (124, 366), 21, 5, 5, 160, 0), ('coin', (772, 368), 23, 6, 4, 142, 0), ('rgem', (722, 378), 0.95, 5, 5, 88, -12))
ROCK = {6: 0, 7: 3}                                                       # these two coins keep rocking on their rims


def loot(c, f):
    items = []
    for i, (kind, p1, size, t0, n, rise, rrot) in enumerate(LOOT):
        t = f - t0
        if t < 1: continue
        p0 = (450 + (p1[0] - 450) * 0.22, 196)
        pos, vel = ballistic(p0, p1, n, rise)
        items.append((pos(min(t, n))[1] if t < n else p1[1] + 500, i, kind, p1, size, t, n, pos, vel, rrot))
    for _, i, kind, p1, size, t, n, pos, vel, rrot in sorted(items, key=lambda q: (q[0] > 400, q[1] if q[0] > 400 else q[0])):
        isgem = kind != 'coin'
        cols = (EMERALD, EMERALD_D) if kind == 'gem' else (CRIMSON, CRIMSON_D)
        if t < n:                                                         # in the air
            x, y = pos(t); v = vel(t)
            sp = float(np.hypot(*v))
            if isgem:
                gem(c, x, y, size * (1.15 if t == 1 else 1.0), *cols, rot=rrot + 70 * (n - t))
            elif t == 1:                                                  # smear: a long coin along its path
                c.shape(c.disc(x - v[0] * 0.22, y - v[1] * 0.22, size * min(1.0 + sp / 120, 1.55), size * 0.78, ang_of(v)), GOLD, GOLD_D,
                        w=TH, off=(size * 0.22, size * 0.25))
            else:
                spin = t * 1.9 + i * 0.7
                coin(c, x, y, size, 0.28 + 0.72 * abs(np.cos(spin)), rot=ang_of(v) + 90)
        elif t == n:                                                      # hits the ground: flat and wide, impact ticks
            x, y = p1
            if isgem: gem(c, x, y + 3, size * 1.05, *cols, rot=rrot - 30)
            else: coin(c, x, y + 4, size * 1.14, 0.30)
            c.pops(x, y + 6, size * 1.25, size * 1.75, (200, 235, 305, 340), w=3.5)
        elif t == n + 1 and i not in ROCK:                                # one small hop
            x, y = p1
            if isgem: gem(c, x + 3, y - 20, size, *cols, rot=rrot + 18)
            else: coin(c, x + (4 if x > 450 else -4), y - 22, size * 0.96, 0.66, rot=16 if x > 450 else -16)
        else:
            x, y = p1
            if isgem: gem(c, x, y, size, *cols, rot=rrot)
            elif i in ROCK:                                               # rocking round on its rim, never quite flat
                ph = TAU * ((f + ROCK[i]) % 6) / 6
                coin(c, x + 3 * np.sin(ph), y - 7 - 3 * np.cos(2 * ph), size, 0.50 + 0.16 * np.cos(ph), rot=15 * np.sin(ph))
            else: coin(c, x, y, size, 0.42)


def win_frame(f):
    c = Fr(600, 280, seed=4100 + f)
    cx, by = 450, 384
    #          sx    sy   lean   gap  bulge glow hop
    CLOSED = {0: (1.00, 1.00, 0.00, 0, 0, 0, 0), 1: (1.07, 0.91, 0.00, 0, 7, 0, 0), 2: (0.98, 1.04, -0.13, 10, 0, 0.5, 5),
              3: (0.98, 1.05, 0.15, 16, 0, 1.0, 7), 4: (1.16, 0.78, 0.00, 3, 15, 0, 0)}
    if f in CLOSED:
        sx, sy, lean, gap, bulge, glow, hop = CLOSED[f]
        T = chest_T(cx, by - hop, 1.3, sx, sy, lean)
        chest_closed(c, T, gap, bulge, glow)
        if f in (2, 3):                                                   # rattle marks on the side it leaves
            sg = 1 if f == 2 else -1
            for dy, L in ((-150, 26), (-104, 34), (-58, 24)):
                x = cx + sg * (172 + 0.1 * dy)
                c.tick((x, by + dy), (x + sg * L, by + dy - 5), TH)
            c.pops(cx - sg * 120, by - 210, 20, 44, (250 + sg * 20, 285 + sg * 20), w=TH)
        if f == 4:                                                        # dust squeezed out at the feet
            for sg in (-1, 1):
                c.shape(puff_pts(cx + sg * 196, by - 12, 20, 6, 0.75, seed=7 + sg), IVORY, IVORY_D, w=TH, off=(4, 5))
                c.pops(cx + sg * 150, by - 190, 26, 50, (270 + sg * 38,), w=TH)
        return c.out()

    ph = (f % 6) / 6
    # ---- the burst behind: flashes small, overshoots, then breathes
    grow = {5: 0.42, 6: 1.07, 7: 0.94}.get(f, 1.0)
    if f == 5:
        c.shape(rays(450, 190, 250, 150, 11, 0.5, 14, 9, 0.3, 0.2), IVORY, sharp=True, w=TH + 1)
    else:
        c.shape(rays(450, 208, 420 * grow, 188 * grow, 17, 0.44 if f > 6 else 0.56, 6, 3, ph, 0.11), GOLD, GOLD_D, sharp=True, off=(8, 9))
        c.shape(rays(450, 200, 310 * grow, 134 * grow, 13, 0.36, 18, 5, ph + 0.5, 0.12, lo=0.88), IVORY, sharp=True, w=TH + 1)
    #        sx    sy   lid_h lid_in pile hop
    OPEN = {5: (0.91, 1.12, 150, 8, 1.26, 10), 6: (1.07, 0.93, 108, -4, 0.86, 0), 7: (0.98, 1.03, 136, 2, 1.06, 0)}
    sx, sy, lid_h, lid_in, pile, hop = OPEN.get(f, (1.0, 1.0, 128, 0, 1.0, 0))
    T = chest_T(cx, by - hop, 1.3, sx, sy)

    def flips(c, where):                                                  # coins tossed up out of the heap, for ever
        for x, rise, off, start, r in ((404, 156, 0, 6, 22), (500, 128, 3, 9, 20)):
            if f < start: continue
            u = ((f + off) % 6) / 6
            y = 232 - rise * np.clip(np.sin(np.pi * u), 0, 1) ** 0.85
            if (where == 'back') != (u < 0.09 or u > 0.91): continue
            coin(c, x + 16 * (u - 0.5) * (1 if x > 450 else -1), y, r, 0.25 + 0.75 * abs(np.cos(np.pi * (u * 2.0 + 0.15))), rot=40 * u - 20)

    chest_open(c, T, lid_h, lid_in, pile, mid=flips)
    if f == 5:                                                            # the lid's path, and the kick off the ground
        for sg in (-1, 1):
            c.ink_line([(cx + sg * 150, by - 150), (cx + sg * 166, by - 230), (cx + sg * 150, by - 300)], TH, closed=False, taper=(4, 10))
            c.pops(cx + sg * 176, by - 4, 8, 34, (90 - sg * 60,), w=TH)
    if f == 6:
        for sg in (-1, 1):
            c.shape(puff_pts(cx + sg * 186, by - 10, 22, 6, 0.75, seed=11 + sg), IVORY, IVORY_D, w=TH, off=(4, 5))
    if f == 7:
        for sg in (-1, 1):
            c.shape(puff_pts(cx + sg * 214, by - 22, 12, 5, 0.8, seed=13 + sg), IVORY, w=3.5)
    loot(c, f)
    if f >= 7:
        for (x, y, r), off in zip(((214, 92, 34), (706, 76, 38), (596, 272, 28), (318, 262, 26), (836, 246, 26), (70, 238, 24), (450, 40, 26),
                                   (800, 120, 24), (112, 118, 24)), (0, 3, 1, 4, 2, 5, 2, 0, 3)):
            twinkle(c, x, y, r, f, off)
    return c.out()


@sprite('scene-win')
def scene_win():
    pack('scene-win', [win_frame(f) for f in range(18)], fps=12, loop_from=12, colours=COLOURS.get('scene-win'))


COLOURS = {'scene-win': 128, 'scene-loss': 128, 'scene-tie': 128, 'scene-timeout': 128}

# =============================================================================================== scene-loss
def ribbon(p0, L, w0, w1, amp, ph, waves=1.2, dirx=-1, tail=0.2, rag=0, n=26, seed=0):
    """a pennant: a wavy band from p0, tapering, swallow-tailed; rag = bites torn out of the fly end"""
    u = np.linspace(0, 1, n)
    x = p0[0] + dirx * L * u
    y = p0[1] + amp * u ** 0.8 * np.sin(TAU * (waves * u - ph))
    w = w0 + (w1 - w0) * u
    top, bot = np.stack([x, y - w], 1), np.stack([x, y + w], 1)
    end = [(x[-1] - dirx * L * tail, y[-1] + amp * 0.2 * np.sin(TAU * (waves - ph)))]
    if rag:
        r = np.random.default_rng(seed)
        end = [(x[-1] - dirx * L * tail * r.uniform(0.5, 1.2), y[-1] + w[-1] * (-0.55 + 1.1 * (i + 0.5) / rag)) if i % 2 == 0 else
               (x[-1] + dirx * L * 0.05 * r.uniform(0, 1), y[-1] + w[-1] * (-0.55 + 1.1 * (i + 0.5) / rag)) for i in range(2 * rag - 1)]
    return np.vstack([top, end, bot[::-1]])


HULLP = [(-158, -52), (-88, -52), (-88, -8), (122, -8), (178, -30), (140, 42), (104, 60), (-112, 60), (-146, 40)]


def ship(c, x, y, rot, k=1.12, sx=1.0, sy=1.0, bend=0.0, sail='full', fore='whole', flag=0.0, billow=0.0, parts='all', barrel=True):
    def S(pts):
        P = np.array(pts, np.float32)
        P[:, 0] += bend * 186 * (np.clip(-P[:, 1], 0, None) / 186) ** 2
        P[:, 0] *= sx; P[:, 1] = 30 + (P[:, 1] - 30) * sy
        return Cartoon.place(P, x, y, k, rot)
    V = lambda x0, x1, y0, y1: Cartoon.densify([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], 14)
    # main mast and pennant
    c.shape(S(V(-17, -3, -4, -190)), WOOD, WOOD_D, w=TH + 1, sharp=True, off=(5, 0))
    rag = 3 if sail == 'sunk' else 0
    c.shape(S(ribbon((-15, -174), 88 if not rag else 80, 17, 9 if not rag else 15, 12, flag, rag=rag, seed=5)), GOLD, GOLD_D, w=TH + 1, sharp=True, off=(4, 6))
    if sail == 'sunk':
        return S
    if sail == 'full':
        b = billow
        sp = [(-78, -150), (58, -150), (63 + b * 0.3, -100), (66, -52), (30, -46 + b), (-8, -43 + b * 1.3), (-48, -46 + b), (-84, -52), (-82 - b * 0.3, -100)]
        c.shape(S(_closed_spline(np.array(sp, np.float32), 8)), IVORY, IVORY_D, w=TH + 1, off=(8, 8))
        for sx_ in (-40, 22):                                                      # seams
            c.ink_line(S([(sx_, -140), (sx_ + b * 0.2, -100), (sx_, -58 + b)]), 3, closed=False, taper=(6, 8))
    else:
        b = billow
        sp = [(-78, -150), (58, -150), (66, -52), (44, -70 + b), (28, -40), (6, -66 + b), (-16, -36), (-40, -62 + b), (-60, -44), (-84, -62)]
        sm = c.M(S(Cartoon.densify(sp, 6))) * (1 - c.M(S(c.disc(18, -104, 12, 17)))) * (1 - c.M(S([(-84, -100), (-50, -108 + b * 0.5), (-84, -84)])))
        c.mshape(sm, IVORY, IVORY_D, w=TH + 1, off=(8, 8), smooth=2)
    c.shape(S(Cartoon.rrect_pts(-88, -158, 68, -146, 5, step=3)), WOOD, WOOD_D, w=TH, off=(0, 5))
    # fore mast
    if fore == 'snapped':
        c.shape(S([(80, -4), (96, -4), (96, -70), (90, -58), (86, -80), (80, -62)]), WOOD, WOOD_D, w=TH + 1, sharp=True, off=(5, 0))
    else:
        c.shape(S(V(80, 96, -4, -150)), WOOD, WOOD_D, w=TH + 1, sharp=True, off=(5, 0))
        c.shape(S(ribbon((82, -140), 36, 9, 5, 5, flag + 0.3)), IVORY, IVORY_D, w=TH, sharp=True, off=(3, 4))
        if fore == 'crack':
            c.ink_line(S([(78, -64), (86, -74), (89, -62), (98, -72)]), TH, closed=False, sharp=True, taper=(2, 2))
    if barrel:
        barrel_at(c, *S([(-124, -78)])[0], rot)
    # hull
    c.shape(S(Cartoon.densify(HULLP, 10)), HULL_HI, HULL, sharp=True, off=(4, 12))
    c.paint_line(S([(-142, 10), (120, 10), (156, -6)]), 7, GOLD, jitter=0.3)
    c.paint_line(S([(-150, -36), (-94, -36)]), 6, GOLD, jitter=0.3)
    for px in (-62, -8, 46):
        c.shape(S(c.disc(px, 34, 8.5)), GOLD, w=TH)
        c.blot(S(c.disc(px, 34, 4)))
    c.ink_line(S(Cartoon.densify(HULLP, 10)), LW, sharp=True)
    return S


def barrel_at(c, x, y, rot, k=1.0, sq=1.0):
    Br = lambda pts: Cartoon.place(np.asarray(pts, np.float32) * (1 / sq ** 0.5, sq), x, y, k, rot)
    c.shape(Br(Cartoon.rrect_pts(-24, -30, 24, 30, 12, step=3)), RED, RED_D, w=TH + 1, off=(6, 6))
    for yy in (-12, 12):
        c.paint_line(Br([(-23, yy), (23, yy)]), 6, GOLD, jitter=0.2)


def spar_at(c, x, y, rot, k=1.0):
    Mt = lambda pts: Cartoon.place(pts, x, y, k, rot)
    c.shape(Mt([(-58, -7), (50, -7), (62, 0), (48, 3), (56, 8), (-58, 7)]), WOOD, WOOD_D, w=TH + 1, sharp=True, off=(0, 5))


def crown(c, cx, base, w, h, n, seed, rn=8.0, r1=13.0, fan=0.5, mound=0.22, drop_from=9.0):
    """a splash crown: n tongues of water thrown up and outward from a mound, tallest near the middle"""
    r = np.random.default_rng(seed)
    specs = []
    for i in range(n):
        xc = -1 + 2 * (i + 0.5) / n + r.uniform(-0.06, 0.06)
        hh = (1 - 0.5 * abs(xc) ** 1.4) * r.uniform(0.72, 1.0)
        x0 = cx + xc * w * 0.52
        neck = rn * r.uniform(0.6, 1.2)
        specs.append(((x0, base + 8), (cx + xc * w * (0.52 + fan * hh), base - h * hh), -0.16 * xc, w / n * 0.66, neck if neck > drop_from * 0.1 else 0,
                      r1 * r.uniform(0.75, 1.15)))
    return c.tongues(specs, extra=((cx, base + 6, w * 0.8, max(h * mound, 14)),))


def sea_front(c, ph, L=132.0, amp=30, y0=330):
    """the near water: crests travel one wavelength per phase turn; highlights ride the crests"""
    phase = 96 - ph * L
    front, top = wave_pts(40, 860, y0, amp, L, phase, 70)
    c.shape(front, HULL_HI, HULL, w=LW, off=(0, 40))
    xs = top[:, 0]
    for k in range(-1, 8):
        xc = phase + (k + 0.5) * L                                           # a crest
        for a, b, col in ((-0.40, -0.10, IVORY), (0.12, 0.34, CYAN)):
            sel = (xs > xc + a * L) & (xs < xc + b * L) & (xs > 78) & (xs < 822)
            if sel.sum() > 8:
                c.paint_line(top[sel] + (0, 13), 5, col, sharp=False, taper=(10, 14), jitter=0.3)
    for i, (x, y, w_) in enumerate(((250, 366, 70), (470, 376, 90), (640, 362, 60), (360, 388, 50), (566, 390, 44))):
        w2 = w_ * (1 + 0.3 * np.sin(TAU * ph + i * 2.1)); x2 = x - 14 * np.sin(TAU * ph + i * 1.3)
        c.paint_line([(x2 - w2 / 2, y), (x2, y - 3), (x2 + w2 / 2, y)], 4.5, CYAN, sharp=False, taper=(10, 14), jitter=0.3)


def drops(c, items, w=3.5, colour=IVORY):
    for x, y, r in items:
        if r > 1.2: c.shape(c.disc(x, y, r), colour, w=w)


def loss_frame(f):
    c = Fr(600, 280, seed=4200 + f)
    ph = (f % 6) / 6
    sun = c.M(c.disc(452, 262, 168)) * (c.YY / c.s < 336)
    c.mshape(sun, CRIMSON, CRIMSON_D, off=(14, 12))
    back, _ = wave_pts(96, 804, 300, 26, 118, 30 - ph * 118, 70)
    c.shape(back, CYAN_D, w=LW)
    #        rot   dy   dx   sx    sy    bend  sail    fore
    KEY = {0: (0, 0, 0, 1.0, 1.0, 0.0, 'full', 'whole'), 1: (6, -5, -16, 0.94, 1.05, 0.13, 'full', 'whole'),
           2: (-9, 8, -4, 1.04, 0.96, -0.12, 'torn', 'crack'), 3: (-15, 24, 0, 1.0, 1.0, 0.05, 'torn', 'snapped'),
           4: (-20, 52, 2, 1.0, 1.0, 0.0, 'torn', 'snapped'), 5: (-24, 88, 4, 1.0, 1.0, 0.0, 'torn', 'snapped'),
           6: (-27, 124, 6, 1.0, 1.0, 0.0, 'torn', 'snapped'), 7: (-27, 158, 8, 1.0, 1.0, 0.0, 'torn', 'snapped'),
           8: (-24, 176, 10, 1.0, 1.0, 0.0, 'sunk', 'snapped'), 9: (-20, 190, 10, 1.0, 1.0, 0.03, 'sunk', 'snapped'),
           10: (-15, 200, 10, 1.0, 1.0, -0.06, 'sunk', 'snapped'), 11: (-19, 178, 10, 1.0, 1.0, 0.04, 'sunk', 'snapped')}
    if f in KEY:
        rot, dy, dx, sx, sy, bend, sail, fore = KEY[f]
    else:
        rot, dy, dx, sx, sy, bend, sail, fore = -18 + 2.0 * np.sin(TAU * ph), 184 + 4 * np.cos(TAU * ph), 10, 1, 1, 0.03 * np.sin(TAU * ph + 1), 'sunk', 'snapped'
    bob = 0 if f > 2 else (-3, 0, 2)[f]
    S = ship(c, 430 + dx, 258 + dy + bob, rot, sx=sx, sy=sy, bend=bend, sail=sail, fore=fore, flag=f / 6.0 * 2 if f < 12 else ph,
             billow=(6, -8, 9, -5, 5, -3, 3, 0)[f % 8], barrel=f <= 2)
    hit = (584, 262)
    if f == 0:                                                                # the ball comes in, smeared along its path
        bx, by = 716, 128
        d = np.array([hit[0] - bx, hit[1] - by], np.float32); d /= np.linalg.norm(d); nrm = np.array([-d[1], d[0]])
        p = np.array([bx, by], np.float32)
        c.blot(np.vstack([p + nrm * 17, p + d * 20, p - nrm * 17, p - d * 112]))
        c.blot(c.disc(bx, by, 19))
        for o, a, b in ((30, 60, 118), (-30, 52, 100), (0, 128, 150)):
            c.tick(p + nrm * o - d * a, p + nrm * o - d * b, TH)
    if f == 1:                                                                # impact
        c.shape(rays(hit[0], hit[1], 150, 120, 9, 0.5, 10, 21, 0.2, 0.2), GOLD, GOLD_D, sharp=True, off=(6, 7))
        c.shape(rays(hit[0], hit[1], 92, 72, 8, 0.45, 30, 22, 0.6, 0.2), IVORY, sharp=True, w=TH + 1)
    if f in (2, 3):                                                           # smoke where it struck, thinning
        q = S([(118, -20)])[0]
        if f == 2:
            c.shape(puff_pts(q[0] + 8, q[1] - 26, 46, 7, 0.85, seed=3), IVORY, IVORY_D, w=TH + 1, off=(6, 7))
            c.shape(puff_pts(q[0] + 52, q[1] - 62, 26, 6, 0.9, seed=4), IVORY, IVORY_D, w=TH, off=(4, 5))
            c.pops(*S([(88, -70)])[0], 22, 44, (200, 250, 330), w=TH)
        else:
            c.shape(puff_pts(q[0] + 40, q[1] - 74, 30, 5, 0.8, rot=30, seed=5), IVORY, IVORY_D, w=TH, off=(4, 5))
            c.shape(puff_pts(q[0] + 84, q[1] - 110, 15, 5, 0.9, seed=6), IVORY, w=3.5)
    for i, (p1, n, rise, ln) in enumerate((((700, 330), 4, 120, 26), ((640, 340), 3, 60, 18), ((500, 150), 3, 70, 20), ((690, 250), 3, 30, 22))):
        t = f - 1                                                             # splinters
        if 1 <= t <= n:
            pos, vel = ballistic(hit, p1, n, rise)
            px, py = pos(t)
            c.shape(Cartoon.place([(-ln, -4), (ln, -6), (ln * 0.7, 5), (-ln * 0.8, 4)], px, py, 1, 50 * t + 70 * i), WOOD, WOOD_D, w=TH, sharp=True, off=(0, 3))
    # the fore-mast top is thrown clear, the barrel rolls off the stern: both end up afloat
    spar_rest, barrel_rest = (676, 304), (206, 308)
    if 3 <= f <= 6:
        pos, _ = ballistic((566, 150), spar_rest, 4, 70)
        if f < 6: spar_at(c, *pos(f - 2), rot=(0, 0, 0, 100, 215, 320)[f])
    if 3 <= f <= 5:
        pos, _ = ballistic((286, 196), barrel_rest, 4, 46)
        barrel_at(c, *pos(f - 2), rot=(0, 0, 0, 40, 95, 150)[f], sq=(1, 1, 1, 1.12, 1.0, 0.92)[f])
    # white water
    if f in (4, 5, 6, 7):                                                     # the bow digs in
        r = (0, 0, 0, 0, 30, 46, 54, 44)[f]
        bx = (0, 0, 0, 0, 604, 596, 586, 574)[f]
        c.shape(puff_pts(bx, 298, r, 7 + f % 2, 0.72, rot=f * 23, seed=4 + f), IVORY, IVORY_D, w=TH + 1, off=(6, 7))
    if f in (7, 8, 9, 10, 11):                                                # the sea closes over her: a crown goes up and falls
        h, w_, n, rn, r1, fan, base = {7: (74, 120, 4, 15, 16, 0.25, 322), 8: (168, 138, 5, 10, 15, 0.42, 318), 9: (206, 150, 5, 4.5, 15, 0.62, 320),
                                       10: (96, 196, 5, 13, 12, 0.4, 326), 11: (36, 214, 6, 12, 9, 0.3, 330)}[f]
        c.mshape(crown(c, 462, base, w_, h, n, 30 + (f > 9), rn=rn, r1=r1, fan=fan), IVORY, IVORY_D, w=TH + 1, off=(7, 8))
    # nothing shows below the near water's top edge: the hull slides down behind it
    _, top = wave_pts(40, 860, 330, 30, 132.0, 96 - ph * 132.0, 70)
    c.erase(c.M(np.vstack([[(-20, 331)], top + (0, 6), [(920, 331), (920, 440), (-20, 440)]])))
    sea_front(c, ph)
    # afloat
    bph = TAU * ph
    if f >= 6:
        if f == 6:
            spar_at(c, spar_rest[0], spar_rest[1] + 12, 30); c.pops(spar_rest[0], spar_rest[1] + 4, 52, 80, (205, 250, 290, 335), w=TH)
        elif f == 7: spar_at(c, spar_rest[0], spar_rest[1] - 8, 4)
        else: spar_at(c, spar_rest[0] + 3 * np.sin(bph), spar_rest[1] + 5 * np.sin(bph + 0.8), 14 + 6 * np.sin(bph + 2.2))
    if f >= 6:
        if f == 6:
            barrel_at(c, barrel_rest[0], barrel_rest[1] + 16, -40, sq=0.86); c.pops(barrel_rest[0], barrel_rest[1] + 6, 40, 66, (200, 245, 295, 340), w=TH)
        elif f == 7: barrel_at(c, barrel_rest[0], barrel_rest[1] - 10, -24, sq=1.1)
        else: barrel_at(c, barrel_rest[0] - 3 * np.sin(bph + 1), barrel_rest[1] + 6 * np.sin(bph + 2.6), -16 + 7 * np.sin(bph + 0.6))
    for sp_, x in ((6, 676), (7, 676), (6, 206), (7, 206)):                  # their little splashes
        if f == sp_:
            k = 1 if f == 6 else 1.7
            drops(c, [(x - 34 * k, 296 - 16 * k, 6), (x + 30 * k, 292 - 20 * k, 5), (x + 4, 280 - 26 * k, 4)])
    # spray thrown by the crown, on arcs
    for i, (x0, x1, rise, r, t0) in enumerate(((440, 330, 196, 9, 8), (470, 566, 214, 10, 8), (452, 398, 240, 7, 8), (486, 640, 150, 8, 8),
                                               (430, 280, 120, 7, 9), (500, 520, 250, 6, 8), (478, 604, 190, 6, 9))):
        t = f - t0
        if 0 <= t <= 3:
            pos, _ = ballistic((x0, 250), (x1, 330), 3.4, rise * 0.62)
            x, y = pos(t + 0.4)
            if y < 322: drops(c, [(x, y, r * (1.0 - 0.14 * t))])
    if f in (10, 11):                                                         # rings where it fell back
        for x, w_ in ((462, 150 if f == 10 else 210), (462, 70 if f == 10 else 120)):
            c.paint_line([(x - w_, 352), (x, 359), (x + w_, 352)], 5, IVORY, sharp=False, taper=(16, 16), jitter=0.3)
    if f >= 11:                                                               # rings leaving the mast, one after another
        for off in (0, 3):
            u = ((f + off) % 6) / 6
            w_ = 26 + 96 * u; yy = 341 + 16 * u
            c.paint_line([(486 - w_, yy), (486, yy + 5 + 3 * u), (486 + w_, yy)], 5.5 * (1 - 0.55 * u), IVORY, sharp=False, taper=(14, 14), jitter=0.3)
    # bubbles from below: grow as they rise, burst at the surface
    if f >= 10:
        for i, (x, off) in enumerate(((452, 0), (500, 2), (424, 4), (530, 5), (476, 3))):
            u = ((f + off) % 6) / 6
            y = 404 - 50 * u; xx = x + 7 * np.sin(TAU * u * 1.5 + i)
            if u > 0.8:
                c.pops(xx, y, 7, 17, (200, 250, 290, 340), w=3.5)
            else:
                c.shape(c.disc(xx, y, 6 + 9 * u), CYAN, w=3.5)
                c.gl([(xx - 3 - 3 * u, y - 1), (xx - 1, y - 4 - 3 * u)], 2.5, taper=(2, 2))
    return c.out()


@sprite('scene-loss')
def scene_loss():
    pack('scene-loss', [loss_frame(f) for f in range(18)], fps=12, loop_from=12, colours=COLOURS.get('scene-loss'))


# =============================================================================================== scene-tie
def gull(c, x, y, k, a, w=TH):
    """a gull as two brush strokes; a = +1 wings up ... -1 wings down (the body rides the other way)"""
    y = y + 5 * k * a
    el = (10 * k, -(7 + 6 * a) * k)
    tip = (23 * k - 3 * k * abs(a), -(3 + 14 * a) * k)
    for sg in (-1, 1):
        c.ink_line([(x, y), (x + sg * el[0], y + el[1]), (x + sg * tip[0], y + tip[1])], w, closed=False, taper=(4, 4))


def tie_frame(f):
    c = Fr(600, 280, seed=4300 + f)
    hz = 240
    ph = (f % 6) / 6
    idle = f >= 6
    #            cy   rx   ry
    cy, rx, ry = {0: (150, 131, 141), 1: (172, 132, 140), 2: (208, 131, 142), 3: (252, 151, 116), 4: (232, 131, 141), 5: (242, 138, 133)}.get(f, (240, 136, 136))
    # rays: pop out once the sun has landed, then every other one lengthens while its neighbours shorten
    if f >= 4:
        for i, a in enumerate(np.linspace(180, 360, 9)[1:-1]):
            t = np.deg2rad(a + (0 if f != 4 else 4))
            L = {4: 18, 5: 66}.get(f, 50 * (1 + 0.36 * np.sin(TAU * ph + np.pi * i)))
            d = np.array([np.cos(t), np.sin(t)]); n = np.array([-d[1], d[0]])
            r0 = 160 if f != 5 else 166
            p0, p1 = np.array([450, hz]) + d * r0, np.array([450, hz]) + d * (r0 + L)
            wd = 8 if L > 30 else 6
            c.shape([p0 + n * wd, p1 + n * 3, p1 - n * 3, p0 - n * wd], GOLD, w=TH, sharp=True)
    c.shape(c.disc(450, cy, rx, ry), GOLD, GOLD_D, off=(12, 10))
    if f in (0, 1, 2):                                                        # still coming down
        for sg in (-1, 1):
            c.tick((450 + sg * (rx + 22), cy - 60), (450 + sg * (rx + 22), cy - 118 + 16 * f), TH)
    # clouds: drift in from the sides, stretching out as they come; then they only breathe
    e = (0, 0.30, 0.62, 0.86, 1.05, 0.98)[f] if not idle else 1.0
    if e > 0:
        for i, (x0, y0, x1, y1) in enumerate(((52, 104, 226, 134), (86, 130, 238, 156), (640, 84, 828, 114), (700, 112, 852, 136))):
            sg = -1 if x0 < 450 else 1                                        # the side it comes from
            L = (x1 - x0) * (0.42 + 0.58 * e) if not idle else (x1 - x0) * (1 + 0.05 * np.sin(TAU * ph + i * 1.6))
            lead = (x1 if sg < 0 else x0) + sg * (1 - min(e, 1)) * (70 + 30 * (i % 2)) + (0 if not idle else 4 * np.sin(TAU * ph + i * 2.4))
            a, b = (lead - L, lead) if sg < 0 else (lead, lead + L)
            hh = (y1 - y0) * (1.0 if e > 0.8 else 1.15)
            ym = (y0 + y1) / 2
            c.shape(Cartoon.rrect_pts(a, ym - hh / 2, b, ym + hh / 2, hh / 2, step=3), IVORY, IVORY_D, w=TH + 1, off=(0, 6))
    # the becalmed boat: rocks a little, its sails fill and empty
    bx = 716
    bob = 3.0 * np.sin(TAU * ph + 0.6); tilt = 3.0 * np.sin(TAU * ph + 2.0); bl = 4 * np.sin(TAU * ph)
    B = lambda pts: Cartoon.place(np.asarray(pts, np.float32) - (bx, hz), bx, hz + bob, 1, tilt)
    c.shape(B([(bx - 3, hz - 78), (bx + 3, hz - 78), (bx + 3, hz - 10), (bx - 3, hz - 10)]), WOOD, w=TH, sharp=True)
    c.shape(B(Cartoon.densify([(bx + 8, hz - 72), (bx + 27 + bl, hz - 49), (bx + 46, hz - 22), (bx + 8, hz - 22)], 8)), IVORY, IVORY_D, w=TH, sharp=True, off=(4, 5))
    c.shape(B(Cartoon.densify([(bx - 8, hz - 64), (bx - 22 + bl, hz - 44), (bx - 36, hz - 22), (bx - 8, hz - 22)], 8)), IVORY, IVORY_D, w=TH, sharp=True, off=(4, 5))
    c.shape(B(ribbon((bx - 3, hz - 74), 22, 6, 3, 4, ph, waves=1.0, n=14)), CRIMSON, w=3.5, sharp=True)
    c.shape(B([(bx - 48, hz - 16), (bx + 56, hz - 16), (bx + 40, hz + 12), (bx - 36, hz + 12)]), RED, RED_D, w=TH + 1, sharp=True, off=(4, 6))
    # the sea: a flat-topped lens
    xs = np.linspace(58, 842, 160)
    u = (xs - 58) / 784
    lens = np.vstack([[(58, hz), (842, hz)], np.stack([xs[::-1], hz + 150 * np.clip(np.sin(np.pi * u[::-1]), 0, 1) ** 0.55], 1)[1:-1]])
    c.erase(c.M([(-20, hz), (920, hz), (920, 440), (-20, 440)]))
    c.shape(lens, HULL_HI, HULL, w=LW, off=(0, 52))
    # the sun's reflection: bars that widen, narrow and break as the swell passes down them
    bars = ((hz + 22, 200), (hz + 47, 148), (hz + 72, 96), (hz + 97, 50))
    nb = {0: 0, 1: 0, 2: 1, 3: 2, 4: 3, 5: 4}.get(f, 4)
    for i, (y, w_) in enumerate(bars[:nb]):
        s1 = np.sin(TAU * ph - i * 1.5)
        w2 = w_ * (1 + 0.20 * s1) if idle else w_ * {2: 0.5, 3: 1.25, 4: 0.9, 5: 1.1}[f] * (1 if i < nb - 1 else 0.6)
        x0, x1 = 450 - w2 / 2, 450 + w2 / 2
        split = idle and np.sin(TAU * ph - i * 1.5 + 2.2) > 0.45 and w2 > 60
        if split:
            g = 450 + w2 * 0.22 * np.sin(TAU * ph + i)
            c.shape(Cartoon.rrect_pts(x0, y - 7, g - 9, y + 7, 7, step=3), GOLD, w=TH)
            c.shape(Cartoon.rrect_pts(g + 9, y - 7, x1, y + 7, 7, step=3), GOLD, w=TH)
        else:
            c.shape(Cartoon.rrect_pts(x0, y - 7, x1, y + 7, 7, step=3), GOLD, w=TH)
    for i, (x, y, w_, col) in enumerate(((190, hz + 26, 90, IVORY), (300, hz + 58, 70, CYAN), (640, hz + 30, 84, CYAN), (598, hz + 66, 60, IVORY),
                                         (250, hz + 92, 54, CYAN), (706, hz + 58, 64, IVORY), (130, hz + 52, 50, CYAN), (770, hz + 30, 44, IVORY))):
        w2 = w_ * (1 + 0.32 * np.sin(TAU * ph + i * 2.2)); x2 = x + 10 * np.sin(TAU * ph + i * 1.1)
        c.paint_line([(x2 - w2 / 2, y), (x2 + w2 / 2, y)], 4.5, col, taper=(10, 14), jitter=0.2)
    if f == 3:                                                                # the sun touches down: a ripple runs out along the line
        for sg in (-1, 1):
            c.paint_line([(450 + sg * 170, hz + 14), (450 + sg * 250, hz + 11), (450 + sg * 320, hz + 14)], 5, IVORY, sharp=False, taper=(12, 14), jitter=0.2)
            c.pops(450 + sg * 168, hz - 8, 10, 34, (270 + sg * 50,), w=TH)
    c.ink_line([(26, hz), (874, hz)], LW + 1, closed=False, sharp=True, taper=(1, 1), jitter=0.25)
    for x in (26, 874):
        c.shape(c.disc(x, hz, 12), GOLD, GOLD_D, w=TH + 1, off=(3, 4))
    # two gulls: fly in, then hang there flapping
    for i, (x, y, k, off, sg) in enumerate(((300, 62, 1.0, 0, -1), (606, 44, 0.8, 2, 1))):
        a = np.sin(TAU * ((f + off) % 6) / 6)
        dx = 0 if idle else sg * (120 * (1 - f / 6) ** 1.6)
        dy = 0 if idle else 22 * (1 - f / 6) ** 2
        gull(c, x + dx + (4 * np.sin(TAU * ph + i) if idle else 0), y + dy, k, a)
    return c.out()


@sprite('scene-tie')
def scene_tie():
    pack('scene-tie', [tie_frame(f) for f in range(12)], fps=12, loop_from=6, colours=COLOURS.get('scene-tie'))


# =============================================================================================== rubber stamps
from core import latin_font                                                   # noqa: E402

ST_W, ST_H, ST_D = 480, 240, 3                                                # output size, supersampling
ST_BW, ST_BH = 340, 130                                                       # the stamp's box at rest (output px)


def stamp_base(word):
    """the rubber: double-line rounded border and the word (same construction as gen_fx.stamp), unrotated,
    centred, at ST_D x"""
    s = ST_D
    W, H = ST_W * s, ST_H * s
    cx, cy = W / 2, H / 2
    k = ST_BW / 604.0                                                         # gen_fx.stamp proportions
    im = Image.new('L', (W, H), 0)
    d = ImageDraw.Draw(im)
    bw, bh = ST_BW * s, ST_BH * s
    d.rounded_rectangle([cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2], radius=26 * k * s, outline=255, width=int(round(13 * k * s)))
    g = 24 * k * s
    d.rounded_rectangle([cx - bw / 2 + g, cy - bh / 2 + g, cx + bw / 2 - g, cy + bh / 2 - g], radius=10 * k * s, outline=255, width=int(round(4.6 * k * s)))
    style = 'condensed' if latin_font('condensed') else 'sans_bold'
    size = 110 * s
    for _ in range(3):
        tm = text_mask(H, W, word, load_font(style, size), (cx, cy), 'mm', spacing=10 * k * s)
        ys, xs = np.nonzero(tm > 0.5)
        size *= min(126 * k * s / (ys.max() - ys.min() + 1), 500 * k * s / (xs.max() - xs.min() + 1))
    tm = text_mask(H, W, word, load_font(style, size), (cx, cy), 'mm', spacing=10 * k * s)
    ys, xs = np.nonzero(tm > 0.5)
    tm = shift(tm, cx - (xs.max() + xs.min()) / 2, cy - (ys.max() + ys.min()) / 2)
    return np.maximum(np.asarray(im, np.float32) / 255, tm)


def affine(m, sx, sy, rot):
    """scale about the centre, then rotate ccw by rot degrees"""
    H, W = m.shape
    t = np.deg2rad(rot)
    c, s = np.cos(t), np.sin(t)
    # output -> input: undo the rotation, then the scale
    a, b, d, e = c / sx, -s / sx, s / sy, c / sy
    cx, cy = W / 2, H / 2
    im = Image.fromarray((np.clip(m, 0, 1) * 255).astype(np.uint8))
    out = im.transform((W, H), Image.AFFINE, (a, b, cx - a * cx - b * cy, d, e, cy - d * cx - e * cy), resample=Image.BICUBIC)
    return np.asarray(out, np.float32) / 255


def stamp_frames(word, colour, rot, seed):
    s = ST_D
    W, H = ST_W * s, ST_H * s
    base = stamp_base(word)
    rng = np.random.default_rng(seed)
    s0 = int(rng.integers(1 << 30))
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    phi = rng.uniform(0, TAU)
    tilt = ((xx - W / 2) * np.cos(phi) + (yy - H / 2) * np.sin(phi)) / W
    press = 0.62 + 0.55 * (noise2d(H, W, W * 0.22, 2, s0 + 1) - 0.5) - 0.5 * tilt
    tooth = noise2d(H, W, 2.6, 2, s0 + 2)
    pits = smoothstep(0.16, 0.24, noise2d(H, W, 5.5, 2, s0 + 3))
    ragged = (noise2d(H, W, 7, 3, s0) - 0.5) * 0.42
    streak = np.asarray(Image.fromarray((noise2d(H, W // 10, 3.0, 2, s0 + 5) * 255).astype(np.uint8)).resize((W, H), Image.BICUBIC), np.float32) / 255

    def inked(m, dry=1.0, bleed=0.0):
        edge = smoothstep(0.40 - bleed, 0.60 - bleed, blur(m, 1.6 + 6 * bleed) + ragged)
        cover = smoothstep(0.36, 0.50, 0.55 * tooth + 0.62 * press) * pits
        cover = 1 - dry * (1 - cover)
        rim = np.clip(edge - blur(edge, 3.0), 0, 1) * 2.2
        return np.clip(edge * np.maximum(cover, smoothstep(0.25, 0.5, rim)), 0, 1)

    # droplets: thrown out from the border, each along its own line
    t = np.deg2rad(rot)
    R = np.array([[np.cos(t), np.sin(t)], [-np.sin(t), np.cos(t)]])            # ccw on screen
    dl = []
    for i in range(18):
        side = rng.integers(4)
        u = rng.uniform(-0.92, 0.92)
        if side < 2: p = np.array([u * ST_BW / 2, (-1 if side == 0 else 1) * ST_BH / 2]); nrm = np.array([0, -1 if side == 0 else 1])
        else: p = np.array([(-1 if side == 2 else 1) * ST_BW / 2, u * ST_BH / 2]); nrm = np.array([-1 if side == 2 else 1, 0])
        a = rng.uniform(-0.75, 0.75)
        dv = np.array([nrm[0] * np.cos(a) - nrm[1] * np.sin(a), nrm[0] * np.sin(a) + nrm[1] * np.cos(a)])
        p, dv = R @ p + (ST_W / 2, ST_H / 2), R @ dv
        dist, r = rng.uniform(13, 44), rng.uniform(1.8, 4.2) * (1.6 if i % 6 == 0 else 1.0)
        while dist > 5 and not (7 + r < p[0] + dv[0] * (dist + 8) < ST_W - 7 - r and 7 + r < p[1] + dv[1] * (dist + 8) < ST_H - 7 - r):
            dist *= 0.8
        if dist > 5: dl.append((p, dv, dist, r, rng.random() < 0.4))

    def droplets(stage):
        im = Image.new('L', (W, H), 0)
        d = ImageDraw.Draw(im)
        disc = lambda q, r: d.ellipse([(q[0] - r) * s, (q[1] - r) * s, (q[0] + r) * s, (q[1] + r) * s], fill=255)
        for p, dv, dist, r, sat in dl:
            if stage == 0:                                                    # just leaving: long streaks from the edge
                for u in np.linspace(0, 1, 16): disc(p + dv * dist * 0.55 * u, r * (0.45 + 0.75 * u))
            elif stage == 1:                                                  # in flight: a head and a thinning tail
                for u in np.linspace(0, 1, 14): disc(p + dv * dist * (0.5 + 0.45 * u), r * (0.2 + 0.85 * u ** 1.5))
            else:
                disc(p + dv * dist, r * (1.12 if stage == 2 else 1.0))
                if sat: disc(p + dv * (dist + r * 2.6), r * 0.42)
        return np.asarray(im, np.float32) / 255

    def frame(a):
        return clear_margin(to_image(hexc(colour)[None, None, :] * a[..., None], a, s), 3)

    out = [empty(ST_W, ST_H)]
    # 1-2: coming down at the paper, oversized and smeared (broken into streaks, lighter)
    m1 = affine(base, 1.24, 1.24, rot + 4)
    out.append(frame(np.clip(inked(m1, 0, 0.02) * smoothstep(0.40, 0.56, streak) * 0.62, 0, 1)))
    m2 = np.maximum(affine(base, 1.13, 1.13, rot + 2.5) * 1.0, affine(base, 1.20, 1.20, rot + 4) * smoothstep(0.5, 0.6, streak))
    out.append(frame(np.clip(inked(m2, 0, 0.03) * (0.80 + 0.2 * smoothstep(0.35, 0.5, streak)), 0, 1)))
    # 3: impact -- squashed flat, ink squeezed out past the rubber, droplets leaving
    m3 = affine(base, 1.035, 0.90, rot - 1.5)
    out.append(frame(np.maximum(inked(m3, 0, 0.13), inked(droplets(0), 0, 0.02))))
    # 4-5: the rubber rebounds past its size and comes back; droplets fly and land
    out.append(frame(np.maximum(inked(affine(base, 0.985, 1.06, rot + 0.9), 0, 0.07), inked(droplets(1), 0, 0.0))))
    out.append(frame(np.maximum(inked(affine(base, 1.008, 0.985, rot - 0.3), 0.25, 0.03), inked(droplets(2), 0, 0.02))))
    # 6-7: the print left behind, drying: pits and missed patches open up
    m = affine(base, 1, 1, rot)
    out.append(frame(np.maximum(inked(m, 0.62, 0.01), inked(droplets(3), 0.3, 0.0))))
    out.append(frame(np.maximum(inked(m, 1.0, 0.0), inked(droplets(3), 0.7, 0.0))))
    return out


@sprite('stamp-pump')
def stamp_pump():
    pack('stamp-pump', stamp_frames('PUMP', EMERALD, 8, 81), fps=24, loop=False, colours=COLOURS.get('stamp-pump'))


@sprite('stamp-dump')
def stamp_dump():
    pack('stamp-dump', stamp_frames('DUMP', CRIMSON, -8, 82), fps=24, loop=False, colours=COLOURS.get('stamp-dump'))


# =============================================================================================== static textures
PREV = os.environ.get('RR_PREVIEW_DIR')


class Torus:
    """line drawing on a tile that wraps in x and y: every mark is drawn at the nine neighbouring offsets"""

    def __init__(self, N, ss=3, wrap_y=True, H=None):
        self.N, self.Hh, self.ss, self.wrap_y = N, H or N, ss, wrap_y
        self.layers = {}

    def _d(self, tone):
        if tone not in self.layers:
            im = Image.new('L', (self.N * self.ss, self.Hh * self.ss), 0)
            self.layers[tone] = (im, ImageDraw.Draw(im))
        return self.layers[tone][1]

    def _offs(self):
        return [(dx, dy) for dx in (-self.N, 0, self.N) for dy in ((-self.Hh, 0, self.Hh) if self.wrap_y else (0,))]

    def line(self, pts, w, tone, closed=False):
        P = np.asarray(pts, np.float32)
        if closed: P = np.vstack([P, P[:1]])
        d, ss = self._d(tone), self.ss
        for dx, dy in self._offs():
            Q = ((P + (dx, dy)) * ss)
            if Q[:, 0].max() < -40 or Q[:, 0].min() > self.N * ss + 40 or Q[:, 1].max() < -40 or Q[:, 1].min() > self.Hh * ss + 40: continue
            d.line([tuple(q) for q in Q.tolist()], fill=255, width=max(1, int(round(w * ss))), joint='curve')
            r = w * ss / 2
            for q in (Q[0], Q[-1]): d.ellipse([q[0] - r, q[1] - r, q[0] + r, q[1] + r], fill=255)

    def poly(self, pts, tone, fill=255):
        P = np.asarray(pts, np.float32)
        d, ss = self._d(tone), self.ss
        for dx, dy in self._offs():
            d.polygon([tuple(q) for q in ((P + (dx, dy)) * ss).tolist()], fill=fill)

    def dot(self, x, y, r, tone, fill=255):
        d, ss = self._d(tone), self.ss
        for dx, dy in self._offs():
            d.ellipse([(x + dx - r) * ss, (y + dy - r) * ss, (x + dx + r) * ss, (y + dy + r) * ss], fill=fill)

    def text(self, s, x, y, size, tone, style='serif'):
        self._d(tone).text((x * self.ss, y * self.ss), s, font=load_font(style, size * self.ss), fill=255, anchor='mm')

    def alpha(self, tone):
        im = self.layers[tone][0].resize((self.N, self.Hh), Image.BOX)
        return np.asarray(im, np.float32) / 255


def hand(pts, amp, seed, closed=False):
    """a steady hand is still a hand: nudge a polyline sideways by a slow periodic wobble"""
    P = np.asarray(pts, np.float32)
    r = np.random.default_rng(seed)
    t = np.linspace(0, 1, len(P), endpoint=False)
    w = sum(r.uniform(0.4, 1.0) * np.sin(TAU * (k * t + r.random())) for k in (2, 3, 5, 9)) / 2.2
    d = np.gradient(P, axis=0)
    n = np.stack([-d[:, 1], d[:, 0]], 1); n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-6
    return P + n * (w * amp)[:, None]


@sprite('bg-seachart')
def bg_seachart():
    N = 512
    T = Torus(N)
    A, B, C = '#10223F', '#152B4D', '#0D1D39'                                  # faint ink, firmer ink, shoal tint
    rng = np.random.default_rng(77)
    t = np.linspace(0, 1, 129)
    # shoal water inside a sounding contour, and the contour itself in dots
    for (cx, cy, rx, ry, sd, tone) in ((372, 338, 104, 66, 3, C),):
        th = np.linspace(0, TAU, 160, endpoint=False)
        rr = 1 + 0.16 * np.sin(3 * th + 1) + 0.09 * np.sin(5 * th + 2.2) + 0.05 * np.sin(8 * th)
        blob = np.stack([cx + rx * rr * np.cos(th), cy + ry * rr * np.sin(th)], 1)
        T.poly(blob, tone)
        for p in blob[::4]: T.dot(p[0], p[1], 1.05, B)
        inner = np.stack([cx + 8 + rx * 0.5 * rr * np.cos(th), cy - 4 + ry * 0.48 * rr * np.sin(th)], 1)
        for p in inner[::5]: T.dot(p[0], p[1], 0.9, A)
    # graticule: meridians and parallels every 128, every other one firmer and ticked
    for i in range(4):
        v = 64 + 128 * i
        major = i % 2 == 0
        for vert in (True, False):
            L = np.stack([np.full(129, v), t * N] if vert else [t * N, np.full(129, v)], 1)
            T.line(hand(L, 0.9, 10 + i + 7 * vert), 1.5 if major else 1.1, B if major else A)
            if major:
                for k in range(32):
                    q = 8 + k * 16
                    ln = 4.5 if k % 4 == 0 else 2.5
                    T.line([(v - ln, q), (v + ln, q)] if vert else [(q, v - ln), (q, v + ln)], 1.0, B)
    # rhumb lines through the rose, dashed; whole-number slopes so they close on the tile
    cx, cy = 150, 214
    for (dx, dy), tone in (((1, 1), A), ((1, -1), A), ((2, 1), A), ((1, -2), A)):
        Ln = N * np.hypot(dx, dy)
        nd = int(round(Ln / 19))
        for k in range(nd):
            a, b = k / nd, (k + 0.56) / nd
            p0 = np.array([cx + a * dx * N, cy + a * dy * N]); p1 = np.array([cx + b * dx * N, cy + b * dy * N])
            sh = np.floor(p0 / N) * N
            T.line([p0 - sh, p1 - sh], 1.0, tone)
    # compass rose
    for r_, w_, tone in ((36, 1.4, B), (31, 0.9, A), (13, 1.0, B)):
        th = np.linspace(0, TAU, 90, endpoint=False)
        T.line(hand(np.stack([cx + r_ * np.cos(th), cy + r_ * np.sin(th)], 1), 0.5, r_, True), w_, tone, closed=True)
    T.dot(cx, cy, 16, C, fill=0)
    for k in range(8):
        a = k * np.pi / 4
        Lr = 46 if k % 2 == 0 else 26
        d = np.array([np.sin(a), -np.cos(a)]); n = np.array([-d[1], d[0]])
        c0 = np.array([cx, cy])
        kite = [c0 + d * Lr, c0 + d * 9 + n * 5.5, c0, c0 + d * 9 - n * 5.5]
        T.poly([kite[0], kite[1], kite[2]], A if k % 2 == 0 else C)             # one half of each point is inked in
        T.line(kite, 1.2, B, closed=True)
    T.text('N', cx, cy - 57, 15, B)
    for k in range(32):
        a = k * TAU / 32
        d = np.array([np.sin(a), -np.cos(a)])
        T.line([np.array([cx, cy]) + d * 31, np.array([cx, cy]) + d * (36 if k % 4 else 31)], 0.9, A)
    # soundings
    for (x, y, s_) in ((300, 96, '14'), (424, 150, '9'), (60, 400, '23'), (352, 318, '4'), (408, 356, '3'), (238, 440, '17'), (470, 462, '31'),
                       (96, 92, '26'), (318, 218, '11'), (224, 318, '19'), (462, 258, '7'), (36, 268, '22')):
        T.text(s_, x, y, 12.5, B if len(s_) == 1 else A, style='serif')
    # wave ticks: pairs of small humps
    for (x, y) in ((250, 150), (400, 60), (478, 204), (270, 372), (104, 330), (28, 478), (190, 492), (330, 470), (446, 416), (212, 232),
                   (76, 168), (360, 240), (300, 20), (128, 446)):
        u = np.linspace(0, 1, 9)
        for k, dx in enumerate((0, 11)):
            T.line(np.stack([x + dx + 9 * u, y - 2.6 * np.sin(np.pi * u) + rng.uniform(-0.6, 0.6)], 1), 1.05, A)
    # a dotted course to a cross: someone marked this chart
    u = np.linspace(0, 1, 40)
    crs = np.stack([236 + 190 * u + 16 * np.sin(TAU * u), 76 + 60 * u + 26 * np.sin(np.pi * u) + 458 - 458], 1)
    crs[:, 1] = 300 - 190 * u ** 1.4 + 22 * np.sin(TAU * u * 0.9)
    for p in crs[2:-3:2]: T.line([p, p + (crs[1] - crs[0]) * 0.55], 1.25, B)
    X = crs[-1] + (6, -4)
    for sg in (-1, 1): T.line([X + (-6, -6 * sg), X + (6, 6 * sg)], 1.7, B)
    # anchorage mark
    ax, ay = 88, 262 + 220
    T.line([(ax, ay - 8), (ax, ay + 7)], 1.3, B); T.line([(ax - 4.5, ay - 4), (ax + 4.5, ay - 4)], 1.2, B)
    th = np.linspace(0.15 * np.pi, 0.85 * np.pi, 12)
    T.line(np.stack([ax + 7.5 * np.cos(th), ay - 0.5 + 8 * np.sin(th)], 1), 1.3, B)
    T.line(np.stack([ax + 2.4 * np.cos(np.linspace(0, TAU, 12)), ay - 10.5 + 2.4 * np.sin(np.linspace(0, TAU, 12))], 1), 1.0, B)

    img = np.empty((N, N, 3), np.float32); img[:] = hexc(SEA)
    for tone in (C, A, B):
        a = T.alpha(tone)[..., None]
        img = img * (1 - a) + hexc(tone) * a
    out = np.dstack([np.rint(img * 255).astype(np.uint8), np.full((N, N), 255, np.uint8)])
    im = Image.fromarray(out, 'RGBA')
    save(im, 'bg-seachart.png')
    if PREV:
        big = Image.new('RGB', (N * 2, N * 2)); rgb = im.convert('RGB')
        for x in (0, N):
            for y in (0, N): big.paste(rgb, (x, y))
        big.save(os.path.join(PREV, 'bg-seachart-2x2.png'))


def rope_img(burnt=False, W=256, H=28, ss=4, seed=5):
    """a twisted rope, drawn strand by strand; 16 strands per tile so it wraps exactly"""
    rng = np.random.default_rng(seed)
    n = 16
    p = W / n
    cy = H / 2 - 1.0
    th0 = 12.5 if burnt else 19.0
    cols = dict(body='#2B2521', shade='#1B1715', hi='#4C433B', ink=INK) if burnt else dict(body=WOOD, shade=WOOD_D, hi=IVORY, ink=INK)
    # per-strand thickness and nudge (periodic by construction)
    th = th0 * (1 + (rng.uniform(-0.22, 0.12, n) if burnt else rng.uniform(-0.03, 0.03, n)))
    jx = rng.uniform(-0.6, 0.6, n) * (1.6 if burnt else 1.0)
    T = {k: Torus(W, ss, wrap_y=False, H=H) for k in ('body', 'shade', 'hi', 'ink', 'ember', 'core')}
    v = np.linspace(0, 1, 15)
    S = lambda v_: 5.6 * np.cos(np.pi * v_)                                    # the S of a strand edge: top leans right
    for i in range(n):
        x0, x1 = i * p + jx[i], (i + 1) * p + jx[(i + 1) % n]
        t0, t1 = th[i], th[(i + 1) % n]
        tm = (t0 + t1) / 2
        le = np.stack([x0 + S(v), cy - t0 / 2 + v * t0], 1)                     # this strand's left edge
        re = np.stack([x1 + S(v), cy - t1 / 2 + v * t1], 1)
        u = np.linspace(0, 1, 9)
        top = np.stack([le[0, 0] + (re[0, 0] - le[0, 0]) * u, cy - tm / 2 - 1.5 * np.sin(np.pi * u) + (t1 - t0) * (0.5 - u) * 0], 1)
        top[:, 1] += (-(t0 / 2) * (1 - u) - (t1 / 2) * u) + tm / 2
        bot = np.stack([le[-1, 0] + (re[-1, 0] - le[-1, 0]) * u, cy + (t0 / 2) * (1 - u) + (t1 / 2) * u + 1.5 * np.sin(np.pi * u)], 1)
        poly = np.vstack([le[::-1], top[1:-1], re, bot[::-1][1:-1]])
        T['body'].poly(poly, 0)
        # shade: the lower-right of every strand
        sh = np.vstack([np.stack([x0 + S(v[8:]) + p * 0.50, cy - t0 / 2 + v[8:] * t0], 1), re[8:][::-1]])
        sh = np.vstack([le[10:] + (p * 0.42, 0), bot[4:-1], re[6:][::-1]])
        T['shade'].poly(sh, 0)
        if not burnt or i % 3 == 0:
            T['hi'].line(np.stack([x0 + S(v[3:7]) + p * 0.36, cy - t0 / 2 + v[3:7] * t0], 1), 1.5 if not burnt else 1.1, 0)
        T['ink'].line(le, 1.9, 0)
        T['ink'].line(top, 2.3, 0); T['ink'].line(bot, 2.6, 0)
        if burnt:
            for _ in range(int(rng.integers(0, 3))):                            # frayed fibres
                up = rng.random() < 0.5
                bx = x0 + rng.uniform(2, p - 2); by = cy + (-1 if up else 1) * (tm / 2 + 0.5)
                ln = rng.uniform(3.0, 6.5); a = rng.uniform(-0.9, 0.9)
                T['ink'].line([(bx, by), (bx + ln * 0.5 * np.sin(a) + rng.uniform(-1, 1), by + (-1 if up else 1) * ln * 0.55),
                               (bx + ln * np.sin(a), by + (-1 if up else 1) * ln * np.cos(a) * 0.9)], 1.15, 0)
            if i in (2, 7, 11, 14):                                             # embers still alive in the lay
                ex, ey = x0 + p * rng.uniform(0.3, 0.7), cy + rng.uniform(-0.2, 0.25) * tm
                T['ember'].dot(ex, ey, rng.uniform(1.5, 2.3), 0); T['core'].dot(ex - 0.3, ey - 0.3, 0.8, 0)
    a = {k: T[k].alpha(0) if 0 in T[k].layers else np.zeros((H, W), np.float32) for k in T}
    rgb = np.zeros((H, W, 3), np.float32); al = np.zeros((H, W), np.float32)
    drop = shift(np.maximum(a['body'], a['ink']), 0, 2.0) if not burnt else shift(np.maximum(a['body'], a['ink']), 0, 1.5)
    for m, col in ((drop, INK), (a['body'], cols['body']), (a['shade'] * a['body'], cols['shade']), (a['hi'] * a['body'], cols['hi']),
                   (a['ember'], '#C8641E'), (a['core'], '#F0A030'), (a['ink'], cols['ink'])):
        rgb = rgb * (1 - m[..., None]) + hexc(col) * m[..., None]; al = al * (1 - m) + m
    return to_image(rgb, al, 1)


def _strip_check(im, name, bg=PARCH, reps=3, zoom=3):
    if not PREV: return
    W, H = im.size
    big = Image.new('RGB', (W * reps, H), bg)
    for k in range(reps): big.paste(over(im, bg), (k * W, 0))
    big = big.crop((W - 150, 0, W + 150, H)).resize((300 * zoom, H * zoom), Image.NEAREST)   # the seam, enlarged
    wide = Image.new('RGB', (W * 2, H * 2 + 8), '#555555')
    for k in range(2): wide.paste(over(im, bg), (k * W, 0)); wide.paste(over(im, SEA), (k * W, H + 8))
    sheet = Image.new('RGB', (max(big.size[0], wide.size[0]), big.size[1] + wide.size[1] + 8), '#555555')
    sheet.paste(big, (0, 0)); sheet.paste(wide, (0, big.size[1] + 8))
    sheet.save(os.path.join(PREV, name + '-check.png'))


@sprite('rope')
def rope():
    im = rope_img(False)
    save(im, 'rope.png'); _strip_check(im, 'rope')


@sprite('rope-burnt')
def rope_burnt():
    im = rope_img(True, seed=9)
    save(im, 'rope-burnt.png'); _strip_check(im, 'rope-burnt')


def _small_check(im, name, small=40):
    if not PREV: return
    W, H = im.size
    sheet = Image.new('RGB', (W * 2 + small * 3 * 2 + 50, max(H, small * 3) + 20), '#555555')
    x = 10
    for bg in (PARCH, SEA):
        sheet.paste(over(im, bg), (x, 10)); x += W + 10
    for bg in (PARCH, SEA):
        sm = over(im.resize((small, small), Image.LANCZOS), bg)
        sheet.paste(sm.resize((small * 3, small * 3), Image.NEAREST), (x, 10)); x += small * 3 + 10
    sheet.save(os.path.join(PREV, name + '-check.png'))


@sprite('pin')
def pin():
    c = Cel(72, 72, s=4, seed=61, line=5.0)
    c.shape(c.disc(34, 33, 24), GOLD, GOLD_D, off=(6, 7))
    c.ink_line(c.disc(33, 32, 13.5), 2.4, jitter=0.3)                           # the dome's shoulder
    c.flat(c.disc(32, 31, 11.5), GOLD)
    c.gl(Cartoon.ellipse_pts(34, 33, 18, 18, 0, 196, 258), 4.2, taper=(3, 4))
    c.gl([(28, 27), (31, 25)], 3.6, taper=(1, 1))
    im = c.render(drop=(3, 4))
    save(im, 'pin.png'); _small_check(im, 'pin', 24)


@sprite('seal-verified')
def seal_verified():
    c = Cel(160, 160, s=3, seed=62, line=6.5)
    cx, cy = 80, 66
    # ribbon tails, behind
    for sg, rot in ((-1, 14), (1, -12)):
        P = Cartoon.place([(-15, 0), (15, 0), (17, 49), (0, 37), (-17, 49)], cx + sg * 22, cy + 34, 1.0, rot)
        c.shape(P, GOLD, GOLD_D, w=5.5, sharp=True, off=(5, 5))
        c.ink_line(Cartoon.place([(0, 12), (0, 30)], cx + sg * 22, cy + 34, 1.0, rot), 2.6, closed=False, sharp=True, taper=(4, 6))
    # the wax: pressed out unevenly under the die
    th = np.linspace(0, TAU, 200, endpoint=False)
    rr = 59 * (1 + 0.055 * np.sin(6 * th + 0.4) + 0.04 * np.sin(9 * th + 2.0) + 0.03 * np.sin(4 * th + 4.0))
    wax = np.stack([cx + rr * np.cos(th), cy + rr * 0.97 * np.sin(th)], 1)
    c.shape(wax, RED, RED_D, off=(8, 9))
    # the die's dish: lit rim lower right, shadow under the upper-left lip
    dish = c.disc(cx, cy, 41)
    F = c.flat(dish, RED)
    c.shade(c.S(dish), RED_D, (-6 * c.s, -7 * c.s), clip=F, wander=0.3)
    c.ink_line(dish, 3.4, jitter=0.5)
    # anchor, raised
    k = 0.265
    ox, oy = cx - 124 * k, cy - 126 * k
    YY, XX = c.YY / c.s, c.XX / c.s
    A = lambda pts: np.asarray(pts, np.float32) * k + (ox, oy)
    ring = c.M(A(c.disc(124, 44, 36))) * (1 - c.M(A(c.disc(124, 44, 15))))
    shank = c.M(A(Cartoon.rrect_pts(109, 70, 139, 222, 4, step=4)))
    rad = np.hypot(XX - (ox + 124 * k), YY - (oy + 136 * k)) / k
    arms = ((rad > 62) & (rad < 94) & (YY > oy + 152 * k)).astype(np.float32)
    m = np.maximum(np.maximum(ring, shank), arms)
    for sg in (-1, 1):
        m = np.maximum(m, c.M(A([(124 + sg * 110, 180), (124 + sg * 78, 118), (124 + sg * 44, 178)])))
    m = np.maximum(m, c.M(A(Cartoon.rrect_pts(62, 88, 186, 118, 12, step=4))))
    c.mshape(m, IVORY, IVORY_D, w=3.6, off=(3, 3), smooth=3)
    # gloss
    c.gl(Cartoon.ellipse_pts(cx, cy, 50, 49, 0, 200, 250), 5.5, taper=(5, 7))
    c.gl(Cartoon.ellipse_pts(cx, cy, 50, 49, 0, 258, 266), 5.0, taper=(1, 1))
    im = c.render(drop=(4, 5))
    save(im, 'seal-verified.png'); _small_check(im, 'seal-verified', 40)


# =============================================================================================== sea-strip / sea-swell
# The tab bar's waterline, as two tileable layers the app drifts at different speeds: `sea-strip` is the near row
# of curling crests (cyan faces, ivory lips, ink line), `sea-swell` the far, softer swell that shows between them.
# Each frame is a whole tile drawn in place (lips curl and uncurl, foam climbs the backs, spray arcs); the app
# moves the rows sideways itself, so the drawings never have to travel.
SEA_TW, SEA_TH, SEA_UP = 512, 104, 2
SEA_S = 80                                                                    # rows >= this are solid HULL in every frame
SEA_DW, SEA_DH, SEA_SD = SEA_TW * SEA_UP, SEA_TH * SEA_UP, SEA_S * SEA_UP        # one tile in design units
#            centre x, height, back width, face width, phase  (design units)
SEA_FRONT = ((300, 112, 250, 104, 0.00), (566, 50, 118, 66, 0.45), (826, 94, 210, 96, 0.70))
SEA_BACK = ((120, 50, 150, 120, 0.15), (420, 64, 190, 130, 0.55), (720, 44, 140, 110, 0.85), (930, 30, 100, 80, 0.30))
SEA_BASE, SWELL_BASE = 146, 108
SWELL, SWELL_HI, SWELL_FOAM = '#1A3A6B', '#2C5D9C', '#8FC3EE'


def sea_envelope(xs, ph, crests, base, breathe=0.05, concave=1.9):
    """the water's top edge: a row of crests, each with a rounded back and (concave > 0) a hollow face"""
    y = np.full_like(xs, float(base))
    for xc0, h, wb, wf, p in crests:
        hh = h * (1 + breathe * np.sin(TAU * (ph + p)))
        for k in (-2, -1, 0, 1, 2):
            xc = xc0 + k * SEA_DW
            back = np.cos(np.pi / 2 * np.clip((xc - xs) / wb, 0, 1)) ** 1.7
            if concave:
                face = (1 - np.clip((xs - xc) / wf, 0, 1)) ** concave
            else:
                face = np.cos(np.pi / 2 * np.clip((xs - xc) / wf, 0, 1)) ** 1.7
            y = y - hh * np.where(xs < xc, back, face)
    return y


def sea_tile(img):
    """middle tile of a three-tile canvas; its last columns fade into the columns that precede it, so the strip
    joins itself exactly however the brush wobbled"""
    A = np.asarray(img).astype(np.float32)
    mid = A[:, SEA_TW:2 * SEA_TW].copy()
    k = 14
    ramp = np.linspace(0, 1, k)[None, :, None]
    mid[:, SEA_TW - k:] = mid[:, SEA_TW - k:] * (1 - ramp) + A[:, SEA_TW - k:SEA_TW] * ramp
    return np.rint(mid).astype(np.uint8)


def sea_solid(img, name, f):
    col = (hexc(HULL) * 255).round().astype(int)
    bad = (img[SEA_S:, :, 3] != 255) | (np.abs(img[SEA_S:, :, :3].astype(int) - col).max(-1) > 1)
    assert not bad.any(), f'{name} frame {f}: {int(bad.sum())} px below S are not solid HULL'
    img[SEA_S:, :, :3] = col.astype(np.uint8); img[SEA_S:, :, 3] = 255
    return Image.fromarray(img, 'RGBA')


def sea_strip_frame(f, n=8):
    from gen_fx import _edge_runs
    ph = f / n
    c = Fr(3 * SEA_TW, SEA_TH, up=SEA_UP, seed=7300 + f, line=7)
    s, W3 = c.s, 3 * SEA_DW
    xs = np.arange(-20, W3 + 21, 2.0)
    env = sea_envelope(xs, ph, SEA_FRONT, SEA_BASE)
    below = lambda y: c.M(np.vstack([np.stack([xs, y], 1), [(W3 + 40, SEA_DH + 40), (-40, SEA_DH + 40)]]))
    body = below(env)
    foam = np.zeros_like(body)
    for ox in (0, SEA_DW, 2 * SEA_DW):
        for ci, (xc0, h, wb, wf, p) in enumerate(SEA_FRONT):
            xc = xc0 + ox
            peak = float(np.interp(xc, xs, env))
            big = h > 80
            # the lip: wave-crest's claw, small, swinging on the crest's own phase
            P = (claw_pts(ph + p, 0.0 if big else 0.22) - (452, 92)) * ((0.40 if ci == 0 else 0.34) if big else 0.19) + (xc - 4, peak + 2)
            foam = np.maximum(foam, c.M(_closed_spline(P, 12)))
            # foam heads climbing the back of the crest into the lip
            m = 4 if big else 3
            x0 = xc - wb * (0.42 if big else 0.5)
            for j in range(m):
                u = (j + ph) / m
                r = (3.0 + (7.5 if big else 4.5) * u) * float(smoothstep(0.0, 1.3 / m, u)) * (1 + 0.1 * np.sin(j * 2.3 + ci))
                x = x0 + (xc - x0) * u
                if r > 1.6: foam = np.maximum(foam, c.M(c.disc(x, float(np.interp(x, xs, env)) + r * 0.2, r)))
            if big:                                                            # a drip falling from the lip's tip
                tip, u = P[6], (ph + p) % 1.0
                foam = np.maximum(foam, c.M(c.disc(tip[0] - 2 - 4 * u, tip[1] + 3 + 10 * u + 16 * u * u, 5.5 * (1 - 0.5 * u))))
    body = np.maximum(body, foam)
    # white water capping the high ground
    thick = 11 * np.clip((SEA_BASE - 42 - env) / 60, 0, 1) * (1 + 0.35 * np.abs(np.sin(np.pi * (xs - ph * 22) / 22)))
    foam = np.maximum(foam, body * (1 - below(env + thick)))
    # bright faces on the crests, darkening with depth; a trough goes straight to the dark water
    hf = np.clip((SEA_BASE - env) / 64, 0, 1) ** 0.8
    wob = lambda d: 3.0 * np.sin(TAU * (xs / 150.0 - ph) + d) * hf
    y1 = env + 2 + 30 * hf + wob(1)
    y2 = y1 + 20 * hf ** 1.5 + wob(2)
    y3 = np.minimum(y2 + 7 + 11 * hf + wob(3), SEA_SD - 6)
    c.flat(body, CYAN, pts=False)
    for yb, col in ((y1, CYAN_D), (y2, HULL_HI), (y3, HULL)):
        c.flat(body * below(yb), col, pts=False)
    c.flat(foam, IVORY, IVORY_D, off=(3.5, 4.5), pts=False)
    # brush highlights, born short, lengthening as they slide along their band
    for bi, (yb, col, segs) in enumerate((((env + y1) / 2 + 2, IVORY, ((170, 250), (690, 740), (780, 840))),
                                          ((y1 + y2) / 2, CYAN, ((60, 170), (420, 520), (700, 780), (900, 990))),
                                          ((y2 + y3) / 2, HULL_HI, ((120, 260), (500, 640), (780, 940))))):
        yb = np.minimum(yb, SEA_SD - 9)
        for ox in (0, SEA_DW, 2 * SEA_DW):
            for si, (a, b) in enumerate(segs):
                u = (ph + 0.27 * si + 0.4 * bi) % 1.0
                ln = (b - a) * (0.3 + 0.9 * np.sin(np.pi * u))
                mid = ox + (a + b) / 2 + (u - 0.5) * 50
                sel = (xs >= mid - ln / 2) & (xs <= mid + ln / 2)
                if sel.sum() > 5: c.paint_line(np.stack([xs[sel], yb[sel]], 1), 3.4, col, taper=(12, 16), jitter=0.3)
    for mask, w in ((foam, 3.4), (body, 6.0)):
        for run in _edge_runs(mask, c.W, c.H):
            c.line(run, w * s, taper=None, smooth=False, jitter=0.5, press=0.06, rough=False)
    # spray thrown ahead of each big lip
    for ox in (0, SEA_DW, 2 * SEA_DW):
        for xc0, h, wb, wf, p in SEA_FRONT:
            if h < 80: continue
            peak = float(np.interp(xc0 + ox, xs, env))
            for i, (dx, dy, r) in enumerate(((58, -2, 5.0), (74, 10, 3.6), (40, -14, 3.4))):
                u = (ph + p + i * 0.37) % 1.0
                rr = r * (0.4 + 0.7 * np.sin(np.pi * u) ** 0.7)
                px = xc0 + ox + dx + (u - 0.5) * 18
                py = max(peak + dy - 10 * np.sin(np.pi * u) + 9 * u, rr + 6)
                if rr > 1.8: c.shape(c.disc(px, py, rr), IVORY, w=2.6)
    return sea_solid(sea_tile(c.out(drop=None, margin=0)), 'sea-strip', f)


def sea_swell_frame(f, n=8):
    from gen_fx import _edge_runs
    ph = f / n
    c = Fr(3 * SEA_TW, SEA_TH, up=SEA_UP, seed=7400 + f, line=5)
    s, W3 = c.s, 3 * SEA_DW
    xs = np.arange(-20, W3 + 21, 2.0)
    env = sea_envelope(xs, ph, SEA_BACK, SWELL_BASE, breathe=0.08, concave=0)
    below = lambda y: c.M(np.vstack([np.stack([xs, y], 1), [(W3 + 40, SEA_DH + 40), (-40, SEA_DH + 40)]]))
    body = below(env)
    c.flat(body, SWELL_HI, pts=False)
    c.flat(body * below(env + 16 + 3 * np.sin(TAU * (xs / 120.0 + ph))), SWELL, pts=False)
    c.flat(body * below(np.minimum(env + 44, SEA_SD - 8)), HULL, pts=False)
    # a thin line of foam along each swell's top, and a lit streak sliding down its back
    for ox in (0, SEA_DW, 2 * SEA_DW):
        for xc0, h, wb, wf, p in SEA_BACK:
            sel = (xs >= xc0 + ox - wb * 0.55) & (xs <= xc0 + ox + wf * 0.25)
            c.paint_line(np.stack([xs[sel], env[sel] + 4.5], 1), 3.0, SWELL_FOAM, taper=(14, 20), jitter=0.3)
            u = (ph + p) % 1.0
            mid, ln = xc0 + ox - wb * 0.2 + (u - 0.5) * 40, 40 * np.sin(np.pi * u) + 10
            sel = (xs >= mid - ln / 2) & (xs <= mid + ln / 2)
            if sel.sum() > 5: c.paint_line(np.stack([xs[sel], env[sel] + 13], 1), 2.6, SWELL_HI, taper=(10, 12), jitter=0.3)
    for run in _edge_runs(body, c.W, c.H):
        c.line(run, 4.2 * s, taper=None, smooth=False, jitter=0.5, press=0.06, rough=False)
    return sea_solid(sea_tile(c.out(drop=None, margin=0)), 'sea-swell', f)


def sea_preview(front, back, name):
    """both rows over the chart colour with the dock below, two tiles wide, the swell offset as the app drifts it"""
    W, H = SEA_TW * 2, SEA_TH + 40
    im = Image.new('RGBA', (W + 2 * SEA_TW, H), SEA)
    for t in range(3):
        im.alpha_composite(back, (t * SEA_TW + 170, 0))
    for t in range(4):
        im.alpha_composite(front, (t * SEA_TW, 0))
    im = im.crop((SEA_TW, 0, SEA_TW + W, H))
    im.alpha_composite(Image.new('RGBA', (W, H - SEA_S), HULL), (0, SEA_S))
    im.save(os.path.join(PREV, name))


@sprite('sea-strip')
def sea_strip():
    frames = [sea_strip_frame(f) for f in range(8)]
    pack('sea-strip', frames, fps=8, bleed=True, cols=2, meta={'solidFrom': SEA_S})
    swell = [sea_swell_frame(f) for f in range(8)]
    pack('sea-swell', swell, fps=8, bleed=True, cols=2, meta={'solidFrom': SEA_S})
    if PREV:
        sea_preview(frames[0], swell[0], 'sea-tiled.png')


# =============================================================================================== swash
# A tab change washes the sea straight up the screen like a wave running up a beach, and drains it back.
# `swash-front` is the leading edge of that water as a tileable row: a bubbly band of white foam, water showing
# through its holes, breaking up behind into a lace over the first of the translucent shallow water. Its last
# rows are exactly WASH at WASH_A, which the app continues below it as the body of the water. `swash-crest` is a
# thinner fringe of foam the app slides along behind the front, the other way, so the edge keeps changing shape
# and pushes fingers ahead as the water runs. `swash-ripple` is the light on the moving water, repeating across
# and down, which the app sets flowing over the body. The front and crest boil in place; the app moves them all.
SW_TW, SW_TH, SW_UP = 512, 128, 2
SW_DW, SW_DH = SW_TW * SW_UP, SW_TH * SW_UP
CREST_TH = 68
RIP_TW, RIP_TH = 512, 512
WASH, WASH_A = '#4FAEE3', 0.62                                                # the app's water starts with exactly this
WASH_HI, FOAM_T = '#9EDCF8', '#D6EEFA'                                        # lit shallow water; foam thinning out


def tile_mid(img, tw, k=14):
    """middle tile of a three-tile canvas, its last columns faded into the columns before it (in premultiplied
    colour, so transparent neighbours do not grey the seam)"""
    A = np.asarray(img).astype(np.float32) / 255
    P = np.dstack([A[..., :3] * A[..., 3:], A[..., 3:]])
    mid = P[:, tw:2 * tw].copy()
    ramp = np.linspace(0, 1, k)[None, :, None]
    mid[:, tw - k:] = mid[:, tw - k:] * (1 - ramp) + P[:, tw - k:tw] * ramp
    a = mid[..., 3:]
    rgb = np.where(a > 1e-4, mid[..., :3] / np.maximum(a, 1e-4), 0)
    out = np.rint(np.dstack([np.clip(rgb, 0, 1), a]) * 255).astype(np.uint8)
    out[out[..., 3] == 0] = 0
    return out


def swash_edge(x):
    return 54 + 12 * np.sin(TAU * x / SW_DW * 2 + 0.7) + 6 * np.sin(TAU * x / SW_DW * 5 + 2.1) + 3 * np.sin(TAU * x / SW_DW * 11 + 0.3)


def swash_band(x):
    return 58 + 14 * np.sin(TAU * x / SW_DW * 3 + 1.3) + 7 * np.sin(TAU * x / SW_DW * 7 + 0.4)


def lace_field(W, H, s, ph, seed, kmax=9, n=34):
    """a wavy field that repeats every tile; its zero lines are a net of foam lace"""
    r = np.random.default_rng(seed)
    xx = np.arange(W, dtype=np.float32)[None, :] / s
    yy = np.arange(H, dtype=np.float32)[:, None] / s
    out = np.zeros((H, W), np.float32)
    for _ in range(n):
        kx = int(r.integers(1, kmax + 1)) * int(r.choice([-1, 1]))
        ky, a, p, sp = r.uniform(0.009, 0.062), r.uniform(0.4, 1.0), r.uniform(0, TAU), r.uniform(-3, 3)
        out += a * np.cos(TAU * kx * xx / SW_DW + TAU * ky * yy + p + 0.35 * np.sin(TAU * ph + sp))
    return out / np.sqrt(n / 2)


def swash_layout(seed=76):
    """one tile's foam, the same in every frame (the frames only breathe it)"""
    r = np.random.default_rng(seed)
    edge, x = [], 0.0
    while x < SW_DW:
        rad = r.uniform(12, 25)
        edge.append((x, rad, r.uniform(-7, 7), r.uniform(0, 1), r.uniform(0, 1)))
        x += rad * r.uniform(1.05, 1.5)
    holes = [(r.uniform(0, SW_DW), r.uniform(0, 1), r.uniform(5, 14), r.uniform(3, 7), r.uniform(0, 1)) for _ in range(30)]
    tails = [(r.uniform(0, SW_DW), r.uniform(14, 34), r.uniform(8, 20), r.uniform(0, 1)) for _ in range(22)]
    return edge, holes, tails


def swash_front_frame(f, n=6):
    from gen_fx import _edge_runs
    ph = f / n
    edge, holes, tails = swash_layout()
    c = Fr(3 * SW_TW, SW_TH, up=SW_UP, seed=7600 + f, line=4)
    s, W3, H = c.s, 3 * SW_DW, SW_DH
    xs = np.arange(-20, W3 + 21, 2.0)
    below = lambda y: c.M(np.vstack([np.stack([xs, y], 1), [(W3 + 40, H + 40), (-40, H + 40)]]))
    back_xs = swash_edge(xs) + swash_band(xs)
    # the foam: a band whose leading edge is a row of bubbles and whose back breaks into hanging tongues
    foam = below(swash_edge(xs) + 6) * (1 - below(back_xs))
    for ox in (0, SW_DW, 2 * SW_DW):
        for x0, rad, dy, p1, p2 in edge:
            x, rr = x0 + ox, rad * (1 + 0.12 * np.sin(TAU * (ph + p1)))
            foam = np.maximum(foam, c.M(c.disc(x, swash_edge(x) + dy + 2.5 * np.sin(TAU * (ph + p2)), rr, rr * 0.86)))
        for x0, rx, ry, p in tails:
            x = x0 + ox + 4 * np.sin(TAU * (ph + p))
            y = swash_edge(x) + swash_band(x) - 2
            foam = np.maximum(foam, c.M(c.disc(x, y + ry * 0.4, rx * (1 + 0.1 * np.sin(TAU * (ph + p))), ry)))
    hole = np.zeros_like(foam)
    for ox in (0, SW_DW, 2 * SW_DW):
        for x0, at, rx, ry, p in holes:
            u = np.sin(TAU * (ph + p))
            if rx * (1 + 0.25 * u) < 4: continue
            x = x0 + ox + 3 * u
            y = swash_edge(x) + 20 + at * (swash_band(x) - 30) + 1.5 * np.cos(TAU * (ph + p))
            hole = np.maximum(hole, c.M(c.disc(x, y, rx * (1 + 0.25 * u), ry * (1 + 0.2 * u))))
    foam = foam * (1 - hole)
    c.flat(foam, IVORY, IVORY_D, off=(2.5, 4.0), pts=False)
    c.flat(foam * below(back_xs - 16 + 4 * np.sin(TAU * (xs / 90 + ph))), FOAM_T, pts=False)
    for run in _edge_runs(foam, c.W, c.H):
        c.line(run, 3.0 * s, taper=None, smooth=False, jitter=0.5, press=0.06, rough=False)
    # the lace behind it, thinning with distance from the foam
    yy = np.arange(c.H, dtype=np.float32)[:, None] / s
    cols = np.arange(c.W) / s
    back = (swash_edge(cols) + swash_band(cols))[None, :]
    F = lace_field(c.W, c.H, s, ph, 77)
    reach = smoothstep(back - 6, back + 6, yy) * (1 - smoothstep(back + 40, H - 26, yy))
    width = 0.10 + 0.10 * (1 - smoothstep(back, back + 70, yy))
    lace = smoothstep(0.35, 0.6, (1 - smoothstep(width * 0.6, width, np.abs(F))) * reach * (1 - foam))
    c.flat(lace, FOAM_T, pts=False)
    c.flat(lace * (1 - smoothstep(back + 10, back + 34, yy)), IVORY, pts=False)
    # the water under it all: translucent, lit just behind the foam, settling to WASH at the bottom
    top = (swash_edge(cols) + 8)[None, :]
    wet = smoothstep(top - 2, top + 4, yy)
    k = smoothstep(back, H - 30, yy)
    col = hexc(WASH_HI) * (1 - k[..., None]) + hexc(WASH) * k[..., None]
    alpha = (0.72 * (1 - k) + WASH_A * k) * wet
    sheen = np.zeros_like(alpha)
    for i, (y0, x0, ln) in enumerate(((214, 140, 220), (226, 620, 260), (206, 900, 160), (232, 330, 140))):
        u = (ph + 0.3 * i) % 1.0
        for ox in (0, SW_DW, 2 * SW_DW):
            mid = x0 + ox + (u - 0.5) * 60
            seg = np.clip(1 - np.abs(cols - mid) / (ln * (0.4 + 0.6 * np.sin(np.pi * u)) / 2), 0, 1) ** 0.6
            sheen = np.maximum(sheen, seg[None, :] * np.exp(-((yy - y0) / 1.8) ** 2))
    sheen *= yy < H - 16
    col = col * (1 - 0.6 * sheen[..., None]) + hexc(WASH_HI) * 0.6 * sheen[..., None]
    # (the soft wet shadow ahead of it is the crest's: the crest is what lies on the screen)
    img = tile_mid(c.out(drop=None, margin=0, under=(col * alpha[..., None], alpha)), SW_TW)
    img[-8:, :, :3] = (hexc(WASH) * 255).round().astype(np.uint8)
    img[-8:, :, 3] = int(round(WASH_A * 255))
    return Image.fromarray(img, 'RGBA')


def crest_edge(x):
    return 56 + 9 * np.sin(TAU * x / SW_DW * 3 + 2.4) + 5 * np.sin(TAU * x / SW_DW * 7 + 0.9) + 3 * np.sin(TAU * x / SW_DW * 13 + 4.0)


def crest_layout(seed=81):
    r = np.random.default_rng(seed)
    out, x = [], 0.0
    while x < SW_DW:
        rad = r.uniform(9, 16)
        out.append((x, rad, r.uniform(-4, 4), r.uniform(0, 1)))
        x += rad * r.uniform(1.1, 1.7)
    return out


def swash_crest_frame(f, n=6):
    """a row of foam bubbles on a wavy line, inked along the top only and melting away below, with a soft wet
    shadow just ahead of it on the screen it is running over"""
    from gen_fx import _edge_runs
    ph = f / n
    c = Fr(3 * SW_TW, CREST_TH, up=SW_UP, seed=7800 + f, line=4)
    s, W3, H = c.s, 3 * SW_DW, CREST_TH * SW_UP
    xs = np.arange(-20, W3 + 21, 2.0)
    below = lambda y: c.M(np.vstack([np.stack([xs, y], 1), [(W3 + 40, H + 40), (-40, H + 40)]]))
    foam = below(crest_edge(xs) + 4)
    for ox in (0, SW_DW, 2 * SW_DW):
        for x0, rad, dy, p in crest_layout():
            x, rr = x0 + ox, rad * (1 + 0.14 * np.sin(TAU * (ph + p)))
            foam = np.maximum(foam, c.M(c.disc(x, crest_edge(x) + dy + 2 * np.sin(TAU * (ph + p + 0.3)), rr, rr * 0.82)))
    yy = np.arange(c.H, dtype=np.float32)[:, None] / s
    edge = crest_edge(np.arange(c.W) / s)[None, :]
    fade = 1 - smoothstep(edge + 14, edge + 40, yy)
    c.flat(foam * fade, IVORY, IVORY_D, off=(2.5, 4.0), pts=False)
    c.flat(foam * fade * smoothstep(edge + 6, edge + 26, yy), FOAM_T, pts=False)
    for run in _edge_runs(foam, c.W, c.H):
        if np.ptp(run[:, 0]) + np.ptp(run[:, 1]) < 12 * s: continue       # a speck where two bubbles just touch
        c.line(run, 3.0 * s, taper=None, smooth=False, jitter=0.5, press=0.06, rough=False)
    sh = blur(shift(foam, 0, -6 * s), 4 * s) * (1 - foam) * 0.2
    return Image.fromarray(tile_mid(c.out(drop=None, margin=0, under=(hexc(INK) * sh[..., None], sh)), SW_TW), 'RGBA')


def swash_ripple_frame(up=2):
    """long thin wavy strokes of light, mostly across the tile, showing only in patches so they break off rather
    than close into loops; every wave in it fits the tile a whole number of times across and down, so it repeats
    both ways without a seam"""
    W, H = RIP_TW * up, RIP_TH * up
    r = np.random.default_rng(83)
    xx = np.arange(W, dtype=np.float32)[None, :] / W
    yy = np.arange(H, dtype=np.float32)[:, None] / H

    def field(n, kx, ky):
        F = np.zeros((H, W), np.float32)
        for _ in range(n):
            F += r.uniform(0.4, 1.0) * np.cos(TAU * (int(r.integers(-kx, kx + 1)) * xx + int(r.integers(1, ky + 1)) * yy) + r.uniform(0, TAU))
        return F / np.sqrt(n / 2)

    F = field(18, 2, 8)
    gy, gx = np.gradient(F)
    lines = 1 - smoothstep(0.6 * up, 1.3 * up, np.abs(F) / np.maximum(np.hypot(gx, gy), 1e-6))  # an even, thin pen
    patches = smoothstep(0.0, 0.6, field(10, 2, 3))
    img = np.zeros((H, W, 4), np.uint8)
    img[..., :3] = (hexc(WASH_HI) * 255).round().astype(np.uint8)
    img[..., 3] = np.rint(np.clip(lines * patches, 0, 1) * 255).astype(np.uint8)
    return Image.fromarray(img, 'RGBA').resize((RIP_TW, RIP_TH), Image.BOX)


def swash_preview(front, crest, ripple, name):
    """two tiles wide over the dark screen and over parchment: the crest a little ahead of the front, the app's
    water continuing below with the light on it"""
    W, lead, body = SW_TW * 2, 10, RIP_TH // 2
    rows = []
    for bg in (SEA, PARCH):
        im = Image.new('RGBA', (W, 24 + SW_TH + body), bg)
        water = Image.new('RGBA', (W, body), tuple(int(v) for v in (hexc(WASH) * 255).round()) + (int(round(WASH_A * 255)),))
        im.alpha_composite(water, (0, 24 + SW_TH))
        for t in range(2):
            rip = ripple.copy()
            rip.putalpha(rip.getchannel('A').point(lambda a: int(a * 0.45)))
            im.alpha_composite(rip.crop((0, 0, RIP_TW, body)), (t * RIP_TW, 24 + SW_TH))
            im.alpha_composite(crest, (t * SW_TW, 24 - lead))
            im.alpha_composite(front, (t * SW_TW, 24))
        rows.append(im)
    sheet = Image.new('RGBA', (W, sum(r.size[1] for r in rows)))
    y = 0
    for r in rows:
        sheet.paste(r, (0, y)); y += r.size[1]
    sheet.save(os.path.join(PREV, name))


@sprite('swash')
def swash():
    frames = [swash_front_frame(f) for f in range(6)]
    pack('swash-front', frames, fps=10, bleed=True, cols=2, meta={'waterFrom': SW_TH - 8})
    crest = [swash_crest_frame(f) for f in range(6)]
    pack('swash-crest', crest, fps=10, bleed=True, cols=2)
    ripple = swash_ripple_frame()
    pack('swash-ripple', [ripple], fps=1, bleed=True)
    if PREV:
        swash_preview(frames[0], crest[0], ripple, 'swash.png')


# =============================================================================================== wave-crest
WAVE_S = 300                                                                  # rows >= this are solid SEA in every frame
CLAW = np.array([(392, 110), (440, 78), (504, 74), (562, 98), (602, 142), (618, 196), (604, 236), (586, 200), (560, 172),
                 (532, 164), (522, 190), (500, 160), (470, 132), (430, 120)], np.float32)
CLAW_W = np.array([0, .08, .28, .55, .8, .95, 1, .9, .7, .5, .5, .3, .14, 0], np.float32)


def claw_pts(ph, lag=0.0):
    """the curling lip: its tip swings in under the crest and out again, the outer points following later"""
    a = np.deg2rad(13.0) * np.sin(TAU * (ph - lag)) * CLAW_W                    # rotation about the crest's shoulder
    k = 1 + 0.07 * CLAW_W * np.cos(TAU * (ph - lag))
    v = (CLAW - (508, 150)) * k[:, None]
    ca, sa = np.cos(a), np.sin(a)
    return np.stack([508 + v[:, 0] * ca - v[:, 1] * sa, 150 + v[:, 0] * sa + v[:, 1] * ca], 1)


def wave_frame(f, n=6):
    from gen_fx import _edge_runs
    Wd, Hd = 1080, 700
    c = Fr(540, 350, up=2, seed=5100 + f, line=8)
    s = c.s
    ph = f / n
    ctrl = [(-60, 436), (40, 410), (150, 350), (250, 250), (332, 152), (404, 98), (462, 96), (500, 150), (520, 260), (560, 340),
            (640, 384), (716, 356), (780, 296), (830, 250), (872, 248), (898, 296), (930, 356), (1000, 396), (1140, 404)]
    E = spline(ctrl, per=24)
    xs = np.arange(-10, Wd + 11, 3.0)
    env = np.interp(xs, E[:, 0], E[:, 1])
    below = lambda y: c.M(np.vstack([np.stack([xs, y], 1), [(Wd + 20, Hd + 20), (-20, Hd + 20)]]))
    body = below(env)
    big = claw_pts(ph)
    small = (claw_pts(ph, 0.22) - (420, 96)) * 0.56 + (846, 246)
    foam = np.zeros_like(body)
    for P in (big, small):
        foam = np.maximum(foam, c.M(_closed_spline(P, 12)))
    # foam heads ride up each ridge into the lip, new ones swelling at the bottom
    for x0, x1, r0, r1, m in ((236, 420, 13, 26, 7), (742, 846, 9, 16, 6)):
        for j in range(m):
            u = (j + ph) / m
            r = (r0 + (r1 - r0) * u) * float(smoothstep(0.0, 1.3 / m, u)) * (1 + 0.08 * np.sin(j * 2.3))
            x = x0 + (x1 - x0) * u
            if r > 2: foam = np.maximum(foam, c.M(c.disc(x, np.interp(x, E[:, 0], E[:, 1]) + r * 0.15, r)))
    # drips falling from the two tips
    for tip, k, offs in ((big[6], 1.0, (0.0, 0.5)), (small[6], 0.6, (0.3,))):
        for o in offs:
            u = (ph + o) % 1.0
            r = 13 * k * (1 - 0.55 * u)
            foam = np.maximum(foam, c.M(c.disc(tip[0] - 4 - 10 * u * k, tip[1] + 6 + (26 * u + 46 * u * u) * k, r)))
    body = np.maximum(body, foam)
    thick = 40 * np.clip((360 - env) / 220, 0, 1) * (1 + 0.4 * np.abs(np.sin(np.pi * (xs - ph * 31) / 31)))
    foam = np.maximum(foam, body * (1 - below(env + thick)))
    c.flat(body, CYAN, pts=False)
    for d, lam, Y, col in ((70, 0.0, 0, CYAN_D), (150, 0.35, 440, HULL_HI), (226, 0.65, 506, HULL), (300, 0.85, 560, SEA)):
        wob = 7 * (1 - lam) * np.sin(TAU * (xs / 260.0 - ph) + d)               # the bands' edges swell along
        c.flat(body * below((env + d) * (1 - lam) + Y * lam + (wob if col != SEA else 0)), col, pts=False)
    c.flat(foam, IVORY, IVORY_D, off=(7, 9), pts=False)
    # brush highlights: each streak is born short, lengthens as it slides along its band, and thins out
    for bi, (d, lam, Y, col, segs) in enumerate(((40, 0.0, 0, IVORY, ((120, 220), (560, 640), (680, 760), (960, 1050))),
                                                 (112, 0.2, 440, CYAN, ((40, 190), (300, 430), (600, 700), (790, 900))),
                                                 (190, 0.5, 480, CYAN, ((170, 330), (470, 560), (720, 860), (940, 1040))),
                                                 (262, 0.75, 530, HULL_HI, ((60, 230), (360, 520), (640, 800), (880, 1010))))):
        yb = (env + d) * (1 - lam) + Y * lam
        for si, (a, b) in enumerate(segs):
            u = (ph + 0.27 * si + 0.4 * bi) % 1.0
            ln = (b - a) * (0.25 + 0.95 * np.sin(np.pi * u))
            mid = (a + b) / 2 + (u - 0.5) * 110
            k = (xs >= mid - ln / 2) & (xs <= mid + ln / 2)
            if k.sum() > 6:
                c.paint_line(np.stack([xs[k], yb[k]], 1), 6, col, taper=(26, 34), jitter=0.4)
    for mask, w in ((foam, 4.5), (body, 8.0)):
        for run in _edge_runs(mask, c.W, c.H):
            c.line(run, w * s, taper=None, smooth=False, jitter=1.0, press=0.10, rough=False)
    # spray: each bead leaves the lip, climbs, and falls away smaller
    for i, (x, y, r) in enumerate(((652, 150, 12), (684, 204, 8), (640, 100, 7), (706, 132, 5), (958, 226, 7), (980, 262, 5), (214, 196, 7),
                                   (724, 178, 6), (1004, 236, 4))):
        u = (ph + i * 0.37) % 1.0
        rr = r * (0.35 + 0.75 * np.sin(np.pi * u) ** 0.7)
        px = x + (u - 0.5) * 46 * (1 if x > 300 else -0.6)
        py = y - 34 * np.sin(np.pi * u) + 22 * u
        if rr > 2.2: c.shape(c.disc(px, py, rr), IVORY, w=4.5)
    img = np.array(c.out(drop=None, margin=0))
    sea = (hexc(SEA) * 255).round().astype(int)
    bad = (img[WAVE_S:, :, 3] != 255) | (np.abs(img[WAVE_S:, :, :3].astype(int) - sea).max(-1) > 1)
    assert not bad.any(), f'wave-crest frame {f}: {int(bad.sum())} px below S are not solid SEA'
    img[WAVE_S:, :, :3] = sea.astype(np.uint8); img[WAVE_S:, :, 3] = 255
    # the sides: once the water starts, it is opaque to the bottom
    for col in (0, -1):
        a = img[:, col, 3]
        top = int(np.argmax(a > 0))
        assert (a[top + 6:] == 255).all(), f'wave-crest frame {f}: gap at the side'
    return Image.fromarray(img, 'RGBA')


@sprite('wave-crest')
def wave_crest():
    pack('wave-crest', [wave_frame(f) for f in range(6)], fps=12, bleed=True, meta={'solidFrom': WAVE_S}, colours=COLOURS.get('wave-crest'))


# =============================================================================================== fog / fog-clear
SLATE_D = '#7F95BA'
#        cx   cy   r  bumps front? spin
FOGP = ((98, 118, 70, 6, 0, 1), (268, 204, 66, 6, 0, -1), (92, 300, 68, 6, 0, 1), (270, 392, 68, 6, 0, -1), (104, 462, 58, 5, 0, 1),
        (214, 98, 80, 7, 1, -1), (136, 190, 86, 7, 1, 1), (228, 284, 84, 7, 1, -1), (132, 372, 88, 7, 1, 1), (226, 444, 74, 6, 1, -1))


def lump(cx, cy, rx, ry, bumps, t, spin=1, seed=0, depth=0.22):
    """a cloud lump: scallops that roll round it (one scallop per loop) while their size swells and sinks with
    where they are, so the outline is a different shape every frame and still loops"""
    r = np.random.default_rng(seed)
    f1, f2 = r.uniform(0, TAU, 2)
    th = np.linspace(0, TAU, 220, endpoint=False)
    k = (th / TAU) * bumps - spin * t
    amp = 1 + 0.30 * np.sin(2 * th + f1) + 0.18 * np.sin(3 * th + f2 + TAU * t * spin)
    rr = (1 - depth) + depth * np.abs(np.sin(np.pi * k)) ** 0.7 * amp
    rr *= 1 + 0.05 * np.sin(th - TAU * t + f2)
    return np.stack([cx + rx * rr * np.cos(th), cy + ry * rr * np.sin(th)], 1)


def wisp(cx, cy, hl, th, ph, sg=1, amp=7.0, n=40):
    """a streak of fog: fat towards the end it is being blown to, tapering to a tail, with a slow wave in it"""
    u = np.linspace(0, 1, n)
    x = cx + sg * hl * (2 * u - 1)
    y = cy + amp * np.sin(TAU * (0.9 * u + ph))
    w = th * (np.clip(np.sin(np.pi * u ** 0.75), 0, 1) ** 0.7) * (0.45 + 0.55 * u)
    return np.vstack([np.stack([x, y - w], 1), np.stack([x, y + w], 1)[::-1]])


def qmark(c, cx, cy, size, rot=0.0):
    style = 'rounded' if latin_font('rounded') else 'sans_bold'
    m = text_mask(c.H, c.W, '?', load_font(style, size * c.s), (cx * c.s, cy * c.s), 'mm', rot=rot)
    c.mshape(m, GOLD, GOLD_D, w=LW, off=(6, 7))
    c.gl([(cx - size * 0.16, cy - size * 0.24), (cx - size * 0.05, cy - size * 0.32)], 5, taper=(3, 4))


def fog_frame(t, k=0, seed=0):
    """t = loop phase of the rolling fog; k = 0 the fog itself, 1..6 being blown away"""
    c = Fr(240, 360, seed=seed)
    #        pull  rx    ry   shift  wisp(hl, th)
    BLOW = {0: (1.0, 1.0, 1.0, 0, None), 1: (0.86, 0.93, 1.05, -10, None), 2: (1.0, 1.42, 0.62, 30, None), 3: (1, 1, 1, 52, (96, 27)),
            4: (1, 1, 1, 68, (84, 16)), 5: (1, 1, 1, 80, (46, 10)), 6: (1, 1, 1, 90, (26, 6.0))}
    pull, kx, ky, shv, wp = BLOW[k]
    for i, (cx, cy, r, bumps, front, spin) in enumerate(FOGP):
        col, shd = (IVORY, SLATE) if front else (SLATE, SLATE_D)
        sg = spin                                                              # the way this one is blown
        a = TAU * t + i * 1.7
        px = 180 + (cx - 180) * pull + 5 * np.cos(a) * (k == 0) + sg * shv
        py = cy + 4 * np.sin(a) * (k == 0)
        if wp is None:
            rb = r * (1 + 0.05 * np.sin(TAU * t + i * 2.1))
            P = lump(px, py, rb * kx, rb * 0.86 * ky, bumps, t, spin, seed=40 + i, depth=0.22 if k < 2 else 0.12)
            if k == 2: P[:, 0] += sg * 0.35 * (np.abs(P[:, 1] - py) < r * 0.3) * r * 0.5   # the middle is pulled out first
            c.shape(P, col, shd, w=LW if front else TH + 1, off=(9, 10) if front else (7, 8))
            if front and k < 2:                                                # a curl inside, turning back and forth
                a0 = 200 + 40 * spin + 28 * np.sin(TAU * t + i)
                c.ink_line(Cartoon.ellipse_pts(px + 6, py + 4, rb * 0.46, rb * 0.40, 0, a0, a0 + 110), TH, closed=False, taper=(6, 10))
        else:
            hl, th = wp
            if not front and k >= 5: continue
            pieces = ((0, 1.0),) if k < 5 else ((-0.62, 1.0), (0.66, 0.7))     # the streak breaks up
            for off, sc in pieces:
                h2 = hl * sc * (1.0 if front else 0.8)
                x = np.clip(px + off * 96, 14 + h2, 346 - h2)
                P = wisp(x, py + (k - 3) * (-3 if i % 2 else 3), h2, th * sc * (1 if front else 0.8), 0.13 * i + 0.2 * k, sg)
                c.shape(P, col, shd if th > 12 else None, w=TH + 1 if th > 12 else (3.5 if th > 8 else 2.4), off=(5, 6))
    qy = 262
    if k == 0:
        qmark(c, 180, qy + 7 * np.sin(TAU * t), 172, rot=4.5 * np.sin(TAU * t + 1.2))
    elif k == 1:
        qmark(c, 180, qy + 10, 150, rot=-3)                                    # shrinks back before it goes
    elif k == 2:                                                               # pop
        c.shape(rays(180, qy, 150, 150, 9, 0.52, 12, 9, 0.2, 0.2), GOLD, GOLD_D, sharp=True, off=(6, 7))
        c.shape(rays(180, qy, 88, 88, 8, 0.45, 30, 8, 0.6, 0.2), IVORY, sharp=True, w=TH + 1)
    elif k == 3:
        c.pops(180, qy, 62, 118, (20, 75, 130, 200, 250, 310), w=LW)
        for a, d in ((40, 150), (160, 140), (285, 150)):
            c.star4(180 + d * 0.6 * np.cos(np.deg2rad(a)), qy + d * 0.6 * np.sin(np.deg2rad(a)), 22, GOLD, w=4)
    elif k == 4:
        c.pops(180, qy, 112, 138, (20, 130, 250), w=TH)
        for a, d in ((40, 150), (160, 140), (285, 150)):
            c.star4(180 + d * 0.74 * np.cos(np.deg2rad(a)), qy + d * 0.74 * np.sin(np.deg2rad(a)), 13, GOLD, w=3, rot=45)
    return c.out()


@sprite('fog')
def fog():
    pack('fog', [fog_frame(f / 8, 0, seed=6000 + f) for f in range(8)], fps=8, colours=COLOURS.get('fog'))


@sprite('fog-clear')
def fog_clear():
    frames = [fog_frame(0.0, k, seed=6000 + (0 if k == 0 else 20 + k)) for k in range(7)] + [empty(240, 360)]
    pack('fog-clear', frames, fps=18, loop=False, colours=COLOURS.get('fog-clear'))


# =============================================================================================== scene-timeout
GY = 356                                                                      # the ground line of the scene
GLASS = [(44, -182), (47, -150), (31, -118), (7, -100), (31, -82), (47, -50), (44, -18)]


def hourglass(c, px, theta, pivot=62, stretch=1.0, flat=1.0, level=None, cap=True, lift=0.0):
    """drawn about the foot it is tipping over (pivot = local x of that corner); theta = degrees clockwise.
    stretch = along its axis, flat = squash across it; level = world y of the sand surface inside the glass"""
    def L(pts):
        P = (np.asarray(pts, np.float32) - (pivot, 0)) * (flat, stretch)
        return Cartoon.place(P, px, GY - lift, 1, -theta)
    R = lambda x0, y0, x1, y1, r: L(Cartoon.rrect_pts(x0, y0, x1, y1, r, step=3))
    for x in (-54, 54):
        c.shape(R(x - 5, -186, x + 5, -14, 3), GOLD, GOLD_D, w=TH, off=(3, 3))
    g = np.array(GLASS, np.float32)
    glass = L(_closed_spline(np.vstack([g, g[::-1] * (-1, 1)]), 8))
    F = c.flat(glass, IVORY, IVORY_D, off=(9, 8))
    if level is not None:
        sand = c.M(glass) * (c.YY / c.s > level)
        c.flat(sand, GOLD, GOLD_D, off=(7, 6), pts=False)
        c.moutline(sand, 3.0, smooth=3)
    c.gl(L([(-30, -160), (-36, -140), (-30, -122)]), 5, CYAN, taper=(5, 7))
    c.gl(L([(-32, -72), (-37, -54), (-34, -40)]), 5, CYAN, taper=(5, 7))
    c.ink_line(glass, LW)
    c.shape(R(-62, -18, 62, 0, 6), WOOD, WOOD_D, w=TH + 1.5, off=(0, 6))
    if cap:
        c.shape(R(-62, -200, 62, -182, 6), WOOD, WOOD_D, w=TH + 1.5, off=(0, 6))
    return L


def pile_top(x, x0, x1, h, t=0.0):
    u = np.clip((np.asarray(x, np.float32) - x0) / (x1 - x0), 0, 1)
    prof = np.clip(np.sin(np.pi * u ** 0.85), 0, 1) ** 0.8
    return GY - h * prof * (1 + 0.05 * np.sin(u * 17 + 1)) + 2


def sand_pile(c, x0, x1, h):
    xs = np.linspace(x0, x1, 70)
    P = np.vstack([np.stack([xs, pile_top(xs, x0, x1, h)], 1), [(x1 + 6, GY + 9), (x0 - 6, GY + 9)]])
    c.shape(P, GOLD, GOLD_D, w=LW, off=(9, 9))


def crab(c, x, y, f, k=1.0, rise=1.0):
    """a small red crab: legs in two gangs that swap every frame, claws that snip in turn, eyes that bob"""
    odd = f % 2
    by = y - 3 * odd
    for sg in (-1, 1):                                                        # legs behind the shell
        for j in range(3):
            up = (j + (sg > 0) + odd) % 2
            root = (x + sg * (20 + 7 * j) * k, by + (6 - 2 * j) * k)
            knee = (x + sg * (44 + 9 * j) * k, by - (6 + 10 * up - 3 * j) * k)
            foot = (x + sg * (58 + 11 * j + 7 * up) * k, by + (25 - 13 * up) * k)
            c.ink_line([root, knee, foot], (TH + 2.5) * k, closed=False, sharp=True, taper=(1, 5), jitter=0.4)
    snip = (f // 2) % 2
    for sg in (-1, 1):                                                        # arms and claws
        op = 30 if (snip == (sg > 0)) else 7                                  # how far this claw gapes
        sh, el = (x + sg * 30 * k, by - 6 * k), (x + sg * 52 * k, by - (30 + 5 * odd) * k)
        c.ink_line([sh, ((sh[0] + el[0]) / 2 + sg * 6, (sh[1] + el[1]) / 2 + 3), el], (TH + 3.5) * k, closed=False, taper=(1, 1))
        base = 90 - sg * 40                                                   # the claw points up and outward
        a0 = base + op
        jaw = Cartoon.ellipse_pts(el[0] + sg * 5 * k, el[1] - 12 * k, 19 * k, 19 * k, 0, -a0, -a0 - 360 + 2 * op, n=40)
        c.shape(np.vstack([jaw, [(el[0] + sg * 5 * k, el[1] - 11 * k)]]), CRIMSON, CRIMSON_D, w=TH, sharp=True, off=(4, 4))
    for sg in (-1, 1):                                                        # eye stalks
        ex, ey = x + sg * 13 * k, by - (30 + 5 * (odd if sg > 0 else 1 - odd)) * k * rise
        c.ink_line([(x + sg * 11 * k, by - 12 * k), (ex, ey + 6)], TH + 1, closed=False, sharp=True, taper=(1, 1))
        c.shape(c.disc(ex, ey, 8.5 * k), IVORY, w=TH)
        c.blot(c.disc(ex + sg * 1.5, ey - 1, 3.6 * k))
    c.shape(c.disc(x, by, 37 * k, 24 * k), CRIMSON, CRIMSON_D, off=(7, 7))
    c.ink_line([(x - 12 * k, by + 8 * k), (x, by + 12 * k), (x + 12 * k, by + 8 * k)], TH, closed=False, taper=(4, 4))
    c.gl([(x - 22 * k, by - 9 * k), (x - 10 * k, by - 15 * k)], 4.5, taper=(3, 4))


def time_frame(f):
    c = Fr(600, 280, seed=4400 + f)
    ph = (f % 6) / 6
    px = 252                                                                  # the foot it tips over
    cap_rest = (756, GY - 9)
    X0, X1, PH = 430, 704, 62                                                  # the spilled heap
    if f == 0:
        hourglass(c, px - 124, -3, pivot=-62, level=GY - 72)
        c.pops(px - 62, GY - 226, 16, 38, (215, 270, 325), w=TH)
    elif f == 1:                                                              # rocks back on its far foot first
        hourglass(c, px - 124, -11, pivot=-62, level=GY - 76, stretch=0.97)
        for dy in (-170, -120, -70): c.tick((px + 34, GY + dy), (px + 62, GY + dy - 6), TH)
    elif f == 2:
        hourglass(c, px, 30, level=GY - 74, stretch=1.03)
        c.ink_line([(px - 150, GY - 170), (px - 100, GY - 214), (px - 44, GY - 226)], TH, closed=False, taper=(4, 10))
        c.ink_line([(px - 170, GY - 110), (px - 150, GY - 140)], TH, closed=False, taper=(3, 6))
    elif f == 3:
        hourglass(c, px, 66, level=GY - 62, stretch=1.08, flat=0.95)
        c.ink_line([(px + 20, GY - 236), (px + 96, GY - 220), (px + 150, GY - 178)], TH, closed=False, taper=(4, 10))
        c.ink_line([(px - 40, GY - 190), (px + 10, GY - 206)], TH, closed=False, taper=(3, 6))
    else:
        flat, lift, th = {4: (0.86, 0, 90), 5: (1.05, 9, 86.5)}.get(f, (1.0, 0, 90))
        if f == 4:                                                            # the sand bursts out of the open end
            m = c.tongues([((446, GY - 46), (602, GY - 150), -0.14, 26, 9, 13), ((450, GY - 40), (668, GY - 96), -0.10, 28, 10, 14),
                           ((450, GY - 30), (700, GY - 30), -0.06, 26, 10, 12), ((446, GY - 52), (530, GY - 176), -0.10, 20, 0, 11)],
                          extra=((500, GY - 8, 70, 22),))
            c.mshape(m, GOLD, GOLD_D, w=LW, off=(8, 8))
        else:
            h = PH * (0.62 if f == 5 else 1.0)
            x1 = X1 + (26 if f == 5 else 0)
        L = hourglass(c, px, th, level=GY - 38 + (6 if f < 6 else 0), cap=False, flat=flat, lift=lift)
        if f >= 5:
            sand_pile(c, X0, x1, h)
            # sand still running out of the mouth and down the slope
            mouth = (448, GY - 40)
            for j in range(5):
                u = ((f + j * 1.2) % 6) / 6 if f >= 6 else (j + 0.5) / 5
                gx = mouth[0] + 8 + 96 * u
                gy_ = min(mouth[1] + 4 + 30 * u * u, float(pile_top(gx, X0, x1, h)) - 6) - 10 * np.sin(np.pi * u) * (j % 2)
                c.shape(c.disc(gx, gy_, 5.5 - 2.0 * u), GOLD, w=3.2)
            c.shape(_closed_spline(np.array([(440, GY - 50), (462, GY - 46 + 3 * np.sin(TAU * ph)), (486, GY - 34), (474, GY - 24), (444, GY - 26)], np.float32), 8),
                    GOLD, GOLD_D, w=TH, off=(4, 4))
        if f == 4:
            c.pops(px + 100, GY + 2, 110, 150, (188, 352), w=TH)
            for sx_ in (px + 6, px + 190):
                c.shape(puff_pts(sx_, GY - 14, 22, 6, 0.75, seed=sx_), IVORY, IVORY_D, w=TH, off=(4, 5))
            c.pops(346, GY - 62, 60, 86, (250, 290), w=TH)
        # the end cap: knocked off, tumbles away, lands flat and rocks
        if f == 4:
            c.shape(Cartoon.place(Cartoon.rrect_pts(-62, -9, 62, 9, 6, step=3), 566, GY - 150, 1, 50), WOOD, WOOD_D, w=TH + 1.5, off=(0, 6))
        elif f == 5:
            c.shape(Cartoon.place(Cartoon.rrect_pts(-62, -9, 62, 9, 6, step=3), 700, GY - 96, 1, -30), WOOD, WOOD_D, w=TH + 1.5, off=(0, 6))
        else:
            rock = 9 * np.sin(TAU * ph) * (1 if f < 12 else 1)
            c.shape(Cartoon.place(Cartoon.rrect_pts(-62, -9, 62, 9, 6, step=3), cap_rest[0], cap_rest[1] - abs(rock) * 0.9, 1, rock), WOOD, WOOD_D, w=TH + 1.5, off=(0, 6))
            if abs(rock) > 6: c.pops(cap_rest[0] - np.sign(rock) * 70, GY + 2, 6, 20, (270 - np.sign(rock) * 40,), w=3.5)
        # the crab that lives under all this
        if f == 5:
            cx_ = 586
            crab(c, cx_, float(pile_top(cx_, X0, x1, h)) + 22, f, rise=1.25)
            sand_pile(c, cx_ - 76, cx_ + 76, 26)                               # still half buried
            c.pops(cx_, float(pile_top(cx_, X0, x1, h)) - 34, 30, 52, (235, 270, 305), w=TH)
        elif f >= 6:
            cx_ = 584 + 20 * np.sin(TAU * ph)
            crab(c, cx_, float(pile_top(cx_, X0, X1, PH)) - 22, f)
            for sg in (-1, 1):                                                # sand kicked up by the feet
                if (f + (sg > 0)) % 2 == 0:
                    gx = cx_ + sg * 78
                    drops(c, [(gx, float(pile_top(gx, X0, X1, PH)) - 12, 4.2), (gx + sg * 12, float(pile_top(gx, X0, X1, PH)) - 22, 3.0)], w=3.0, colour=GOLD)
    c.ink_line([(96, GY + 9), (450, GY + 10), (812, GY + 9)], LW, closed=False, sharp=True, taper=(30, 30), jitter=0.3)   # the table edge
    return c.out()


@sprite('scene-timeout')
def scene_timeout():
    pack('scene-timeout', [time_frame(f) for f in range(12)], fps=12, loop_from=6, colours=COLOURS.get('scene-timeout'))


# =============================================================================================== fx-pump / fx-dump
def dart(cx, cy, ang, ln, wd, back=0.35):
    """a shard pointing along ang (screen degrees): sharp nose, fat shoulder, short tail"""
    t = np.deg2rad(ang)
    d = np.array([np.cos(t), np.sin(t)]); n = np.array([-d[1], d[0]])
    p = np.array([cx, cy], np.float32)
    return np.array([p + d * ln * (1 - back), p + d * ln * 0.05 + n * wd, p - d * ln * back, p + d * ln * 0.05 - n * wd])


def pump_frame(f):
    if f >= 9: return empty(360, 360)
    c = Fr(360, 360, seed=7000 + f)
    cx, cy = 270, 216
    rng = np.random.default_rng(71)
    N = 12
    ang = np.arange(N) * 360 / N - 90 + rng.uniform(-7, 7, N)
    lenv = rng.uniform(0.8, 1.15, N)
    if f <= 2:                                                                # the flare climbs: a streak, then a tight ball
        hy = (452, 318, 226)[f]
        tail = (40, 170, 96)[f]
        hw = (15, 19, 27)[f]
        xs = (cx - 6, cx + 5, cx - 2)[f]                                       # it wavers on the way up
        u = np.linspace(0, 1, 16)
        body = np.vstack([np.stack([xs - hw * (1 - u) ** 0.6 + 7 * np.sin(u * 5 + f) * u, hy + tail * u], 1),
                          np.stack([xs + hw * (1 - u) ** 0.6 + 7 * np.sin(u * 5 + f) * u, hy + tail * u], 1)[::-1]])
        head = Cartoon.ellipse_pts(xs, hy, hw, hw * (1.5, 1.7, 0.85)[f], 0, 180, 360)
        c.shape(np.vstack([head, body[16:], body[:16][::-1]]), EMERALD, EMERALD_D, w=LW, off=(6, 7))
        c.shape(c.disc(xs, hy + 2, hw * 0.52, hw * (0.8, 0.9, 0.5)[f]), IVORY, w=TH)
        for j in range((2, 5, 4)[f]):                                         # gold sparks shed behind
            sy = hy + tail * (0.5 + 0.22 * j) + 16
            sx = xs + (-1) ** j * (16 + 7 * j)
            if sy < 520: c.shape(c.disc(sx, sy, 6.5 - j * 0.8), GOLD, w=3.5)
        if f == 2: c.pops(xs, hy, 44, 66, (200, 250, 290, 340), w=TH)
        return c.out()
    if f == 3:                                                                # pop: a hard white flash
        c.shape(rays(cx, cy, 128, 128, 8, 0.62, 22, 5, 0.1, 0.2), GOLD, GOLD_D, sharp=True, off=(6, 7))
        c.shape(rays(cx, cy, 84, 84, 8, 0.5, 0, 6, 0.6, 0.15), IVORY, sharp=True, w=TH + 1)
        c.pops(cx, cy, 138, 176, ang[::2] + 15, w=LW)
        return c.out()
    if f in (4, 5):                                                           # the star: its spikes trade lengths
        R = 206 if f == 4 else 196
        c.shape(rays(cx, cy, R, R, N, 0.60 if f == 4 else 0.74, -90, 12, 0.0 if f == 4 else 0.5, 0.20, lo=0.8), EMERALD, EMERALD_D, sharp=True, off=(8, 9))
        r2 = 128 if f == 4 else 92
        c.shape(rays(cx, cy, r2, r2, 9, 0.5, -70 + 20 * (f - 4), 13, 0.25 * (f - 4), 0.2), GOLD, GOLD_D, sharp=True, w=TH + 1, off=(5, 6))
        if f == 4: c.shape(rays(cx, cy, 58, 58, 7, 0.4, 10, 14, 0, 0.1), IVORY, sharp=True, w=TH)
        else: c.star4(cx, cy, 40, IVORY, w=4, rot=20)
        return c.out()
    # 6-8: the star has broken into shards that slow, sag and go out one by one
    k = f - 6
    Rr = (176, 196, 205)[k]; sag = (10, 38, 78)[k]
    for i in range(N):
        t = np.deg2rad(ang[i])
        r = Rr * lenv[i] * (0.82 if i % 2 else 1.0)
        x, y = cx + r * np.cos(t), cy + r * np.sin(t) + sag * (0.6 + 0.4 * lenv[i])
        col, shd = ((EMERALD, EMERALD_D), (GOLD, GOLD_D))[i % 2]
        fall = np.degrees(np.arctan2(np.sin(t) * (1 - 0.3 * k) + 0.45 * k, np.cos(t) * (1 - 0.3 * k)))
        if k == 0:
            c.shape(dart(x, y, fall, 64 * lenv[i], 13), col, shd, w=TH + 1, sharp=True, off=(4, 5))
        elif k == 1:
            if i % 4 == 3: c.star4(x, y, 19, IVORY, w=3.5)
            else: c.shape(dart(x, y, fall, 34 * lenv[i], 9), col, shd, w=TH, sharp=True, off=(3, 4))
        else:
            if i % 3 == 0: continue                                           # already out
            if i % 4 == 1: c.star4(x, y, 12, GOLD, w=3, rot=45)
            else: c.shape(c.disc(x, y, 5.5 * lenv[i]), col, w=3.2)
    if k == 0:
        c.star4(cx, cy, 24, GOLD, w=3.5, rot=45)
        for i in range(0, N, 3):
            t = np.deg2rad(ang[i] + 14)
            c.shape(c.disc(cx + 96 * np.cos(t), cy + 96 * np.sin(t) + 8, 6), IVORY, w=3.2)
    if k == 1:
        for i in range(0, N, 3):
            t = np.deg2rad(ang[i] + 14)
            c.shape(c.disc(cx + 112 * np.cos(t), cy + 112 * np.sin(t) + 34, 4), GOLD, w=3)
    return c.out()


@sprite('fx-pump')
def fx_pump():
    pack('fx-pump', [pump_frame(f) for f in range(10)], fps=18, loop=False, colours=COLOURS.get('fx-pump'))


def dump_frame(f):
    if f >= 9: return empty(360, 360)
    c = Fr(360, 360, seed=7100 + f)
    cx, by = 270, 372                                                         # where the drop lands
    rng = np.random.default_rng(72)
    ring = lambda rx, w, a0=0, a1=360, col=IVORY, dy=0: c.paint_line(Cartoon.ellipse_pts(cx, by + dy, rx, rx * 0.26, 0, a0, a1), w, col, sharp=False,
                                                                     taper=(10, 12) if a1 - a0 < 360 else None, jitter=0.4, closed=a1 - a0 >= 360)
    if f == 0:                                                                # the drop comes down, long with speed
        hy = 196
        u = np.linspace(0, 1, 14)
        tail = np.vstack([np.stack([cx - 30 * (1 - u) ** 0.7, hy - 150 * u], 1), np.stack([cx + 30 * (1 - u) ** 0.7, hy - 150 * u], 1)[::-1]])
        c.shape(np.vstack([Cartoon.ellipse_pts(cx, hy, 30, 36, 0, 0, 180), tail[:14][::-1], tail[14:][::-1]]), CRIMSON, CRIMSON_D, w=LW, off=(7, 8))
        c.gl([(cx - 13, hy - 60), (cx - 15, hy - 16)], 6, taper=(6, 8))
        for sg in (-1, 1): c.tick((cx + sg * 52, hy - 150), (cx + sg * 52, hy - 60), TH)
        return c.out()
    if f == 1:                                                                # hits: pancaked, a ring jumps out
        c.shape(c.disc(cx, by - 6, 118, 30), CRIMSON, CRIMSON_D, off=(8, 7))
        c.gl(Cartoon.ellipse_pts(cx, by - 8, 92, 19, 0, 200, 262), 6, taper=(8, 10))
        ring(158, 7)
        c.pops(cx, by - 4, 150, 196, (200, 232, 308, 340), w=LW)
        return c.out()
    #        h   rx  neck bead fan  jet  ring rx / w
    K = {2: (78, 96, 17, 15, 0.20, 0, 196, 7), 3: (168, 112, 9, 16, 0.36, 40, 222, 5.5), 4: (212, 122, 3.2, 16, 0.50, 132, 238, 4.5),
         5: (118, 134, 13, 13, 0.42, 196, 0, 0), 6: (40, 140, 16, 9, 0.2, 120, 0, 0)}
    if f in K:
        h, rx, neck, bead, fan, jet, rr, rw = K[f]
        if rr: ring(rr, rw)
        if f == 5: ring(226, 5, 20, 160); ring(226, 5, 200, 250); ring(226, 5, 290, 345)
        if f == 6: ring(236, 4, 30, 110); ring(236, 4, 215, 250); ring(150, 5, 0, 360)
        nt = 5
        for back in (True, False):
            specs = []
            for i in range(nt):
                a = np.deg2rad((200 + 140 * (i + 0.5) / nt) if back else (20 + 140 * (i + 0.5) / nt)) + rng.uniform(-0.08, 0.08)
                hh = h * rng.uniform(0.74, 1.0) * (0.86 if back else 1.0)
                root = (cx + rx * 0.9 * np.cos(a), by + rx * 0.24 * np.sin(a))
                tip = (cx + (rx + fan * hh) * np.cos(a), by + rx * 0.24 * np.sin(a) - hh)
                nk = neck * rng.uniform(0.7, 1.25)
                specs.append((root, tip, 0.16 * np.cos(a), 24 if not back else 20, nk if nk > 3.4 else 0, bead * rng.uniform(0.8, 1.15)))
            m = c.tongues(specs, extra=((cx, by - 4 + (-8 if back else 6), rx * (0.94 if back else 1.0), rx * 0.2),))
            c.mshape(m, CRIMSON_D if back else CRIMSON, '#9C1236' if back else CRIMSON_D, w=LW if not back else TH + 1, off=(7, 8))
            if back and jet:                                                  # the rebound jet up the middle, between the two walls
                jm = c.tongues([((cx, by - 6), (cx + 4, by - jet - 40), 0.03, 30, 11 if f < 5 else (4.5 if f == 5 else 0), 21 if f < 6 else 17)])
                c.mshape(jm, CRIMSON, CRIMSON_D, w=LW, off=(7, 8))
                c.gl([(cx - 6, by - jet - 48), (cx + 1, by - jet - 53)], 5, taper=(2, 3))
        c.gl(Cartoon.ellipse_pts(cx, by + 2, rx * 0.8, rx * 0.16, 0, 30, 100), 5.5, taper=(8, 10))
    # beads thrown clear of the tips: over the top and down again, each on its own arc
    for i in range(9):
        a = np.deg2rad(18 + 144 * (i + 0.5) / 9 + rng.uniform(-6, 6))
        t = f - 5 + (0.0, 0.4, 0.75)[i % 3]
        vy, r0 = -24 - 12 * rng.random(), 7.5 + 5 * rng.random()
        if t < 0: continue
        x = cx + 186 * np.cos(a) + 15 * np.cos(a) * t
        y = by - 158 - 46 * np.sin(a) + vy * t + 21 * t * t
        r = r0 * (1 - 0.10 * t)
        if y > by - 6:                                                        # gone in: a small tick where it went
            if y < by + 150: c.pops(x, by - 2 + 14 * np.sin(a), 6, 22, (250, 290), w=3.5)
            continue
        c.shape(c.disc(x, y, r * (1 - 0.05 * t), r * (1 + 0.14 * t)), IVORY if i % 3 == 1 else CRIMSON, None if i % 3 == 1 else CRIMSON_D, w=TH, off=(3, 3))
    if f == 7:                                                                # what is left: a low swell, rings breaking up
        c.shape(c.disc(cx, by - 2, 96, 20), CRIMSON, CRIMSON_D, w=TH + 1, off=(6, 5))
        ring(170, 4.5, 10, 80); ring(170, 4.5, 110, 170); ring(170, 4.5, 220, 262); ring(170, 4.5, 300, 340)
        ring(244, 3.2, 40, 75); ring(244, 3.2, 120, 150); ring(244, 3.2, 255, 285)
    if f == 8:
        ring(196, 3.2, 20, 60); ring(196, 3.2, 125, 160); ring(196, 3.2, 230, 252); ring(110, 3.5, 30, 150)
        drops(c, [(cx - 56, by - 20, 4.5), (cx + 78, by - 30, 3.6)], w=3, colour=CRIMSON)
    return c.out()


@sprite('fx-dump')
def fx_dump():
    pack('fx-dump', [dump_frame(f) for f in range(10)], fps=18, loop=False, colours=COLOURS.get('fx-dump'))


# ==== main ====
if __name__ == '__main__':
    names = sys.argv[1:] or list(REG)
    for nm in names:
        REG[nm]()
