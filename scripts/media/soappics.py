"""Lay the cut-out soaps on satin. The soap is always the real photo: it is scaled, turned and lit, never redrawn.
usage: soappics.py WORK REPO part parts [names] [preview]
"""
import os
import sys

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from satin import rgb, satin
from soaps import SATIN, SOAP_VIEWS, TRACE

cv2.setNumThreads(1)
W, H = 960, 1200
blur = lambda a, s: cv2.GaussianBlur(a, (0, 0), max(.3, s))


def curve(pts, n=8):
    """Smooth closed line through the traced points."""
    p = np.array(pts, np.float32)
    a, b, c, d = np.roll(p, 1, 0), p, np.roll(p, -1, 0), np.roll(p, -2, 0)
    t = np.linspace(0, 1, n, endpoint=False)[:, None, None]
    q = .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3)
    return q.transpose(1, 0, 2).reshape(-1, 2)


def poly(shape, pts, zoom, soft):
    x0, y0, k = zoom
    pts = curve(pts) if len(pts) > 8 else pts
    m = np.zeros(shape, np.uint8)
    cv2.fillPoly(m, [np.array([[(x0 + p[0] / k) * 16, (y0 + p[1] / k) * 16] for p in pts], np.int32)], 255, cv2.LINE_AA, 4)
    return blur(m.astype(np.float32) / 255, soft)


def guided(a, g, r, eps):
    """Snap a soft mask to the edges in the photo."""
    box = lambda q: cv2.blur(q, (r, r))
    ma, mg = box(a), box(g)
    k = (box(a * g) - ma * mg) / (box(g * g) - mg * mg + eps)
    return np.clip(box(k) * g + box(ma - k * mg), 0, 1)


def load(work, n):
    """Returns the soap (colour, alpha) and the shadow it threw, cropped together."""
    x = np.array(Image.open(f'{work}/soap/{n}.jpg')).astype(np.float32)
    a = np.array(Image.open(f'{work}/soap/{n}-a.png')).astype(np.float32) / 255
    s = np.array(Image.open(f'{work}/soap/{n}-s.png')).astype(np.float32) / 200
    t, shape, soft = TRACE.get(n, {}), a.shape, max(.8, a.shape[1] / 1400)
    if 'only' in t:
        a = np.zeros_like(a)
        for p in t['only']:
            a = np.maximum(a, poly(shape, p, t['zoom'], soft))
    else:
        if t.get('paper'):                                  # see-through parts of the mask that are only cloth
            sat = x.max(2) - x.min(2)
            a = np.where((a < .85) & (s > .80) & (sat < 26), a * .12, a)
        a = np.maximum(a * .5, guided(a, x.mean(2) / 255, int(soft * 9) | 1, 1e-3))
        for p in t.get('add', []):
            a = np.maximum(a, poly(shape, p, t['zoom'], soft))
        for p in t.get('drop', []):
            a = a * (1 - poly(shape, p, t['zoom'], soft))
    a = np.clip((a - .22) / .60, 0, 1)
    hole = (a < .5).astype(np.uint8)                         # gaps inside the soap are soap, not cloth
    num, lab, st, _ = cv2.connectedComponentsWithStats(hole)
    for i in range(1, num):
        bx, by, bw, bh, area = st[i]
        if bx > 0 and by > 0 and bx + bw < shape[1] and by + bh < shape[0] and area < a.size * .006:
            spot = lab == i
            cloth = np.median(s[spot]) > .72 and np.median((x.max(2) - x.min(2))[spot]) < 30
            a[spot] = a[spot] if cloth else 1        # a loop of cord shows the cloth behind it
    num, lab, st, _ = cv2.connectedComponentsWithStats((a > .3).astype(np.uint8))
    big = st[1:, 4].max()
    a *= blur(np.isin(lab, [i for i in range(1, num) if st[i, 4] > big * .01]).astype(np.float32), 1)
    solid = cv2.erode((a > .95).astype(np.uint8), np.ones((3, 3), np.uint8)).astype(np.float32)
    num_, den = blur(x * solid[..., None], 3 * soft), blur(solid, 3 * soft)[..., None]
    inner = np.where(den > .02, num_ / np.maximum(den, .02), x)
    e = np.clip((.96 - a) / .5, 0, 1)[..., None] * .9
    x = x * (1 - e) + inner * e
    ys, xs = np.where(a > .2)
    pad = int(.22 * np.ptp(xs))
    s = cv2.copyMakeBorder(s, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=1)
    x = cv2.copyMakeBorder(x, pad, pad, pad, pad, cv2.BORDER_REPLICATE)
    a = cv2.copyMakeBorder(a, pad, pad, pad, pad, cv2.BORDER_CONSTANT, value=0)
    box = np.s_[ys.min():ys.max() + 2 * pad, xs.min():xs.max() + 2 * pad]
    return x[box], a[box], s[box], pad


