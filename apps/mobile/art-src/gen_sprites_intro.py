"""gen_sprites_intro -- the opening sequence of the app, drawn frame by frame.

Three sheets that play one after the other (IntroScene.tsx), then the wave wipe reveals the app:

    intro-roll    the gold coin rolls in from the left, pirouettes once and settles face-on
    intro-crown   the straw hat is thrown in, lands on the coin with a burst and becomes the logo
    intro-plunge  the logo crouches, hops and dives out of the bottom of the screen

    python3 gen_sprites_intro.py                 # all three
    python3 gen_sprites_intro.py intro-crown     # just this one
    RR_PREVIEW_DIR=/some/scratch python3 gen_sprites_intro.py   # + gif / strip previews

Cells are 400 x 400 and nothing is ever cut by a cell edge. Travel across the screen is not drawn
into the cell: a sheet carries a per-frame `track` (offsets in cell widths / heights) and the app
moves the cel by that amount on the same frame clock, the way a cel is panned under the camera.
The roll angle is derived from the same track, so the coin rolls without slipping.

Same renderer, palette and line weights as gen_sprites_fx.py (Cel renderer of the claude-drawing
skill, numpy + Pillow only). Every frame is a new drawing, inked with its own seed.
"""
import json
import os
import sys

import numpy as np

from rr_common import GOLD, GOLD_D, INK, IVORY, IVORY_D, RED, RED_D
from gen_modals import puff_pts
from gen_sprites_fx import Fr, LW, TH, TAU, pack, rays, twinkle
from sprite_common import SPRITES

W = H = 400
CX, CY, R = 300.0, 345.0, 138.0          # coin centre and radius, design units (output px * 1.5)
HAT = (-14.0, -128.0)                    # hat (brim centre) relative to the coin centre, at rest
HAT_ROT = np.deg2rad(-14)                # left side of the brim dips, as on the app icon
GOLD_L = '#FFE28A'                       # the raised emblem
STRAW, STRAW_D = '#F2C14E', '#C8922B'
FPS = 24
REG = {}


def sprite(name):
    def deco(fn):
        REG[name] = fn
        return fn
    return deco


# ------------------------------------------------------------------------------------------ geometry
def aff(tx=0.0, ty=0.0, rot=0.0, sx=1.0, sy=1.0):
    """rotate (clockwise on screen, radians), then squash along the screen axes, then move"""
    c, s = np.cos(rot), np.sin(rot)
    return np.array([[sx * c, -sx * s, tx], [sy * s, sy * c, ty], [0, 0, 1]], np.float32)


def ap(M, pts):
    P = np.asarray(pts, np.float32).reshape(-1, 2)
    return P @ M[:2, :2].T + M[:2, 2]


def arc(cx, cy, rx, ry, a0, a1, n=48):
    """points on an ellipse from angle a0 to a1 (degrees, 90 = down)"""
    t = np.deg2rad(np.linspace(a0, a1, n))
    return np.stack([cx + rx * np.cos(t), cy + ry * np.sin(t)], 1)


def capsule(x0, y0, x1, y1, r, n=10):
    """a thick line with round ends, as a polygon"""
    a = np.degrees(np.arctan2(y1 - y0, x1 - x0))
    return np.vstack([arc(x1, y1, r, r, a - 90, a + 90, n), arc(x0, y0, r, r, a + 90, a + 270, n)])


def ipops(c, cx, cy, r0, r1, angles, w=5.0):
    """emphasis ticks in ivory (ink ticks vanish on the navy the intro plays over)"""
    for a in angles:
        t = np.deg2rad(a)
        c.paint_line([(cx + r0 * np.cos(t), cy + r0 * np.sin(t)), (cx + r1 * np.cos(t), cy + r1 * np.sin(t))], w, IVORY, taper=(2, 6))


