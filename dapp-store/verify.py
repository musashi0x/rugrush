"""Checks the listing kit against the dApp Store listing rules.

    python3 dapp-store/verify.py                      # assets and copy
    python3 dapp-store/verify.py https://<worker>     # ... and the API's pages plus the listing's website link

Needs Pillow. Exits 1 if anything fails.
"""
import glob
import os
import re
import sys
import urllib.request

from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
failed = []


def check(label, ok, detail=''):
    print(('ok    ' if ok else 'FAIL  ') + label + (f'  ({detail})' if detail else ''))
    if not ok:
        failed.append(label)


icon = Image.open(os.path.join(HERE, 'icon-512.png'))
opaque = icon.mode in ('RGB', 'L') or icon.convert('RGBA').getchannel('A').getextrema()[0] == 255
check('icon is 512 x 512', icon.size == (512, 512), f'{icon.size}')
check('icon has no transparency', opaque, icon.mode)

banner = Image.open(os.path.join(HERE, 'banner-1200x600.png'))
check('banner is 1200 x 600', banner.size == (1200, 600), f'{banner.size}')

shots = sorted(glob.glob(os.path.join(HERE, 'screenshots', '*.png')))
check('4 to 8 screenshots', 4 <= len(shots) <= 8, f'{len(shots)}')
sizes = {Image.open(p).size for p in shots}
check('screenshots share one size', len(sizes) == 1, f'{sorted(sizes)}')
if shots:
    w, h = Image.open(shots[0]).size
    check('first screenshot is 9:16 or 16:9', w * 16 == h * 9 or w * 9 == h * 16, f'{w} x {h}')
check('every screenshot is under 3 MB', all(os.path.getsize(p) < 3 * 1024 * 1024 for p in shots),
      f'largest {max((os.path.getsize(p) for p in shots), default=0) // 1024} KB')

listing = open(os.path.join(HERE, 'listing.md'), encoding='utf-8').read()
name = re.search(r'\| App name[^|]*\| `([^`]*)`', listing)
short = re.search(r'\| Short description[^|]*\| `([^`]*)`', listing)
check('name is at most 25 characters', bool(name) and len(name.group(1)) <= 25, name.group(1) if name else 'missing')
check('short description is at most 50 characters', bool(short) and len(short.group(1)) <= 50,
      f'{len(short.group(1))}' if short else 'missing')

if len(sys.argv) > 1:
    base = sys.argv[1].rstrip('/')
    check('links are https', base.startswith('https://'), base)
    website = re.search(r'\| Website[^|]*\| `([^`]*)`', listing)
    pages = [base + path for path in ('/', '/privacy', '/terms')]
    if website and website.group(1).rstrip('/') != base:
        pages.append(website.group(1))
    for url in pages:
        label = f'{url} answers 200 with the RugRush page'
        try:
            # Cloudflare answers 403 to urllib's default User-Agent, so the check names itself
            req = urllib.request.Request(url, headers={'User-Agent': 'rugrush-listing-check/1.0'})
            with urllib.request.urlopen(req, timeout=10) as res:
                body = res.read().decode('utf-8', 'replace')
                check(label, res.status == 200 and 'RugRush' in body, f'{res.status}')
        except Exception as err:  # noqa: BLE001 - any failure is a failed check
            check(label, False, str(err))
    check('listing.md no longer says <WORKER_URL>', '<WORKER_URL>' not in listing)
else:
    print('skip  links (pass the deployed URL to check them)')

sys.exit(1 if failed else 0)
