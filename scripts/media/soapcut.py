"""Soap photos: cut the soap out and keep the real shadow it threw on the white cloth.
usage: soapcut.py WORK WHATSAPP_FOLDER DRIVE_FOLDER part parts [names]
Writes WORK/soap/<name>.jpg (graded photo), -a.png (soap) and -s.png (shadow, 200 = none).
"""
import json
import os
import sys

OUT, part, parts = sys.argv[1], int(sys.argv[4]), int(sys.argv[5])
SRC = {'W': sys.argv[2], 'D': sys.argv[3]}
only = sys.argv[6].split(',') if len(sys.argv) > 6 else None
os.environ['U2NET_HOME'] = OUT + '/models'
os.environ['OMP_NUM_THREADS'] = '2'
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import cv2
import numpy as np
import pillow_heif
from PIL import Image, ImageOps
from rembg import new_session, remove
from soaps import PHOTO

pillow_heif.register_heif_opener()
A = {x['key']: x for x in json.load(open(OUT + '/audit.json'))}
ses = new_session('isnet-general-use')
os.makedirs(OUT + '/soap', exist_ok=True)
mask = lambda im: np.array(remove(im, session=ses, only_mask=True)).astype(np.float32) / 255

for i, (n, (key, box)) in enumerate(PHOTO.items()):
    if only and n not in only or i % parts != part:
        continue
    im = ImageOps.exif_transpose(Image.open(os.path.join(SRC[key[0]], A[key]['file']))).convert('RGB')
    w, h = im.size
    im = im.crop([int(q * d) for q, d in zip(box, (w, h, w, h))])
    if max(im.size) > 1800:
        im.thumbnail((1800, 1800), Image.LANCZOS)
    w, h = im.size
    x = np.array(im).astype(np.float32)
    m = mask(im)
    hsv = cv2.cvtColor(np.array(im), cv2.COLOR_RGB2HSV)
    near = cv2.dilate((m > .2).astype(np.uint8), np.ones((int(w * .05) | 1,) * 2, np.uint8))
    cloth = (hsv[..., 2] > 120) & (hsv[..., 1] < 46) & (near == 0)
    lum = x @ np.array([.30, .59, .11], np.float32)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u, v = xx / w - .5, yy / h - .5
    F = np.dstack([np.ones_like(u), u, v, u * u, v * v, u * v])
    ok = cloth.copy()
    for _ in range(4):                                   # the clean cloth, without its shadows
        pick = np.flatnonzero(ok)
        pick = pick[:: max(1, len(pick) // 60000)]
        coef, *_ = np.linalg.lstsq(F.reshape(-1, 6)[pick], np.log(lum.ravel()[pick] + 1), rcond=None)
        fit = np.exp(F @ coef) - 1
        ok = cloth & (lum > fit * .965)
    ref = np.median(x[ok], axis=0)
    gain = np.clip(np.clip(232 / ref.mean(), 1, 1.22) * ref.mean() / ref, .86, 1.34)
    g = x * gain
    g = np.where(g > 225, 225 + 30 * (1 - np.exp(-(g - 225) / 30)), g)
    paper = (hsv[..., 1] < 60) | (near > 0)
    s = np.clip(lum / np.maximum(fit, 1), 0, 1.25)
    s = np.where(paper, s, 1)
    Image.fromarray(np.clip(g, 0, 255).astype(np.uint8)).save(f'{OUT}/soap/{n}.jpg', quality=96, subsampling=0)
    Image.fromarray((m * 255).astype(np.uint8)).save(f'{OUT}/soap/{n}-a.png')
    Image.fromarray(np.clip(s * 200, 0, 255).astype(np.uint8)).save(f'{OUT}/soap/{n}-s.png')
    print(n, (w, h), 'cloth', round(float(cloth.mean()), 2), flush=True)
