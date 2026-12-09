"""gen_modals -- result-modal art (no text), transparent.

modal-win.png   900 x 420  open chest, coins, starburst
modal-loss.png  900 x 420  sinking ship, snapped mast, crimson sun
modal-tie.png   900 x 420  calm sea, dead-flat horizon line, gold sun
modal-scroll-top.png / modal-scroll-bottom.png  900 x 120  rolled ends of a parchment scroll
"""
import os
import sys

import numpy as np

from rr_common import (Cel, Cartoon, save, over, centred, SEA, HULL, HULL_HI, PARCH, PARCH_EDGE, INK, RED, GOLD, EMERALD, CRIMSON,
                       CYAN, IVORY, GOLD_D, RED_D, EMERALD_D, CRIMSON_D, CYAN_D, IVORY_D)

W, H = 900, 420
LW, TH = 7.0, 4.5
WOOD, WOOD_D = PARCH_EDGE, '#B8975A'


def burst_pts(cx, cy, rx, ry, spikes, depth, rot=0.0, seed=0, lo=0.84):
    r = np.random.default_rng(seed)
    n = 2 * spikes
    th = np.linspace(0, 2 * np.pi, n, endpoint=False) + np.deg2rad(rot) + r.uniform(-0.05, 0.05, n)
    rr = np.where(np.arange(n) % 2 == 0, r.uniform(lo, 1.0, n), (1 - depth) * r.uniform(0.94, 1.04, n))
    return np.stack([cx + rx * rr * np.cos(th), cy + ry * rr * np.sin(th)], 1)


def puff_pts(cx, cy, r, bumps=7, squash=0.8, rot=0.0, seed=0):
    rng = np.random.default_rng(seed)
    th = np.linspace(0, 2 * np.pi, 200, endpoint=False)
    amp = rng.uniform(0.8, 1.2, bumps)
    k = (th + np.deg2rad(rot)) / (2 * np.pi) * bumps
    rr = r * (0.78 + 0.22 * np.abs(np.sin(np.pi * k)) ** 0.7 * amp[np.floor(k).astype(int) % bumps])
    return np.stack([cx + rr * np.cos(th), cy + rr * np.sin(th) * squash], 1)


def coin(c, x, y, r, squash=1.0, rot=0.0, w=TH):
    c.shape(c.disc(x, y, r, r * squash, rot), GOLD, GOLD_D, w=w, off=(r * 0.22, r * 0.25))
    if squash > 0.6 and r >= 15:
        c.ink_line(c.disc(x, y, r * 0.58, r * 0.58 * squash, rot), 2.6, jitter=0.4)


def gem(c, x, y, k=1.0, colour=EMERALD, shade=EMERALD_D, rot=0.0):
    P = Cartoon.place([(-15, -8), (-8, -17), (8, -17), (15, -8), (0, 18)], x, y, k, rot)
    c.shape(P, colour, shade, w=TH, sharp=True, off=(5 * k, 4 * k))
    c.ink_line(Cartoon.place([(-15, -8), (15, -8)], x, y, k, rot), 2.6, closed=False, sharp=True, taper=(1, 1))


