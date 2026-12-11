"""gen_store_screenshots -- the dApp Store screenshots, framed from the app's own screens.

    python3 gen_store_screenshots.py   # writes ../../../dapp-store/screenshots/01-arcade.png ... 06-bounties.png

The store wants 9:16 images of one size; the app runs taller than that. So each 1080 x 2400 capture in
docs/screenshots/ is set whole, scaled down, on a 1080 x 1920 card under a headline, instead of being
cropped. Nothing on a screen is redrawn or edited. To refresh a screenshot, replace its capture in
docs/screenshots/ (the README shows the same files) and run this again. Pillow only.
"""
import json
import os

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
MOBILE = os.path.normpath(os.path.join(HERE, '..'))
ROOT = os.path.normpath(os.path.join(MOBILE, '..', '..'))
SPRITES = os.path.join(MOBILE, 'assets', 'art', 'sprites')
FONTS = os.path.join(MOBILE, 'assets', 'fonts')
SHOTS = os.path.join(ROOT, 'docs', 'screenshots')
OUT = os.path.join(ROOT, 'dapp-store', 'screenshots')

SEA, GOLD, INK, IVORY = '#0B1A33', '#FFB800', '#14110F', '#FFF9EC'
W, H = 1080, 1920
SHOT_H, SHOT_BOTTOM, RADIUS, BORDER = 1560, 56, 46, 8

# (capture in docs/screenshots, output name, headline, line under it)
CARDS = [
    ('arcade', '01-arcade', 'Blind Chart Arcade', 'Higher or lower? Call it before the fuse burns out'),
    ('blitz-poster', '02-blitz-poster', 'Swipe PUMP or DUMP', 'Live CoinGecko data on every wanted poster'),
    ('tickets', '03-tickets', 'One approval, many calls', 'Buy a stack of tickets, cash out any time'),
    ('blitz-round', '04-blitz-round', '5, 15 or 30 seconds', 'Ride the live price line'),
    ('settlement', '05-settlement', 'Treasure claimed', 'Settled the moment the fuse burns out'),
    ('bounties', '06-bounties', 'Climb the bounty board', 'Points and streaks for every right call'),
]


def cell(name, index=0):
    side = json.load(open(os.path.join(SPRITES, name + '.json')))
    sheet = Image.open(os.path.join(SPRITES, side['file'])).convert('RGBA')
    w, h, cols = side['frameWidth'], side['frameHeight'], side['columns']
    x, y = (index % cols) * w, (index // cols) * h
    return sheet.crop((x, y, x + w, y + h))


def fit(draw, path, text, size, width):
    """the largest size at which `text` fits in `width`"""
    while True:
        font = ImageFont.truetype(os.path.join(FONTS, path), size)
        if draw.textlength(text, font=font) <= width or size <= 12:
            return font
        size -= 2


def card(capture, headline, line):
    im = Image.new('RGBA', (W, H), SEA)
    rays = cell('login-rays', 3).resize((1900, 1900), Image.LANCZOS)
    rays.putalpha(rays.getchannel('A').point(lambda a: a * 3 // 5))
    im.alpha_composite(rays, (W // 2 - 950, 150 - 950))

    shot = Image.open(os.path.join(SHOTS, capture + '.png')).convert('RGBA')
    sw = round(shot.width * SHOT_H / shot.height)
    shot = shot.resize((sw, SHOT_H), Image.LANCZOS)
    x, y = (W - sw) // 2, H - SHOT_BOTTOM - SHOT_H

    d = ImageDraw.Draw(im)
    frame = (x - BORDER, y - BORDER, x + sw + BORDER, y + SHOT_H + BORDER)
    d.rounded_rectangle((frame[0] + 10, frame[1] + 12, frame[2] + 10, frame[3] + 12), RADIUS + BORDER, fill=INK)
    d.rounded_rectangle(frame, RADIUS + BORDER, fill=INK)
    mask = Image.new('L', shot.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, sw - 1, SHOT_H - 1), RADIUS, fill=255)
    im.paste(shot, (x, y), mask)

    title = fit(d, 'AlfaSlabOne-Regular.ttf', headline, 84, W - 120)
    tw = d.textlength(headline, font=title)
    d.text(((W - tw) / 2 + 5, 62 + 6), headline, font=title, fill=INK)
    d.text(((W - tw) / 2, 62), headline, font=title, fill=GOLD)
    sub = fit(d, 'BarlowCondensed-SemiBold.ttf', line.upper(), 46, W - 120)
    d.text(((W - d.textlength(line.upper(), font=sub)) / 2, 196), line.upper(), font=sub, fill=IVORY)
    return im.convert('RGB')


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    for capture, name, headline, line in CARDS:
        card(capture, headline, line).save(os.path.join(OUT, name + '.png'), optimize=True)
    print('wrote', OUT)
