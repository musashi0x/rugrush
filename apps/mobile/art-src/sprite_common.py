"""sprite_common -- packs hand-drawn animation frames into sprite sheets for the RugRush app.

A sprite is a list of equally sized RGBA frames (PIL images). `pack()` lays them out row-major on
one PNG, writes it to ../assets/art/sprites/<name>.png and a sidecar <name>.json. `build_sprites_ts.py`
then turns all sidecars into src/components/art/sprites.ts, which the app's <Sprite> component reads.

    frames = [draw_frame(i / N) for i in range(N)]
    pack('coin-spin', frames, fps=12)                    # endless loop
    pack('scene-win', frames, fps=12, loop_from=12)      # plays 0..17 once, then loops 12..17
    pack('stamp-pump', frames, fps=24, loop=False)       # plays once and rests on the last frame
    pack('hourglass', frames, fps=0, loop=False)         # scrubbed by the app (frame = progress)

Rules the checks enforce:
  * every frame has the same size; a sheet is never larger than 2048 px on either side
    (Android decodes bigger bitmaps unreliably);
  * unless `bleed=True`, the outer `margin` px of every cell are fully transparent, so a
    neighbouring frame can never show through when the sheet is sampled at a fractional scale.
"""
import json
import math
import os

import numpy as np
from PIL import Image

from rr_common import OUT, SEA, PARCH, over

SPRITES = os.path.join(OUT, 'sprites')
MAX_SIDE = 2048


def _grid(n, fw, fh, cols=None):
    if cols is None:
        # widest row that fits, then prefer the squarest layout
        best = None
        for c in range(1, n + 1):
            r = math.ceil(n / c)
            if c * fw > MAX_SIDE or r * fh > MAX_SIDE:
                continue
            score = abs(c * fw - r * fh)
            if best is None or score < best[0]:
                best = (score, c, r)
        assert best, f'{n} frames of {fw}x{fh} do not fit in {MAX_SIDE}px'
        return best[1], best[2]
    rows = math.ceil(n / cols)
    assert cols * fw <= MAX_SIDE and rows * fh <= MAX_SIDE, 'sheet too large'
    return cols, rows


def pack(name, frames, fps, loop=True, loop_from=0, cols=None, margin=3, bleed=False, colours=None, meta=None):
    """write the sheet + sidecar; returns the sidecar dict"""
    assert frames, 'no frames'
    fw, fh = frames[0].size
    for i, f in enumerate(frames):
        assert f.mode == 'RGBA' and f.size == (fw, fh), f'{name}: frame {i} is {f.mode} {f.size}'
        if not bleed:
            A = np.asarray(f)[..., 3]
            edge = max(int(A[:margin].max()), int(A[-margin:].max()), int(A[:, :margin].max()), int(A[:, -margin:].max()))
            assert edge == 0, f'{name}: frame {i} has ink within {margin}px of the cell edge (alpha {edge})'
    n = len(frames)
    assert 0 <= loop_from < n
    c, r = _grid(n, fw, fh, cols)
    sheet = Image.new('RGBA', (c * fw, r * fh), (0, 0, 0, 0))
    for i, f in enumerate(frames):
        sheet.paste(f, ((i % c) * fw, (i // c) * fh))
    os.makedirs(SPRITES, exist_ok=True)
    path = os.path.join(SPRITES, f'{name}.png')
    if colours:
        sheet.quantize(colours, method=Image.FASTOCTREE, dither=Image.NONE).save(path, optimize=True)
    else:
        sheet.save(path, optimize=True)
    side = {
        'name': name, 'file': f'{name}.png', 'frameWidth': fw, 'frameHeight': fh,
        'columns': c, 'rows': r, 'frames': n, 'fps': fps, 'loop': bool(loop), 'loopFrom': int(loop_from),
    }
    if meta:
        side['meta'] = meta
    with open(os.path.join(SPRITES, f'{name}.json'), 'w') as fh_:
        json.dump(side, fh_, indent=2)
        fh_.write('\n')
    print(f'{name}: {n} frames {fw}x{fh} -> {c}x{r} sheet {sheet.size[0]}x{sheet.size[1]}  {os.path.getsize(path)} bytes')
    prev = os.environ.get('RR_PREVIEW_DIR')
    if prev:
        preview(name, frames, fps, loop, loop_from, prev)
    return side


def preview(name, frames, fps, loop, loop_from, out_dir, scale=None):
    """review aids: <name>.gif (real timing, on navy) and <name>-strip.png (all frames on navy and parchment)"""
    os.makedirs(out_dir, exist_ok=True)
    fw, fh = frames[0].size
    dur = int(1000 / fps) if fps else 120
    seq = list(frames)
    if loop and loop_from:
        seq = seq + frames[loop_from:] * 2          # show the idle loop a few times
    gif = [over(f, SEA).convert('P', palette=Image.ADAPTIVE, colors=64) for f in seq]
    gif[0].save(os.path.join(out_dir, f'{name}.gif'), save_all=True, append_images=gif[1:], duration=dur, loop=0)
    n = len(frames)
    cols = min(n, max(1, 1600 // fw))
    rows = math.ceil(n / cols)
    strip = Image.new('RGB', (cols * fw, rows * fh * 2), '#333333')
    for i, f in enumerate(frames):
        x, y = (i % cols) * fw, (i // cols) * fh
        strip.paste(over(f, SEA), (x, y))
        strip.paste(over(f, PARCH), (x, rows * fh + y))
    strip.save(os.path.join(out_dir, f'{name}-strip.png'))


def ease_out_back(t, s=1.70158):
    t = t - 1
    return t * t * ((s + 1) * t + s) + 1


def ease_in_out(t):
    return t * t * (3 - 2 * t)