# ------------------------------------------------------------------------------------------ the coin
def coin(c, cx, cy, roll=0.0, turn=1.0, sy=1.0, cast=None, w=LW):
    """the gold coin. roll = rotation of its face (rolling); turn = cos of its turn about the vertical axis
    (1 front, 0 edge-on, < 0 back); cast = (x, y, rx, ry, rot) ellipse of shadow the hat throws on it"""
    sx = max(abs(turn), 0.06)
    back = turn < 0
    edge = (1 - sx) * 0.17 * R
    xe = cx + (edge if not back else -edge)
    xf = cx - (edge * 0.35 if not back else -edge * 0.35)
    Mf = aff(xf, cy, 0, sx, sy)
    disc = ap(Mf, arc(0, 0, R, R, 0, 360, 200)[:-1])
    if edge > 3:                                                          # the rim, seen as the coin turns: one solid slab
        m = np.maximum(c.M(ap(aff(xe, cy, 0, sx, sy), arc(0, 0, R, R, 0, 360, 200)[:-1])), c.M(disc))
        m = np.maximum(m, c.M([(min(xe, xf), cy - R * sy), (max(xe, xf), cy - R * sy), (max(xe, xf), cy + R * sy), (min(xe, xf), cy + R * sy)]))
        c.mshape(m, GOLD_D, w=w, smooth=2)
    c.shape(disc, GOLD, GOLD_D, w=w, off=(R * 0.09 * sx, R * 0.11))
    if cast is not None:                                                  # the hat's shadow, only where it falls on the coin
        m = c.M(disc) * c.M(ap(aff(cast[0], cast[1], cast[4]), arc(0, 0, cast[2], cast[3], 0, 360, 90)[:-1]))
        if m.max() > 0.5:
            c.flat(m, GOLD_D, pts=False)
            c.ink_line(disc, w)                                           # the fill lifted the outline it crossed
    if sx < 0.16:
        return
    M = Mf @ aff(0, 0, roll)                                              # the face turns with the roll
    c.ink_line(ap(M, arc(0, 0, R * 0.80, R * 0.80, 0, 360, 160)[:-1]), 3.0, jitter=0.4)
    if sx < 0.30:
        return
    if back:                                                              # reverse: a plain compass star
        P = []
        for i in range(8):
            rr = R * (0.46 if i % 2 == 0 else 0.17)
            P.append((rr * np.cos(TAU * i / 8 - TAU / 4), rr * np.sin(TAU * i / 8 - TAU / 4)))
        c.shape(ap(M, P), GOLD_L, GOLD, w=TH, sharp=True, off=(4, 5))
    else:
        emblem(c, M)
    # light stays where it is while the coin turns under it
    c.gl(ap(Mf, arc(0, 0, R * 0.90, R * 0.90, 196, 252, 16)), 7.0)


def emblem(c, M):
    """skull and crossbones raised on the coin, in coin-local units"""
    o = 0.07 * R                                                          # sits a little low, clear of the hat brim
    m = None
    for sg in (-1, 1):
        dx, dy = 0.50 * R, 0.37 * R * sg
        parts = [capsule(-dx, o - dy, dx, o + dy, 0.058 * R)]
        for ex, ey in ((-dx, o - dy), (dx, o + dy)):                      # two knuckles at each end
            nx, ny = -dy / np.hypot(dx, dy), dx / np.hypot(dx, dy)
            for k in (-1, 1):
                parts.append(arc(ex + k * nx * 0.065 * R, ey + k * ny * 0.065 * R, 0.078 * R, 0.078 * R, 0, 360, 24)[:-1])
        for p in parts:
            mm = c.M(ap(M, p))
            m = mm if m is None else np.maximum(m, mm)
    c.mshape(m, GOLD_L, GOLD, w=TH, off=(4, 5), smooth=3)
    skull = np.maximum(c.M(ap(M, arc(0, o - 0.05 * R, 0.33 * R, 0.31 * R, 0, 360, 80)[:-1])),
                       c.M(ap(M, capsule(-0.10 * R, o + 0.25 * R, 0.10 * R, o + 0.25 * R, 0.115 * R))))
    c.mshape(skull, GOLD_L, GOLD, w=TH, off=(5, 6), smooth=3)
    for sg in (-1, 1):                                                    # eye sockets
        c.blot(ap(M, arc(sg * 0.135 * R, o - 0.04 * R, 0.088 * R, 0.10 * R, 0, 360, 28)[:-1]))
    c.blot(ap(M, [(0, o + 0.075 * R), (-0.04 * R, o + 0.15 * R), (0.04 * R, o + 0.15 * R)]))
    for x in (-0.075 * R, 0.0, 0.075 * R):                                # teeth
        p = ap(M, [(x, o + 0.235 * R), (x, o + 0.34 * R)])
        c.tick(tuple(p[0]), tuple(p[1]), 2.8, taper=(1, 1))


