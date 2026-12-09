"""gen_fx -- transition sprites (single stills), transparent.

fx-speedlines.png   1080 x 1080  manga focus lines, empty middle
fx-wave-wipe.png    1080 x 700   cel wave crest with foam; solid #0B1A33 below, transparent above the silhouette
fx-stamp-pump.png / fx-stamp-dump.png   640 x 300  rubber-stamp marks (these carry text)
fx-ink-splash.png   700 x 700    one ink blot
"""
import os
import sys

import numpy as np
from PIL import Image, ImageDraw

from rr_common import (Cel, Cartoon, save, over, to_image, contours, hexc, blur, noise2d, smoothstep, spline, blob_pts,
                       load_font, text_mask, SEA, HULL, HULL_HI, PARCH, INK, GOLD, EMERALD, CRIMSON, CYAN, IVORY, CYAN_D,
                       IVORY_D)
from core import latin_font


# ---------------------------------------------------------------- speed lines
def speedlines():
    N, ss = 1080, 3
    C = N * ss / 2
    rng = np.random.default_rng(71)
    layers = {INK: Image.new('L', (N * ss, N * ss), 0), IVORY: Image.new('L', (N * ss, N * ss), 0)}
    draw = {k: ImageDraw.Draw(v) for k, v in layers.items()}
    n = 230
    ang = (np.arange(n) + rng.uniform(0.1, 0.9, n)) / n * 360.0
    R = 800 * ss
    for a in ang:
        thick = rng.random() < 0.32
        half = rng.uniform(0.55, 1.25) if thick else rng.uniform(0.12, 0.42)          # half-angle at the rim, degrees
        r_in = (300 + 190 * rng.random() ** 1.7 + (0 if thick else 60 * rng.random())) * ss
        if min(abs(((a - d + 180) % 360) - 180) for d in (45, 135, 225, 315)) < half + 0.35:
            continue                                                                   # keep the four corner pixels clear
        t0, t1, tm = np.deg2rad(a - half), np.deg2rad(a + half), np.deg2rad(a)
        poly = [(C + r_in * np.cos(tm), C + r_in * np.sin(tm)), (C + R * np.cos(t0), C + R * np.sin(t0)),
                (C + R * np.cos(t1), C + R * np.sin(t1))]
        draw[IVORY if rng.random() < 0.30 else INK].polygon(poly, fill=255)
    rgb = np.zeros((N, N, 3), np.float32); al = np.zeros((N, N), np.float32)
    for col in (IVORY, INK):                                                           # ink over ivory
        m = np.asarray(layers[col].resize((N, N), Image.BOX), np.float32) / 255
        rgb = rgb * (1 - m[..., None]) + hexc(col) * m[..., None]; al = al * (1 - m) + m
    return to_image(rgb, al, 1)


# ---------------------------------------------------------------- wave wipe
PADW = 60


def _edge_runs(mask, W, H, smooth=4):
    """boundary of a mask that bleeds off the left / right / bottom of the canvas, as open lines: the mask is
    continued past those edges first, so the lines run cleanly off the sheet and never along its border"""
    big = np.pad(mask, ((0, PADW), (PADW, PADW)), mode='edge')
    out = []
    for loop in contours(big, smooth=smooth):
        loop = loop - (PADW, 0)
        keep = (loop[:, 0] > -PADW + 12) & (loop[:, 0] < W + PADW - 12) & (loop[:, 1] < H + PADW - 12)
        if keep.all():
            out.append(np.vstack([loop, loop[:1]])); continue
        k0 = int(np.flatnonzero(~keep)[0])
        L, K = np.roll(loop, -k0, 0), np.roll(keep, -k0)
        cur = []
        for p, k in zip(L, K):
            if k: cur.append(p)
            elif cur: out.append(np.array(cur)); cur = []
        if cur: out.append(np.array(cur))
    return [r for r in out if len(r) > 6]


