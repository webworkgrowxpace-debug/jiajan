"""Studio sets for JiaJan product pictures.

Every product here is a cutout of a real photo. Only the set round it is drawn:
wall, floor, plinth, light and shadow. Products are scaled and lit, never redrawn.
"""
import cv2
import numpy as np
from PIL import Image

from studio import BG, fit, load, paste_mask, rgb  # noqa: F401


def grain(im, seed=1):
    n = np.random.RandomState(seed).normal(0, 1.0, im.shape[:2] + (1,)).astype(np.float32)
    return np.clip(im + n, 0, 255)


def window(w, h, seed=0):
    """Soft light from a window, as a 0-1 mask."""
    g = np.zeros((h, w), np.float32)
    ox = .5 + np.random.RandomState(seed).rand() * .08
    for i in range(2):
        for j in range(3):
            x0, y0 = (ox + i * .21) * w, (.05 + j * .185) * h
            k, p, s = .175 * w, .16 * h, .10 * h
            cv2.fillConvexPoly(g, np.array([[x0, y0 + s * .2], [x0 + k, y0 - s * .5], [x0 + k, y0 - s * .5 + p], [x0, y0 + s * .2 + p]], np.int32), 1)
    return cv2.GaussianBlur(g, (0, 0), w * .018)


def fern(w, h, seed=0):
    """Out-of-focus shadow of a frond at the top right, as a 0-1 mask."""
    r = np.random.RandomState(seed)
    g = np.zeros((h, w), np.float32)
    for base, ang, length in (((1.04, -.02), 2.45, .78), ((1.02, .30), 2.75, .55)):
        a = ang + (r.rand() - .5) * .16
        for t in np.linspace(.08, 1, 17):
            cx = (base[0] + np.cos(a) * length * t) * w
            cy = base[1] * h + np.sin(a) * length * t * w
            size = length * w * .24 * np.sin(np.pi * min(1, t * .86 + .12))
            for side in (-1, 1):
                b = a + side * .95
                c = (int(cx + np.cos(b) * size * .5), int(cy + np.sin(b) * size * .5))
                cv2.ellipse(g, c, (int(size * .52), max(2, int(size * .085))), np.degrees(b), 0, 360, 1, -1)
    return cv2.GaussianBlur(g, (0, 0), w * .011)


def wall(w, h, hexc, horizon=.66, seed=0):
    c = rgb(hexc)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    v, u = y / h, x / w
    t = (1 / (1 + np.exp(-(v - horizon) / .03)))[..., None]
    floor = np.clip(c * 1.05 + 8, 0, 255)
    im = c * (1 - t) + floor * t
    glow = np.exp(-(((u - .34) / .6) ** 2 + ((v - .28) / .45) ** 2))[..., None]
    im += (255 - im) * glow * .42
    im *= 1 - (np.exp(-((v - horizon) / .045) ** 2) * .05)[..., None]
    g = window(w, h, seed)[..., None] * (1 - t)
    im += (255 - im) * g * .42
    im *= 1 - (np.clip((u - .5) ** 2 * 1.2 + (v - .45) ** 2 * .8, 0, 1) * .22)[..., None]
    return im.astype(np.float32)


def table(w, h, hexc, seed=0):
    """Seen from above: a plain lit surface with a leaf shadow."""
    c = rgb(hexc)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    v, u = y / h, x / w
    im = np.ones((h, w, 3), np.float32) * c
    glow = np.exp(-(((u - .22) / .75) ** 2 + ((v - .16) / .75) ** 2))[..., None]
    im += (255 - im) * glow * .46
    im *= 1 - (np.clip(u * .5 + v * .6 - .45, 0, 1) * .16)[..., None]
    s = fern(w, h, seed)[..., None] * .17
    return im * (1 - s) + c * .42 * s