# ---------------------------------------------------------------- win
def win():
    c = Cel(W, H, seed=41, line=LW)
    c.shape(burst_pts(450, 208, 438, 200, 17, 0.44, rot=6, seed=3), GOLD, GOLD_D, sharp=True, off=(8, 9))
    c.shape(burst_pts(450, 200, 318, 138, 13, 0.36, rot=18, seed=5, lo=0.88), IVORY, sharp=True, w=TH + 1)
    k = 1.3
    T = lambda pts: (np.asarray(pts, np.float32) - (124, 130)) * k + (450, 244)
    R = lambda x0, y0, x1, y1, r: T(Cartoon.rrect_pts(x0, y0, x1, y1, r, step=3))
    c.shape(R(34, 22, 214, 150, (40, 40, 6, 6)), RED, RED_D, off=(10, 11))                 # lid, seen from inside
    c.shape(R(50, 38, 198, 150, (28, 28, 2, 2)), HULL, w=TH + 1)
    c.flat(R(60, 48, 188, 62, 7), HULL_HI)
    for x, y, r in ((74, 122, 19), (176, 120, 19), (96, 104, 21), (152, 102, 21), (124, 88, 23), (124, 120, 22),
                    (100, 134, 18), (150, 134, 18)):
        p = T([(x, y)])[0]
        coin(c, p[0], p[1], r * k)
    g = T([(160, 84)])[0]; gem(c, g[0], g[1], 1.25, rot=-14)
    g = T([(84, 96)])[0]; gem(c, g[0], g[1], 1.0, CRIMSON, CRIMSON_D, rot=16)
    c.shape(R(22, 136, 226, 238, (6, 6, 14, 14)), RED, RED_D, off=(11, 12))                # body
    c.ink_line(T([(30, 202), (218, 202)]), TH, closed=False, sharp=True, taper=(2, 2))
    for x0, x1 in ((22, 50), (198, 226)):                                                  # corner straps
        c.shape(R(x0, 150, x1, 238, 4), GOLD, GOLD_D, w=TH + 1, off=(5, 6))
        p = T([((x0 + x1) / 2, 222)])[0]; c.blot(c.disc(p[0], p[1], 4.5))
        p = T([((x0 + x1) / 2, 186)])[0]; c.blot(c.disc(p[0], p[1], 4.5))
    c.shape(R(22, 136, 226, 164, 4), GOLD, GOLD_D, w=TH + 1, off=(5, 7))                   # rim
    c.shape(R(102, 150, 146, 206, 8), GOLD, GOLD_D, w=TH + 1, off=(6, 7))                  # lock plate
    p = T([(124, 172)])[0]
    c.blot(c.disc(p[0], p[1], 9.5)); c.blot(T([(120, 172), (128, 172), (131, 193), (117, 193)]))
    # loose coins and sparkles
    for x, y, r, sq, rot in ((246, 150, 25, 0.62, 24), (176, 246, 21, 0.9, 0), (668, 138, 25, 0.7, -30), (724, 252, 21, 0.5, 14),
                             (320, 70, 19, 0.9, 0), (590, 60, 20, 0.55, -18), (116, 170, 15, 0.8, 30), (792, 176, 16, 0.85, 0)):
        coin(c, x, y, r, sq, rot)
    for i, (x, y) in enumerate(((246, 372), (262, 356), (652, 374), (634, 358), (672, 356))):
        coin(c, x, y, 27, 0.42)
    gem(c, 206, 372, 1.0, rot=10)
    for x, y, r in ((214, 92, 30), (706, 76, 34), (606, 268, 22), (300, 276, 20), (830, 250, 20), (76, 242, 18), (450, 40, 20)):
        c.star4(x, y, r, IVORY, w=4, rot=8)
    return c.render()


# ---------------------------------------------------------------- loss
def wave_pts(x0, x1, ybase, amp, L, phase, bulge, n=260, cusp=0.75):
    """a lens of water: scalloped top that runs out to points at both ends, bowed underside"""
    xs = np.linspace(x0, x1, n)
    u = (xs - x0) / (x1 - x0)
    env = np.sin(np.pi * u) ** 0.45
    top = ybase - (amp * np.abs(np.sin(np.pi * (xs - phase) / L)) ** cusp + 6) * env
    bot = ybase + bulge * np.sin(np.pi * u[::-1]) ** 0.6
    return np.vstack([np.stack([xs, top], 1), np.stack([xs[::-1], bot], 1)[1:-1]]), np.stack([xs, top], 1)


