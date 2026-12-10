"""gen_sprites_ui -- frame-by-frame UI sprite sheets for RugRush (coin, flame, tab icons, keg, hourglass ...).

    python3 gen_sprites_ui.py              # all
    python3 gen_sprites_ui.py coin-spin    # one (or several names)
    RR_PREVIEW_DIR=/some/scratch python3 gen_sprites_ui.py flame     # also writes <name>.gif and <name>-strip.png

Every frame is drawn from scratch with the same cel renderer as the icons (rr_common.Cel): the shapes
themselves change from frame to frame (squash, stretch, smears, overshoot, secondary bits), nothing is a
tweened copy of one drawing. Line weight, cel-shadow offset and drop shadow scale with the frame size so a
96 px frame shown at 28 dp matches a 256 px icon shown at 28 dp.
"""
import sys

import numpy as np

from rr_common import (Cel, Cartoon, LINE, THIN, SHADE, DROP, SEA, HULL, HULL_HI, PARCH, PARCH_EDGE, INK, RED, GOLD, EMERALD,
                       CRIMSON, CYAN, IVORY, GOLD_D, RED_D, EMERALD_D, CRIMSON_D, CYAN_D, IVORY_D, spline, shift)
from cartoon import _closed_spline
from sprite_common import pack

WOOD, WOOD_D, WOOD_HI = '#B5651D', '#8A4513', '#D98A3A'       # barrel / wheel / hull timber (warm side of the gold family)
IRON, IRON_D = '#6A7FA3', '#465A80'                           # hoops, anchor iron (between HULL_HI and CYAN_D)
SMOKE, SMOKE_D = '#C9C2B2', '#9A9488'                         # powder smoke (greyed ivory)
EMBER = '#FF7A1A'                                             # between RED and GOLD


# ---------------------------------------------------------------- frame canvas
class Fr(Cel):
    """one animation frame; design units = final pixels. k = frame size / 256 scales every icon constant."""

    def __init__(self, W, H=None, seed=1, s=None, k=None, lw=1.05):
        H = H or W
        k = k or min(W, H) / 256.0
        if s is None:
            s = 4 if max(W, H) <= 132 else (3 if max(W, H) <= 176 else 2)
        super().__init__(W, H, s=s, seed=seed, line=LINE * k * lw)
        self.k = k
        self.L, self.T = LINE * k * lw, THIN * k * lw
        self.sh = (SHADE[0] * k, SHADE[1] * k)
        self.dr = (DROP[0] * k, DROP[1] * k)

    # scaled defaults of the Cel marks
    def flat(self, shape, colour, shade=None, off=None, pts=True):
        return super().flat(shape, colour, shade, off or self.sh, pts)

    def shape(self, pts, colour, shade=None, w=None, sharp=False, off=None):
        return super().shape(pts, colour, shade, w, sharp, off or self.sh)

    def mshape(self, mask, colour, shade=None, w=None, off=None, smooth=3):
        return super().mshape(mask, colour, shade, w, off or self.sh, smooth)

    def stroke(self, pts, w=None, sharp=False, taper=(3, 4), jitter=0.8):
        """open ink line; taper in design px"""
        self.ink_line(pts, w or self.T, sharp=sharp, closed=False, taper=taper, jitter=jitter)

    def hl(self, pts, w=None, colour=IVORY, taper=(3, 4)):
        self.gl(pts, w or self.T * 0.9, colour, taper)

    def pl(self, pts, w, colour, taper=None, sharp=False):
        self.paint_line(pts, w, colour, sharp=sharp, taper=taper)

    def spark(self, x, y, r, colour=IVORY, w=None, rot=0.0):
        self.star4(x, y, r, colour, w=self.T * 0.8 if w is None else w, rot=rot)

    def dotp(self, x, y, r, colour, shade=None, w=None):
        """small outlined blob (ember, bubble, grain)"""
        self.shape(self.disc(x, y, r, n=24), colour, shade, w=w or self.T * 0.8)

    def out(self, drop=True):
        return self.render(drop=self.dr if drop else None)


# ---------------------------------------------------------------- geometry helpers
def A(pts):
    return np.asarray(pts, np.float32)


def xf(pts, o=(0, 0), sx=1.0, sy=1.0, rot=0.0, dx=0.0, dy=0.0, skew=0.0):
    """scale about o, skew (x += skew * (y - oy)), rotate clockwise on screen by rot degrees about o, move"""
    P = A(pts) - A(o)
    x, y = P[:, 0] * sx + P[:, 1] * sy * skew, P[:, 1] * sy
    t = np.deg2rad(rot)
    c, s = np.cos(t), np.sin(t)
    return np.stack([x * c - y * s + o[0] + dx, x * s + y * c + o[1] + dy], 1).astype(np.float32)


def sm(pts, per=12):
    return _closed_spline(A(pts), per)


def lerp(a, b, t):
    return A(a) * (1 - t) + A(b) * t


def star(cx, cy, r0, r1, n=5, rot=-90.0, sx=1.0):
    k = np.arange(2 * n)
    r = np.where(k % 2 == 0, r0, r1)
    a = np.deg2rad(rot) + k * np.pi / n
    return np.stack([cx + r * np.cos(a) * sx, cy + r * np.sin(a)], 1).astype(np.float32)


def arc(cx, cy, rx, ry, a0, a1, n=24):
    t = np.deg2rad(np.linspace(a0, a1, n))
    return np.stack([cx + rx * np.cos(t), cy + ry * np.sin(t)], 1).astype(np.float32)


