"""gen_store_banner -- the dApp Store listing art, composed from the app's own drawings.

    python3 gen_store_banner.py        # writes ../../../dapp-store/icon-512.png and banner-1200x600.png

  icon-512.png           assets/images/icon.png at 512 x 512, flattened onto the navy (no transparency allowed)
  banner-1200x600.png    the logo over its sunburst at the left, the wordmark and the line the listing
                         opens with, and the rolling sea along the bottom

Nothing is drawn here: the logo, sunburst and sea are cells of the sprite sheets (gen_sprites_login.py,
gen_sprites_fx.py), so the banner cannot drift from what the app shows. Pillow only.
"""
import json
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
MOBILE = os.path.normpath(os.path.join(HERE, '..'))
SPRITES = os.path.join(MOBILE, 'assets', 'art', 'sprites')
FONTS = os.path.join(MOBILE, 'assets', 'fonts')
OUT = os.path.normpath(os.path.join(MOBILE, '..', '..', 'dapp-store'))

SEA, HULL, GOLD, INK, IVORY = '#0B1A33', '#13274A', '#FFB800', '#14110F', '#FFF9EC'
TAGLINE = 'Call PUMP or DUMP on live Solana tokens in 5-30s'


def cell(name, index=0):
    side = json.load(open(os.path.join(SPRITES, name + '.json')))
    sheet = Image.open(os.path.join(SPRITES, side['file'])).convert('RGBA')
    w, h, cols = side['frameWidth'], side['frameHeight'], side['columns']
    x, y = (index % cols) * w, (index // cols) * h
    return sheet.crop((x, y, x + w, y + h))


def icon():
    src = Image.open(os.path.join(MOBILE, 'assets', 'images', 'icon.png')).convert('RGBA')
    flat = Image.new('RGBA', src.size, SEA)
    flat.alpha_composite(src)
    flat.convert('RGB').resize((512, 512), Image.LANCZOS).save(os.path.join(OUT, 'icon-512.png'))


def banner():
    W, H = 1200, 600
    im = Image.new('RGBA', (W, H), SEA)

    rays = cell('login-rays', 3).resize((860, 860), Image.LANCZOS)
    im.alpha_composite(rays, (300 - 430, 262 - 430))
    logo = cell('login-logo', 0).resize((470, 470), Image.LANCZOS)
    im.alpha_composite(logo, (300 - 235, 250 - 235))

    # the sea: a dim far row, then the near row, then deep water to the edge
    strip = cell('sea-strip', 2)
    sw, sh = int(strip.width * 1.25), int(strip.height * 1.25)
    strip = strip.resize((sw, sh), Image.LANCZOS)
    far = strip.copy()
    far.putalpha(far.getchannel('A').point(lambda a: a // 2))
    for x in range(-sw // 2, W, sw):
        im.alpha_composite(far, (x, H - sh - 34), (0, 0, min(sw, W - x), sh)) if x >= 0 else \
            im.alpha_composite(far.crop((-x, 0, sw, sh)), (0, H - sh - 34))
    for x in range(0, W, sw):
        im.alpha_composite(strip.crop((0, 0, min(sw, W - x), sh)), (x, H - sh + 8))
    ship = cell('ship-ride', 0).resize((120, 120), Image.LANCZOS)
    im.alpha_composite(ship, (1010, H - sh - 96))
    for x in range(0, W, sw):                                  # the near row again, over the ship's keel
        im.alpha_composite(strip.crop((0, 0, min(sw, W - x), sh)), (x, H - sh + 8))

    d = ImageDraw.Draw(im)
    x, right = 548, W - 56

    def fit(path, text, size):
        """the largest size at which `text` fits between x and the right margin"""
        while True:
            font = ImageFont.truetype(os.path.join(FONTS, path), size)
            if d.textlength(text, font=font) <= right - x or size <= 12:
                return font
            size -= 2

    title = fit('AlfaSlabOne-Regular.ttf', 'RugRush', 150)
    d.text((x + 6, 150 + 8), 'RugRush', font=title, fill=INK)
    d.text((x, 150), 'RugRush', font=title, fill=GOLD)
    line = fit('BarlowCondensed-SemiBold.ttf', TAGLINE.upper(), 48)
    d.text((x + 3, 150 + title.size + 44), TAGLINE.upper(), font=line, fill=IVORY)

    im.convert('RGB').save(os.path.join(OUT, 'banner-1200x600.png'))


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    icon()
    banner()
    print('wrote', OUT)