# ------------------------------------------------------------------------------------------ the hat
def hat(c, M, open_=1.0, w=LW, detail=True):
    """straw hat with a red band, in hat-local units (origin at the centre of the brim). open_ = how much of the
    brim's top we see (1 = the rest pose; smaller = seen more from the side while it spins)"""
    brx, bry = 186.0, 50.0 * open_
    crx, chh, cby = 104.0, 108.0, -4.0
    bby = 28.0 * open_
    c.shape(ap(M, arc(0, 0, brx, bry, 0, 360, 160)[:-1]), STRAW, STRAW_D, w=w, off=(8, 9))
    if detail:                                                            # straw: short strokes fanning out on the brim
        for a in (28, 52, 76, 104, 128, 152):
            p = ap(M, [(0.66 * brx * np.cos(np.deg2rad(a)), 0.60 * bry * np.sin(np.deg2rad(a))),
                       (0.90 * brx * np.cos(np.deg2rad(a)), 0.86 * bry * np.sin(np.deg2rad(a)))])
            c.tick(tuple(p[0]), tuple(p[1]), 2.8, taper=(1, 2))
    crown = np.vstack([arc(0, cby, crx, chh, 180, 360, 60), arc(0, cby, crx, bby, 0, 180, 40)[1:-1]])
    c.shape(ap(M, crown), STRAW, STRAW_D, w=w, off=(10, 9))
    top = 36.0
    tw = crx * np.sqrt(max(1 - (top / chh) ** 2, 0.0))
    band = np.vstack([arc(0, cby, crx, bby, 180, 0, 40), arc(0, cby - top, tw, bby * 0.96, 0, 180, 40)])
    c.shape(ap(M, band), RED, RED_D, w=TH, off=(6, 6))
    if detail:
        for x, y0, y1 in ((-52, -62, -86), (-14, -72, -100), (30, -68, -92)):
            p = ap(M, [(x, y0), (x * 0.9, y1)])
            c.tick(tuple(p[0]), tuple(p[1]), 2.8, taper=(1, 2))
        c.gl(ap(M, arc(0, cby, crx * 0.80, chh * 0.84, 205, 248, 12)), 6.0)


def logo(c, cx=CX, cy=CY, rot=0.0, sx=1.0, sy=1.0, hat_dy=0.0, hat_sx=1.0, hat_sy=1.0, glint=None):
    """the finished mark: the coin wearing the hat. Squash keeps the coin's foot where it was."""
    cy2 = cy + R * (1 - sy)
    L = aff(cx, cy2, rot, sx, sy)
    hx, hy = ap(L, [(HAT[0], HAT[1] + hat_dy)])[0]
    coin_at(c, cx, cy2, rot, sx, sy, cast=(hx + 6, hy + 20, 190 * sx, 58 * sy, HAT_ROT + rot), glint=glint)
    hat(c, aff(hx, hy, HAT_ROT + rot, sx * hat_sx, sy * hat_sy))


def coin_at(c, cx, cy, rot, sx, sy, cast=None, glint=None):
    """the coin of the logo: squashed and leaning as a whole (no turn about the vertical axis)"""
    disc = ap(aff(cx, cy, 0, sx, sy), arc(0, 0, R, R, 0, 360, 200)[:-1])
    c.shape(disc, GOLD, GOLD_D, w=LW, off=(R * 0.09, R * 0.11))
    if cast is not None:
        m = c.M(disc) * c.M(ap(aff(cast[0], cast[1], cast[4]), arc(0, 0, cast[2], cast[3], 0, 360, 90)[:-1]))
        if m.max() > 0.5:
            c.flat(m, GOLD_D, pts=False)
            c.ink_line(disc, LW)
    M = aff(cx, cy, rot, sx, sy)
    c.ink_line(ap(M, arc(0, 0, R * 0.80, R * 0.80, 0, 360, 160)[:-1]), 3.0, jitter=0.4)
    emblem(c, M)
    if glint is not None:                                                 # a bar of light crossing the face
        for dx, ww in ((0, 9.0), (26, 4.5)):
            x = (glint * 2 - 1) * R * 0.95 + dx
            half = np.sqrt(max((0.74 * R) ** 2 - x * x, 0.0))
            if half < 12: continue
            y0, y1 = -half * 0.2, half * 0.92                             # only below the brim
            c.gl(ap(M, [(x + 14, y0), (x + 4, (y0 + y1) / 2), (x - 6, y1)]), ww, taper=(6, 8))
    c.gl(ap(aff(cx, cy, 0, sx, sy), arc(0, 0, R * 0.90, R * 0.90, 196, 222, 10)), 7.0)


