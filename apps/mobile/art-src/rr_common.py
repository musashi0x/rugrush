"""rr_common -- shared cel renderer for the RugRush UI art.

Built on the claude-drawing skill (procedural drawing, numpy + Pillow only, no image model):
the skill's Cartoon style supplies the brush-pen ink line, the flat fills and the hard cel
shadow. That style composites onto opaque cream paper, so this module replaces only the
last step: paint and ink are composited onto a transparent sheet, with the exact palette
colours, a hard offset drop shadow, and a box downsample from a supersampled canvas.

    c = Cel(256, 256)                      # design units = final pixels
    c.shape(pts, GOLD, shade=GOLD_D)       # fill + cel shadow + brush outline
    save(c.render(), 'icon-foo.png')
"""
import os
import sys
import warnings

import numpy as np
from PIL import Image, ImageDraw

LIB = os.environ.get('CLAUDE_DRAWING_LIB', os.path.expanduser('~/.claude/skills/claude-drawing/lib'))
sys.path.insert(0, LIB)
from cartoon import Cartoon, Mask, hexc, _resample                                  # noqa: E402
from core import blur, shift, polygon_mask, noise2d, smoothstep, fbm1d, spline, load_font, text_mask, blob_pts  # noqa: E402,F401

# numpy 2 on macOS (Accelerate) raises spurious floating-point warnings from float32 matmul inside the skill's
# outline code; the values are finite and the strokes are correct.
warnings.filterwarnings('ignore', category=RuntimeWarning, message='.*encountered in matmul')

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.normpath(os.path.join(HERE, '..', 'assets', 'art'))

# ---------------------------------------------------------------- palette (exact)
SEA, HULL, HULL_HI = '#0B1A33', '#13274A', '#1D3763'
PARCH, PARCH_EDGE, INK = '#F4E2B8', '#DFC58B', '#14110F'
RED, GOLD, EMERALD, CRIMSON = '#D92B2B', '#FFB800', '#00E5A0', '#FF3358'
VIOLET, CYAN, IVORY = '#9945FF', '#38BDF8', '#FFF9EC'
# cel-shadow tones (one step darker, same hue family)
GOLD_D, RED_D, EMERALD_D, CRIMSON_D = '#D98A00', '#A31D2A', '#00AD86', '#C21A45'
CYAN_D, IVORY_D, VIOLET_D, HULL_D = '#1C8ED0', '#E4D3AE', '#6E2BC4', '#0B1A33'

LINE = 12.0          # main outline weight at 256 px
THIN = 8.0           # inner detail lines
SHADE = (9, 10)      # cel shadow offset (light from the upper left)
DROP = (5, 6)        # hard drop shadow offset