def loss():
    c = Cel(W, H, seed=42, line=LW)
    sun = c.M(c.disc(452, 262, 168)) * (c.YY / c.s < 336)                                   # the low red sun
    c.mshape(sun, CRIMSON, CRIMSON_D, off=(14, 12))
    back, _ = wave_pts(96, 804, 300, 26, 118, 30, 70)
    c.shape(back, CYAN_D, w=LW)
    S = lambda pts: Cartoon.place(pts, 430, 258, 1.12, -23)
    # main mast, yard, torn sail, pennant
    c.shape(S([(-17, -4), (-3, -4), (-3, -186), (-17, -186)]), WOOD, WOOD_D, w=TH + 1, sharp=True, off=(5, 0))
    pen = S([(-14, -188), (-76, -204), (-58, -186), (-82, -170), (-14, -168)])
    c.shape(pen, CRIMSON, CRIMSON_D, w=TH + 1, sharp=True, off=(4, 6))
    sail = [(-78, -150), (58, -150), (66, -52), (44, -70), (28, -40), (6, -66), (-16, -36), (-40, -62), (-60, -44), (-84, -62)]
    sm = c.M(S(sail)) * (1 - c.M(S(c.disc(18, -104, 12, 17)))) * (1 - c.M(S([(-84, -100), (-50, -108), (-84, -84)])))
    c.mshape(sm, IVORY, IVORY_D, w=TH + 1, off=(8, 8), smooth=2)
    c.shape(S(Cartoon.rrect_pts(-88, -158, 68, -146, 5, step=3)), WOOD, WOOD_D, w=TH, off=(0, 5))
    # snapped fore mast
    c.shape(S([(80, -4), (96, -4), (96, -70), (90, -58), (86, -80), (80, -62)]), WOOD, WOOD_D, w=TH + 1, sharp=True, off=(5, 0))
    # hull
    hull = [(-158, -52), (-88, -52), (-88, -8), (122, -8), (178, -30), (140, 42), (104, 60), (-112, 60), (-146, 40)]
    c.shape(S(hull), HULL_HI, HULL, sharp=True, off=(4, 12))
    c.paint_line(S([(-142, 10), (120, 10), (156, -6)]), 7, GOLD, jitter=0.3)
    c.paint_line(S([(-150, -36), (-94, -36)]), 6, GOLD, jitter=0.3)
    for x in (-62, -8, 46):
        c.shape(S(c.disc(x, 34, 8.5)), GOLD, w=TH)
        c.blot(S(c.disc(x, 34, 4)))
    c.ink_line(S(hull), LW, sharp=True)
    # wreckage: the mast top, a barrel
    Mt = lambda pts: Cartoon.place(pts, 668, 300, 1.0, 14)
    c.shape(Mt([(-58, -7), (50, -7), (62, 0), (48, 3), (56, 8), (-58, 7)]), WOOD, WOOD_D, w=TH + 1, sharp=True, off=(0, 5))
    Br = lambda pts: Cartoon.place(pts, 214, 306, 1.0, -16)
    c.shape(Br(Cartoon.rrect_pts(-24, -30, 24, 30, 12, step=3)), RED, RED_D, w=TH + 1, off=(6, 6))
    for y in (-12, 12):
        c.paint_line(Br([(-23, y), (23, y)]), 6, GOLD, jitter=0.2)
    # splash where the bow goes under
    c.shape(puff_pts(596, 296, 46, 8, 0.72, seed=4), IVORY, IVORY_D, w=TH + 1, off=(6, 7))
    for x, y, r in ((640, 236, 8), (662, 262, 6), (598, 226, 6), (556, 244, 5)):
        c.shape(c.disc(x, y, r), IVORY, w=3.5)
    # the sea in front
    front, top = wave_pts(40, 860, 330, 30, 132, 96, 70)
    c.shape(front, HULL_HI, HULL, w=LW, off=(0, 40))
    seg = len(top) // 12
    for i in (1, 3, 4, 6, 8, 9, 10):
        P = top[i * seg + 3:(i + 1) * seg - 3] + (0, 13)
        c.paint_line(P, 5, IVORY if i % 2 else CYAN, sharp=False, taper=(10, 14), jitter=0.3)
    for x, y, w_ in ((250, 366, 70), (470, 376, 90), (640, 362, 60), (360, 388, 50), (566, 390, 44)):
        c.paint_line([(x - w_ / 2, y), (x, y - 3), (x + w_ / 2, y)], 4.5, CYAN, sharp=False, taper=(10, 14), jitter=0.3)
    return c.render()


