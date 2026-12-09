"""gen_contact_sheet -- every asset on a #0B1A33 sheet with its file name, plus the icons at 28 px
on navy and on gold tiles. Opaque PNG."""
import os

from PIL import Image, ImageDraw

from rr_common import OUT, over, load_font, SEA, HULL, PARCH, GOLD, IVORY

ICONS = ['arcade', 'blitz', 'bounties', 'crew', 'flame', 'spyglass', 'chest', 'coin', 'pump', 'dump', 'anchor']
SW = 1640
F = load_font('sans_bold', 15)
FS = load_font('sans', 13)


def load(name):
    return Image.open(os.path.join(OUT, name)).convert('RGBA')


def fit(im, w=None, h=None):
    k = min((w or 1e9) / im.size[0], (h or 1e9) / im.size[1], 1.0)
    return im.resize((max(1, round(im.size[0] * k)), max(1, round(im.size[1] * k))), Image.LANCZOS)


def main():
    sheet = Image.new('RGB', (SW, 2000), SEA)
    d = ImageDraw.Draw(sheet)

    def put(name, x, y, w=None, h=None, bg=None, label=True):
        im = fit(load(name), w, h)
        if bg: d.rectangle([x - 6, y - 6, x + im.size[0] + 5, y + im.size[1] + 5], fill=bg)
        sheet.paste(im, (x, y), im)
        if label:
            src = Image.open(os.path.join(OUT, name))
            d.text((x, y + im.size[1] + 10), name, font=F, fill=IVORY)
            d.text((x, y + im.size[1] + 29), f'{src.size[0]} x {src.size[1]}', font=FS, fill='#8FA3C4')
        return im.size

    def head(text, y):
        d.text((30, y), text, font=F, fill=GOLD)
        d.line([(30, y + 22), (SW - 30, y + 22)], fill=HULL, width=2)

    y = 24
    head('ICONS  256 x 256 (shown at 128)', y); y += 40
    step = (SW - 60) // 11
    for i, nm in enumerate(ICONS):
        put(f'icon-{nm}.png', 30 + i * step, y, 128, 128)
    y += 128 + 60
    head('ICONS at 28 px  -  on #0B1A33 and on #FFB800', y); y += 38
    for i, nm in enumerate(ICONS):
        sm = load(f'icon-{nm}.png').resize((28, 28), Image.LANCZOS)
        for j, bg in enumerate((SEA, GOLD)):
            x0, y0 = 30 + i * step + j * 56, y
            d.rectangle([x0, y0, x0 + 47, y0 + 47], fill=bg, outline=HULL if bg == SEA else None)
            sheet.paste(sm, (x0 + 10, y0 + 10), sm)
    y += 48 + 34
    head('9-SLICE FRAMES  600 x 600      SCROLL CAPS  900 x 120', y); y += 40
    put('frame-poster.png', 30, y, 300, 300)
    put('frame-panel.png', 370, y, 300, 300)
    put('modal-scroll-top.png', 730, y + 20, 860)
    put('modal-scroll-bottom.png', 730, y + 190, 860)
    y += 300 + 60
    head('MODAL ART  900 x 420', y); y += 40
    for i, nm in enumerate(('win', 'loss', 'tie')):
        put(f'modal-{nm}.png', 30 + i * 534, y, 512)
    y += 239 + 60
    head('FX SPRITES  (ink-only sprites repeated on a parchment tile)', y); y += 44
    x = 36
    for nm in ('fx-speedlines.png', 'fx-ink-splash.png'):
        w, h = put(nm, x, y, 300, 300); x += w + 30
        w, h = put(nm, x, y, 300, 300, bg=PARCH, label=False); x += w + 40
    d.text((36 + 330, y + 310), 'same file on #F4E2B8', font=FS, fill='#8FA3C4')
    d.text((36 + 330 + 670, y + 310), 'same file on #F4E2B8', font=FS, fill='#8FA3C4')
    y += 300 + 70
    put('fx-wave-wipe.png', 36, y, 620, bg=PARCH)
    d.text((700, y + 418), 'wave on #F4E2B8: transparent above the silhouette, solid #0B1A33 below', font=FS, fill='#8FA3C4')
    for i, nm in enumerate(('fx-stamp-pump.png', 'fx-stamp-dump.png')):
        put(nm, 710, y + i * 204, 300)
        put(nm, 1060, y + i * 204, 300, bg=PARCH, label=False)
    y += 402 + 60
    sheet = sheet.crop((0, 0, SW, y))
    path = os.path.join(OUT, 'contact-sheet.png')
    sheet.save(path, optimize=True)
    print(f'contact-sheet.png: {sheet.size[0]}x{sheet.size[1]} {sheet.mode} {os.path.getsize(path)} bytes')


if __name__ == '__main__':
    main()