def contours(mask, thr=0.5, smooth=4, step=3.0, min_len=24):
    """binary mask -> closed boundary loops (outer edges and holes) as smoothed, evenly spaced points"""
    B = np.pad(np.asarray(mask) > thr, 1)
    c = B[1:-1, 1:-1]
    xs0, ys0, xs1, ys1 = [], [], [], []

    def add(sel, ax0, ay0, ax1, ay1):
        y, x = np.nonzero(sel)
        xs0.append(x + ax0); ys0.append(y + ay0); xs1.append(x + ax1); ys1.append(y + ay1)

    add(c & ~B[:-2, 1:-1], 0, 0, 1, 0)      # top edge, left -> right
    add(c & ~B[1:-1, 2:], 1, 0, 1, 1)       # right edge, down
    add(c & ~B[2:, 1:-1], 1, 1, 0, 1)       # bottom edge, right -> left
    add(c & ~B[1:-1, :-2], 0, 1, 0, 0)      # left edge, up
    x0, y0, x1, y1 = (np.concatenate(v) for v in (xs0, ys0, xs1, ys1))
    K = B.shape[1] + 1
    nxt = {}
    for a, b in zip((y0 * K + x0).tolist(), (y1 * K + x1).tolist()):
        nxt.setdefault(a, []).append(b)
    loops = []
    while nxt:
        start = next(iter(nxt)); cur = start; loop = []
        while True:
            loop.append(cur)
            outs = nxt[cur]
            n = outs.pop()
            if not outs: del nxt[cur]
            cur = n
            if cur == start or cur not in nxt: break
        if len(loop) < min_len: continue
        L = np.array(loop)
        P = np.stack([L % K, L // K], 1).astype(np.float32)
        if smooth:
            k = 2 * smooth + 1
            Q = np.vstack([P[-smooth:], P, P[:smooth]])
            ker = np.ones(k, np.float32) / k
            for _ in range(2):
                Q = np.stack([np.convolve(Q[:, 0], ker, 'same'), np.convolve(Q[:, 1], ker, 'same')], 1)
                Q[:smooth] = Q[-2 * smooth:-smooth]; Q[-smooth:] = Q[smooth:2 * smooth]
            P = Q[smooth:-smooth]
        loops.append(_resample(P, step, closed=True))
    return loops


class Cel(Cartoon):
    """the skill's Cartoon sheet, drawn at s x and composited onto transparency"""

    def __init__(self, W, H, s=2, seed=1, line=LINE):
        super().__init__(int(W * s), int(H * s), seed=seed, boil=0, slop=0, rough=False, light=(-0.6, -0.8))
        self.s, self.w0, self.h0, self.lw = s, W, H, line

    # ---- geometry in design units
    def S(self, pts):
        return np.asarray(pts, np.float32) * self.s

    def M(self, pts):
        """polygon (design units) -> full-size mask"""
        return polygon_mask(self.H, self.W, self.S(pts), 2)

    def disc(self, cx, cy, rx, ry=None, rot=0.0, n=None):
        ry = rx if ry is None else ry
        return Cartoon.ellipse_pts(cx, cy, rx, ry, rot, n=n or max(40, int(2 * np.pi * max(rx, ry) / 4)))

    @staticmethod
    def rr(x0, y0, x1, y1, r=10):
        return Cartoon.rrect_pts(x0, y0, x1, y1, r, step=4)

    # ---- marks
    def flat(self, shape, colour, shade=None, off=SHADE, pts=True):
        """flat fill (+ hard cel shadow crescent); shape = design-unit points or a full-size mask"""
        P = self.S(shape) if pts else shape
        g = self._g('flat')
        sl, M = self._region(P, 8)
        if sl is None: return None
        # opaque: hide the ink and the shadows / highlights drawn before it inside the shape. Its own group is
        # painted "over" instead of knocked out first, so a fill laid on another fill leaves no see-through seam
        # (Cartoon.fill knocks first, which is right on paper but opens a 25 % gap on a transparent sheet).
        for t in list(self.created):
            if t in self.paint and t != g:
                pc, pa = self.paint[t]
                pc[sl] *= (1 - M)[..., None]; pa[sl] *= 1 - M
            if t in self.ink:
                self.ink[t][sl] *= 1 - M
        self._put(g, sl, M, colour)
        F = Mask(sl, M)
        if shade and F is not None:
            self.shade(P, shade, (off[0] * self.s, off[1] * self.s), clip=F, wander=0.35)
        return F

    def ink_line(self, pts, w=None, sharp=False, closed=True, taper=None, weight=0.25, jitter=1.2):
        """brush-pen line in design units; closed = outline of a shape"""
        P = self.S(pts)
        w = (w or self.lw) * self.s
        if closed:
            if sharp: P = Cartoon.densify(P, 5)
            self.outline(P, w, weight=weight, taper=None, smooth=False if sharp else None, jitter=jitter,
                         press=0.10, rough=False)
        else:
            tp = taper if taper is not None else (10, 14)
            self.line(P, w, taper=(tp[0] * self.s, tp[1] * self.s), smooth=not sharp, jitter=jitter, rough=False)

    def shape(self, pts, colour, shade=None, w=None, sharp=False, off=SHADE):
        """fill + cel shadow + brush outline of a polygon given in design units"""
        P = Cartoon.densify(np.asarray(pts, np.float32), 3) if sharp else pts
        if not sharp and 3 <= len(P) < 60:                    # few control points: a smooth closed curve
            from cartoon import _closed_spline
            P = _closed_spline(np.asarray(P, np.float32), 12)
        F = self.flat(P, colour, shade, off)
        self.ink_line(P, w, sharp=False, jitter=0.6 if sharp else 1.2)
        return F

    def mshape(self, mask, colour, shade=None, w=None, off=SHADE, smooth=4):
        """fill + cel shadow + brush outline of a full-size mask (unions, shapes with holes)"""
        F = self.flat(mask, colour, shade, off, pts=False)
        self.moutline(mask, w, smooth)
        return F

    def moutline(self, mask, w=None, smooth=4):
        for loop in contours(mask, smooth=smooth):
            self.outline(loop, (w or self.lw) * self.s, weight=0.25, taper=None, smooth=False, jitter=1.2,
                         press=0.10, rough=False)

    def blot(self, shape, pts=True):
        """solid ink area"""
        self.ink_fill(self.S(shape) if pts else shape)

    def gl(self, pts, w=7.0, colour=IVORY, taper=(8, 12)):
        """highlight: a tapered stroke of opaque paint"""
        self.glint(self.S(pts), w * self.s, colour, taper=(taper[0] * self.s, taper[1] * self.s))

    def paint_line(self, pts, w, colour, closed=False, sharp=True, jitter=0.6, taper=None, press=0.08):
        """a line of opaque colour (rules, foam lines, rays); taper=None keeps the full width end to end"""
        P = self.S(pts)
        if closed: P = np.vstack([P, P[:1]])
        D = self._dense(P, smooth=not sharp)
        tp = (taper[0] * self.s, taper[1] * self.s) if taper else None
        Pr, ww = self._profile(D, w * self.s, tp, jitter, press)
        sl, a = self._raster(Pr, ww)
        if sl is not None: self._put(self._g('shade'), sl, a, colour)

    def star4(self, x, y, r, colour=IVORY, w=5.0, rot=0.0):
        """4-point sparkle (astroid, exponent 3)"""
        t = np.linspace(0, 2 * np.pi, 120, endpoint=False)
        c, s = np.cos(t), np.sin(t)
        pts = Cartoon.place(np.stack([np.sign(c) * np.abs(c) ** 3 * 0.85, np.sign(s) * np.abs(s) ** 3 * 1.15], 1), x, y, r, rot)
        self.flat(pts, colour)
        if w: self.ink_line(pts, w)

    # ---- output
    def layers(self):
        """premultiplied colour + alpha of paint with the ink over it, at the working size"""
        H, W = self.H, self.W
        PC = np.zeros((H, W, 3), np.float32); PA = np.zeros((H, W), np.float32)
        for g in sorted(self.paint, key=lambda g: (self._prio(g), self.created.index(g))):
            pc, pa = self.paint[g]
            PC = PC * (1 - pa[..., None]) + pc; PA = PA * (1 - pa) + pa
        IA = np.zeros((H, W), np.float32)
        for ia in self.ink.values():
            IA = 1 - (1 - IA) * (1 - ia)
        rgb = PC * (1 - IA[..., None]) + hexc(INK) * IA[..., None]
        a = PA * (1 - IA) + IA
        return rgb, a

    def render(self, drop=DROP, drop_col=INK, under=None):
        """-> RGBA PIL image at the design size. drop = hard offset shadow; under = (rgb, a) premultiplied layer
        placed beneath everything (working size)"""
        rgb, a = self.layers()
        if drop:
            sa = shift(a, drop[0] * self.s, drop[1] * self.s)
            sa = (sa > 0.5).astype(np.float32) * 0 + smoothstep(0.35, 0.65, sa)
            rgb = rgb + hexc(drop_col) * (sa * (1 - a))[..., None]
            a = a + sa * (1 - a)
        if under is not None:
            rgb = rgb + under[0] * (1 - a[..., None]); a = a + under[1] * (1 - a)
        return to_image(rgb, a, self.s)


def to_image(rgb, a, s=1):
    """premultiplied float layers -> RGBA image, box-downsampled by s, exact colours, clean zero alpha"""
    if s > 1:
        H, W = a.shape
        rgb = rgb.reshape(H // s, s, W // s, s, 3).mean((1, 3))
        a = a.reshape(H // s, s, W // s, s).mean((1, 3))
    a = np.clip(a, 0, 1)
    a8 = np.rint(a * 255).astype(np.uint8)
    col = np.where(a[..., None] > 1e-4, rgb / np.maximum(a[..., None], 1e-4), 0)
    out = np.dstack([np.rint(np.clip(col, 0, 1) * 255).astype(np.uint8), a8])
    out[a8 == 0] = 0
    return Image.fromarray(out, 'RGBA')


def centred(img):
    """shift the art so its bounding box sits in the middle of the canvas (no scaling: line weights stay)"""
    A = np.asarray(img)
    ys, xs = np.nonzero(A[..., 3] > 0)
    H, W = A.shape[:2]
    dx = int(round((W - 1 - xs.max() - xs.min()) / 2)); dy = int(round((H - 1 - ys.max() - ys.min()) / 2))
    return Image.fromarray(shift(A, dx, dy), 'RGBA')


def over(img, colour):
    """RGBA image flattened on a solid colour (for checks and previews)"""
    bg = Image.new('RGBA', img.size, colour)
    return Image.alpha_composite(bg, img).convert('RGB')


def save(img, name, colours=None, report=True):
    """write an RGBA png (optimize=True); colours=n quantises to an n-colour palette with alpha"""
    os.makedirs(OUT, exist_ok=True)
    path = os.path.join(OUT, name)
    assert img.mode == 'RGBA'
    if colours:
        q = img.quantize(colours, method=Image.FASTOCTREE, dither=Image.NONE)
        q.save(path, optimize=True)
    else:
        img.save(path, optimize=True)
    if report:
        A = np.asarray(img)[..., 3]
        ys, xs = np.nonzero(A > 0)
        corners = [int(A[0, 0]), int(A[0, -1]), int(A[-1, 0]), int(A[-1, -1])]
        bbox = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())) if len(xs) else None
        print(f'{name}: {img.size[0]}x{img.size[1]}  {os.path.getsize(path)} bytes  corners alpha {corners}  bbox {bbox}')
    return path


def preview(img, path, small=28):
    """icon check sheet: full size on navy and gold, and `small` px on both (true size and 5x nearest)"""
    W, H = img.size
    sheet = Image.new('RGB', (W * 2 + small * 5 * 2 + 60, max(H, small * 5 + small + 30) + 20), '#333333')
    x = 10
    for bg in (SEA, GOLD):
        sheet.paste(over(img, bg), (x, 10)); x += W + 10
    sm = img.resize((small, small), Image.LANCZOS)
    for bg in (SEA, GOLD):
        t = over(sm, bg)
        sheet.paste(t.resize((small * 5, small * 5), Image.NEAREST), (x, 10))
        sheet.paste(t, (x, 20 + small * 5)); x += small * 5 + 10
    sheet.save(path)
    return path