def wave():
    Wd, Hd = 1080, 700
    c = Cel(Wd, Hd, s=2, seed=51, line=8)
    s = c.s
    ctrl = [(-60, 436), (40, 410), (150, 350), (250, 250), (332, 152), (404, 98), (462, 96), (500, 150), (520, 260), (560, 340),
            (640, 384), (716, 356), (780, 296), (830, 250), (872, 248), (898, 296), (930, 356), (1000, 396), (1140, 404)]
    E = spline(ctrl, per=24)
    xs = np.arange(-10, Wd + 11, 3.0)
    env = np.interp(xs, E[:, 0], E[:, 1])
    below = lambda y: c.M(np.vstack([np.stack([xs, y], 1), [(Wd + 20, Hd + 20), (-20, Hd + 20)]]))
    body = below(env)
    # the curl of each crest, and round foam heads along the ridge
    claw = np.array([(392, 110), (440, 78), (504, 74), (562, 98), (602, 142), (618, 196), (604, 236), (586, 200), (560, 172),
                     (532, 164), (522, 190), (500, 160), (470, 132), (430, 120)], np.float32)
    from cartoon import _closed_spline
    claws = [(_closed_spline(claw, 12), 1.0), (_closed_spline((claw - (420, 96)) * 0.56 + (846, 246), 12), 0.56)]
    foam = np.zeros_like(body)
    for P, _ in claws:
        foam = np.maximum(foam, c.M(P))
    rng = np.random.default_rng(5)
    for x0, x1, r0, r1 in ((236, 420, 13, 26), (742, 846, 9, 16)):
        x = x0
        while x < x1:
            u = (x - x0) / (x1 - x0)
            r = r0 + (r1 - r0) * u + rng.uniform(-2, 3)
            y = np.interp(x, E[:, 0], E[:, 1])
            foam = np.maximum(foam, c.M(c.disc(x, y + r * 0.15, r)))
            x += r * 1.25
    for x, y, r in ((612, 246, 13), (596, 268, 9), (944 - 22, 330 - 2, 8)):                 # drips off the tips
        foam = np.maximum(foam, c.M(c.disc(x, y, r)))
    body = np.maximum(body, foam)
    thick = 40 * np.clip((360 - env) / 220, 0, 1) * (1 + 0.4 * np.abs(np.sin(np.pi * xs / 31)))
    foam = np.maximum(foam, body * (1 - below(env + thick)))
    # cel bands, flatter the deeper they are; below the last one everything is the solid sea colour
    c.flat(body, CYAN, pts=False)
    for d, lam, Y, col in ((70, 0.0, 0, CYAN_D), (150, 0.35, 440, HULL_HI), (226, 0.65, 506, HULL), (300, 0.85, 560, SEA)):
        c.flat(body * below((env + d) * (1 - lam) + Y * lam), col, pts=False)
    c.flat(foam, IVORY, IVORY_D, off=(7, 9), pts=False)
    # brush highlights riding the bands
    for d, lam, Y, col, segs in ((40, 0.0, 0, IVORY, ((120, 220), (560, 640), (680, 760), (960, 1050))),
                                 (112, 0.2, 440, CYAN, ((40, 190), (300, 430), (600, 700), (790, 900))),
                                 (190, 0.5, 480, CYAN, ((170, 330), (470, 560), (720, 860), (940, 1040))),
                                 (262, 0.75, 530, HULL_HI, ((60, 230), (360, 520), (640, 800), (880, 1010)))):
        yb = (env + d) * (1 - lam) + Y * lam
        for a, b in segs:
            k = (xs >= a) & (xs <= b)
            c.paint_line(np.stack([xs[k], yb[k]], 1), 6, col, taper=(26, 34), jitter=0.4)
    # ink: thin under the foam, heavy along the silhouette (never along the canvas edges)
    for mask, w in ((foam, 4.5), (body, 8.0)):
        for run in _edge_runs(mask, c.W, c.H):
            c.line(run, w * s, taper=None, smooth=False, jitter=1.0, press=0.10, rough=False)
    # spray
    for x, y, r in ((652, 150, 12), (684, 204, 8), (640, 100, 7), (706, 132, 5), (958, 226, 7), (980, 262, 5), (214, 196, 7)):
        c.shape(c.disc(x, y, r), IVORY, w=4.5)
    return c.render(drop=None)