# ====================================================================================== intro-roll
ROLL_N = 24
#          x offset of the cel, in cell widths: decelerates in, overshoots a hair and rocks back
ROLL_X = [-1.32, -1.13, -0.95, -0.78, -0.62, -0.48, -0.36, -0.255, -0.17, -0.10, -0.05, -0.012, 0.016, 0.022, 0.010, 0.0]
#          turn about the vertical axis after it stops (degrees): one pirouette, slowing down
SPIN = {15: 34, 16: 82, 17: 128, 18: 170, 19: 212, 20: 262, 21: 306, 22: 340, 23: 360}
PX_PER_RAD = R / 1.5                                                      # output px the rim moves per radian


def roll_x(f):
    return ROLL_X[f] if f < len(ROLL_X) else 0.0


def roll_frame(f):
    c = Fr(W, H, seed=5100 + f)
    x = roll_x(f)
    roll = x * W / PX_PER_RAD                                             # no slipping: angle = distance / radius
    speed = (roll_x(f) - roll_x(f - 1)) if f > 0 else 0.19                # cell widths per frame
    turn = np.cos(np.deg2rad(SPIN.get(f, 0)))
    hop = {13: 6, 14: 12, 15: 4}.get(f, 0)                                # it lifts a little as it flips up to spin
    if 0.05 < speed and f < 12:                                           # speed lines trailing behind (it travels right)
        for dy, L in ((-74, 150), (-8, 210), (62, 130)):
            L2 = L * min(speed / 0.17, 1.15)
            x0 = CX - R - 22
            c.paint_line([(x0 - L2, CY + dy + 3), (x0 - L2 * 0.4, CY + dy), (x0, CY + dy - 2)], 7.0, IVORY, taper=(14, 3))
    if 2 <= f <= 11 and speed > 0.03:                                     # dust kicked up where the rim meets the floor
        k = min(speed / 0.17, 1.0)
        for i, (dx, r) in enumerate(((-150, 26), (-205, 17), (-246, 10))):
            if i == 2 and f % 2: continue
            c.shape(puff_pts(CX + dx * (0.7 + 0.3 * k), CY + R - 10 - 6 * i, r * (0.6 + 0.4 * k), 6, 0.78, rot=37 * f + 60 * i, seed=f + 9 * i),
                    IVORY, IVORY_D, w=TH, off=(4, 5))
    if f in (12, 13):                                                     # it brakes: skid ticks ahead of it
        ipops(c, CX + R + 10, CY + R - 8, 8, 40 - 12 * (f - 12), (-30, -4))
    if 16 <= f <= 21:                                                     # whirl marks while it pirouettes, behind the coin
        a = 47 * f
        for sg, yy in ((0, -R * 0.42), (180, R * 0.46)):
            c.paint_line(arc(CX, CY + yy, R + 34, 30, a + sg, a + sg + 64, 14), 5.5, IVORY, taper=(8, 12))
    coin(c, CX, CY - hop, roll=roll, turn=turn)
    if f in (21, 22):                                                     # it stops dead: a ting of light, gone by the last frame
        twinkle(c, CX + R * 0.70, CY - R * 0.80, 32, f - 21, 1)
    return c.out()


@sprite('intro-roll')
def intro_roll():
    frames = [roll_frame(f) for f in range(ROLL_N)]
    pack('intro-roll', frames, fps=FPS, loop=False, colours=96)
    add_track('intro-roll', x=[roll_x(f) for f in range(ROLL_N)])


# ===================================================================================== intro-crown
CROWN_N = 24
REST_HAT = (CX + HAT[0], CY + HAT[1])


def rest(c, glint=None):
    logo(c, glint=glint)