def move(q, m, w, h, fill=0.0):
    return cv2.warpAffine(q, m, (w, h), flags=cv2.INTER_AREA if abs(m[0, 0]) + abs(m[0, 1]) < .5 else cv2.INTER_CUBIC, borderValue=(fill,) * 3)


def place(work, n, w, h, size, cx, cy, turn):
    """Scale and turn the soap into a w x h frame. size = width of the soap as a fraction of the frame."""
    x, a, s, pad = load(work, n)
    ah, aw = a.shape
    t = np.radians(turn)
    ys, xs = np.where(a > .4)
    px, py = xs - aw / 2, ys - ah / 2
    rx, ry = px * np.cos(t) - py * np.sin(t), px * np.sin(t) + py * np.cos(t)
    k = min(size * w / np.ptp(rx), h * .80 / np.ptp(ry))
    mx, my = (rx.min() + rx.max()) / 2, (ry.min() + ry.max()) / 2
    if k < .75:                                              # shrink cleanly before turning
        x, a, s = (blur(q, .45 / k) for q in (x, a, s))
    c, d = np.cos(t) * k, np.sin(t) * k
    m = np.float32([[c, -d, cx * w - mx * k - c * aw / 2 + d * ah / 2], [d, c, cy * h - my * k - d * aw / 2 - c * ah / 2]])
    al = np.clip(move(a, m, w, h), 0, 1)
    col = np.clip(move(x, m, w, h), 0, 255)
    return col, al, np.clip(move(s, m, w, h, 1.0), 0, 1.1), np.ptp(rx) * k, np.ptp(ry) * k


def grade(col, al, tint, cx, cy, rx, ry):
    """Match the soap to the light on the satin: brighter at the upper left, a little cloth colour in the shade."""
    h, w = al.shape
    sharp = col + (col - blur(col, 1.3)) * .55
    c = np.clip(sharp, 0, 255) / 255
    c = c * .72 + (c * c * (3 - 2 * c)) * .28                # gentle contrast
    g = c.mean(2, keepdims=True)
    c = np.clip(g + (c - g) * 1.08, 0, 1)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    d = np.clip(((x - cx) / rx * .62 + (y - cy) / ry * .78), -1, 1)[..., None]
    c = c * (1.0 - d * .13)
    edge = np.clip(1 - blur(al, 5), 0, 1)[..., None] * np.clip(d + .55, 0, 1.2)
    return np.clip(c * (1 - edge * .55) + c * (rgb(tint) / 255) * edge * .55, 0, 1) * 255


def lay(im, col, al, real, tint, ow, oh, use_real):
    """Shadows, then the soap."""
    h, w = al.shape
    k = (ow * oh) ** .5
    shift = lambda q, dx, dy: cv2.warpAffine(q, np.float32([[1, 0, dx], [0, 1, dy]]), (w, h))
    if use_real:
        inside = blur(al, k * .004)
        dist = cv2.distanceTransform((al < .5).astype(np.uint8), cv2.DIST_L2, 5)
        r = np.where(al > .5, 1, real)
        r = blur(r, 1.6) / np.maximum(blur(np.ones_like(r), 1.6), .01)
        dark = np.clip(1 - r - .035, 0, 1) / .965
        ys = np.where(al.max(1) > .5)[0]                      # only below the top of the soap: above it is the shop shelf
        down = np.clip((np.arange(h) - (ys[0] + oh * .30)) / (oh * .22), 0, 1)[:, None]
        dark = np.maximum(dark * down, inside * .5) * np.exp(-(dist / (k * .30)) ** 2)
        s = np.clip(dark * 1.25, 0, .9)
        cast = blur(shift(al, k * .07, k * .08), k * .05) * .58
        touch = blur(shift(al, k * .008, k * .014), k * .014) * .60
    else:
        s = np.zeros_like(al)
        cast = blur(shift(al, k * .075, k * .095), k * .055) * .62
        touch = blur(shift(al, k * .020, k * .028), k * .016) * .62
    s = 1 - (1 - s) * (1 - cast) * (1 - touch) * (1 - blur(al, k * .11) * .30)
    s = np.clip(s, 0, .93)[..., None]
    g = rgb(tint)
    im = im * (1 - s) + g * .10 * s
    return im * (1 - al[..., None]) + col * al[..., None]


def finish(im, seed=1):
    h, w = im.shape[:2]
    n = np.random.RandomState(seed).normal(0, 1, (h, w)).astype(np.float32)
    n = n * .6 + blur(n, .9) * 1.1
    return np.clip(im + n[..., None] * 2.1, 0, 255)