# ---------------------------------------------------------------- rubber stamps
def stamp(word, colour, rot, seed):
    Wd, Hd, s = 640, 300, 2
    W, H = Wd * s, Hd * s
    cx, cy = W / 2, H / 2
    im = Image.new('L', (W, H), 0)
    d = ImageDraw.Draw(im)
    bw, bh = 604 * s, 226 * s
    d.rounded_rectangle([cx - bw / 2, cy - bh / 2, cx + bw / 2, cy + bh / 2], radius=26 * s, outline=255, width=13 * s)
    g = 24 * s
    d.rounded_rectangle([cx - bw / 2 + g, cy - bh / 2 + g, cx + bw / 2 - g, cy + bh / 2 - g], radius=10 * s, outline=255, width=4 * s)
    # bold Latin face from the skill's font helper (condensed bold first, then bold sans)
    style = 'condensed' if latin_font('condensed') else 'sans_bold'
    size = 200 * s
    for _ in range(3):                                   # fit the cap height to the inner box
        tm = text_mask(H, W, word, load_font(style, size), (cx, cy), 'mm', spacing=10 * s)
        ys, xs = np.nonzero(tm > 0.5)
        size *= min(126 * s / (ys.max() - ys.min() + 1), 500 * s / (xs.max() - xs.min() + 1))
    tm = text_mask(H, W, word, load_font(style, size), (cx, cy), 'mm', spacing=10 * s)
    ys, xs = np.nonzero(tm > 0.5)
    from core import shift
    tm = shift(tm, cx - (xs.max() + xs.min()) / 2, cy - (ys.max() + ys.min()) / 2)
    m = np.maximum(np.asarray(im, np.float32) / 255, tm)
    m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).rotate(rot, resample=Image.BICUBIC), np.float32) / 255
    # rubber on paper: ragged edge, uneven pressure, pits where the rubber missed, a heavier rim of ink
    rng = np.random.default_rng(seed)
    s0 = int(rng.integers(1 << 30))
    edge = smoothstep(0.40, 0.60, blur(m, 1.6) + (noise2d(H, W, 7, 3, s0) - 0.5) * 0.42)
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    phi = rng.uniform(0, 2 * np.pi)
    tilt = ((xx - cx) * np.cos(phi) + (yy - cy) * np.sin(phi)) / W
    press = 0.62 + 0.55 * (noise2d(H, W, W * 0.22, 2, s0 + 1) - 0.5) - 0.5 * tilt
    tooth = noise2d(H, W, 2.6, 2, s0 + 2)
    cover = smoothstep(0.36, 0.50, 0.55 * tooth + 0.62 * press)
    cover *= smoothstep(0.16, 0.24, noise2d(H, W, 5.5, 2, s0 + 3))
    rim = np.clip(edge - blur(edge, 3.0), 0, 1) * 2.2
    a = np.clip(edge * np.maximum(cover, smoothstep(0.25, 0.5, rim)), 0, 1)
    print(f'  {word}: font {os.path.basename(latin_font(style)[0])} at {size / s:.0f}px')
    return to_image(hexc(colour)[None, None, :] * a[..., None], a, s)