def crown_frame(f):
    c = Fr(W, H, seed=5200 + f)
    if f <= 6:                                                            # the hat is thrown in from the upper right
        t = f / 7.0
        e = t * t * (3 - 2 * t)
        hx = 498 + (REST_HAT[0] - 498) * e
        hy = 150 + (REST_HAT[1] - 150) * (t ** 2.2) - 92 * np.sin(np.pi * t) * (1 - 0.35 * t)
        k = 0.30 + 0.62 * e
        rot = np.deg2rad(64 - 70 * e + 10 * np.sin(TAU * t * 1.5))
        open_ = (0.38, 0.92, 0.55, 1.05, 0.70, 1.0, 0.92)[f]              # it wobbles like a thrown plate
        if f >= 3:                                                        # its shadow grows on the coin before it lands
            g = (f - 2) / 5.0
            coin(c, CX, CY, cast=(REST_HAT[0] + 8, REST_HAT[1] + 34 - 30 * g, 170 * g, 52 * g, HAT_ROT))
        else:
            coin(c, CX, CY)
        if f >= 1:                                                        # the path it came along
            px, py = hx + 92 * k + 24, hy - 40 * k - 10
            c.paint_line([(px + 70 * (1 - t), py - 34), (px + 30, py - 12), (px, py)], 5.0, IVORY, taper=(10, 3))
        hat(c, aff(hx, hy, rot, k, k), open_=open_, w=max(LW * k, 3.6), detail=k > 0.6)
        return c.out()

    ph = (f % 6) / 6
    if f == 7:                                                            # contact: a flash behind, everything squashes
        c.shape(rays(CX, CY - 60, 250, 210, 11, 0.52, 10, 21, 0.3, 0.2), IVORY, sharp=True, w=TH + 1)
        logo(c, sx=1.09, sy=0.88, hat_dy=16, hat_sx=1.10, hat_sy=0.72)
        for sg in (-1, 1):
            ipops(c, CX + sg * (R + 40), CY + R - 20, 8, 44, (90 - sg * 62, 90 - sg * 88))
        return c.out()
    if f in (8, 9, 10):                                                   # the burst overshoots, then settles
        grow = {8: 1.08, 9: 0.97, 10: 0.80}[f]
        c.shape(rays(CX, CY - 56, 288 * grow, 262 * grow, 15, 0.46, 6, 3, ph, 0.11), GOLD, GOLD_D, sharp=True, off=(8, 9))
        if f < 10:
            c.shape(rays(CX, CY - 60, 214 * grow, 196 * grow, 12, 0.38, 18, 5, ph + 0.5, 0.12, lo=0.88), IVORY, sharp=True, w=TH + 1)
    sq = {8: (0.95, 1.07, -14, 0.94, 1.16), 9: (1.03, 0.97, 4, 1.04, 0.94), 10: (0.99, 1.01, -3, 0.99, 1.03)}.get(f)
    glint = (f - 13) / 5.0 if 13 <= f <= 18 else None
    if sq:
        logo(c, sx=sq[0], sy=sq[1], hat_dy=sq[2], hat_sx=sq[3], hat_sy=sq[4])
    else:
        rest(c, glint=glint)
    if 8 <= f <= 12:                                                      # stars and small coins thrown out by the landing
        u = (f - 7) / 5.0
        for i, (a, d0, d1, r) in enumerate(((208, 150, 262, 30), (332, 160, 258, 26), (262, 190, 268, 22), (158, 140, 250, 22),
                                            (22, 150, 262, 24), (300, 120, 230, 16))):
            d = d0 + (d1 - d0) * (1 - (1 - u) ** 2)
            x, y = CX + d * np.cos(np.deg2rad(a)), CY - 60 + d * np.sin(np.deg2rad(a)) * 0.92 + 40 * u * u
            x, y = float(np.clip(x, 30, 570)), float(np.clip(y, 30, 570))
            k = 1 - 0.7 * u
            if i % 2 == 0:
                c.star4(x, y, r * k, IVORY, w=4.0 if k > 0.5 else 3.0, rot=20 * f + 30 * i)
            elif r * k > 8:
                c.shape(c.disc(x, y, r * k * 0.62, r * k * 0.62 * abs(np.cos(1.1 * f + i))) if abs(np.cos(1.1 * f + i)) > 0.2
                        else c.disc(x, y, r * k * 0.62, 3.2), GOLD, GOLD_D, w=TH, off=(3, 3))
    if 19 <= f <= 22:                                                     # one last wink of light, gone by the rest pose
        twinkle(c, CX + 150, CY - 196, 34, f - 19, 1)
        twinkle(c, CX - 150, CY + 86, 22, f - 19, 0)
    return c.out()