def plinth(im, cx, top, rx, hexc):
    """A low round stand. `top` is the middle of its top face."""
    h, w = im.shape[:2]
    ry, depth = rx * .17, rx * .34
    c = rgb(hexc)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    inside = lambda oy: ((x - cx) / rx) ** 2 + ((y - oy) / ry) ** 2
    soft = lambda d: np.clip((1 - d) * rx * .06, 0, 1)
    side = np.maximum(soft(inside(top + depth)), np.clip((rx - np.abs(x - cx)) * 1.2, 0, 1) * ((y > top) & (y < top + depth)))
    # shadow on the floor
    s = np.zeros((h, w), np.float32)
    cv2.ellipse(s, (int(cx + rx * .12), int(top + depth + ry * .25)), (int(rx * 1.08), int(ry * 1.02)), 0, 0, 360, 1, -1)
    s = cv2.GaussianBlur(s, (0, 0), rx * .07)[..., None] * .34
    im = im * (1 - s) + c * .3 * s
    k = (x - cx) / rx
    shade = (.93 - .30 * np.clip(k, -1, 1) ** 2 - .13 * k)[..., None]
    body = np.clip(c * 1.02 + 6, 0, 255) * shade
    im = im * (1 - side[..., None]) + body * side[..., None]
    face = soft(inside(top))[..., None]
    lit = np.clip(c + (255 - c) * (.62 - .16 * k[..., None]), 0, 255)
    return (im * (1 - face) + lit * face).astype(np.float32)


def put(im, a, cx, base, tint, mode='stand', light=1.0):
    """Place a cutout. mode: stand (on a surface), flat (from above), hang (from a cord)."""
    h, w = im.shape[:2]
    al = a[..., 3] / 255
    ah, aw = al.shape
    x, y = int(round(cx - aw / 2)), int(round(base - ah))
    dark = np.clip(rgb(tint) * .24, 0, 255)
    k = (aw * ah) ** .5
    if mode == 'flat':
        far = cv2.GaussianBlur(paste_mask(w, h, al, x + int(k * .055), y + int(k * .075)), (0, 0), k * .045) * .40
        near = cv2.GaussianBlur(paste_mask(w, h, al, x + int(k * .014), y + int(k * .020)), (0, 0), k * .012) * .42
        s = np.maximum(far, 0) + near * (1 - far)
    elif mode == 'hang':
        s = cv2.GaussianBlur(paste_mask(w, h, al, x + int(k * .12), y + int(k * .06)), (0, 0), k * .05) * .26
    else:
        hh = max(4, int(min(ah * .16, aw * .26)))
        sq = cv2.resize(al, (aw, hh), interpolation=cv2.INTER_AREA)
        dx = int(aw * .16)
        sh = np.zeros((hh, aw + dx), np.float32)
        for r in range(hh):
            o = int(dx * (1 - r / hh))
            sh[r, o:o + aw] = sq[r]
        cast = cv2.GaussianBlur(paste_mask(w, h, sh, x, int(base) - hh + int(hh * .12)), (0, 0), max(3, aw * .03)) * .40
        # contact: where the lowest part of the product meets the surface
        low = np.zeros((max(3, int(aw * .035)), aw), np.float32)
        cols = np.where(al > .5, np.arange(ah)[:, None], -1).max(0)
        on = np.clip(1 - (ah - cols) / max(1, ah * .055), 0, 1) * (cols >= 0)
        low[:] = on[None, :]
        con = cv2.GaussianBlur(paste_mask(w, h, low, x, int(base) - low.shape[0] // 2), (0, 0), max(1.6, aw * .011)) * .85
        # soft shade that follows the lower outline, so tilted and round things sit on the floor
        rows = np.arange(ah + hh)[:, None]
        near = ((rows > cols - ah * .05) & (rows < cols + ah * .028) & (cols >= 0)) * np.clip(1.05 - (ah - cols) / max(1, ah * .5), 0, 1)
        under = cv2.GaussianBlur(paste_mask(w, h, near.astype(np.float32), x + int(aw * .012), y), (0, 0), max(2.5, aw * .02)) * .62
        s = 1 - (1 - cast) * (1 - np.clip(con, 0, .8)) * (1 - np.clip(under, 0, .7))
    s = np.clip(s, 0, .85)[..., None]
    im = im * (1 - s) + dark * s
    m = paste_mask(w, h, al, x, y)[..., None]
    c = np.zeros_like(im)
    x0, x1, y0, y1 = max(0, x), min(w, x + aw), max(0, y), min(h, y + ah)
    if x1 > x0 and y1 > y0:
        c[y0:y1, x0:x1] = a[y0 - y:y1 - y, x0 - x:x1 - x, :3] * light
    return im * (1 - m) + np.clip(c, 0, 255) * m


def write(im, path, q=82):
    im = np.clip(im, 0, 255).astype(np.uint8)
    Image.fromarray(im).save(path, quality=q, **({'method': 6} if path.endswith('webp') else {'optimize': True, 'progressive': True}))
