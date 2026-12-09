"""gen_frames -- 9-slice frames, 600 x 600, transparent outside the outline.

frame-poster.png  parchment wanted-poster sheet; everything decorative sits inside a 72 px band,
                  the middle is flat #F4E2B8.
frame-panel.png   dark hull panel; decoration inside a 60 px band, the middle is flat #13274A.
"""
import numpy as np

from rr_common import (Cel, Cartoon, save, fbm1d, blob_pts, SEA, HULL, HULL_HI, PARCH, PARCH_EDGE, INK, GOLD, GOLD_D,
                       IVORY, hexc)

N = 600


def worn_rect(x0, y0, x1, y1, amp=2.2, nicks=7, seed=3, r=7):
    """rectangle whose edge wobbles a little and has a few small bites taken out of it"""
    P = Cartoon.rrect_pts(x0, y0, x1, y1, r, step=3)
    n = len(P)
    c = np.array([(x0 + x1) / 2, (y0 + y1) / 2], np.float32)
    # inward normal of an axis-aligned rectangle: toward the centre along the dominant axis
    d = c - P
    inw = np.where(np.abs(d[:, :1]) / (x1 - x0) > np.abs(d[:, 1:]) / (y1 - y0), np.array([[1.0, 0]]) * np.sign(d[:, :1]),
                   np.array([[0, 1.0]]) * np.sign(d[:, 1:]))
    disp = amp * (0.5 + 0.5 * fbm1d(n, 26, 4, seed))
    rng = np.random.default_rng(seed)
    for i in rng.choice(n, nicks, replace=False):
        w = int(rng.integers(2, 4)); depth = rng.uniform(4, 7)
        k = np.arange(-w, w + 1)
        disp[(i + k) % n] += depth * (1 - np.abs(k) / (w + 1))
    return P + inw * disp[:, None]


def poster():
    c = Cel(N, N, seed=31)
    e0, e1 = 9, 587
    sheet = worn_rect(e0, e0, e1, e1, seed=5)
    c.flat(sheet, PARCH)
    sm = c.M(sheet)
    # aged edge: a darker, ragged band just inside the outline, and a few stains in the corners
    inner = worn_rect(e0 + 12, e0 + 12, e1 - 12, e1 - 12, amp=7, nicks=22, seed=9, r=16)
    c.flat(sm * (1 - c.M(inner)), PARCH_EDGE, pts=False)
    for i, (x, y, rx, ry) in enumerate(((52, 30, 20, 9), (30, 548, 10, 18), (556, 40, 12, 16), (540, 566, 22, 9), (300, 24, 26, 5), (24, 250, 5, 22), (575, 380, 5, 20))):
        c.flat(blob_pts(x, y, rx, ry, rough=0.22, n=60, seed=40 + i), PARCH_EDGE)
    c.ink_line(sheet, 7.5, jitter=0.5)
    # double rule
    a, b = 43, 55
    c.ink_line([(a, a), (N - 4 - a, a), (N - 4 - a, N - 4 - a), (a, N - 4 - a)], 5, sharp=True, jitter=0.5)
    c.ink_line([(b, b), (N - 4 - b, b), (N - 4 - b, N - 4 - b), (b, N - 4 - b)], 2.4, sharp=True, jitter=0.4)
    # nail heads on the corners of the rule
    for x in (a, N - 4 - a):
        for y in (a, N - 4 - a):
            c.shape(c.disc(x, y, 11.5), GOLD, GOLD_D, w=4.5, off=(3, 4))
            c.gl([(x - 6, y - 2), (x - 2, y - 6)], 3, taper=(2, 2))
    return c.render(drop=(5, 6))


def panel():
    c = Cel(N, N, seed=32)
    e0, e1 = 9, 587
    outer = Cartoon.rrect_pts(e0, e0, e1, e1, 22, step=3)
    c.flat(outer, HULL_HI)
    c.flat(Cartoon.rrect_pts(e0 + 4, e1 - 16, e1 - 4, e1, (4, 4, 20, 20), step=3), HULL)      # bevel: lower edge in shade
    c.flat(Cartoon.rrect_pts(e1 - 16, e0 + 4, e1, e1 - 4, (4, 20, 20, 4), step=3), HULL)
    inner = Cartoon.rrect_pts(e0 + 15, e0 + 15, e1 - 15, e1 - 15, 12, step=3)
    c.flat(inner, HULL, SEA, off=(-5, -6))                                                       # recessed: shadow under the top-left lip
    c.ink_line(inner, 3.5, jitter=0.4)
    c.ink_line(outer, 7.5, jitter=0.5)
    g = 41
    c.paint_line([(g, g), (N - 4 - g, g), (N - 4 - g, N - 4 - g), (g, N - 4 - g)], 3.2, GOLD, closed=True, jitter=0.4)
    for x in (g, N - 4 - g):
        for y in (g, N - 4 - g):
            c.shape(c.disc(x, y, 9), GOLD, GOLD_D, w=4, off=(3, 3))
            c.gl([(x - 4.5, y - 1.5), (x - 1.5, y - 4.5)], 2.6, taper=(2, 2))
    return c.render(drop=(5, 6))


def check(img, band, colour, name):
    A = np.asarray(img)
    mid = A[band:N - band, band:N - band]
    want = np.array([int(colour[i:i + 2], 16) for i in (1, 3, 5)] + [255], np.uint8)
    ok = bool((mid == want).all())
    # smallest band that would still leave a flat middle
    diff = (A != want).any(-1)
    ys, xs = np.nonzero(diff)
    inner = diff[N // 3:2 * N // 3, :]
    cols = np.nonzero(diff[N // 2 - 40:N // 2 + 40].any(0))[0]; rows = np.nonzero(diff[:, N // 2 - 40:N // 2 + 40].any(1))[0]
    left = cols[cols < N // 2].max() + 1; right = N - cols[cols > N // 2].min()
    top = rows[rows < N // 2].max() + 1; bot = N - rows[rows > N // 2].min()
    # corners: deepest decorated pixel measured from each edge
    deep = 0
    for yy, xx in zip(ys.tolist(), xs.tolist()):
        deep = max(deep, min(xx + 1, N - xx, yy + 1, N - yy))
    print(f'{name}: middle {N - 2 * band}px flat {colour} = {ok}; decoration depth L{left} R{right} T{top} B{bot}, deepest anywhere {deep} (band {band})')


if __name__ == '__main__':
    p = poster(); save(p, 'frame-poster.png'); check(p, 72, PARCH, 'frame-poster')
    q = panel(); save(q, 'frame-panel.png'); check(q, 60, HULL, 'frame-panel')
