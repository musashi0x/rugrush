"""gen_sprites_login -- the living backdrop of the sign-in screen, drawn frame by frame.

    login-logo     the logo riding a slow swell: it bobs, the hat follows a beat late, light crosses the coin
    login-rays     a sunburst turning behind the logo (two ray-steps per loop, so the loop has no seam)
    login-twinkle  one star winking in and out

    python3 gen_sprites_login.py                 # all three
    python3 gen_sprites_login.py login-logo      # just this one
    RR_PREVIEW_DIR=/some/scratch python3 gen_sprites_login.py   # + gif / strip previews

The logo is the same drawing as the last frame of the opening (gen_sprites_intro.logo). The sea along
the bottom of the screen is the existing sea-strip sheet, laid in two rows by the app.
"""
import sys

import numpy as np

from rr_common import IVORY
from gen_sprites_fx import Fr, TAU, pack, twinkle
from gen_sprites_intro import CX, CY, R, ap, aff, logo

REG = {}
RAY, RAY_HI = '#10244A', '#152D59'       # two steps up from the navy of the screen: felt more than seen


def sprite(name):
    def deco(fn):
        REG[name] = fn
        return fn
    return deco


# ====================================================================================== login-logo
LOGO_N = 16


def logo_frame(f):
    c = Fr(400, 400, seed=6100 + f)
    t = f / LOGO_N
    swell = np.sin(TAU * t)                                               # +1 at the bottom of the bob
    low = max(swell, 0.0)
    glint = (f - 3) / 5.0 if 3 <= f <= 8 else None
    logo(c, cy=CY - 6 + 8 * swell,
         rot=np.deg2rad(2.4 * np.sin(TAU * t + 1.3)),
         sx=1 + 0.022 * low, sy=1 - 0.028 * low,                          # it settles into the water a little
         hat_dy=-5 * np.sin(TAU * t - 1.0),                               # the hat arrives late and overshoots
         glint=glint)
    if 10 <= f <= 15:
        twinkle(c, CX + 156, CY - 190, 34, f - 10, 0)
    if f >= 13 or f <= 2:
        twinkle(c, CX - 160, CY + 60, 24, (f - 13) % LOGO_N, 0)
    return c.out()


@sprite('login-logo')
def login_logo():
    pack('login-logo', [logo_frame(f) for f in range(LOGO_N)], fps=12, loop=True, colours=128)


# ====================================================================================== login-rays
RAYS_N, SPOKES = 16, 16


def rays_frame(f):
    c = Fr(512, 512, seed=6200)                                           # one seed: the rays turn, they do not boil
    o = 384.0
    step = TAU / SPOKES
    turn = 2 * step * f / RAYS_N                                          # long and short alternate: the picture repeats every two steps
    for i in range(SPOKES):
        a = turn + i * step
        long_ = i % 2 == 0
        r1 = 372.0 if long_ else 318.0
        half = step * (0.27 if long_ else 0.21)
        pts = [(46 * np.cos(a - half * 0.5), 46 * np.sin(a - half * 0.5)),
               (r1 * 0.90 * np.cos(a - half), r1 * 0.90 * np.sin(a - half)),
               (r1 * np.cos(a), r1 * np.sin(a)),
               (r1 * 0.90 * np.cos(a + half), r1 * 0.90 * np.sin(a + half)),
               (46 * np.cos(a + half * 0.5), 46 * np.sin(a + half * 0.5))]
        c.flat(ap(aff(o, o), pts), RAY_HI if long_ else RAY)
    return c.out(drop=None)                                               # light has no ink and casts no shadow


@sprite('login-rays')
def login_rays():
    pack('login-rays', [rays_frame(f) for f in range(RAYS_N)], fps=8, loop=True, colours=16)


# =================================================================================== login-twinkle
@sprite('login-twinkle')
def login_twinkle():
    frames = []
    for f in range(9):
        c = Fr(96, 96, seed=6300 + f)
        if f < 6:
            twinkle(c, 72, 72, 46, f, 0)
        frames.append(c.out())
    pack('login-twinkle', frames, fps=8, loop=True, colours=16)


if __name__ == '__main__':
    for nm in (sys.argv[1:] or list(REG)):
        REG[nm]()
