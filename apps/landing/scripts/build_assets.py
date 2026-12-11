#!/usr/bin/env python3
"""Copies the game's art into the landing page (Pillow only).

    python3 apps/landing/scripts/build_assets.py

Everything under apps/landing/public/assets/ is derived from apps/mobile/assets/ (and the store
icon and banner in dapp-store/), so the page always wears the same art as the app. Images are
saved as lossless WebP. Sprite sheets keep their grid; their frame data goes into
src/sprites.json, which main.js imports.
"""
from __future__ import annotations

import json
import os
import shutil

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..', '..'))
ART = os.path.join(ROOT, 'apps', 'mobile', 'assets', 'art')
FONTS = os.path.join(ROOT, 'apps', 'mobile', 'assets', 'fonts')
OUT = os.path.abspath(os.path.join(HERE, '..', 'public', 'assets'))
MANIFEST = os.path.abspath(os.path.join(HERE, '..', 'src', 'sprites.json'))

SPRITES = ['login-logo', 'login-rays', 'ship-ride', 'sea-strip', 'fog', 'fog-clear', 'keg',
           'fuse-spark', 'spyglass-scan', 'hourglass', 'scene-loss', 'scene-win', 'coin-spin',
           'helm-spin', 'scene-tie']
STILLS = ['bg-seachart', 'fx-wave-wipe', 'fx-ink-splash', 'poster-wanted', 'wanted-title',
          'wanted-sub', 'wanted-marine', 'mugshot-bg', 'fx-stamp-pump', 'rope', 'pin',
          'seal-verified', 'modal-scroll-top', 'modal-scroll-bottom', 'icon-arcade', 'icon-blitz',
          'icon-bounties', 'icon-crew', 'icon-chest', 'icon-coin', 'icon-anchor', 'icon-spyglass',
          'icon-flame']
FONT_FILES = ['AlfaSlabOne-Regular.ttf', 'Barlow-Medium.ttf', 'Barlow-SemiBold.ttf',
              'BarlowCondensed-Bold.ttf', 'BarlowCondensed-SemiBold.ttf', 'OFL-AlfaSlabOne.txt',
              'OFL-Barlow.txt']


def save_webp(source: str, target: str) -> int:
    Image.open(source).convert('RGBA').save(target, 'WEBP', lossless=True, method=6)
    return os.path.getsize(target)


def main() -> None:
    for sub in ('art', 'sprites', 'fonts'):
        os.makedirs(os.path.join(OUT, sub), exist_ok=True)
    # These two folders hold nothing but this script's output: drop what is no longer listed
    for sub, names in (('art', STILLS), ('sprites', SPRITES)):
        wanted = {f'{name}.webp' for name in names}
        for stale in sorted(set(os.listdir(os.path.join(OUT, sub))) - wanted):
            os.remove(os.path.join(OUT, sub, stale))
    total = 0
    for name in STILLS:
        total += save_webp(os.path.join(ART, f'{name}.png'), os.path.join(OUT, 'art', f'{name}.webp'))
    manifest = {}
    for name in SPRITES:
        with open(os.path.join(ART, 'sprites', f'{name}.json')) as f:
            meta = json.load(f)
        total += save_webp(os.path.join(ART, 'sprites', f'{name}.png'),
                           os.path.join(OUT, 'sprites', f'{name}.webp'))
        manifest[name] = {key: meta[key] for key in
                          ('frameWidth', 'frameHeight', 'columns', 'rows', 'frames', 'fps', 'loop',
                           'loopFrom')}
    with open(MANIFEST, 'w') as f:
        f.write(json.dumps(manifest, indent=2) + '\n')
    for name in FONT_FILES:
        shutil.copyfile(os.path.join(FONTS, name), os.path.join(OUT, 'fonts', name))
        total += os.path.getsize(os.path.join(OUT, 'fonts', name))
    # Browser tab icon and the picture a shared link shows
    icon = Image.open(os.path.join(ROOT, 'dapp-store', 'icon-512.png')).convert('RGBA')
    icon.resize((192, 192), Image.LANCZOS).save(os.path.join(OUT, 'icon-192.png'))
    Image.open(os.path.join(ROOT, 'dapp-store', 'banner-1200x600.png')).convert('RGB').save(
        os.path.join(OUT, 'share-1200x600.jpg'), quality=88)
    print(f'{len(STILLS)} stills, {len(SPRITES)} sprite sheets, {len(FONT_FILES)} font files: '
          f'{total / 1024:.0f} KB')


if __name__ == '__main__':
    main()
