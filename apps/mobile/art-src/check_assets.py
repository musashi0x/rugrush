"""check_assets -- mechanical checks on everything in assets/art:
mode, pixel size, byte size, corner alpha, halo (do edge pixels carry a colour of their own?), 9-slice middles."""
import glob
import os

import numpy as np
from PIL import Image

from rr_common import OUT, shift

LIMITS = {'icon-': 60_000}


def halo(A):
    """for every partly transparent pixel: distance from its colour to the nearest fully opaque neighbour's colour
    (5 x 5 window). A fringe (white / black matte left on the edge) shows up as a large distance."""
    rgb = A[..., :3].astype(np.float32); al = A[..., 3]
    semi = (al >= 48) & (al < 255)
    best = np.full(al.shape, 1e9, np.float32)
    op = (al == 255)
    for dy in range(-2, 3):
        for dx in range(-2, 3):
            if dx == 0 and dy == 0: continue
            o = shift(op.astype(np.float32), dx, dy) > 0.5
            d = np.linalg.norm(rgb - shift(rgb, dx, dy), axis=-1)
            best = np.where(o, np.minimum(best, d), best)
    ok = semi & (best < 1e8)
    if not ok.any(): return 0.0, 0.0, 0
    v = best[ok]
    return float(np.percentile(v, 99)), float(v.max()), int(semi.sum() - ok.sum())


def seams(al):
    """partly transparent pixels with fully opaque art within 3 px on both sides (left+right or above+below):
    see-through hairlines inside the art"""
    op = (al == 255).astype(np.float32)
    near = lambda dx, dy: np.maximum.reduce([shift(op, dx * k, dy * k) for k in (1, 2, 3)]) > 0.5
    return int(((al < 250) & ((near(1, 0) & near(-1, 0)) | (near(0, 1) & near(0, -1)))).sum())


if __name__ == '__main__':
    for p in sorted(glob.glob(os.path.join(OUT, '*.png'))):
        nm = os.path.basename(p)
        im = Image.open(p)
        if nm == 'contact-sheet.png':
            print(f'{nm:26s} {im.mode:5s} {im.size[0]}x{im.size[1]}  {os.path.getsize(p):7d} B  (opaque sheet)')
            continue
        A = np.asarray(im.convert('RGBA'))
        al = A[..., 3]
        corners = [int(al[0, 0]), int(al[0, -1]), int(al[-1, 0]), int(al[-1, -1])]
        p99, mx, lonely = halo(A)
        lim = next((v for k, v in LIMITS.items() if nm.startswith(k)), 400_000)
        size = os.path.getsize(p)
        ys, xs = np.nonzero(al > 0)
        pad = (int(xs.min()), int(ys.min()), im.size[0] - 1 - int(xs.max()), im.size[1] - 1 - int(ys.max()))
        print(f'{nm:26s} {im.mode:5s} {im.size[0]}x{im.size[1]}  {size:7d} B {"ok" if size <= lim else "OVER"}  corners {corners}  '
              f'pad l/t/r/b {pad}  halo p99 {p99:5.1f} max {mx:5.1f}  seam px {seams(al)}')
