"""gen_icons -- the 11 RugRush icons, 256 x 256, transparent.

    python3 gen_icons.py            # all
    python3 gen_icons.py arcade     # one (also writes a 28 px check sheet next to PREV if set)

Same outline weight (LINE), same light (upper left), same hard drop shadow (DROP) for every icon.
"""
import os
import sys

import numpy as np

from rr_common import (Cel, Cartoon, centred, save, preview, LINE, THIN, SEA, HULL, HULL_HI, PARCH, PARCH_EDGE, INK, RED, GOLD, EMERALD,
                       CRIMSON, CYAN, IVORY, GOLD_D, RED_D, EMERALD_D, CRIMSON_D, CYAN_D, IVORY_D)

PREV = os.environ.get('RR_PREVIEW_DIR')


def arcade():
    """ship compass: gold ring, ivory face, red / navy needle star"""
    c = Cel(256, 256, seed=11)
    cx, cy = 124, 123
    c.shape(c.disc(cx, cy, 106), GOLD, GOLD_D)
    c.shape(c.disc(cx, cy, 76), IVORY, IVORY_D, w=THIN + 1, off=(-8, -9))
    ew = [(cx - 62, cy), (cx, cy - 25), (cx + 62, cy), (cx, cy + 25)]
    c.shape(ew, CYAN, w=THIN - 1, sharp=True)
    ns = [(cx, cy - 70), (cx + 21, cy), (cx, cy + 70), (cx - 21, cy)]
    c.flat(ns, IVORY)
    c.flat([(cx, cy - 70), (cx + 21, cy), (cx - 21, cy)], RED)
    c.flat([(cx, cy - 70), (cx + 21, cy), (cx, cy)], RED_D)
    c.flat([(cx, cy + 70), (cx + 21, cy), (cx, cy)], IVORY_D)
    c.ink_line(ns, THIN, sharp=True)
    c.shape(c.disc(cx, cy, 9), GOLD, w=6)
    return c.render()


def blitz():
    """lightning bolt"""
    c = Cel(256, 256, seed=12)
    P = _fit([(108, 12), (186, 12), (148, 98), (206, 98), (82, 242), (108, 142), (46, 142)], 0.93)
    c.shape(P, GOLD, GOLD_D, sharp=True, off=(11, 6))
    c.gl(_fit([(112, 32), (84, 92), (68, 126)], 0.93), 8)
    return c.render()


def _bone(c, x0, y0, x1, y1, w=24, r=17):
    d = np.array([x1 - x0, y1 - y0], np.float32); d /= np.hypot(*d)
    n = np.array([-d[1], d[0]])
    m = c.M([(x0, y0) + n * w / 2, (x1, y1) + n * w / 2, (x1, y1) - n * w / 2, (x0, y0) - n * w / 2])
    for (x, y), sgn in (((x0, y0), -1), ((x1, y1), 1)):
        for k in (-1, 1):
            q = np.array([x, y]) + n * k * r * 0.72 + d * sgn * r * 0.25
            m = np.maximum(m, c.M(c.disc(q[0], q[1], r)))
    return m


def bounties():
    """skull and crossbones"""
    c = Cel(256, 256, seed=13)
    cx = 124
    for sg in (1, -1):
        m = _bone(c, cx - 80 * sg, 204, cx + 80 * sg, 116)
        c.mshape(m, IVORY, IVORY_D)
    skull = np.maximum(c.M(c.disc(cx, 98, 80, 76)), c.M(c.rr(cx - 45, 120, cx + 45, 208, 20)))
    c.mshape(skull, IVORY, IVORY_D, off=(11, 11))
    for sg in (-1, 1):
        c.blot(c.disc(cx + 31 * sg, 108, 21, 23, rot=10 * sg))
    c.blot([(cx, 136), (cx + 11, 156), (cx, 151), (cx - 11, 156)])
    for dx in (-15, 15):
        c.ink_line([(cx + dx, 180), (cx + dx, 204)], THIN, closed=False, taper=(2, 2), sharp=True)
    return c.render()