# ---------------------------------------------------------------- ink splash
def splash():
    Nd, s = 700, 2
    N = Nd * s
    C = N / 2
    rng = np.random.default_rng(29)
    im = Image.new('L', (N, N), 0)
    d = ImageDraw.Draw(im)
    disc = lambda x, y, r: d.ellipse([x - r, y - r, x + r, y + r], fill=255)
    d.polygon([tuple(p) for p in blob_pts(C - 6 * s, C + 4 * s, 150 * s, 138 * s, rough=0.16, n=140, seed=4, rot=0.5)], fill=255)
    for _ in range(7):                                                                   # lobes: the pool is not round
        a, L, r = rng.uniform(0, 2 * np.pi), rng.uniform(96, 132) * s, rng.uniform(34, 60) * s
        disc(C + L * np.cos(a), C + L * np.sin(a), r)
    n = 12
    for i, a in enumerate((np.arange(n) + rng.uniform(0.1, 0.9, n)) / n * 2 * np.pi):
        big = rng.random() < 0.45
        L = (rng.uniform(262, 322) if big else rng.uniform(196, 250)) * s                # reach from the centre
        root = (rng.uniform(34, 52) if big else rng.uniform(18, 30)) * s
        neck = (rng.uniform(5, 8) if big else rng.uniform(3.5, 6)) * s
        bulb = (rng.uniform(13, 22) if big else rng.uniform(7, 12)) * s
        bend = rng.uniform(-0.16, 0.16)
        r0 = 110 * s
        for t in np.linspace(0, 1, 180):
            r = r0 + (L - r0) * t
            th = a + bend * t * t
            disc(C + r * np.cos(th), C + r * np.sin(th), neck + (root - neck) * (1 - t) ** 2.6)
        th = a + bend
        for k, t in enumerate(np.linspace(0, 1, 8)):                                     # teardrop end, fat side outward
            disc(C + (L - bulb * 1.6 * (1 - t)) * np.cos(th), C + (L - bulb * 1.6 * (1 - t)) * np.sin(th), neck + (bulb - neck) * t ** 1.5)
        if rng.random() < 0.7:                                                           # drops thrown further along the same line
            L2 = L + bulb + rng.uniform(14, 30) * s
            r2 = rng.uniform(4, 8) * s
            if L2 + r2 < 338 * s: disc(C + L2 * np.cos(th), C + L2 * np.sin(th), r2)
    for _ in range(14):                                                                  # satellite drops
        a, L, r = rng.uniform(0, 2 * np.pi), rng.uniform(226, 318) * s, rng.uniform(3, 7.5) * s
        disc(C + L * np.cos(a), C + L * np.sin(a), r)
    m = np.asarray(im, np.float32) / 255
    m = smoothstep(0.42, 0.58, blur(m, 3.4 * s) * 0.55 + blur(m, 1.0 * s) * 0.45)      # webbed joins, round tips
    rgb = hexc(INK)[None, None, :] * m[..., None]
    # wet shine: one hard highlight hugging the upper-left edge, and a dot
    hi = Image.new('L', (N, N), 0)
    hd = ImageDraw.Draw(hi)
    R = 118
    hd.arc([(350 - R) * s, (350 - R) * s, (350 + R) * s, (350 + R) * s], 202, 246, fill=255, width=9 * s)
    hd.arc([(350 - R) * s, (350 - R) * s, (350 + R) * s, (350 + R) * s], 254, 259, fill=255, width=9 * s)
    h = smoothstep(0.4, 0.6, blur(np.asarray(hi, np.float32) / 255, 1.6 * s)) * (blur(m, 6 * s) > 0.995)
    rgb = rgb * (1 - h[..., None]) + hexc(HULL_HI) * h[..., None]
    # fit: scale the blot so it fills the square with 8 px to spare
    ys, xs = np.nonzero(m > 0.004)
    x0, x1, y0, y1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    k = (Nd - 16) * s / max(x1 - x0, y1 - y0)
    tw, th = int(round((x1 - x0) * k)), int(round((y1 - y0) * k))
    L = np.dstack([rgb, m])[y0:y1, x0:x1]
    L = np.dstack([np.asarray(Image.fromarray(L[..., i]).resize((tw, th), Image.BICUBIC), np.float32) for i in range(4)])
    out = np.zeros((N, N, 4), np.float32)
    ox, oy = (N - tw) // 2, (N - th) // 2
    out[oy:oy + th, ox:ox + tw] = np.clip(L, 0, 1)
    return to_image(out[..., :3], out[..., 3], s)


ALL = {'fx-speedlines': speedlines, 'fx-wave-wipe': wave, 'fx-stamp-pump': lambda: stamp('PUMP', EMERALD, 6, 81),
       'fx-stamp-dump': lambda: stamp('DUMP', CRIMSON, -6, 82), 'fx-ink-splash': splash}

if __name__ == '__main__':
    prev = os.environ.get('RR_PREVIEW_DIR')
    for nm in sys.argv[1:] or list(ALL):
        img = ALL[nm]()
        save(img, nm + '.png')
        if prev:
            w, h = img.size
            k = min(1.0, 640 / w)
            sm = (int(w * k), int(h * k))
            sh = Image.new('RGB', (sm[0] * 2 + 15, sm[1] + 10), '#333333')
            sh.paste(over(img, PARCH).resize(sm, Image.LANCZOS), (5, 5)); sh.paste(over(img, SEA).resize(sm, Image.LANCZOS), (sm[0] + 10, 5))
            sh.save(os.path.join(prev, nm + '.png'))