@sprite('intro-crown')
def intro_crown():
    frames = [crown_frame(f) for f in range(CROWN_N)]
    pack('intro-crown', frames, fps=FPS, loop=False, colours=128)


# ==================================================================================== intro-plunge
PLUNGE_N = 14
#            sx    sy   rot  cel y (cell heights)
PLUNGE = [(1.00, 1.00, 0, 0.0), (1.05, 0.93, 0, 0.0), (1.10, 0.85, 0, 0.0), (1.13, 0.80, 0, 0.0),      # crouch
          (0.90, 1.16, -4, -0.07), (0.95, 1.07, 2, -0.17), (1.00, 1.00, 9, -0.21),                       # hop
          (0.97, 1.05, 17, -0.15), (0.94, 1.10, 24, 0.06), (0.91, 1.15, 29, 0.46), (0.89, 1.18, 32, 1.05),
          (0.88, 1.20, 34, 1.82), (0.88, 1.20, 35, 2.75), None]                                         # dive, then gone


def plunge_frame(f):
    c = Fr(W, H, seed=5300 + f)
    p = PLUNGE[f]
    if p is None:
        return c.out()
    sx, sy, rot, _ = p
    k = 0.92 if f >= 4 else 1.0                                           # a touch smaller once it leaves the floor
    if f >= 8:                                                            # air streaming past as it falls
        n = min(f - 7, 4)
        for i, (dx, L) in enumerate(((-150, 110), (-60, 170), (60, 150), (160, 100))[:n + 0]):
            c.paint_line([(CX + dx, 26), (CX + dx + 4, 26 + L * 0.5), (CX + dx + 6, 26 + L * min(1.0, 0.5 + 0.2 * n))], 6.0, IVORY,
                         taper=(4, 14))
    if f in (1, 2, 3):                                                    # it gathers itself: the floor takes the weight
        for sg in (-1, 1):
            ipops(c, CX + sg * (R + 30 + 6 * f), CY + R - 8, 6, 22 + 5 * f, (90 - sg * 70,))
    if f == 4:                                                            # kicks off: dust where it stood
        for sg in (-1, 1):
            c.shape(puff_pts(CX + sg * 128, CY + R - 12, 22, 6, 0.75, seed=31 + sg), IVORY, IVORY_D, w=TH, off=(4, 5))
    if f == 5:
        for sg in (-1, 1):
            c.shape(puff_pts(CX + sg * 164, CY + R - 20, 13, 5, 0.8, seed=33 + sg), IVORY, w=3.5)
    cy = CY if f < 4 else CY - 20
    logo(c, cx=CX - (26 if f >= 7 else 0), cy=cy, rot=np.deg2rad(rot), sx=sx * k, sy=sy * k)
    return c.out()


@sprite('intro-plunge')
def intro_plunge():
    frames = [plunge_frame(f) for f in range(PLUNGE_N)]
    pack('intro-plunge', frames, fps=FPS, loop=False, colours=128)
    add_track('intro-plunge', y=[(p[3] if p else PLUNGE[-2][3] + 0.9) for p in PLUNGE])


# ------------------------------------------------------------------------------------------ sidecar
def add_track(name, x=None, y=None):
    """per-frame offset of the whole cel (cell widths / heights), written into the sprite's sidecar"""
    path = os.path.join(SPRITES, name + '.json')
    side = json.load(open(path))
    n = side['frames']
    side['track'] = {'x': [round(float(v), 4) for v in (x or [0.0] * n)], 'y': [round(float(v), 4) for v in (y or [0.0] * n)]}
    assert len(side['track']['x']) == n and len(side['track']['y']) == n
    with open(path, 'w') as fh:
        json.dump(side, fh, indent=2)
        fh.write('\n')


if __name__ == '__main__':
    for nm in (sys.argv[1:] or list(REG)):
        REG[nm]()