def crew():
    """straw hat with a red band (generic wide-brim hat, tilted a little)"""
    c = Cel(256, 256, seed=14)
    cx = 124
    R = lambda pts: Cartoon.place(np.asarray(pts, np.float32) - (cx, 140), cx, 140, 1, 7)
    c.shape(R(c.disc(cx, 166, 108, 52)), GOLD, GOLD_D, off=(6, 12))
    t = np.linspace(0, 1, 40)
    base = lambda lift: [(cx - 72 + 144 * u, 152 - lift + 24 * np.sin(np.pi * u)) for u in t]         # crown base, sags to the front
    dome = [(cx + 72 - 144 * u, 152 - 92 * np.sin(np.pi * u) ** 0.5) for u in t[1:-1]]
    crown = R(base(0) + dome)
    cm = c.M(crown)
    c.flat(crown, GOLD, GOLD_D, off=(13, 4))
    band = cm * c.M(R(base(30) + base(0)[::-1]))
    c.flat(band, RED, RED_D, off=(13, 0), pts=False)
    c.ink_line(R(base(30)), THIN, closed=False, taper=(2, 2))
    c.ink_line(crown, LINE)
    for x, y, a in ((40, 170, 1), (206, 170, -1), (124, 204, 0)):
        c.ink_line(R([(x - 12, y - 4 * a), (x, y), (x + 12, y + 4 * a)]), 5, closed=False, taper=(4, 6))
    return c.render()


def flame():
    """streak flame"""
    c = Cel(256, 256, seed=15)
    outer = _fit([(138, 8), (150, 58), (190, 106), (208, 160), (188, 214), (130, 244), (72, 228), (40, 178), (46, 128),
                  (74, 96), (84, 128), (104, 104), (110, 56)], 0.93)
    c.shape(outer, RED, RED_D, off=(10, 6))
    inner = _fit([(134, 104), (160, 150), (168, 192), (146, 226), (118, 232), (88, 214), (82, 176), (100, 152), (116, 160)], 0.93)
    c.shape(inner, GOLD, w=THIN)
    core = _fit([(128, 172), (142, 196), (134, 220), (118, 224), (106, 208), (112, 188)], 0.93)
    c.flat(_sm(core), IVORY)
    return c.render()


def _fit(pts, k, about=(124, 124)):
    P = np.asarray(pts, np.float32)
    return (P - about) * k + np.asarray(about, np.float32)


def _sm(pts, per=12):
    from cartoon import _closed_spline
    return _closed_spline(np.asarray(pts, np.float32), per)


def spyglass():
    """three-draw telescope, lens toward the upper right"""
    c = Cel(256, 256, seed=16)
    o = np.array([30.0, 216.0]); d = np.array([0.735, -0.678]); d /= np.hypot(*d); n = np.array([-d[1], d[0]])

    def tube(t0, t1, h0, h1):
        return [o + d * t0 + n * h0, o + d * t1 + n * h1, o + d * t1 - n * h1, o + d * t0 - n * h0]

    c.shape(tube(0, 92, 18, 20), GOLD, GOLD_D, sharp=True, off=(5, 8))
    c.shape(tube(78, 166, 24, 26), RED, RED_D, sharp=True, off=(6, 10))
    c.shape(tube(152, 232, 33, 36), GOLD, GOLD_D, sharp=True, off=(7, 12))
    e = o + d * 232
    c.shape(c.disc(e[0], e[1], 14, 36, rot=np.degrees(np.arctan2(-d[1], d[0]))), CYAN, CYAN_D, off=(4, 6))
    c.gl([e - n * 16 - d * 2, e - n * 4 - d * 5], 6)
    return c.render()


