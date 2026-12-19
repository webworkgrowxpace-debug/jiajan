"""Papaya and Ramacham: no new photo was supplied, so their picture is JiaJan's own poster with the words taken off.
usage: posters.py REPO [preview folder]
"""
import os
import sys

import cv2
import numpy as np
from PIL import Image

REPO = sys.argv[1] if __name__ == '__main__' else os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
blur = lambda a, s: cv2.GaussianBlur(a, (0, 0), s)
#        poster, areas that hold only words (left, top, right, bottom)
POSTER = {
    'papaya': ('5', [(40, 28, 255, 240), (240, 145, 800, 350), (175, 375, 850, 500), (378, 1050, 650, 1120), (95, 1120, 935, 1185)]),
    'ramacham': ('4', [(40, 28, 255, 240), (315, 190, 700, 290), (155, 305, 870, 400), (100, 405, 925, 500), (378, 1050, 650, 1120), (95, 1120, 935, 1185)]),
}


def clean(slug):
    n, areas = POSTER[slug]
    x = np.array(Image.open(f'{REPO}/assets/posters/{n}.jpg').convert('RGB')).astype(np.float32)
    v = x.min(2)                                             # white words stand out most in the darkest channel
    disc = lambda n: cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (n, n))
    soft = blur(v, 1.3)
    thin = soft - blur(cv2.morphologyEx(soft, cv2.MORPH_OPEN, disc(23)), 4)   # bright strokes narrower than a fold
    word = np.zeros(v.shape, np.uint8)
    for a, b, c, d in areas:
        word[b:d, a:c] = (thin > 11)[b:d, a:c]
    word = cv2.dilate(cv2.morphologyEx(word, cv2.MORPH_CLOSE, disc(9)), disc(11)).astype(np.float32)
    ok = 1 - word
    # which way do the folds run? (structure of the clean cloth only)
    fill = lambda q: blur(q * ok, 5) / np.maximum(blur(ok, 5), 1e-3)
    far = lambda q: blur(q * ok, 26) / np.maximum(blur(ok, 26), 1e-3)
    near = np.clip((blur(ok, 5) - .04) / .12, 0, 1)
    pick = lambda q: fill(q) * near + far(q) * (1 - near)
    g = pick(x.mean(2))
    rest = np.dstack([pick(x[..., i]) for i in range(3)])
    gx, gy = cv2.Sobel(g, cv2.CV_32F, 1, 0), cv2.Sobel(g, cv2.CV_32F, 0, 1)
    sure = np.clip(blur(ok, 4) * 2 - 1, 0, 1)
    sm = lambda q: blur(q * sure, 26) + blur(q * sure, 60) * .15
    jxx, jyy, jxy = sm(gx * gx), sm(gy * gy), sm(gx * gy)
    t = .5 * np.arctan2(2 * jxy, jxx - jyy) + np.pi / 2      # along the fold
    dx, dy = np.cos(t).astype(np.float32), np.sin(t).astype(np.float32)
    flip = np.where(dy < 0, -1, 1).astype(np.float32)
    dx, dy = dx * flip, dy * flip
    yy, xx = np.mgrid[0:x.shape[0], 0:x.shape[1]].astype(np.float32)
    look = lambda q, px, py: cv2.remap(q, px, py, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    calm = x * ok[..., None] + g[..., None] * word[..., None]
    calm = blur(calm * ok[..., None], 1.5) / np.maximum(blur(ok, 1.5), .02)[..., None]
    got, sumw = np.zeros_like(x), np.full(x.shape[:2], 1e-4, np.float32)
    for way in (1, -1):                                      # follow the fold up and down to clean cloth
        px, py, seen = xx.copy(), yy.copy(), np.zeros_like(xx)
        for i in range(1, 75):
            px, py = px + look(dx, px, py) * way * 1.6, py + look(dy, px, py) * way * 1.6
            w = (look(ok, px, py) > .98) * np.exp(-seen / 5) / i ** 1.5
            seen += w > 0
            got += look(calm, px, py) * w[..., None]
            sumw += w
    got = got / sumw[..., None]
    got = np.where((sumw > .001)[..., None], got, rest)
    got = blur(got, 1.6)
    fine = x - blur(x, 1.6)                                  # give the filled parts the grain of the poster
    grain = np.roll(fine, (97, 61), (0, 1)) * (1 - np.roll(word, (97, 61), (0, 1)))[..., None]
    grain = np.clip(grain, -14, 14)
    m = np.clip(blur(word, 1.2), 0, 1)[..., None]
    return np.clip((x * (1 - m) + (got + grain) * m) * 1.07, 0, 255)


if __name__ == '__main__':
    for slug in POSTER:
        im = Image.fromarray(clean(slug).astype(np.uint8)).resize((960, 1200), Image.LANCZOS)
        if len(sys.argv) > 2:
            im.save(f'{sys.argv[2]}/{slug}-group.jpg', quality=93)
            continue
        d = f'{REPO}/public/media/products/{slug}'
        os.makedirs(d, exist_ok=True)
        im.save(f'{d}/jiajan-{slug}-group-960.webp', quality=82, method=6)
        im.resize((480, 600), Image.LANCZOS).save(f'{d}/jiajan-{slug}-group-480.webp', quality=80, method=6)
        wide = im.resize((1200, 1500), Image.LANCZOS)
        wide.crop((0, 690, 1200, 1320)).save(f'{d}/jiajan-{slug}-share.jpg', quality=85)
