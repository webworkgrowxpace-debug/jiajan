"""Draped satin for the soap pictures, in the mood of JiaJan's own posters.

The cloth is a height map: folds that sweep round the product and flatten under it.
It is lit like real satin, with one soft key light, folds that shade each other and a narrow sheen.
"""
import cv2
import numpy as np


def rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32)


def noise(h, w, cell, r):
    """Smooth noise, about -1 to 1, with features `cell` (fraction of the width) wide."""
    gh, gw = int(h / w / cell) + 4, int(1 / cell) + 4
    g = r.normal(0, 1, (gh, gw)).astype(np.float32)
    k = cell * w
    big = cv2.resize(g, (int(gw * k), int(gh * k)), interpolation=cv2.INTER_CUBIC)
    oy, ox = int(k), int(k)
    return big[oy:oy + h, ox:ox + w] * .8


def cloth(w, h, seed=0, angle=68, folds=4.2, flat=None, depth=1.0):
    """Height map. flat = (cx, cy, rx, ry) as fractions: the place where the product lies."""
    r = np.random.RandomState(seed)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32) / w
    a = np.radians(angle)
    warp1, warp2 = noise(h, w, .55, r), noise(h, w, .30, r)
    u = x * np.cos(a) + y * np.sin(a) + warp1 * .115 + warp2 * .028           # across the folds
    v = -x * np.sin(a) + y * np.cos(a) + noise(h, w, .6, r) * .1              # along them
    out = np.zeros((h, w), np.float32)
    soft = lambda q, lo: lo + np.log1p(np.exp((q - lo) * 5)) / 5               # never quite zero, no hard edge
    strength = soft(.62 + noise(h, w, .42, r) * .62, .08)
    for f, amp, k in ((folds, 1.0, 1.5), (folds * 1.9, .36, 1.9), (folds * 3.3, .10, 1.4)):
        s = np.sin(2 * np.pi * f * u + noise(h, w, .5, r) * 1.9 + np.sin(v * 5 + r.rand() * 6) * .5)
        out += np.exp(k * (s - 1)) * amp * soft(strength + noise(h, w, .35, r) * .3, .03) / f * folds
    if flat:
        cx, cy, rx, ry = flat
        d = np.sqrt(((x - cx) / rx) ** 2 + ((y * w / h - cy) / ry) ** 2)
        keep = 1 / (1 + np.exp(-(d - 1.18) / .13))
        low = cv2.GaussianBlur(out, (0, 0), w * .09)
        ring = np.exp(-((d - 1.32) / .20) ** 2) * .30                          # cloth pushed up round the weight
        out = out * (.10 + .90 * keep) + low * (1 - keep) * .18 + ring * strength
    out = cv2.GaussianBlur(out.astype(np.float32), (0, 0), w * .0055)
    return (out * .050 * w * depth / max(1, folds / 4.2)).astype(np.float32)


def light(z, az=-128, el=40, sheen=1.0):
    """Brightness of the cloth, 0-1, before colour."""
    h, w = z.shape
    gx, gy = cv2.Sobel(z, cv2.CV_32F, 1, 0, ksize=5) / 128, cv2.Sobel(z, cv2.CV_32F, 0, 1, ksize=5) / 128
    n = np.dstack([-gx, -gy, np.ones_like(z)])
    n /= np.linalg.norm(n, axis=2, keepdims=True)
    a, e = np.radians(az), np.radians(el)
    key = np.array([np.cos(a) * np.cos(e), np.sin(a) * np.cos(e), np.sin(e)], np.float32)
    dif = np.clip(n @ key, 0, 1)
    half = key + np.array([0, .25, 1], np.float32)
    half /= np.linalg.norm(half)
    nh = np.clip(n @ half, 0, 1)
    rim = np.array([.80, .25, .55], np.float32)
    rim /= np.linalg.norm(rim)
    spec = nh ** 46 * .46 + nh ** 12 * .30
    back = np.clip(n @ rim, 0, 1) ** 6 * .12
    # folds shade each other: walk towards the light and see whether the cloth rises above the ray
    sh = np.zeros_like(z)
    step, rise = w * .006, np.tan(e) * .78
    for i in range(1, 16):
        dx, dy = np.cos(a) * step * i, np.sin(a) * step * i
        q = cv2.warpAffine(z, np.float32([[1, 0, dx], [0, 1, dy]]), (w, h), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_REPLICATE)
        sh = np.maximum(sh, (q - z) - rise * step * i)
    sh = cv2.GaussianBlur(np.clip(sh / (w * .018), 0, 1), (0, 0), w * .007)
    wide = cv2.GaussianBlur(z, (0, 0), w * .035)
    ao = np.clip(1 - np.clip((wide - z) / (w * .040), 0, 1) * .55, 0, 1)
    b = (.10 + dif * .50 + spec * sheen * (1 - sh * .85)) * (1 - sh * .45) * ao + back
    return np.where(b > .7, .7 + .45 * (1 - np.exp(-(b - .7) / .45)), b)        # highlights roll off softly


def tone(b, hexc, bright=1.0):
    """Map brightness to one cloth colour: deep and rich in the folds, pale only on the sheen."""
    c = rgb(hexc)
    g = float(c.mean())
    deep = np.clip((c - g) * 1.15 + g, 0, 255) * .16
    mid = np.clip((c - g) * 1.12 + g, 0, 255) * .62
    top = c + (255 - c) * .55
    xs = np.array([0, .28, .62, 1.12], np.float32)
    b = np.clip(b * bright, 0, 1.12)
    return np.dstack([np.interp(b, xs, [deep[i], mid[i], c[i], top[i]]) for i in range(3)]).astype(np.float32)


def satin(w, h, hexc, seed=0, angle=68, folds=4.2, flat=None, depth=1.0, bright=1.0, sheen=1.0, vignette=.34):
    k = 1 if w <= 1000 else w / 1000
    sw, shh = int(w / k), int(h / k)
    z = cv2.copyMakeBorder(cloth(sw, shh, seed, angle, folds, flat, depth), 12, 12, 12, 12, cv2.BORDER_REFLECT_101)
    b = light(z, sheen=sheen)[12:-12, 12:-12]
    if k > 1:
        b = cv2.resize(b, (w, h), interpolation=cv2.INTER_CUBIC)
    y, x = np.mgrid[0:h, 0:w].astype(np.float32)
    u, v = x / w, y / h
    pool = 1.10 - vignette * np.clip(((u - .44) / .72) ** 2 + ((v - .42) / .72) ** 2, 0, 1.4)   # light falls in the middle
    im = tone(b * pool, hexc, bright)
    weave = np.random.RandomState(seed + 9).normal(0, 1, (h, w)).astype(np.float32)
    weave = weave * .55 + cv2.GaussianBlur(weave, (0, 0), 1.1) * 1.3
    return np.clip(im * (1 + weave[..., None] * .016), 0, 255)