def chest():
    """open treasure chest heaped with gold"""
    c = Cel(256, 256, seed=17)
    c.shape(c.rr(34, 22, 214, 150, (40, 40, 6, 6)), RED, RED_D)                # open lid, seen from inside
    c.shape(c.rr(52, 40, 196, 150, (26, 26, 2, 2)), HULL, w=THIN)
    for x, y, r in ((84, 118, 24), (166, 116, 24), (124, 100, 27), (104, 130, 22), (148, 132, 22)):
        c.shape(c.disc(x, y, r), GOLD, GOLD_D, w=THIN, off=(5, 6))
    c.shape(c.rr(22, 136, 226, 238, (6, 6, 14, 14)), RED, RED_D)               # body
    c.shape(c.rr(22, 136, 226, 164, 4), GOLD, GOLD_D, w=THIN, off=(4, 6))      # rim band
    c.shape(c.rr(102, 150, 146, 204, 8), GOLD, GOLD_D, w=THIN, off=(5, 6))     # lock plate
    c.blot(c.disc(124, 172, 8))
    c.blot([(120, 172), (128, 172), (131, 192), (117, 192)])
    c.star4(190, 70, 26, IVORY, w=5, rot=10)
    return c.render()


def coin():
    """gold coin with a star"""
    c = Cel(256, 256, seed=18)
    cx = 124
    c.shape(c.disc(cx, 132, 104, 100), GOLD_D)                                 # the edge
    c.shape(c.disc(cx, 116, 104, 100), GOLD, GOLD_D, off=(8, 9))
    c.ink_line(c.disc(cx, 116, 76, 73), THIN)
    k = np.arange(10)
    r = np.where(k % 2 == 0, 52, 23)
    a = -np.pi / 2 + k * np.pi / 5
    star = np.stack([cx + r * np.cos(a), 118 + r * np.sin(a)], 1)
    c.shape(star, IVORY, IVORY_D, w=THIN, sharp=True, off=(5, 6))
    c.gl(c.disc(cx, 116, 90, 87)[int(0.52 * 140):int(0.68 * 140)], 7)
    return c.render()


def _arrow(colour, shade, up=True, seed=19):
    c = Cel(256, 256, seed=seed)
    P = _fit([(124, 12), (228, 126), (168, 126), (168, 238), (80, 238), (80, 126), (20, 126)], 0.94)
    if not up: P[:, 1] = 250 - P[:, 1]
    c.shape(P, colour, shade, sharp=True, off=(10, 9))
    if up:
        c.gl([(118, 40), (72, 92), (54, 112)], 8)
    else:
        c.gl([(98, 28), (98, 84), (98, 110)], 8)
    return c.render()


def pump():
    """emerald up-arrow"""
    return _arrow(EMERALD, EMERALD_D, True, 19)


def dump():
    """crimson down-arrow"""
    return _arrow(CRIMSON, CRIMSON_D, False, 20)


def anchor():
    c = Cel(256, 256, seed=21)
    cx = 124
    YY, XX = c.YY / c.s, c.XX / c.s
    ring = c.M(c.disc(cx, 44, 34)) * (1 - c.M(c.disc(cx, 44, 17)))
    shank = c.M(c.rr(cx - 13, 70, cx + 13, 222, 4))
    rr = np.hypot(XX - cx, YY - 136)
    arms = ((rr > 66) & (rr < 92) & (YY > 152)).astype(np.float32)
    m = np.maximum(np.maximum(ring, shank), arms)
    for sg in (-1, 1):
        m = np.maximum(m, c.M([(cx + sg * 106, 178), (cx + sg * 78, 122), (cx + sg * 48, 176)]))
    c.mshape(m, CYAN, CYAN_D, off=(8, 9))
    c.shape(c.rr(cx - 58, 90, cx + 58, 116, 12), GOLD, GOLD_D, off=(5, 6))
    return c.render()


ICONS = dict(arcade=arcade, blitz=blitz, bounties=bounties, crew=crew, flame=flame, spyglass=spyglass, chest=chest,
             coin=coin, pump=pump, dump=dump, anchor=anchor)

if __name__ == '__main__':
    names = sys.argv[1:] or list(ICONS)
    for nm in names:
        img = centred(ICONS[nm]())
        save(img, f'icon-{nm}.png')
        if PREV:
            preview(img, os.path.join(PREV, f'icon-{nm}.png'))