def ease(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def rrect(x0, y0, x1, y1, r):
    return Cartoon.rrect_pts(x0, y0, x1, y1, r, step=2)


def emit(name, frames, fps, **kw):
    """pack(), but say which frames leave the safe area (and where) before pack's assert fires"""
    for i, f in enumerate(frames):
        al = np.asarray(f)[..., 3]
        ys, xs = np.nonzero(al)
        if len(xs) and (xs.min() < 3 or ys.min() < 3 or xs.max() > f.size[0] - 4 or ys.max() > f.size[1] - 4):
            print(f'  {name} frame {i}: bbox x {xs.min()}..{xs.max()}  y {ys.min()}..{ys.max()}  (cell {f.size[0]}x{f.size[1]}, keep 3 px clear)')
    return pack(name, frames, fps, **kw)


# ================================================================ 1. coin-spin
def coin_spin():
    """doubloon turning about its vertical axis: star face, 3/4, reeded edge, skull face"""
    W, N = 96, 8
    cx, cy, R, th = 47.0, 46.5, 37.0, 15.0
    frames = []
    for i in range(N):
        a = 2 * np.pi * i / N
        co, si = np.cos(a), np.sin(a)
        c = Fr(W, seed=210 + i)
        if abs(co) < 0.05:                                         # edge-on: a thick reeded bar
            hw = th / 2 + 1.5
            bar = rrect(cx - hw, cy - R, cx + hw, cy + R, 6.5)
            c.shape(bar, GOLD, GOLD_D, off=(4.5, 1.5))
            for y in np.linspace(cy - R + 9, cy + R - 9, 7):
                c.stroke([(cx - hw + 5.5, y), (cx + hw - 1, y + 0.6)], 2.2, sharp=True, taper=(2, 0.5))
            c.hl([(cx - hw + 3.4, cy - R + 8), (cx - hw + 3.2, cy - 6), (cx - hw + 3.4, cy + 8)], 3.0)
            if i == 2:                                             # the flash
                c.spark(cx - 6, cy - R + 14, 16, IVORY, w=2.6, rot=12)
            frames.append(c.out()); continue
        front = co > 0
        sx = abs(co)
        off = th / 2 * si * (1 if front else -1)
        nx, fx = cx + off, cx - off                                # near / far face centres
        side = -1 if nx > fx else 1                                # which side of the near face shows the edge
        if abs(si) > 0.05:
            hull = np.maximum(c.M(c.disc(fx, cy, R * sx, R)), c.M([(min(nx, fx), cy - R), (max(nx, fx), cy - R),
                                                                   (max(nx, fx), cy + R), (min(nx, fx), cy + R)]))
            hull = np.maximum(hull, c.M(c.disc(nx, cy, R * sx, R)))
            c.mshape(hull, GOLD_D if side > 0 else GOLD, None)
            for ph in (-52, -26, 0, 26, 52):                       # reeding
                p = np.deg2rad(ph)
                y = cy + R * np.sin(p)
                x0, x1 = fx + side * R * sx * np.cos(p), nx + side * R * sx * np.cos(p)
                c.stroke([(x0, y), (x1, y)], 2.0, sharp=True, taper=(0.5, 0.5))
            if side < 0:                                           # lit edge
                c.hl(arc(fx + 1.6, cy, R * sx, R, 150, 205, 10), 2.4)
        face = c.disc(nx, cy, R * sx, R)
        c.shape(face, GOLD, GOLD_D)
        c.ink_line(c.disc(nx, cy, (R - 10) * sx, R - 10), c.T * 0.85)
        if front:
            c.shape(star(nx, cy + 0.5, 18.5, 8.2, sx=sx), IVORY, IVORY_D, w=c.T * 0.85, sharp=True, off=(2, 2.4))
        else:
            sk = np.maximum(c.M(xf(c.disc(0, -3, 14.5, 13), sx=sx, dx=nx, dy=cy)),
                            c.M(xf(rrect(-8.5, 4, 8.5, 16, 3.5), sx=sx, dx=nx, dy=cy)))
            c.mshape(sk, IVORY, IVORY_D, w=c.T * 0.85, off=(2.4, 2.4))
            for sg in (-1, 1):
                c.blot(xf(c.disc(sg * 6.2, -2.5, 4.3, 4.8, n=24), sx=sx, dx=nx, dy=cy))
            c.blot(xf([(0, 4), (2.4, 8.2), (0, 7.2), (-2.4, 8.2)], sx=sx, dx=nx, dy=cy))
            for d in (-3.2, 3.2):
                c.stroke(xf([(d, 11.5), (d, 16)], sx=sx, dx=nx, dy=cy), 1.8, sharp=True, taper=(0.5, 0.5))
        # the glint walks round the rim as the coin turns
        g0 = {0: 188, 1: 200, 3: 236, 4: 222, 5: 205, 7: 180}[i]
        c.hl(arc(nx, cy, (R - 5) * sx, R - 5, g0, g0 + (56 if sx > 0.9 else 44), 12), 3.2 if sx > 0.9 else 2.6)
        if i == 3:                                                 # ... and its after-image
            c.spark(cx - 21, cy - R + 9, 7.5, IVORY, w=2.0, rot=-10)
        frames.append(c.out())
    return emit('coin-spin', frames, fps=12)


# ================================================================ 2. flame
def tongue(base, tip, w, bend=0.0, n=26, belly=0.35, p=0.85):
    """a flame tongue / teardrop as a polygon: round at `base` (add a disc there), cusp at `tip`, bowed by `bend`"""
    b, t = A(base), A(tip)
    d = t - b
    L = float(np.hypot(*d)) + 1e-6
    nrm = A([-d[1], d[0]]) / L
    u = np.linspace(0, 1, n)[:, None]
    C = (1 - u) ** 2 * b + 2 * u * (1 - u) * ((b + t) / 2 + nrm * bend) + u ** 2 * t
    T = np.gradient(C, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-6
    Nn = np.stack([-T[:, 1], T[:, 0]], 1)
    hw = (w / 2) * (1 - u) ** p * (1 + belly * np.sin(np.pi * u))
    return np.vstack([C + Nn * hw, (C - Nn * hw)[::-1]]).astype(np.float32)


def drop_mask(c, base, tip, w, bend=0.0, **kw):
    return np.maximum(c.M(tongue(base, tip, w, bend, **kw)), c.M(c.disc(base[0], base[1], w / 2, n=28)))


def flame():
    """streak flame: three tongues lick up, pinch off into embers and start again; the base never moves"""
    W, N = 96, 8
    MAIN = [(51, 24, 34, 5), (47, 16, 32, -4), (42, 9.5, 29, -9), (49, 31, 36, 6),
            (53, 23, 34, 7), (52, 15, 31, 2), (55, 10, 29, 9), (46, 30, 36, -6)]
    LEFT = [(17, 48, 22, -3), (14, 41, 21, -5), (12, 35, 19, -6), (10.5, 30, 17, -8),
            (19, 53, 23, 2), (17, 47, 22, 0), (15, 41, 21, 3), (17, 35, 19, 6)]
    RIGHT = [(81, 36, 18, 6), (75, 55, 23, -2), (77, 49, 22, 2), (79, 43, 21, 4),
             (81.5, 38, 19, 6), (83, 33, 17, 8), (76, 54, 23, -3), (78, 46, 21, 2)]
    BODY = [29, 28, 27.5, 31, 29.5, 28, 27.5, 31]                   # half-width: fat right after a tongue snaps
    CORE = [-2, 0, 2, 3, 1, -1, -3, -2]
    EMB = {3: [((39, 15), (36, 7.5), 7.5)], 4: [((34.5, 10), None, 2.5), ((9.5, 25), None, 2.7)], 5: [((8, 19), None, 1.9)],
           7: [((58, 16), (61, 8), 7.5), ((85.5, 21), None, 1.9)], 0: [((63.5, 10), None, 2.5)], 6: [((85, 27), None, 2.7)]}
    frames = []
    for i in range(N):
        c = Fr(W, seed=300 + i)
        mx, my, mw, mb = MAIN[i]
        lx, ly, lw_, lb = LEFT[i]
        rx, ry, rw, rb = RIGHT[i]
        bw = BODY[i]
        m = c.M(c.disc(47, 66, bw, 21))
        m = np.maximum(m, drop_mask(c, (47, 62), (mx, my), mw, mb))
        m = np.maximum(m, drop_mask(c, (28, 68), (lx, ly), lw_, lb))
        m = np.maximum(m, drop_mask(c, (66, 68), (rx, ry), rw, rb))
        c.mshape(m, RED, RED_D, off=(4.5, 2.6))
        # inner fire follows the tongues, a little behind
        g = c.M(c.disc(47 + CORE[i] * 0.5, 73.5, bw - 13, 11.5))
        it = lerp((47, 68), (mx, my), 0.55)
        g = np.maximum(g, drop_mask(c, (47 + CORE[i] * 0.5, 70), it, 18, mb * 0.6))
        g = np.maximum(g, drop_mask(c, (38, 74), lerp((28, 68), (lx, ly), 0.42), 10, lb * 0.5))
        g = np.maximum(g, drop_mask(c, (56, 74), lerp((66, 68), (rx, ry), 0.40), 10, rb * 0.5))
        c.mshape(g, GOLD, None, w=c.T * 0.85)
        k = c.M(c.disc(47 + CORE[i], 79.5, 6.2, 5.4, n=28))
        k = np.maximum(k, c.M(tongue((47 + CORE[i], 79), (47 + CORE[i] * 1.8, 62 + abs(CORE[i])), 11.5, CORE[i] * 0.8)))
        c.flat(k, IVORY, pts=False)
        for base, tip, w in EMB.get(i, []):
            if tip is None:
                c.dotp(base[0], base[1], w, GOLD, w=c.T * 0.75)
            else:
                c.mshape(drop_mask(c, base, tip, w, 1.0), GOLD, None, w=c.T * 0.8)
        frames.append(c.out())
    return emit('flame', frames, fps=12)


# ================================================================ 3. tab bar icons (play once, rest on the last frame)
TAB = 120


def ic(pts, sc=0.93, k=TAB / 256.0, c0=124.0):
    """256 px icon coordinates -> tab frame pixels (art a little smaller than the cell: room to move)"""
    return ((A(pts) - c0) * sc + c0) * k


def polar_bend(pts, th, lag, R=70.0):
    """rotate local points clockwise by th degrees; points far from the pivot trail by `lag` degrees"""
    P = A(pts)
    r = np.hypot(P[:, 0], P[:, 1])
    ph = np.arctan2(P[:, 1], P[:, 0]) + np.deg2rad(th) - np.deg2rad(lag) * (r / R) ** 2
    return np.stack([r * np.cos(ph), r * np.sin(ph)], 1)


def tint(c, mask, colour, alpha=1.0):
    """paint over the colours but under the ink (sheens, flashes)"""
    sl, M = c._region(mask, 2)
    if sl is not None:
        c._put(c._g('shade'), sl, M * alpha, colour)


def tab_arcade():
    """brass compass: the needle whips round, overshoots back, chatters and settles north; a sheen crosses the glass"""
    N = 10
    ANG = [0, -16, 74, 130, 42, -40, 21, -10, 4, 0]
    LAG = [0, -7, 12, -8, -12, 7, 9, -3, 0, 0]
    SMEAR = [0, 0, 58, 0, -56, 0, 0, 0, 0, 0]
    POP = [(1, 1, 0), (1.05, 0.94, -3), (0.97, 1.05, 5), (1.03, 0.98, -3), (0.99, 1.01, 2), (1, 1, -1), (1, 1, 0), (1, 1, 0), (1, 1, 0), (1, 1, 0)]
    SHEEN = {3: -0.95, 4: -0.45, 5: 0.1, 6: 0.62, 7: 1.02}
    o = ic([(124, 124)])[0]
    frames = []
    for i in range(N):
        if i == N - 1:
            frames.append(frames[0].copy()); break
        c = Fr(TAB, seed=400 + i)
        sx, sy, tilt = POP[i]
        G = lambda pts: xf(ic(A(pts) + 124), o=o, sx=sx, sy=sy, dy=(1 - sy) * 46)           # squash against the bottom
        Gr = lambda pts: G(polar_bend(pts, tilt, 0))
        ring = G(c.disc(0, 0, 106))
        c.shape(ring, GOLD, GOLD_D)
        c.shape(G(c.disc(0, 0, 76)), IVORY, IVORY_D, w=c.T + 0.5, off=(-c.sh[0] * 0.9, -c.sh[1] * 0.9))
        for a_ in (45, 135, 225, 315):                                                         # tick marks on the card
            c.stroke(Gr(polar_bend([(0, -66), (0, -54)], a_, 0)), c.T * 0.7, sharp=True, taper=(0.5, 0.5))
        c.shape(Gr([(-62, 0), (0, -25), (62, 0), (0, 25)]), CYAN, w=c.T * 0.85, sharp=True)
        th, lag, sme = ANG[i], LAG[i], SMEAR[i]
        D = lambda pts: Gr(polar_bend(Cartoon.densify(A(pts), 4), th, lag))
        kite = [(0, -70), (21, 0), (0, 70), (-21, 0)]
        if sme:                                                                                # smear: needle and its swept trail are one shape
            u = np.linspace(0, 1, 14)
            halves = []
            for sgn in (-1, 1):
                fan = [polar_bend([(0, sgn * 69 * (1 - 0.72 * uu ** 1.7))], th - lag * 0.6 - sme * uu, 0)[0] for uu in u]
                tri = D([(0, sgn * 70), (21, 0), (-21, 0)])
                halves.append(np.maximum(c.M(tri), c.M(Gr(Cartoon.densify(A([(0, 0)] + fan), 3)))))
            c.flat(halves[1], IVORY, pts=False)
            c.flat(halves[0], RED, pts=False)
            c.flat(D([(0, -70), (21 if sme < 0 else -21, 0), (0, 0)]), RED_D)
            c.moutline(np.maximum(*halves), c.T, smooth=2)
        else:
            c.flat(D(kite), IVORY)
            c.flat(D([(0, -70), (21, 0), (-21, 0)]), RED)
            c.flat(D([(0, -70), (21, 0), (0, 0)]), RED_D)
            c.flat(D([(0, 70), (21, 0), (0, 0)]), IVORY_D)
            c.ink_line(D(kite), c.T, sharp=False, jitter=0.6)
        c.shape(G(c.disc(0, 0, 10)), GOLD, w=c.T * 0.75)
        if i in SHEEN:                                                                         # sheen on the glass
            d = SHEEN[i] * 100
            clip = c.M(G(c.disc(0, 0, 99)))
            band = lambda off, hw: c.M(G([(d + off - hw - 140, 140), (d + off + hw - 140, 140), (d + off + hw + 140, -140), (d + off - hw + 140, -140)]))
            tint(c, np.maximum(band(0, 11), band(27, 4.5)) * clip, IVORY, 0.82)
        if i in (7, 8):
            p = G([(84, -84)])[0]
            c.spark(p[0], p[1], 11 if i == 7 else 6.5, IVORY, w=c.T * 0.7, rot=10)
        frames.append(c.out())
    return emit('tab-arcade', frames, fps=15, loop=False)


def ribbon(pts, w0, w1=None):
    """polyline -> polygon of a stroke tapering from w0 to w1 (sharp joins): outlined streaks, forks, feathers"""
    P = A(pts)
    w1 = w0 if w1 is None else w1
    T = np.gradient(P, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-6
    Nn = np.stack([-T[:, 1], T[:, 0]], 1)
    hw = np.linspace(w0, w1, len(P))[:, None] / 2
    return np.vstack([P + Nn * hw, (P - Nn * hw)[::-1]]).astype(np.float32)


def fork_mask(c, o, ang, L, w=5.0, branch=1):
    """a little forked spark flying along `ang` (screen degrees, clockwise from +x)"""
    loc = lambda pts: xf(A(pts) * L, rot=ang, dx=o[0], dy=o[1])
    m = c.M(ribbon(loc([(0, 0), (0.36, 0.15 * branch), (0.56, -0.07 * branch), (1.0, 0.08 * branch)]), w, w * 0.25))
    return np.maximum(m, c.M(ribbon(loc([(0.30, 0.10 * branch), (0.52, 0.30 * branch), (0.74, 0.34 * branch)]), w * 0.75, w * 0.2)))


BOLT = A([(108, 12), (186, 12), (148, 98), (206, 98), (82, 242), (108, 142), (46, 142)])


def bolt_pts(sy=1.0, sx=1.0, fold=0.0, tip=0.0, dy=0.0, sc=0.78):
    """the bolt as an accordion: `fold` pushes the elbows apart, `tip` shoots the point down"""
    P = BOLT.copy()
    P[[2, 3], 0] += fold; P[[5, 6], 0] -= fold
    P[3, 0] += fold * 0.5; P[6, 0] -= fold * 0.5
    P[4] += (-tip * 0.28, tip)
    P = (P - (124, 127)) * (sx, sy) + (124, 127 + dy)
    return ic(P, sc)


def tab_blitz():
    """lightning bolt: folds up like a spring, strikes white-hot, throws forked sparks, rings and settles"""
    N = 10
    #        sy    sx   fold  tip  dy
    POSE = [(1.00, 1.00, 0, 0, 0), (0.86, 1.08, 9, -8, -6), (0.74, 1.17, 17, -14, -12), (1.12, 0.87, -11, 9, -10),
            (1.07, 0.94, -5, 5, 1), (0.93, 1.06, 5, -4, 1), (1.04, 0.98, -2, 2, 0), (0.98, 1.01, 1, -1, 0), (1, 1, 0, 0, 0)]
    SPK = [(200, 1), (158, -1), (338, -1), (22, 1), (262, 1), (95, -1)]                       # spark directions
    o = ic([(124, 127)], 0.78)[0]
    frames = []
    for i in range(N):
        if i == N - 1:
            frames.append(frames[0].copy()); break
        c = Fr(TAB, seed=500 + i)
        sy, sx, fold, tip, dy = POSE[i]
        B = bolt_pts(sy, sx, fold, tip, dy)
        if i == 2:                                                                             # straining: little tension ticks
            for x, y, a_ in ((24, 50, 200), (27, 66, 170), (92, 46, -20), (90, 62, 12)):
                c.stroke(xf([(0, 0), (9, 0)], rot=a_, dx=x, dy=y), c.T * 0.8, sharp=True, taper=(1, 3))
        if i == 3:                                                                             # the flash
            rng = np.random.default_rng(7)
            k = np.arange(24)
            r = np.where(k % 2 == 0, 45 + rng.uniform(-5, 1, 24), 28 + rng.uniform(-3, 3, 24))
            aa = k * np.pi / 12 + 0.13
            burst = np.stack([o[0] + r * np.cos(aa), o[1] - 2 + r * np.sin(aa)], 1)
            c.shape(burst, GOLD, GOLD_D, sharp=True)
            c.flat((burst - o) * 0.70 + o, IVORY)
        if i == 4:                                                                             # the flash breaks up into rays
            for j in range(10):
                a_ = j * 36 + 12
                if 35 < (a_ % 180) < 80: continue                                              # not over the bolt itself
                c.shape(xf([(33, 0), (41, -3.8), (52, 0), (41, 3.8)], rot=a_, dx=o[0], dy=o[1]), GOLD, w=c.T * 0.55, sharp=True)
        if i in (4, 5, 6):
            j = i - 4
            for n_, (a_, br) in enumerate(SPK):
                if j == 0 and n_ >= 4: continue
                r0 = (17, 29, 43)[j] + (n_ % 2) * 3
                a2 = a_ + (0, 6, 11)[j] * br                                                   # they curve away as they go
                q = (o[0] + r0 * np.cos(np.deg2rad(a2)), o[1] + r0 * np.sin(np.deg2rad(a2)))
                if j < 2 and n_ < 4:
                    c.mshape(fork_mask(c, q, a2 + 8 * br, (27, 19)[j], (9.0, 7.0)[j], br), IVORY if j == 0 else GOLD, None, w=c.T * 0.55, smooth=1)
                elif j < 2 or n_ % 2 == 0:
                    c.shape(xf([(-5, 0), (0, -3.2), (5.5, 0), (0, 3.2)], rot=a2, dx=q[0], dy=q[1]), GOLD, w=c.T * 0.55, sharp=True)
        hot = i == 3
        c.shape(B, IVORY if hot else GOLD, IVORY_D if hot else GOLD_D, sharp=True, off=(11 * c.k, 6 * c.k))
        if i == 4:                                                                             # still glowing inside
            c.flat((B - B.mean(0)) * (0.5, 0.72) + B.mean(0) + (0.5, -1), IVORY)
        elif not hot:
            g = bolt_pts(sy, sx, fold * 0.6, 0, dy)                                            # highlight follows the top limb
            p0, p1 = g[0], g[6]
            c.hl([lerp(p0, p1, 0.10) + (2.6, 3), lerp(p0, p1, 0.62) + (3.6, 1), lerp(p0, p1, 0.86) + (4.6, -0.5)], c.T * 0.95)
        if i == 7:
            c.spark(o[0] + 31, o[1] - 30, 9, IVORY, w=c.T * 0.7, rot=8)
        if i == 8:
            c.spark(o[0] + 33, o[1] - 32, 5, IVORY, w=c.T * 0.6, rot=8)
        frames.append(c.out())
    return emit('tab-blitz', frames, fps=15, loop=False)


def bone_mask(c, p0, p1, w, r):
    """a bone between two points (frame px): shaft + two knuckles at each end"""
    p0, p1 = A(p0), A(p1)
    d = p1 - p0
    d = d / (np.hypot(*d) + 1e-6)
    n = A([-d[1], d[0]])
    m = c.M([p0 + n * w / 2, p1 + n * w / 2, p1 - n * w / 2, p0 - n * w / 2])
    for q, sgn in ((p0, -1), (p1, 1)):
        for k in (-1, 1):
            e = q + n * k * r * 0.72 + d * sgn * r * 0.25
            m = np.maximum(m, c.M(c.disc(e[0], e[1], r, n=28)))
    return m


def tab_bounties():
    """skull and crossbones: the jaw drops and chatters twice, the sockets flash gold, the bones rattle behind"""
    N = 10
    SC = 0.80
    #        jaw  head sy  head dy  tilt  bones  eye (rx, ry)   eye colour
    POSE = [(0, 1.00, 0, 0, 0, 1.0, 1.0, 0),
            (-2, 0.93, 5, 2, -4, 1.08, 0.55, 0),
            (36, 1.07, -11, -5, 8, 1.18, 1.22, 2),
            (7, 0.97, -1, 3, -7, 1.0, 0.8, 1),
            (28, 1.05, -8, -3, 6, 1.12, 1.15, 2),
            (2, 0.96, 1, 2, -4, 1.0, 0.7, 1),
            (13, 1.02, -3, -1, 3, 1.0, 1.05, 0),
            (0, 0.97, 2, 0, -1.5, 1.0, 0.9, 0),
            (0, 1.01, -1, 0, 0, 1.0, 1.0, 0)]
    cx = 124
    frames = []
    for i in range(N):
        if i == N - 1:
            frames.append(frames[0].copy()); break
        c = Fr(TAB, seed=600 + i)
        jaw, hsy, hdy, tilt, bang, ex, ey, ecol = POSE[i]
        up = -8                                                                               # whole emblem sits a little high: room for the jaw
        for sg in (1, -1):                                                                     # crossbones, each rocking its own way
            e = xf([(cx - 80 * sg, 204), (cx + 80 * sg, 116)], o=(cx, 160), rot=bang * sg, dy=up + abs(bang) * 0.5)
            q = ic(e, SC)
            c.mshape(bone_mask(c, q[0], q[1], 24 * SC * c.k, 17 * SC * c.k), IVORY, IVORY_D)
        if abs(bang) >= 6:                                                                     # rattle ticks beside the knuckles
            for x, y, a_ in ((16, 146, 160), (8, 174, 195), (232, 146, 20), (240, 174, -15)):
                c.shape(ribbon(ic(xf([(0, 0), (9, 0), (19, 0)], rot=a_, dx=x, dy=y + up), SC), 4.6, 1.6), IVORY, w=c.T * 0.5, sharp=True)
        H = lambda pts: ic(xf(pts, o=(cx, 190), sy=hsy, sx=2 - hsy if hsy < 1 else 1 / hsy ** 0.5, rot=tilt, dy=hdy + up), SC)
        J = lambda pts: ic(xf(pts, o=(cx, 190), rot=-tilt * 0.6, dy=jaw + up + max(hdy, 0)), SC)
        if jaw > 9:                                                                            # the dark of the mouth
            c.blot(ic(c.rr(cx - 33, 172 + up + hdy, cx + 33, 196 + jaw + up, 6), SC))
        c.shape(J(c.rr(cx - 39, 178, cx + 39, 223, (7, 7, 21, 21))), IVORY, IVORY_D)        # mandible
        if jaw > 9:
            for dx in (-17, 0, 17):
                c.stroke(J([(cx + dx, 179), (cx + dx, 192)]), c.T * 0.8, sharp=True, taper=(0.5, 1.5))
        skull = np.maximum(c.M(H(c.disc(cx, 98, 80, 76))), c.M(H(c.rr(cx - 45, 120, cx + 45, 191, (20, 20, 9, 9)))))
        c.mshape(skull, IVORY, IVORY_D, off=(11 * c.k, 11 * c.k))
        for sg in (-1, 1):
            eye = H(c.disc(cx + 31 * sg, 108, 21 * ex, 23 * ey, rot=10 * sg))
            if ecol:
                c.shape(eye, GOLD, GOLD_D if ecol == 1 else None, w=c.T, off=(2.5, 2.5))
                p = H([(cx + 31 * sg, 108)])[0]
                if ecol == 2:
                    c.spark(p[0], p[1], 7.5, IVORY, w=0, rot=0)
            else:
                c.blot(eye)
        c.blot(H([(cx, 136), (cx + 11, 156), (cx, 151), (cx - 11, 156)]))
        for dx in (-15, 15):
            c.stroke(H([(cx + dx, 171), (cx + dx, 191)]), c.T, sharp=True, taper=(1, 0.5))
        if i == 8:
            p = H([(cx + 66, 40)])[0]
            c.spark(p[0], p[1], 6.5, IVORY, w=c.T * 0.6, rot=10)
        frames.append(c.out())
    return emit('tab-bounties', frames, fps=15, loop=False)


def curl(base, phi0, kappa, L, n=22):
    """a centreline that starts at `base` heading phi0 (screen degrees, -90 = up) and turns kappa degrees per px"""
    sv = np.linspace(0, L, n)
    an = np.deg2rad(phi0 + kappa * sv)
    ds = L / (n - 1)
    x = base[0] + np.concatenate([[0], np.cumsum(np.cos(an[:-1]) * ds)])
    y = base[1] + np.concatenate([[0], np.cumsum(np.sin(an[:-1]) * ds)])
    return np.stack([x, y], 1).astype(np.float32)


def plume(c, base, phi0, kappa, L, Wd, colour=IVORY, shade=IVORY_D, w=None):
    """a feather: leaf-shaped vane round a curling quill, two notches"""
    C = curl(base, phi0, kappa, L)
    u = np.linspace(0, 1, len(C))[:, None]
    T = np.gradient(C, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-6
    Nn = np.stack([-T[:, 1], T[:, 0]], 1)
    hw = Wd / 2 * (0.30 + 0.70 * np.sin(np.pi * np.minimum(1, u * 1.12)) ** 0.7) * (1 - u) ** 0.32
    c.shape(np.vstack([C + Nn * hw, (C - Nn * hw)[::-1]]), colour, shade, w=w or c.T * 0.85, off=(c.sh[0] * 0.6, c.sh[1] * 0.6))
    c.stroke(C[2:-5], c.T * 0.45, taper=(1, 6))
    for j, sg in ((12, 1),):
        c.stroke([C[j] + Nn[j] * hw[j] * sg * 1.05, C[j - 1] + Nn[j - 1] * hw[j - 1] * sg * 0.35], c.T * 0.6, sharp=True, taper=(0.5, 2))
    return C


def puff_mask(c, x, y, r, seed=0):
    """a small cloud: three or four overlapping lobes"""
    rng = np.random.default_rng(seed)
    m = c.M(c.disc(x, y, r, r * 0.8, n=28))
    for a_ in rng.uniform(0, 2 * np.pi) + np.arange(3) * 2.1:
        rr_ = r * rng.uniform(0.55, 0.75)
        m = np.maximum(m, c.M(c.disc(x + np.cos(a_) * r * 0.75, y + np.sin(a_) * r * 0.5, rr_, n=24)))
    return m


def tab_crew():
    """captain's tricorn with a plume: crouches, hops, the feather drags behind and whips over, lands in a puff of dust"""
    N = 10
    gx, gy = 58.0, 103.0                                                                       # where the hat stands
    #        sx    sy    dy  tilt   feather: phi0, kappa, L, width
    POSE = [(1.00, 1.00, 0, 0, -72, 1.0, 44, 21),
            (1.10, 0.78, 0, 0, -56, 1.8, 40, 22),
            (0.88, 1.20, -7, -3, -34, 2.7, 42, 19),
            (0.98, 1.03, -10, -7, -76, -0.3, 39, 18),
            (0.93, 1.10, -6, 4, -100, -0.9, 45, 19),
            (1.12, 0.72, 0, 0, -38, 3.0, 43, 21),
            (0.95, 1.10, -3, -2, -90, 0.15, 46, 19),
            (1.04, 0.94, 0, 1, -62, 1.45, 43, 21),
            (0.99, 1.02, 0, 0, -76, 0.85, 44, 21)]
    top = spline([(-44, -38), (-33, -27.5), (-17, -29), (0, -35), (17, -29), (33, -27.5), (44, -38)], per=8)
    bot = spline([(44, -38), (39, -19), (24, -5.5), (0, 0), (-24, -5.5), (-39, -19), (-44, -38)], per=8)
    flap = np.vstack([top[:-1], bot[:-1]])
    crown = sm([(-22, -27), (-20, -43), (-11, -54), (0, -57), (11, -54), (20, -43), (22, -27), (0, -21)], 8)
    frames = []
    for i in range(N):
        if i == N - 1:
            frames.append(frames[0].copy()); break
        c = Fr(TAB, seed=700 + i)
        sx, sy, dy, tilt, f0, fk, fL, fW = POSE[i]
        X = lambda pts: xf(xf(pts, sx=sx, sy=sy), o=(0, -25 * sy), rot=tilt, dx=gx, dy=gy + dy)
        if i == 2:                                                                             # kicked-up streaks under the jump
            for x in (-22, -3, 17):
                c.shape(ribbon([(gx + x, gy - 1), (gx + x + 1, gy + 4), (gx + x + 1.5, gy + 9)], 4.2, 1.2), IVORY, w=c.T * 0.5, sharp=True)
        if i in (5, 6, 7):                                                                     # dust where it lands
            j = i - 5
            for sg in (-1, 1):
                r = (7.5, 5.5, 2.8)[j]
                x, y = gx + sg * (38, 43, 46)[j] + 0.5, gy - (1, 5, 10)[j] + 2
                if j < 2:
                    c.mshape(puff_mask(c, x, y - r * 0.4, r, seed=i * 7 + sg), IVORY, IVORY_D, w=c.T * 0.75, off=(2, 2.2), smooth=2)
                else:
                    c.dotp(x, y, r, IVORY, w=c.T * 0.6)
        plume(c, X([(15, -42)])[0], f0, fk, fL, fW)
        c.shape(X(crown), RED_D, None)
        F = c.M(X(flap))
        c.flat(F, RED, RED_D, pts=False)
        trim = F * (1 - shift(F, 0, 7.4 * sy * c.s))
        c.flat(trim, GOLD, pts=False)
        c.stroke(X(top[5:-5] + (0, 7.4)), c.T * 0.6, taper=(4, 4))
        c.ink_line(X(flap), c.L, sharp=False, jitter=0.6)
        sk = np.maximum(c.M(X(c.disc(0, -15.5, 7.2, 6.6, n=28))), c.M(X(rrect(-4.2, -12, 4.2, -5.6, 1.8))))
        c.mshape(sk, IVORY, None, w=c.T * 0.7, smooth=2)
        for sg in (-1, 1):
            c.blot(X(c.disc(sg * 2.9, -15.8, 1.9, 2.1, n=16)))
        frames.append(c.out())
    return emit('tab-crew', frames, fps=15, loop=False)


# ================================================================ 4. fuse-spark
def spiky(cx, cy, n, r_out, r_in, rng, rot=0.0, long=()):
    """an irregular star: every spike its own length and lean"""
    k = np.arange(2 * n)
    r = np.where(k % 2 == 0, rng.uniform(r_out * 0.62, r_out, 2 * n), rng.uniform(r_in * 0.8, r_in * 1.15, 2 * n))
    for j in long:
        r[(2 * j) % (2 * n)] = r_out * 1.22
    a = np.deg2rad(rot) + (k + rng.uniform(-0.22, 0.22, 2 * n)) * np.pi / n
    return np.stack([cx + r * np.cos(a), cy + r * np.sin(a)], 1).astype(np.float32)


def wisp(base, h, amp, phase, wmax, n=14):
    """a smoke curl: wavy ribbon rising from base, fat in the middle"""
    t = np.linspace(0, 1, n)
    C = np.stack([base[0] + amp * np.sin(2 * np.pi * (t * 1.15 + phase)) * (0.3 + t) - h * 0.35 * t, base[1] - h * t], 1)
    T = np.gradient(C, axis=0)
    T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-6
    Nn = np.stack([-T[:, 1], T[:, 0]], 1)
    hw = (wmax / 2 * np.sin(np.pi * t) ** 0.6 + 0.4)[:, None]
    return np.vstack([C + Nn * hw, (C - Nn * hw)[::-1]]).astype(np.float32)


def fuse_spark():
    """the burning end of a fuse: a star that is never the same twice, embers thrown back up-left, a curl of smoke"""
    W, N = 96, 6
    cx = cy = 48.0
    frames = []
    for i in range(N):
        rng = np.random.default_rng(900 + i)
        c = Fr(W, seed=900 + i)
        for off in (0, 3):                                                                    # smoke, two curls half a cycle apart
            u = ((i + off) % N) / N
            wm = 7.5 * np.sin(np.pi * (0.12 + 0.88 * u)) ** 0.7
            if wm > 2.2:
                c.shape(wisp((cx - 12 - 9 * u, cy - 14 - 9 * u), 11 + 6 * u, 3.2, 0.31 * i + off * 0.2, wm), SMOKE, None, w=c.T * 0.6)
        for kk in range(6):                                                                   # embers: born at the spark, cool as they fly
            u = (i / N + kk / 6.0 + 0.07) % 1.0
            ang = np.deg2rad((208, 238, 190, 252, 222, 200)[kk] - 14 * u)
            d = 15 + 24 * u ** 0.85
            x, y = cx + d * np.cos(ang), cy + d * np.sin(ang) - 3 * u
            r = 4.4 * (1 - u) + 1.8
            col = IVORY if u < 0.2 else (GOLD if u < 0.55 else (EMBER if u < 0.8 else RED))
            if u < 0.45:                                                                      # young ones are streaks
                c.shape(xf([(-r * 1.9, 0), (0, -r * 0.8), (r * 1.6, 0), (0, r * 0.8)], rot=np.degrees(ang), dx=x, dy=y), col, w=c.T * 0.45, sharp=True)
            else:
                c.dotp(x, y, r * 0.8, col, w=c.T * 0.45)
        big = i % 2 == 0
        n = (7, 6, 8, 6, 7, 7)[i]
        st = spiky(cx, cy, n, 27 if big else 22, 14 if big else 12, rng, rot=rng.uniform(0, 40), long=(i, i + 3) if big else (i + 1,))
        c.shape(st, GOLD, EMBER, sharp=True, w=c.T, off=(3, 3))
        inner = spiky(cx, cy, n - 1, 15 if big else 12.5, 7, rng, rot=rng.uniform(0, 60))
        c.flat(inner, IVORY)
        for a_ in rng.uniform(-55, 55, 2) + (0 if big else 180 * (rng.random() < 0.0)):       # spits thrown forward
            r0 = rng.uniform(30, 33)
            c.shape(xf([(r0, 0), (r0 + 4, -2.6), (r0 + 10, 0), (r0 + 4, 2.6)], rot=a_, dx=cx, dy=cy), IVORY if big else GOLD, w=c.T * 0.45, sharp=True)
        frames.append(c.render(drop=(1.0, 1.2)))
    return emit('fuse-spark', frames, fps=15)


# ================================================================ 5. keg
def keg_draw(c, X, bulge=9.0, glint=None, fuse=(0.0, 0.0), lid=True):
    """powder keg in local coords (128 cell: body x 30..98, y 34..112), mapped through X"""
    cx, y0, y1, hw0 = 64.0, 34.0, 112.0, 33.0
    hwid = lambda y: hw0 + bulge * np.clip(np.sin(np.pi * np.clip((np.asarray(y, np.float32) - y0) / (y1 - y0), 0, 1)), 0, 1) ** 0.8
    ys = np.linspace(y0, y1, 15)
    bot = [(cx + hw0 * t, y1 + 4.5 * (1 - t * t)) for t in np.linspace(0.8, -0.8, 7)]
    body = np.vstack([np.stack([cx + hwid(ys), ys], 1), bot, np.stack([cx - hwid(ys[::-1]), ys[::-1]], 1)])
    body = _closed_spline(body[::1], 4)
    B = c.M(X(body))
    c.flat(B, WOOD, WOOD_D, pts=False)
    for xr in (-0.36, 0.36):                                                                   # stave joints
        c.stroke(X([(cx + xr * hwid(y) * 1.0, y) for y in np.linspace(y0 + 3, y1 + 2, 9)]), c.T * 0.6, taper=(1, 1))
    for hy in (47.0, 93.0):                                                                    # hoops sag toward the viewer
        t = np.linspace(-1.08, 1.08, 21)
        up = np.stack([cx + t * hwid(hy), hy + 3.6 * (1 - t * t)], 1)
        lo = up + (0, 9.5)
        band = B * c.M(X(np.vstack([up, lo[::-1]])))
        c.flat(band, IRON, IRON_D, off=(c.sh[0], 0.1), pts=False)
        for ln in (up, lo):
            c.stroke(X(ln[1:-1]), c.T * 0.75, taper=(0.5, 0.5))
        if glint is not None and hy < 60:                                                      # the glint slides along the upper hoop
            g0 = -0.92 + 1.84 * glint
            tt = np.linspace(g0 - 0.13, g0 + 0.13, 6)
            tint(c, B * c.M(X(ribbon(np.stack([cx + tt * hwid(hy), hy + 3.6 * (1 - tt * tt) + 4.7], 1), 5.2))), IVORY)
            tt2 = tt + 0.3
            if tt2.max() < 0.98:
                tint(c, B * c.M(X(ribbon(np.stack([cx + tt2[2:5] * hwid(hy), hy + 3.6 * (1 - tt2[2:5] ** 2) + 4.7], 1), 5.2))), IVORY)
    sk = np.maximum(c.M(X(c.disc(cx, 68.5, 10.5, 9.6, n=32))), c.M(X(rrect(cx - 6, 73, cx + 6, 82.5, 2.4))))
    c.mshape(sk, IVORY, IVORY_D, w=c.T * 0.8, off=(2.2, 2.2), smooth=2)
    for sg in (-1, 1):
        c.blot(X(c.disc(cx + sg * 4.3, 68.3, 2.9, 3.2, n=18)))
    c.blot(X([(cx, 73), (cx + 1.7, 76), (cx - 1.7, 76)]))
    c.moutline(B, c.L, smooth=3)
    if lid:
        c.shape(X(c.disc(cx, y0 + 0.5, hw0 + 0.5, 7.2)), WOOD_HI, WOOD, w=c.L * 0.85, off=(2.5, 2.2))
        fx, fy = fuse                                                                          # fuse stub, top-left
        rope = spline([(cx - 15, y0 + 0.5), (cx - 18 + fx * 0.3, y0 - 8), (cx - 23 + fx, y0 - 15 + fy)], per=6)
        c.shape(X(ribbon(rope, 6.2, 5.4)), PARCH, PARCH_EDGE, w=c.T * 0.8, off=(1.6, 1.4))
        c.blot(X(c.disc(rope[-1][0] - 0.5, rope[-1][1] - 0.3, 2.9, n=16)))
    return B


def keg():
    """powder keg, idling: it shivers, swells a touch and the light slides across the top hoop"""
    W, N = 128, 6
    #        dx    skew    sy    bulge  fuse (dx, dy)
    POSE = [(0.0, 0.000, 1.000, 9.0, 0, 0), (-1.3, 0.022, 0.985, 10.2, 2.4, 0.6), (1.1, -0.018, 1.012, 8.6, -1.8, -0.8),
            (-0.7, 0.012, 0.992, 9.8, 1.6, 1.0), (1.4, -0.024, 1.016, 8.4, -2.6, -0.4), (-0.4, 0.008, 0.996, 9.4, 0.8, 0.5)]
    frames = []
    for i in range(N):
        c = Fr(W, seed=1000 + i)
        dx, sk, sy, bulge, fx, fy = POSE[i]
        X = lambda pts: xf(pts, o=(64, 116), sy=sy, skew=sk, dx=dx - 1.5, dy=-2)
        keg_draw(c, X, bulge, glint=i / (N - 1) if i < N - 1 else None, fuse=(fx, fy))
        if i in (1, 4):                                                                        # shiver marks
            for sg in (-1, 1):
                for yy, ln in ((58, 7), (72, 5)):
                    x = 64 + sg * (50 + (yy == 72) * 2) - 1.5
                    c.shape(ribbon([(x, yy), (x + sg * 2.2, yy + ln * 0.5), (x, yy + ln)], 3.6, 2.4), IVORY, w=c.T * 0.5)
        frames.append(c.out())
    return emit('keg', frames, fps=8)


# ================================================================ 6. keg-boom
def cloud_mask(c, cx, cy, R, n, rng, lob=0.44, ring=0.66, core=0.74):
    """a billowing blob: n lobes of uneven size round a core"""
    m = c.M(c.disc(cx, cy, R * core))
    a0 = rng.uniform(0, 2 * np.pi)
    for j in range(n):
        a_ = a0 + (j + rng.uniform(-0.25, 0.25)) * 2 * np.pi / n
        rr_ = R * lob * rng.uniform(0.8, 1.2)
        d = R - rr_
        m = np.maximum(m, c.M(c.disc(cx + d * np.cos(a_), cy + d * np.sin(a_), rr_)))
    return m


def keg_boom():
    """the keg goes up: one swollen frame, a white star, a fireball that turns to smoke, staves and hoops on arcs, puffs thin out"""
    W, N = 256, 12
    ox, oy = 127.0, 132.0
    DEB = [('stave', 212, 99, 20, 260), ('stave', 330, 94, -40, -300), ('stave', 246, 98, 70, 340), ('stave', 296, 96, 110, -220),
           ('stave', 160, 88, -30, 280), ('stave', 18, 85, 60, -320), ('hoop', 186, 92, 10, 200), ('hoop', 353, 89, -20, -240),
           ('lid', 271, 100, 0, 160), ('skull', 48, 84, 0, -150), ('stave', 122, 74, 40, 240)]
    PUFF = [(200, 0, 1), (245, 1, 1), (290, 2, 1), (335, 3, 1), (20, 4, 1), (70, 5, 1), (120, 6, 1), (160, 7, 1), (255, 8, 0.25), (40, 10, 0.3)]
    frames = []
    for i in range(N):
        c = Fr(W, seed=1100 + i, k=0.5, s=2)
        rng = np.random.default_rng(1100 + i)
        if i == N - 1:                                                                         # nothing left
            frames.append(c.out()); break
        if i == 0:                                                                             # about to go: swollen, light through the joints
            X = lambda pts: xf(pts, o=(64, 116), sx=1.10, sy=0.93, dx=-1.5 + 64, dy=-2 + 64)
            B = keg_draw(c, X, bulge=19.0, glint=None, fuse=(3, 6))
            for xr, y0_, y1_ in ((-17, 52, 92), (16.5, 56, 90), (-1, 84, 106)):
                tint(c, B * c.M(X(ribbon([(64 + xr, y0_), (64 + xr * 1.12, (y0_ + y1_) / 2), (64 + xr, y1_)], 1.5, 1.5) +
                                  np.sign(np.arange(6) - 2.5)[:, None] * (2.6, 0) * np.array([[0], [1], [0], [0], [1], [0]]))), IVORY)
            c.moutline(B, c.L, smooth=3)
            q = X([(64 - 23, 34 - 9)])[0]
            c.shape(spiky(q[0], q[1], 6, 12, 5, rng), IVORY, None, sharp=True, w=c.T * 0.7)
            for a_ in (200, 235, 305, 340, 20, 160):
                c.shape(xf([(64, 0), (70, -2.6), (80, 0), (70, 2.6)], rot=a_, dx=ox, dy=oy + 4), IVORY, w=c.T * 0.6, sharp=True)
            frames.append(c.out()); continue
        if i == 1:                                                                             # the flash
            st = spiky(ox, oy, 11, 92, 52, rng, rot=8, long=(1, 5, 8))
            c.shape(st, GOLD, None, sharp=True, w=c.L)
            c.flat((st - (ox, oy)) * 0.82 + (ox, oy), IVORY)
            frames.append(c.out()); continue
        # ---- smoke (behind everything)
        if i in (4, 5):
            c.mshape(cloud_mask(c, ox, oy - 2, (88, 95)[i - 4], 9, rng), SMOKE, SMOKE_D, off=(7, 7))
        if i >= 6:
            j = i - 6
            for a_, kk, df in PUFF:
                if (j >= 3 and kk % 2) or (j >= 4 and kk % 4 != 2): continue
                d = (50 + 9 * j + (kk % 3) * 4) * df
                r = (37, 29, 21.5, 14.5, 8)[j] * (1 - 0.08 * (kk % 3))
                x, y = ox + d * np.cos(np.deg2rad(a_ + 4 * j)), oy + d * np.sin(np.deg2rad(a_ + 4 * j)) * 0.9 - 7 * j
                if r > 10:
                    c.mshape(puff_mask(c, x, y, r, seed=i * 13 + kk), SMOKE, SMOKE_D, off=(4, 4), smooth=3)
                else:
                    c.dotp(x, y, r * 0.8, SMOKE, w=c.T * 0.8)
        # ---- fire
        FIRE = {2: (56, 43, 28), 3: (74, 56, 30), 4: (78, 52, 19), 5: (58, 33, 0), 6: (30, 14, 0)}
        if i in FIRE:
            Rr, Rg, Ri = FIRE[i]
            c.mshape(cloud_mask(c, ox, oy, Rr, 8 if i < 4 else 7, rng), RED, RED_D, off=(7, 7))
            c.mshape(cloud_mask(c, ox - 2, oy - 2, Rg, 7, rng, lob=0.4), GOLD, EMBER, w=c.T, off=(6, 6))
            if Ri:
                c.flat(cloud_mask(c, ox - 3, oy - 3, Ri, 6, rng, lob=0.4), IVORY, pts=False)
        # ---- debris on arcs
        if 2 <= i <= 8:
            t = (i - 1) / 7.0
            sc = 1.0 if i < 7 else (0.78 if i == 7 else 0.5)
            for kind, a_, D, r0, spin in DEB:
                d = D * (1 - (1 - t) ** 2.8)
                x = ox + d * np.cos(np.deg2rad(a_))
                y = oy + d * np.sin(np.deg2rad(a_)) + 34 * t * t - 4
                rot = r0 + spin * t
                Pm = lambda pts: xf(A(pts) * sc, rot=rot, dx=x, dy=y)
                if kind == 'stave':
                    bow = [(-23, 3), (-11, -1.8), (0, -3.6), (11, -1.8), (23, 3)]
                    c.shape(Pm(ribbon(spline(bow, per=4), 12.5, 10.5)), WOOD, WOOD_D, w=c.T, off=(2.5, 2.5))
                elif kind == 'hoop':
                    m = c.M(Pm(c.disc(0, 0, 27, 12))) * (1 - c.M(Pm(c.disc(0, 0, 18.5, 5.2))))
                    c.mshape(m, IRON, IRON_D, w=c.T, off=(2.5, 2.5), smooth=2)
                elif kind == 'lid':
                    c.shape(Pm(c.disc(0, 0, 27, 9 + 9 * abs(np.sin(t * 5)))), WOOD_HI, WOOD, w=c.T, off=(3, 3))
                else:
                    sk = np.maximum(c.M(Pm(c.disc(0, -2, 11.5, 10.5))), c.M(Pm(rrect(-6.5, 3, 6.5, 13, 2.5))))
                    c.mshape(sk, IVORY, IVORY_D, w=c.T * 0.9, off=(2.4, 2.4), smooth=2)
                    for sg in (-1, 1):
                        c.blot(Pm(c.disc(sg * 4.8, -2.2, 3.2, 3.5, n=18)))
        frames.append(c.out())
    return emit('keg-boom', frames, fps=18, loop=False)


# ================================================================ 7. hourglass (scrubbed: frame = progress)
def hourglass():
    """brass hourglass, 16 steps from full top to full bottom: the top sand funnels down, the pile grows, grains skip about"""
    W, N = 168, 16
    cx, yt, yn, yb = 82.0, 31.0, 83.0, 135.0                                                  # centre, top of glass, neck, bottom of glass
    HW, NECK, WALL = 35.0, 4.6, 4.4

    def hw(y):
        t = np.clip(np.abs(np.asarray(y, np.float32) - yn) / (yn - yt), 0, 1)
        return NECK + (HW - NECK) * np.clip(np.sin(np.pi / 2 * t ** 0.62), 0, 1) ** 1.25

    ys = np.linspace(yt, yb, 60)
    glass = np.vstack([np.stack([cx + hw(ys), ys], 1), np.stack([cx - hw(ys[::-1]), ys[::-1]], 1)])
    frames = []
    for i in range(N):
        pr = i / (N - 1)
        c = Fr(W, seed=1200)                                                                  # same seed: the frame never boils while scrubbing
        rng = np.random.default_rng(1200 + i)
        Xd, Yd = c.XX / c.s, c.YY / c.s
        for sg in (-1, 1):                                                                     # posts
            c.shape(rrect(cx + sg * 47 - 3.6, 26, cx + sg * 47 + 3.6, 140, 2), GOLD_D, None, w=c.T)
        c.flat(glass, IVORY, IVORY_D)
        c.ink_line(glass, c.L * 0.9, sharp=False, jitter=0.5)
        for y0_, y1_, y2_, y3_ in ((11, 25, 24, 33), (141, 155, 133, 142)):                    # caps: a plate and a collar
            c.shape(rrect(cx - 44, y2_, cx + 44, y3_, 3), GOLD_D, None, w=c.T)
            c.shape(rrect(cx - 56, y0_, cx + 56, y1_, 5.5), GOLD, GOLD_D, off=(c.sh[0], c.sh[1] * 0.7))
        c.hl([(cx - 49, 15.5), (cx - 30, 15.2), (cx - 16, 15.4)], c.T * 0.8)
        c.hl([(cx - 49, 145.5), (cx - 34, 145.2), (cx - 24, 145.4)], c.T * 0.8)
        inner = (np.abs(Xd - cx) < hw(Yd) - WALL) & (Yd > yt + 3.2) & (Yd < yb - 3.2)
        # ---- sand in the top bulb: level falls, a funnel opens over the neck
        if pr < 1:
            level = yn - 43.5 * (1 - pr) ** 0.47
            dip = 8.5 * np.sin(np.pi * min(1.0, pr * 1.25)) ** 0.5 if pr > 0 else 0.0
            dip = min(dip, max(0.0, yn - 3 - level))
            surf = lambda x: level + dip * np.exp(-((x - cx) / 9.5) ** 2) - 1.2 * np.cos((x - cx) / 7.0) * (pr == 0)
            top = inner & (Yd < yn + 2) & (Yd > surf(Xd))
            c.flat(top.astype(np.float32), GOLD, GOLD_D, off=(c.sh[0] * 0.8, c.sh[1] * 0.2), pts=False)
            wl = hw(level) - WALL - 0.6
            xs = np.linspace(cx - wl, cx + wl, 24)
            if wl > 3:
                c.stroke(np.stack([xs, surf(xs)], 1), c.T * 0.62, taper=(1, 1), jitter=0.3)
        # ---- sand in the bottom bulb: a cone that spreads into a bed
        floor = yb - 3.2
        base = 29.0 * pr ** 1.15
        cone = (11.0 * np.sin(np.pi * pr) ** 0.55 + 2.5 * pr) if pr > 0 else 0.0
        pile = lambda x: floor - base - cone * np.clip(1 - np.abs(x - cx) / (15.0 + 12 * pr), 0, 1) ** 1.2
        if pr > 0:
            bot = inner & (Yd > yn) & (Yd > pile(Xd))
            c.flat(bot.astype(np.float32), GOLD, GOLD_D, off=(c.sh[0] * 0.8, c.sh[1] * 0.2), pts=False)
            wl = hw(floor - base) - WALL - 0.6
            xs = np.linspace(cx - wl, cx + wl, 30)
            c.stroke(np.stack([xs, pile(xs)], 1), c.T * 0.62, taper=(1, 1), jitter=0.3)
        # ---- the falling stream and loose grains
        if 0 < pr < 1:
            peak = floor - base - cone
            wob = rng.uniform(-0.5, 0.5, 5)
            ysx = np.linspace(yn - 3, peak + 1, 5)
            seg = np.stack([cx + wob * (i % 2 + 0.4), ysx], 1)
            if i == N - 2:                                                                    # the last of it: a broken trickle
                c.flat(ribbon(seg[:2], 2.6, 1.8), GOLD_D)
                c.flat(ribbon(seg[3:], 2.2, 2.2), GOLD_D)
            else:
                c.flat(ribbon(seg, 3.2, 2.6), GOLD_D)
            for _ in range(5):                                                                 # grains bouncing off the cone
                gx_ = cx + rng.uniform(-11, 11)
                gy_ = pile(gx_) - rng.uniform(2.5, 9)
                c.flat(c.disc(gx_, gy_, rng.uniform(1.1, 1.7), n=12), GOLD_D)
            for _ in range(2):                                                                 # and a couple beside the stream
                gy_ = rng.uniform(yn + 6, max(yn + 8, peak - 6))
                c.flat(c.disc(cx + rng.choice([-1, 1]) * rng.uniform(3.2, 5.5), gy_, 1.2, n=12), GOLD_D)
        # ---- reflections on the glass
        for yc, a0, a1 in ((yt + 19, 196, 236), (yb - 26, 150, 184)):
            c.pl(arc(cx, yc, HW - 9.5, 17, a0, a1, 10), 3.0, CYAN, taper=(4, 5))
        frames.append(c.out())
    return emit('hourglass', frames, fps=0, loop=False)


# ================================================================ 8. ship-ride
def qbez(p0, p1, p2, n=12):
    t = np.linspace(0, 1, n)[:, None]
    return ((1 - t) ** 2 * A(p0) + 2 * t * (1 - t) * A(p1) + t ** 2 * A(p2)).astype(np.float32)


def ship_ride():
    """sloop sailing right: pitches over a travelling wave, sails fill and luff, pennant snaps, the bow throws foam"""
    W, N = 144, 8
    ox, oy = 65.0, 104.0                                                                       # hull centre on the waterline
    SPL = {1: [(44, -3, 5.0)], 2: [(46, -6, 8.5)], 3: [(48, -11, 6.5), (56, -16, 3.0), (41, -17, 2.8)],
           4: [(50, -8, 3.6), (60, -20, 2.9), (52, -24, 2.6), (63, -11, 2.4)], 5: [(63, -15, 2.4), (56, -22, 2.1), (66, -6, 2.0)],
           6: [(44, -2, 3.2)], 7: [(45, -2, 3.8)], 0: [(44, -2, 4.2)]}
    frames = []
    for i in range(N):
        ph = 2 * np.pi * i / N
        c = Fr(W, seed=1300 + i)
        pitch, heave = 4.5 * np.sin(ph), -2.0 * np.cos(ph)
        X = lambda pts: xf(pts, rot=pitch, dx=ox, dy=oy + heave)
        bil = 5.0 + 3.5 * np.sin(ph + 0.9)                                                     # belly of the sails
        luff = 2.2 * max(0.0, np.sin(ph + 3.6))                                                # ripple when the wind spills
        u = np.linspace(0, 1, 16)
        rip = lambda k_: (luff * np.sin(u * np.pi * 3 + ph * 2 + k_) * np.sin(u * np.pi))[:, None]
        # mast and boom
        c.shape(X(rrect(0.2, -80, 4.4, -12, 1.5)), WOOD, None, w=c.T * 0.8)
        # mainsail (aft of the mast)
        leech = qbez((-37, -21), (-27 - bil * 1.1, -50 - bil * 0.3), (0, -72), 16) + rip(0) * (-0.9, -0.4)
        foot = qbez((0, -23), (-18, -19 + bil * 0.35), (-37, -21), 8)
        main = np.vstack([[(0, -72)], foot[:-1], leech[:-1]])
        c.shape(X(main), IVORY, IVORY_D, off=(c.sh[0], c.sh[1] * 0.5))
        c.stroke(X(qbez((-4, -40), (-15, -37 - bil * 0.3), (-27 - bil * 0.55, -41), 8)), c.T * 0.6, taper=(2, 4))
        c.stroke(X([(1, -22), (-39, -20.5)]), c.T * 1.0, sharp=True, taper=(0.5, 0.5))
        # jib (forward)
        jl = qbez((4.5, -74), (8 + bil * 0.9, -50), (9, -24), 16) + rip(1.3) * (0.8, 0.2)
        jf = qbez((9, -24), (33, -19 + bil * 0.3), (57, -27), 8)
        jib = np.vstack([jl[:-1], jf[:-1], qbez((57, -27), (33 + bil * 0.4, -52 - bil * 0.3), (4, -74), 10)[:-1]])
        c.shape(X(jib), IVORY, IVORY_D, off=(c.sh[0], c.sh[1] * 0.5))
        c.stroke(X(qbez((13 + bil * 0.4, -44), (25, -42 - bil * 0.2), (36, -45), 6)), c.T * 0.6, taper=(2, 4))
        # pennant: a wave runs down it, the tail flicks
        t = np.linspace(0, 1, 12)
        py = -85 + 2.6 * np.sin(t * 2 * np.pi * 1.1 - ph * 2) * (0.25 + t) + 1.5 * t * np.sin(ph)
        cen = np.stack([3 + 25 * t - 2 * t * np.cos(ph * 2), py], 1)
        hwp = (4.6 * (1 - t) ** 0.8 + 0.5)[:, None]
        Tn = np.gradient(cen, axis=0)
        Tn /= np.linalg.norm(Tn, axis=1, keepdims=True) + 1e-6
        Nn = np.stack([-Tn[:, 1], Tn[:, 0]], 1)
        c.shape(X(np.vstack([cen + Nn * hwp, (cen - Nn * hwp)[::-1]])), RED, RED_D, w=c.T * 0.85, off=(1.5, 2))
        c.shape(X(c.disc(2, -82, 2.6, n=16)), GOLD, None, w=c.T * 0.7)
        # hull
        deck = qbez((-41, -19), (0, -11), (51, -23), 14)
        hull = np.vstack([deck, [(44, -10)], qbez((36, 2), (20, 10), (-18, 9), 8), [(-33, 5), (-38, -6)]])
        Hm = c.M(X(_closed_spline(hull, 3)))
        c.flat(Hm, WOOD, WOOD_D, pts=False)
        rail = Hm * (1 - shift(Hm, 0, 5.2 * c.s))
        c.flat(rail, GOLD, pts=False)
        c.stroke(X(deck[1:-2] + (0, 5.4)), c.T * 0.6, taper=(2, 2))
        c.stroke(X(qbez((-36, -4), (0, 3.5), (40, -6), 10)), c.T * 0.55, taper=(3, 3))
        c.moutline(Hm, c.L, smooth=3)
        c.stroke(X([(47, -22), (62, -29.5)]), c.T * 1.05, sharp=True, taper=(0.5, 1.5))       # bowsprit
        # the wave in front of the hull: crests travel aft, the waterline itself never moves
        xs = np.linspace(9, 133, 64)
        yw = oy + 2.3 * np.sin(2 * np.pi * (xs + 5 * i) / 40.0) + 0.8 * np.sin(2 * np.pi * (xs + 10 * i) / 20.0 + 1)
        tt = (xs - 71) / 62.0
        yb = oy + 2 + 13.5 * np.sqrt(np.clip(1 - tt * tt, 0, 1))
        yw = np.minimum(yw + 6 * tt ** 6, yb)
        Wm = c.M(np.vstack([np.stack([xs, yw], 1), np.stack([xs[::-1], yb[::-1]], 1)]))
        c.flat(Wm, CYAN, CYAN_D, off=(c.sh[0] * 0.5, c.sh[1] * 0.9), pts=False)
        for x0 in (22, 62, 102):                                                               # foam riding the crests
            xc = x0 - (5 * i) % 40 + 26
            if xc < 16: xc += 120
            if 18 < xc < 124:
                k_ = (xs > xc - 8) & (xs < xc + 8)
                c.pl(np.stack([xs[k_], yw[k_] + 3.6], 1), 2.6, IVORY, taper=(4, 4))
        c.moutline(Wm, c.L * 0.9, smooth=3)
        # bow splash and a thread of wake
        for sx_, sy_, r in SPL[i]:
            x, y = ox + sx_, oy + sy_
            if r > 3:
                c.mshape(puff_mask(c, x, y, r, seed=i * 5 + int(r)), IVORY, IVORY_D, w=c.T * 0.75, off=(1.6, 1.8), smooth=2)
            else:
                c.dotp(x, y, r, IVORY, w=c.T * 0.4)
        wk = 31 - (5 * i) % 20
        c.shape(ribbon([(wk - 4, oy - 1.5), (wk + 3, oy - 2.6), (wk + 10, oy - 1.5)], 3.4, 2.2), IVORY, w=c.T * 0.5)
        frames.append(c.out())
    return emit('ship-ride', frames, fps=10, meta={'anchorX': 72, 'anchorY': 104})


# ================================================================ 9. helm-spin (loading indicator)
def helm_spin():
    """ship's wheel: eight frames carry it through one spoke pitch; light, shadow and grain stay where the lamp is"""
    W, N = 160, 8
    cx = cy = 77.5
    prof = [(9, 4.6), (36, 4.4), (50, 4.2), (53, 3.6), (56.5, 6.2), (61, 7.6), (65.5, 6.4), (68.2, 3.6)]   # (radius, half-width) along a spoke
    frames = []
    for i in range(N):
        c = Fr(W, seed=1400 + i)
        a0 = 45.0 * i / N
        m = c.M(c.disc(cx, cy, 50)) * (1 - c.M(c.disc(cx, cy, 35.5)))
        m = np.maximum(m, c.M(c.disc(cx, cy, 17)))
        for k_ in range(8):
            up = [(r, h) for r, h in prof]
            pts = up + [(69.8, 0)] + [(r, -h) for r, h in up[::-1]]
            m = np.maximum(m, c.M(xf(spline(pts, per=3), rot=a0 + k_ * 45, dx=cx, dy=cy)))
        Fm = c.flat(m, WOOD, WOOD_D, pts=False)
        ring = c.M(c.disc(cx, cy, 48)) * (1 - c.M(c.disc(cx, cy, 37.5)))
        for r_, a_, b_ in ((45.5, 196, 236), (42, 214, 262), (45.5, 290, 312), (42, 20, 48)):   # grain catches the light: fixed on screen
            tint(c, ring * c.M(ribbon(arc(cx, cy, r_, r_, a_, b_, 14), 3.4, 1.4)), WOOD_HI)
        c.moutline(m, c.L * 0.66, smooth=3)
        for k_ in range(8):                                                                    # brass pins where spoke meets rim
            q = xf([(42.8, 0)], rot=a0 + k_ * 45, dx=cx, dy=cy)[0]
            c.shape(c.disc(q[0], q[1], 3.5, n=18), GOLD, None, w=c.T * 0.5)
        c.shape(c.disc(cx, cy, 11.5), GOLD, GOLD_D, w=c.T * 0.8, off=(3.0, 3.4))
        c.blot(xf(rrect(-3.0, -3.0, 3.0, 3.0, 1.0), rot=a0 * 2, dx=cx, dy=cy))               # square axle nut turns with it
        c.hl(arc(cx, cy, 7.8, 7.8, 190, 255, 8), c.T * 0.6)
        frames.append(c.out())
    return emit('helm-spin', frames, fps=12)


# ================================================================ 10. flag-wave
FLAGC, FLAG_HI = '#1B1E2C', '#343B57'


def flag_wave():
    """jolly roger on a short pole: a wave travels down the cloth, the fly end cracks like a whip"""
    W, H, N = 144, 120, 8
    FLICK = [0, 4, 8, 2, -4, -6, -3, 1]
    X0, X1, Y0, Y1 = 20.0, 118.0, 24.0, 82.0
    frames = []
    for i in range(N):
        c = Fr(W, H, seed=1500 + i)
        fl = FLICK[i]

        def warp(pts):
            P = A(pts)
            u = np.clip((P[:, 0] - X0) / (X1 - X0), 0, 1.05)
            v = (P[:, 1] - Y0) / (Y1 - Y0)
            d = (1.2 + 6.3 * u) * np.sin(2 * np.pi * (1.45 * u - i / N)) * np.minimum(1, u * 5)
            d = d + fl * np.clip((u - 0.74) / 0.26, 0, 1.2) ** 2
            x = P[:, 0] - 5.5 * u * u * (1 - np.cos(2 * np.pi * (1.45 * u - i / N))) * 0.5 + fl * 0.55 * u ** 3 * (v - 0.5) * 2
            return np.stack([x, P[:, 1] + d + 2.5 * u * (1 - u) * 4 * 0.6], 1).astype(np.float32)

        # pole
        c.shape(rrect(11.5, 14, 18.5, 108, 2.5), WOOD, WOOD_D, off=(2.4, 1.5))
        c.shape(c.disc(15, 12.5, 5.6, n=24), GOLD, GOLD_D, w=c.T * 0.9, off=(1.8, 2))
        uu = np.linspace(X0 - 2.5, X1, 40)
        cloth = warp(np.vstack([np.stack([uu, np.full(40, Y0)], 1), np.stack([uu[::-1], np.full(40, Y1)], 1)]))
        Fm = c.M(cloth)
        c.flat(Fm, FLAGC, pts=False)
        hs = 3.0 * c.s
        hem = Fm * (1 - shift(Fm, 0, hs) * shift(Fm, 0, -hs) * shift(Fm, -hs, 0))
        # light on the swells facing up-left
        for u0 in np.arange(-0.2, 1.3, 1 / 1.45):
            uc = u0 + (i / N) / 1.45 + 0.52 / 1.45
            xa, xb = X0 + (uc - 0.11) * (X1 - X0), X0 + (uc + 0.11) * (X1 - X0)
            if xb > X0 + 8 and xa < X1 - 2:
                xa, xb = max(xa, X0 + 4), min(xb, X1)
                xs = np.linspace(xa, xb, 8)
                band = warp(np.vstack([np.stack([xs, np.full(8, Y0)], 1), np.stack([xs[::-1], np.full(8, Y1)], 1)]))
                tint(c, Fm * c.M(band), FLAG_HI)
        tint(c, hem, IVORY)
        # skull and crossbones, sewn to the cloth so it rides the wave
        ex, ey = 70.0, 52.5
        em = np.zeros_like(Fm)
        for sg in (1, -1):
            p0, p1 = A((ex - 25 * sg, ey + 17)), A((ex + 25 * sg, ey - 13))
            dd = (p1 - p0) / np.hypot(*(p1 - p0)); nn = A([-dd[1], dd[0]])
            em = np.maximum(em, c.M(warp(Cartoon.densify([p0 + nn * 3.3, p1 + nn * 3.3, p1 - nn * 3.3, p0 - nn * 3.3], 4))))
            for q, s_ in ((p0, -1), (p1, 1)):
                for k_ in (-1, 1):
                    e = q + nn * k_ * 3.6 + dd * s_ * 1.2
                    em = np.maximum(em, c.M(warp(c.disc(e[0], e[1], 4.6, n=20))))
        em = np.maximum(em, c.M(warp(c.disc(ex, ey - 4, 16.5, 15.5, n=40))))
        em = np.maximum(em, c.M(warp(Cartoon.rrect_pts(ex - 9.5, ey + 4, ex + 9.5, ey + 17.5, 3.5, step=2))))
        em = em * Fm
        c.flat(em, IVORY, IVORY_D, off=(2.6, 2.6), pts=False)
        for sg in (-1, 1):
            c.flat(warp(c.disc(ex + sg * 6.6, ey - 3.5, 4.6, 5.0, n=20)), FLAGC)
        c.flat(warp([(ex, ey + 3.5), (ex + 2.6, ey + 8), (ex - 2.6, ey + 8)]), FLAGC)
        for dx_ in (-4, 0, 4):
            c.flat(warp(ribbon([(ex + dx_, ey + 12), (ex + dx_, ey + 17.5)], 1.7)), FLAGC)
        c.moutline(Fm, c.L, smooth=3)
        for yy in (Y0 + 5, Y1 - 5):                                                            # lashings
            c.shape(rrect(10.2, yy - 2.6, 21.5, yy + 2.6, 2), IVORY, IVORY_D, w=c.T * 0.7, off=(1.2, 1.2))
        if i in (2, 5):                                                                        # the crack of the fly end
            q = warp([(X1, Y0 + 30)])[0]
            for a_ in (-28, 6, 38):
                c.shape(xf([(5, 0), (8, -1.9), (12, 0), (8, 1.9)], rot=a_, dx=q[0], dy=q[1]), IVORY, w=c.T * 0.5, sharp=True)
        frames.append(c.out())
    return emit('flag-wave', frames, fps=10)


# ================================================================ 11. pump-flare
def pump_flare():
    """signal rocket climbing: it shudders and stretches, the exhaust licks about, sparks peel off and fall away"""
    W, N = 96, 8
    JX = [0, 0.8, -0.6, 0.4, -0.9, 0.5, -0.3, 0.7]
    JY = [0, -1.0, -0.4, 0.8, -0.6, -1.0, 0.5, 0.9]
    SY = [1.0, 1.04, 1.02, 0.97, 1.02, 1.04, 0.98, 1.0]
    TIPX = [-3, 1, 4, 2, -2, -4, -1, 3]
    TLEN = [22, 27, 20, 25, 22, 28, 21, 24]
    frames = []
    for i in range(N):
        c = Fr(W, seed=1600 + i)
        X = lambda pts: xf(pts, o=(47, 52), sy=1.1 * SY[i], sx=1.26 / SY[i] ** 0.5, dx=JX[i], dy=JY[i] + 9.5)
        # sparks shed by the exhaust: they waver, cool and drop behind
        for k_ in range(4):
            u = (i / N + k_ / 4.0) % 1.0
            side = -1 if k_ % 2 else 1
            x = 47 + side * (15 + 15 * u) + 3.0 * np.sin(2 * np.pi * (u * 1.5 + k_ * 0.31))
            y = 66 + 19 * u
            r = 5.6 * (1 - u) + 2.2
            if u < 0.5:
                c.spark(x, y, r * 1.25, IVORY if u < 0.25 else GOLD, w=c.T * 0.5, rot=20 * k_ + 60 * u)
            else:
                c.dotp(x, y, r * 0.62, GOLD, w=c.T * 0.5)
        for xx, k_ in ((-30, 0), (31, 3), (-22, 5)):                                           # air rushing past
            u = (i / N + k_ / 8.0) % 1.0
            y = 12 + 44 * u
            c.shape(ribbon([(47 + xx, y), (47 + xx, y + 5), (47 + xx, y + 11)], 1.8, 4.2), IVORY, w=c.T * 0.4)
        # exhaust
        b = X([(47, 52)])[0]
        tip = (47 + TIPX[i], 62 + TLEN[i] * 0.9)
        m = drop_mask(c, (b[0], b[1] + 6), tip, 19, TIPX[i] * 0.7)
        m = np.maximum(m, drop_mask(c, (b[0] - 5, b[1] + 7), (b[0] - 11 - TIPX[(i + 3) % N] * 0.5, 71 + TLEN[(i + 2) % N] * 0.4), 10, -2))
        m = np.maximum(m, drop_mask(c, (b[0] + 5, b[1] + 7), (b[0] + 11 - TIPX[(i + 5) % N] * 0.5, 71 + TLEN[(i + 5) % N] * 0.4), 10, 2))
        c.mshape(m, GOLD, EMBER, w=c.T * 0.9, off=(2.5, 1.5), smooth=2)
        c.flat(drop_mask(c, (b[0], b[1] + 8), lerp(b, tip, 0.66), 8.5, TIPX[i] * 0.4), IVORY, pts=False)
        # rocket: fins, body, band, nose
        for sg in (-1, 1):
            c.shape(X([(47 + sg * 8, 37), (47 + sg * 20, 54), (47 + sg * 18.5, 60), (47 + sg * 8, 53)]), EMERALD, None, w=c.T * 0.9, sharp=True)
        c.shape(X(rrect(36.5, 24, 57.5, 55, (2, 2, 4, 4))), IVORY, IVORY_D)
        band = X(rrect(36.5, 36, 57.5, 44.5, 0.5))
        c.flat(band, EMERALD, EMERALD_D, off=(c.sh[0], 0.1))
        for yy in (36, 44.5):
            c.stroke(X([(36.5, yy), (57.5, yy)]), c.T * 0.7, sharp=True, taper=(0.3, 0.3))
        c.ink_line(X(rrect(36.5, 24, 57.5, 55, (2, 2, 4, 4))), c.L, jitter=0.6)
        nose = qbez((35, 26), (37, 12), (47, 4.5), 8)
        nose = np.vstack([nose, qbez((47, 4.5), (57, 12), (59, 26), 8)[1:]])
        c.shape(X(nose), GOLD, GOLD_D, off=(c.sh[0], c.sh[1] * 0.6))
        c.hl(X([(41, 20), (42.5, 14), (45, 10)]), c.T * 0.75)
        frames.append(c.out())
    return emit('pump-flare', frames, fps=12)


# ================================================================ 12. dump-anchor
def dump_anchor():
    """anchor going down: it swings on its chain, the links rattle, bubbles and streaks race up past it"""
    W, N = 96, 8
    DY = [0, 1.6, 2.6, 1.0, -0.6, -1.6, -0.8, 0.5]
    SW = [0, 3.5, 5, 2.5, -1, -4.5, -5, -2]                                                     # swing, degrees
    RAT = [1.6, -1.6, 2.0, -1.0, 1.0, -2.0, 1.6, -1.0]
    frames = []
    for i in range(N):
        c = Fr(W, seed=1700 + i)
        piv = (47.0, 5.0)
        X = lambda pts: xf(A(pts) + (47, 57 + DY[i]), o=piv, rot=SW[i])
        # streaks of water tearing upward
        for xx, k_, ln in ((-30, 0, 13), (31, 3, 11), (-17, 5, 9), (19, 6, 10)):
            u = (i / N + k_ / 8.0) % 1.0
            y = 84 - 70 * u
            if 10 < y < 82:
                c.shape(ribbon([(47 + xx, y), (47 + xx, y - ln * 0.5), (47 + xx, y - ln)], 3.4, 1.4), IVORY, w=c.T * 0.45)
        # bubbles wobble up and swell
        for k_ in range(6):
            u = (i / N + k_ / 6.0) % 1.0
            side = -1 if k_ % 2 else 1
            x = 47 + side * (24 + 5 * np.sin(2 * np.pi * (u * 2 + k_ * 0.37))) + side * (k_ % 3) * 3.5
            y = 84 - 70 * u
            r = 2.4 + 2.8 * u
            ring = c.M(c.disc(x, y, r, n=24)) * (1 - c.M(c.disc(x, y, max(0.4, r - 2.3), n=20)))
            c.mshape(ring, IVORY, None, w=c.T * 0.42, smooth=1)
        # chain: two links knocking against each other
        lk = lambda r0, r1: xf(c.disc(0, 0, r0, r1, n=28), rot=RAT[i] * 9 + SW[i], dx=47 + RAT[i] + SW[i] * 0.3, dy=14.5 + DY[i] * 0.7)
        c.mshape(c.M(lk(6.6, 8.6)) * (1 - c.M(lk(2.2, 4.2))), IVORY, None, w=c.T * 0.6, smooth=2)
        # anchor
        ringm = c.M(X(c.disc(0, -27, 10.8, n=32))) * (1 - c.M(X(c.disc(0, -27, 4.4, n=20))))
        c.mshape(ringm, IVORY, None, w=c.T * 0.75, smooth=2)
        m = c.M(X(rrect(-4.6, -19, 4.6, 25, 2)))
        m = np.maximum(m, c.M(X(np.vstack([arc(0, 2, 26, 26, 8, 172, 24), arc(0, 2, 15.5, 15.5, 172, 8, 20)]))))
        for sg in (-1, 1):
            m = np.maximum(m, c.M(X([(sg * 33, 12), (sg * 23.5, -6), (sg * 13, 11)])))
        c.mshape(m, IVORY, IVORY_D, off=(3.4, 3.6))
        c.shape(X(rrect(-18, -17.5, 18, -9.5, 3.8)), GOLD, GOLD_D, off=(2, 2.4))
        frames.append(c.out())
    return emit('dump-anchor', frames, fps=12)


# ================================================================ 13. spyglass-scan
def spyglass_scan():
    """brass spyglass: snaps out with an overshoot, a glint crosses the lens, a ping ring spreads, then it folds away"""
    W, N = 96, 8
    EXT = [0.0, -0.14, 1.16, 0.95, 1.0, 1.0, 1.0, 0.42]
    FAT = [1.0, 1.12, 0.90, 1.03, 1.0, 1.0, 1.0, 1.06]
    o = A((13.0, 80.0))
    d = A((0.735, -0.678)); d = d / np.hypot(*d)
    n = A((-d[1], d[0]))
    frames = []
    for i in range(N):
        c = Fr(W, seed=1800 + i)
        E, fat = EXT[i], FAT[i]

        def tube(t0, t1, h0, h1):
            return [o + d * t0 + n * h0 * fat, o + d * t1 + n * h1 * fat, o + d * t1 - n * h1 * fat, o + d * t0 - n * h0 * fat]

        end = 42 + 32 * E
        e = o + d * end
        if i == 2:                                                                             # shot out: speed ticks behind the big end
            for off_ in (-15, 0, 15):
                q = e - d * 22 + n * off_ * 1.15
                c.shape(ribbon([q - d * 11, q - d * 5, q], 1.4, 3.6), IVORY, w=c.T * 0.45)
        if i == 7:                                                                             # folding: ticks ahead of it
            for off_ in (-12, 12):
                q = e + d * 10 + n * off_
                c.shape(ribbon([q + d * 9, q + d * 4, q], 1.4, 3.4), IVORY, w=c.T * 0.45)
        c.shape(tube(0, 26, 6.4, 7.0), GOLD, GOLD_D, sharp=True, off=(1.9, 3.0))
        c.shape(tube(6 + 16 * E, 32 + 16 * E, 8.6, 9.4), RED, RED_D, sharp=True, off=(2.2, 3.6))
        c.shape(tube(14 + 32 * E, end, 11.6, 12.8), GOLD, GOLD_D, sharp=True, off=(2.6, 4.4))
        ang = np.degrees(np.arctan2(-d[1], d[0]))
        c.shape(c.disc(e[0], e[1], 5.2, 12.8 * fat, rot=ang), CYAN, CYAN_D, off=(1.5, 2.2))
        gp = {0: -0.45, 1: -0.45, 3: -0.5, 4: -0.5, 5: 0.0, 6: 0.48, 7: 0.3}.get(i)             # the glint slides across the glass
        if gp is not None:
            g = e + n * gp * 12.8 * fat
            c.hl([g - n * 3.4 - d * 0.6, g - d * 1.2, g + n * 3.4 - d * 0.6], c.T * 0.85, taper=(2, 2))
        if i in (4, 5, 6):                                                                     # ping
            r = (7.5, 12.5, 16.5)[i - 4]
            pc = e + d * 4
            if i < 6:
                ring = c.M(c.disc(pc[0], pc[1], r)) * (1 - c.M(c.disc(pc[0], pc[1], r - 2.8)))
                c.mshape(ring, IVORY, None, w=c.T * 0.5, smooth=2)
            else:
                for a_ in (-75, -15, 45, 105, 165, 225):
                    c.shape(ribbon(arc(pc[0], pc[1], r, r, a_, a_ + 30, 6), 2.6, 1.4), IVORY, w=c.T * 0.45)
        frames.append(c.out())
    return emit('spyglass-scan', frames, fps=8)


# ================================================================ 14. icon-reload (still when idle, turns while loading)
def icon_reload():
    """two fat arrows chasing each other round a ring; eight frames carry them through half a turn, which is one full cycle"""
    W, N = 96, 8
    cx, cy = 46.0, 45.5
    RO, RI, HO, HI, RM = 31.0, 19.5, 39.0, 11.5, 25.2
    SPAN, HEAD = 112.0, 38.0

    def pol(r, a):
        t = np.deg2rad(a)
        return (cx + r * np.cos(t), cy + r * np.sin(t))

    frames = []
    for i in range(N):
        c = Fr(W, seed=1900 + i)
        a0 = -150.0 + 180.0 * i / N
        for half in (0, 180):
            b = a0 + half
            pts = np.vstack([
                arc(cx, cy, RO, RO, b, b + SPAN, 18),
                A([pol(HO, b + SPAN - 2), pol(RM, b + SPAN + HEAD), pol(HI, b + SPAN - 2)]),
                arc(cx, cy, RI, RI, b + SPAN, b, 18),
                A([pol(RM, b - 7)]),                                                           # tail cut to a blunt point
            ])
            c.shape(pts, GOLD, GOLD_D, sharp=True, off=(2.0, 2.6))
        for a_, b_ in ((200, 246), (20, 60)):                                                  # the lamp stays put while the arrows pass under it
            c.hl(arc(cx, cy, RO - 3.6, RO - 3.6, a_, b_, 8), c.T * 0.7, taper=(2, 2))
        frames.append(c.out())
    return emit('icon-reload', frames, fps=12)


# ================================================================ 15. icon-skip (plays once per press, rests on the last frame)
def icon_skip():
    """"next": two chevrons lean back, dart forward with a stretch, overshoot and settle"""
    W, N = 96, 8
    cx, cy = 45.0, 46.5
    LEAD = [-3.0, -5.5, 7.0, 11.0, 4.0, -2.0, 1.0, 0.0]                                        # where the front chevron is
    STR = [0.96, 0.88, 1.30, 1.12, 0.94, 1.03, 1.0, 1.0]                                       # stretch along the travel

    def chevron(x, st):
        half, thick, reach = 18.5 / st ** 0.5, 11.0, 13.0 * st
        return A([(x - thick, -half), (x, -half), (x + reach, 0), (x, half), (x - thick, half), (x - thick + reach, 0)]) + (cx, cy)

    frames = []
    for i in range(N):
        c = Fr(W, seed=2000 + i)
        lag = LEAD[max(0, i - 1)] if i else LEAD[0]                                            # the back one follows a beat later
        if i in (2, 3):                                                                        # speed ticks left behind
            for yy, ln in ((-12, 7), (0, 10), (12, 7)):
                x0 = cx - 30 + (0 if i == 2 else 4)
                c.shape(ribbon([(x0 - ln, cy + yy), (x0 - ln * 0.4, cy + yy), (x0, cy + yy)], 1.4, 3.6), IVORY, w=c.T * 0.45)
        c.shape(chevron(-9.0 + lag, STR[max(0, i - 1)]), IVORY, IVORY_D, sharp=True, off=(2.0, 2.6))
        c.shape(chevron(9.5 + LEAD[i], STR[i]), GOLD, GOLD_D, sharp=True, off=(2.0, 2.6))
        frames.append(c.out())
    return emit('icon-skip', frames, fps=18, loop=False)


# ================================================================ 16. icon-xray (the lens sweeps while the scan is on offer)
def icon_xray():
    """looking glass: a scan line drops through the lens, the glass flashes, a ping leaves the rim"""
    W, N = 96, 8
    lx, ly, RR, RG = 54.5, 42.0, 24.5, 15.0
    d = A((-0.72, 0.694)); d = d / np.hypot(*d)                                                 # the handle runs down to the left
    n = A((-d[1], d[0]))
    o = A((lx, ly))
    BAR = {1: -0.72, 2: -0.36, 3: 0.0, 4: 0.36, 5: 0.72}                                       # scan line, as a share of the glass radius
    frames = []
    for i in range(N):
        c = Fr(W, seed=2100 + i)

        def grip(t0, t1, h):
            return [o + d * t0 + n * h, o + d * t1 + n * h, o + d * t1 - n * h, o + d * t0 - n * h]

        if i == 6:                                                                             # ping: ticks spring off the rim
            for a_ in (-100, -55, -10, 35):
                q0 = o + A((np.cos(np.deg2rad(a_)), np.sin(np.deg2rad(a_)))) * (RR + 4.5)
                q1 = o + A((np.cos(np.deg2rad(a_)), np.sin(np.deg2rad(a_)))) * (RR + 10.5)
                c.shape(ribbon([q0, (q0 + q1) / 2, q1], 3.4, 1.4), IVORY, w=c.T * 0.45)
        c.shape(grip(RR - 2, RR + 24, 6.0), RED, RED_D, sharp=True, off=(1.8, 2.8))
        c.shape(grip(RR + 18, RR + 26, 7.4), GOLD, GOLD_D, sharp=True, off=(1.6, 2.4))
        glass = c.M(c.disc(lx, ly, RG + 1.5, n=40))
        c.flat(glass, IVORY if i == 6 else CYAN, None if i == 6 else CYAN_D, off=(2.2, 3.0), pts=False)
        if i in BAR:
            y = ly + BAR[i] * RG
            bar = c.M(rrect(lx - RG - 4, y - 2.6, lx + RG + 4, y + 2.6, 1.0)) * glass
            c.flat(bar, IVORY, pts=False)
            trail = c.M(rrect(lx - RG - 4, y - 9.5, lx + RG + 4, y - 2.6, 1.0)) * glass          # what the line has just crossed glows
            tint(c, trail, IVORY, 0.38)
        ring = c.M(c.disc(lx, ly, RR, n=48)) * (1 - c.M(c.disc(lx, ly, RG, n=40)))
        c.mshape(ring, GOLD, GOLD_D, off=(2.0, 2.8), smooth=2)
        if i not in BAR and i != 6:                                                            # the glass at rest: one glint
            c.hl(arc(lx, ly, RG - 5.5, RG - 5.5, 200, 258, 8), c.T * 0.85, taper=(2, 2))
        if i == 5:
            c.spark(lx + 8, ly + 7, 7.0, IVORY, w=c.T * 0.5, rot=12)
        frames.append(c.out())
    return emit('icon-xray', frames, fps=8)


SPRITES = {
    'coin-spin': coin_spin,
    'flame': flame,
    'tab-arcade': tab_arcade,
    'tab-blitz': tab_blitz,
    'tab-bounties': tab_bounties,
    'tab-crew': tab_crew,
    'fuse-spark': fuse_spark,
    'keg': keg,
    'keg-boom': keg_boom,
    'hourglass': hourglass,
    'ship-ride': ship_ride,
    'helm-spin': helm_spin,
    'flag-wave': flag_wave,
    'pump-flare': pump_flare,
    'dump-anchor': dump_anchor,
    'spyglass-scan': spyglass_scan,
    'icon-reload': icon_reload,
    'icon-skip': icon_skip,
    'icon-xray': icon_xray,
}

if __name__ == '__main__':
    names = sys.argv[1:] or list(SPRITES)
    for nm in names:
        SPRITES[nm]()