# ---------------------------------------------------------------- tie
def tie():
    c = Cel(W, H, seed=43, line=LW)
    hz = 240
    # sun and its short rays
    for a in np.linspace(180, 360, 9)[1:-1]:
        t = np.deg2rad(a)
        d = np.array([np.cos(t), np.sin(t)]); n = np.array([-d[1], d[0]])
        p0, p1 = np.array([450, hz]) + d * 160, np.array([450, hz]) + d * 210
        c.shape([p0 + n * 8, p1 + n * 3, p1 - n * 3, p0 - n * 8], GOLD, w=TH, sharp=True)
    c.shape(c.disc(450, hz, 136), GOLD, GOLD_D, off=(12, 10))
    # clouds: long, flat, still
    for x0, y0, x1, y1 in ((52, 104, 226, 134), (86, 130, 238, 156), (640, 84, 828, 114), (700, 112, 852, 136)):
        c.shape(Cartoon.rrect_pts(x0, y0, x1, y1, (y1 - y0) / 2, step=3), IVORY, IVORY_D, w=TH + 1, off=(0, 6))
    # becalmed boat on the horizon
    bx = 716
    c.shape([(bx - 3, hz - 78), (bx + 3, hz - 78), (bx + 3, hz - 10), (bx - 3, hz - 10)], WOOD, w=TH, sharp=True)
    c.shape([(bx + 8, hz - 72), (bx + 46, hz - 22), (bx + 8, hz - 22)], IVORY, IVORY_D, w=TH, sharp=True, off=(4, 5))
    c.shape([(bx - 8, hz - 64), (bx - 36, hz - 22), (bx - 8, hz - 22)], IVORY, IVORY_D, w=TH, sharp=True, off=(4, 5))
    c.shape([(bx - 48, hz - 16), (bx + 56, hz - 16), (bx + 40, hz + 12), (bx - 36, hz + 12)], RED, RED_D, w=TH + 1, sharp=True, off=(4, 6))
    # the sea: a flat-topped lens
    xs = np.linspace(58, 842, 160)
    u = (xs - 58) / 784
    lens = np.vstack([[(58, hz), (842, hz)], np.stack([xs[::-1], hz + 150 * np.sin(np.pi * u[::-1]) ** 0.55], 1)[1:-1]])
    c.shape(lens, HULL_HI, HULL, w=LW, off=(0, 52))
    for y, w_ in ((hz + 22, 200), (hz + 47, 148), (hz + 72, 96), (hz + 97, 50)):          # the sun's reflection, in bars
        c.shape(Cartoon.rrect_pts(450 - w_ / 2, y - 7, 450 + w_ / 2, y + 7, 7, step=3), GOLD, w=TH)
    for x, y, w_, col in ((190, hz + 26, 90, IVORY), (300, hz + 58, 70, CYAN), (640, hz + 30, 84, CYAN), (598, hz + 66, 60, IVORY),
                          (250, hz + 92, 54, CYAN), (706, hz + 58, 64, IVORY), (130, hz + 52, 50, CYAN), (770, hz + 30, 44, IVORY)):
        c.paint_line([(x - w_ / 2, y), (x + w_ / 2, y)], 4.5, col, taper=(10, 14), jitter=0.2)
    # the flat line, with its two end points
    c.ink_line([(26, hz), (874, hz)], LW + 1, closed=False, sharp=True, taper=(1, 1), jitter=0.25)
    for x in (26, 874):
        c.shape(c.disc(x, hz, 12), GOLD, GOLD_D, w=TH + 1, off=(3, 4))
    # two gulls
    for x, y, k in ((300, 62, 1.0), (606, 44, 0.8)):
        c.ink_line([(x - 22 * k, y - 4 * k), (x - 10 * k, y - 12 * k), (x, y)], TH, closed=False, taper=(4, 4))
        c.ink_line([(x, y), (x + 10 * k, y - 12 * k), (x + 22 * k, y - 4 * k)], TH, closed=False, taper=(4, 4))
    return c.render()


