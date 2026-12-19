"""Soap films, 720x900, 6 s, silent, looping. The light glides over the satin while the camera moves in.
The soap itself is the same real cutout as in the pictures.
usage: soapfilm.py WORK REPO part parts [slugs]
"""
import os
import subprocess
import sys

import cv2
import imageio_ffmpeg
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from posters import POSTER, clean
from satin import cloth, light, tone
from soappics import blur, grade, lay, place
from soaps import SATIN, SOAP_VIEWS

cv2.setNumThreads(1)
WORK, REPO, part, parts = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
only = sys.argv[5].split(',') if len(sys.argv) > 5 else None
w, h, fps, N, RW, RH = 720, 900, 25, 150, 800, 1000
SECOND = {'shankupushpam': 'tag', 'charcoal': 'angle', 'aloe-goat-milk': 'group', 'sandal-multani': 'side', 'baby-care': 'group', 'coffee-honey': 'group', 'redsandal-almond': 'angle', 'neem-kasthurimanjal': 'angle'}
yy, xx = np.mgrid[0:RH, 0:RW].astype(np.float32)
weave = np.random.RandomState(4).normal(0, 1, (RH, RW)).astype(np.float32)
weave = (weave * .5 + blur(weave, 1) * 1.2)[..., None] * 2.0
diag = (xx + yy * .5) / (RW + RH * .5)


def soap_layers(slug, view):
    _, size, cx, cy, turn, real_ok, seed, angle, folds = SOAP_VIEWS[slug][view]
    col, al, real, ow, oh = place(WORK, f'{slug}-{view}', RW, RH, size, cx, cy, turn)
    tint = SATIN[slug]
    z = cv2.copyMakeBorder(cloth(RW // 2, RH // 2, seed, angle, folds, flat=(cx, cy, ow / RW * .56, oh / RH * .58)), 12, 12, 12, 12, cv2.BORDER_REFLECT_101)
    col = grade(col, al, tint, cx * RW, cy * RH, ow / 2, oh / 2)
    white, black = np.full((RH, RW, 3), 255, np.float32), np.zeros((RH, RW, 3), np.float32)
    add = lay(black, col, al, real, tint, ow, oh, real_ok)                    # what is laid on top
    keep = (lay(white, col, al, real, tint, ow, oh, real_ok) - add) / 255      # how much cloth shows through
    pool = 1.10 - .34 * np.clip(((xx / RW - .44) / .72) ** 2 + ((yy / RH - .42) / .72) ** 2, 0, 1.4)

    def frame(t):
        b = light(z, az=-128 + 34 * np.sin(2 * np.pi * t), el=40 + 5 * np.cos(2 * np.pi * t))[12:-12, 12:-12]
        b = cv2.resize(b, (RW, RH), interpolation=cv2.INTER_CUBIC)
        im = tone(b * pool, tint) * keep + add
        band = np.exp(-((diag - (-.2 + 1.4 * ((t * 2) % 1))) / .07) ** 2) * al * .13
        return im + (255 - im) * band[..., None]
    return frame


def poster_layers(slug):
    im = cv2.resize(clean(slug).astype(np.float32), (RW, RH), interpolation=cv2.INTER_AREA)
    glow = np.clip((im.mean(2) - 70) / 120, 0, 1)

    def frame(t):
        band = np.exp(-((diag - (-.2 + 1.4 * t)) / .16) ** 2) * glow * .22
        return im * (.97 + .03 * np.cos(2 * np.pi * t)) + (255 - im) * band[..., None]
    return frame


def camera(im, zoom, fx, fy):
    k = w / RW * zoom
    m = np.float32([[k, 0, w / 2 - k * fx * RW], [0, k, h / 2 - k * fy * RH]])
    lim = lambda o, full, part_: min(0, max(part_ - full, o))
    m[0, 2], m[1, 2] = lim(m[0, 2], k * RW, w), lim(m[1, 2], k * RH, h)
    return cv2.warpAffine(im, m, (w, h), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE)


jobs = list(SOAP_VIEWS) + list(POSTER)
for i, slug in enumerate(jobs):
    if only and slug not in only or i % parts != part:
        continue
    if slug in POSTER:
        A = B = poster_layers(slug)
        pathA, pathB = lambda e: (1.0 + .10 * e, .5, .5 + .06 * e), lambda e: (1.62 - .10 * e, .30, .72)
    else:
        A, B = soap_layers(slug, next(iter(SOAP_VIEWS[slug]))), soap_layers(slug, SECOND[slug])
        pathA, pathB = lambda e: (1.02 + .12 * e, .5, .5), lambda e: (1.16 - .10 * e, .5 + .02 * (e - .5), .52)
    out = f'{REPO}/public/media/products/{slug}/jiajan-{slug}.mp4'
    p = subprocess.Popen([imageio_ffmpeg.get_ffmpeg_exe(), '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{w}x{h}', '-r', str(fps), '-i', '-', '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '25', '-threads', '1', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-metadata', f'title=JiaJan {slug}', out], stdin=subprocess.PIPE)
    X, half = 16, N // 2
    ease = lambda t: t * t * (3 - 2 * t)
    shot = lambda fn, path, g, f: camera(fn((f % N) / N), *path(.4 * g + .6 * ease(g)))
    a = lambda g, f: shot(A, pathA, (g + X) / (half + 2 * X), f)
    b = lambda g, f: shot(B, pathB, (g - half + X) / (half + 2 * X), f)
    for f in range(N):
        if f < half - X // 2: im = a(f, f)
        elif f < half + X // 2: k = ease((f - half + X / 2 + .5) / X); im = a(f, f) * (1 - k) + b(f, f) * k
        elif f < N - X: im = b(f, f)
        else: k = ease((f - N + X + .5) / X); im = b(f, f) * (1 - k) + a(f - N, f) * k
        p.stdin.write(np.clip(im + weave[:h, :w], 0, 255).astype(np.uint8).tobytes())
    p.stdin.close(); p.wait()
    print(slug, os.path.getsize(out) // 1024, 'KB', flush=True)