def picture(work, slug, view, w=W, h=H):
    _, size, cx, cy, turn, use_real, seed, angle, folds = SOAP_VIEWS[slug][view]
    col, al, real, ow, oh = place(work, f'{slug}-{view}', w, h, size, cx, cy, turn)
    tint = SATIN[slug]
    im = satin(w, h, tint, seed, angle, folds, flat=(cx, cy, ow / w * .56, oh / h * .58))
    col = grade(col, al, tint, cx * w, cy * h, ow / 2, oh / 2)
    return finish(lay(im, col, al, real, tint, ow, oh, use_real), seed)


def cutout(work, n, turn=0, size=1400, tint=None):
    """The soap alone on a clear background."""
    x, a, _, _ = load(work, n)
    k = min(1.0, size / max(a.shape))
    t = np.radians(turn)
    ah, aw = a.shape
    side = int((aw * abs(np.cos(t)) + ah * abs(np.sin(t))) * k) + 8, int((aw * abs(np.sin(t)) + ah * abs(np.cos(t))) * k) + 8
    c, d = np.cos(t) * k, np.sin(t) * k
    m = np.float32([[c, -d, side[0] / 2 - c * aw / 2 + d * ah / 2], [d, c, side[1] / 2 - d * aw / 2 - c * ah / 2]])
    al, col = np.clip(move(a, m, *side), 0, 1), np.clip(move(x, m, *side), 0, 255)
    ys, xs = np.where(al > .1)
    al, col = al[ys.min():ys.max() + 1, xs.min():xs.max() + 1], col[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    h, w = al.shape
    col = grade(col, al, tint or '#8a8a8a', w / 2, h / 2, w / 2, h / 2)
    return np.dstack([col, al * 255]).astype(np.float32)


def laid(rgba, pad=.16):
    """The same cutout with the soft shadow it throws on cloth, for the live satin on the site."""
    h, w = rgba.shape[:2]
    p = int(max(h, w) * pad)
    q = cv2.copyMakeBorder(rgba, p, p, p, p, cv2.BORDER_CONSTANT, value=(0, 0, 0, 0))
    al = q[..., 3] / 255
    k = (w * h) ** .5
    shift = lambda a, dx, dy: cv2.warpAffine(a, np.float32([[1, 0, dx], [0, 1, dy]]), (a.shape[1], a.shape[0]))
    s = 1 - (1 - blur(shift(al, k * .06, k * .085), k * .05) * .60) * (1 - blur(shift(al, k * .014, k * .022), k * .014) * .62)
    out = al + s * (1 - al)
    col = q[..., :3] * (al / np.maximum(out, 1e-3))[..., None]
    return np.dstack([col, out * 255])


def save(rgba, path, side, q=84):
    im = Image.fromarray(np.clip(rgba, 0, 255).astype(np.uint8), 'RGBA')
    im.thumbnail((side, side), Image.LANCZOS)
    im.save(path, quality=q, method=6)
    return im.size


def share(work, slug):
    """The wide picture shown when a link is shared."""
    view = next(iter(SOAP_VIEWS[slug]))
    old = SOAP_VIEWS[slug][view]
    SOAP_VIEWS[slug][view] = (old[0], old[1] * .546, .5, .5, *old[4:])
    im = picture(work, slug, view, 1200, 630)
    SOAP_VIEWS[slug][view] = old
    return im


if __name__ == '__main__':
    work, repo, part, parts = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
    only = sys.argv[5].split(',') if len(sys.argv) > 5 and sys.argv[5] != '-' else None
    preview = len(sys.argv) > 6
    jobs = [(s, v) for s, vs in SOAP_VIEWS.items() for v in vs]
    for i, (s, v) in enumerate(jobs):
        if only and s not in only and f'{s}-{v}' not in only or i % parts != part:
            continue
        im = Image.fromarray(picture(work, s, v).astype(np.uint8))
        if preview:
            os.makedirs(work + '/soapnew', exist_ok=True)
            im.save(f'{work}/soapnew/{s}-{v}.jpg', quality=93)
            continue
        d = f'{repo}/public/media/products/{s}'
        im.save(f'{d}/jiajan-{s}-{v}-960.webp', quality=82, method=6)
        im.resize((480, 600), Image.LANCZOS).save(f'{d}/jiajan-{s}-{v}-480.webp', quality=80, method=6)
        c = cutout(work, f'{s}-{v}', SOAP_VIEWS[s][v][4], tint=SATIN[s])
        save(c, f'{repo}/assets/cutouts/jiajan-{s}-{v}.webp', 1400, 90)
        if v == next(iter(SOAP_VIEWS[s])):                   # the first picture is the main one
            save(c, f'{d}/jiajan-{s}-cutout.webp', 900)
            save(c, f'{d}/jiajan-{s}-cutout-small.webp', 360)
            Image.fromarray(share(work, s).astype(np.uint8)).save(f'{d}/jiajan-{s}-share.jpg', quality=85)
        print(s, v, flush=True)