# ---------------------------------------------------------------- scroll caps
SX0, SX1 = 62, 838          # the sheet (card body) runs between these x; its ink side lines (LW wide) are centred on them
RX0, RX1 = 36, 864          # the roll overhangs the sheet


def _roll(c, y0, y1):
    """the rolled-up end: a rod with gold knobs, the parchment wound round it"""
    ym = (y0 + y1) / 2
    for sg, x in ((-1, RX0), (1, RX1)):
        c.shape(Cartoon.rrect_pts(min(x - sg * 6, x + sg * 14), ym - 10, max(x - sg * 6, x + sg * 14), ym + 10, 3, step=3), GOLD_D, w=TH + 1)
        c.shape(c.disc(x + sg * 16, ym, 13, 17), GOLD, GOLD_D, w=TH + 1.5, off=(4, 5))
        c.gl([(x + sg * 16 - 6, ym - 4), (x + sg * 16 - 2, ym - 10)], 3, taper=(2, 2))
    roll = Cartoon.rrect_pts(RX0, y0, RX1, y1, 14, step=3)
    c.flat(roll, PARCH)
    rm = c.M(roll)
    yy = c.YY / c.s
    lip = y0 + (y1 - y0) * 0.64
    c.flat(rm * (yy > lip), PARCH_EDGE, pts=False)                               # the underside in shade
    c.flat(rm * (yy > y0 + 9) * (yy < y0 + 16), IVORY, pts=False)                # light along the top
    c.ink_line([(RX0 + 30, lip), (RX1 - 30, lip)], 3, closed=False, sharp=True, taper=(30, 40), jitter=0.4)   # the paper's lip
    c.ink_line(roll, LW)
    for sg, x in ((-1, RX0 + 22), (1, RX1 - 22)):                                # windings seen at the ends
        c.ink_line([(x, y0 + 3), (x - sg * 6, ym), (x, y1 - 3)], TH, closed=False, taper=(2, 2))
        c.ink_line([(x + sg * 11, y0 + 10), (x + sg * 6, ym - 4), (x + sg * 9, lip - 2)], 3, closed=False, taper=(5, 7))


def scroll_top():
    c = Cel(900, 120, seed=44, line=LW)
    c.flat([(SX0, 56), (SX1, 56), (SX1, 140), (SX0, 140)], PARCH)
    c.flat([(SX0, 56), (SX1, 56), (SX1, 100), (SX0, 100)], PARCH_EDGE)          # hard shadow of the roll on the sheet
    for x in (SX0, SX1):
        c.ink_line([(x, 60), (x, 150)], LW, closed=False, sharp=True, taper=(1, 1), jitter=0)
    _roll(c, 10, 88)
    return c.render(drop=None)


def scroll_bottom():
    c = Cel(900, 120, seed=45, line=LW)
    c.flat([(SX0, -20), (SX1, -20), (SX1, 70), (SX0, 70)], PARCH)
    for x in (SX0, SX1):
        c.ink_line([(x, -30), (x, 66)], LW, closed=False, sharp=True, taper=(1, 1), jitter=0)
    _roll(c, 28, 106)
    return c.render(drop=(0, 6))


ALL = {'modal-win': win, 'modal-loss': loss, 'modal-tie': tie, 'modal-scroll-top': scroll_top, 'modal-scroll-bottom': scroll_bottom}

if __name__ == '__main__':
    prev = os.environ.get('RR_PREVIEW_DIR')
    for nm in sys.argv[1:] or list(ALL):
        img = ALL[nm]()
        if nm in ('modal-win', 'modal-loss', 'modal-tie'): img = centred(img)
        save(img, nm + '.png')
        if prev:
            from PIL import Image
            sh = Image.new('RGB', (img.size[0] + 10, img.size[1] * 2 + 15), '#333333')
            sh.paste(over(img, PARCH), (5, 5)); sh.paste(over(img, SEA), (5, img.size[1] + 10))
            sh.save(os.path.join(prev, nm + '.png'))
