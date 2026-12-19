"""Velvet Red's open jar in front of closed tint jars. usage: velvetjar.py WORK
In the photo of the open jar (W62) the jars behind it are lip balm. So the jar stands here in front of the closed
Lip & Cheek Tint jars of W49: same table, same light, same distance. Neither photo is recoloured or resized.
Reads WORK/cut/velvet-red__jar.png and WORK/cut/classic-red__open.png, writes WORK/cut/velvet-red__open.png.
"""
import sys

import cv2
import numpy as np
from PIL import Image

WORK = sys.argv[1]
AT = (133, 156)                      # top left of the jar, in pixels of the W49 cutout
FRONT = [(143, 168), (436, 457)]     # the jar that stood there


def load(name): return np.array(Image.open(f'{WORK}/cut/{name}.png').convert('RGBA')).astype(np.float32)


jar, g = load('velvet-red__jar'), load('classic-red__open')
g = cv2.copyMakeBorder(g, 0, 30, 0, 0, cv2.BORDER_CONSTANT, value=(0, 0, 0, 0))
h, w = g.shape[:2]
top = np.zeros_like(g)
top[AT[1]:AT[1] + jar.shape[0], AT[0]:AT[0] + jar.shape[1]] = jar
al = top[..., 3] / 255
solid = cv2.erode((al > .5).astype(np.uint8), np.ones((5, 5), np.uint8))
(x0, y0), (x1, y1) = FRONT
g[y1 - 88:, x0 - 2:x1 + 3, 3] = 0    # nothing of the jar that stood there may show below the new one
g[..., 3] *= 1 - solid
near = cv2.GaussianBlur(al, (0, 0), 7) * .35 * (1 - al)
g[..., :3] *= (1 - near)[..., None]
ga = g[..., 3] / 255 * (1 - al)
out = al + ga
col = (top[..., :3] * al[..., None] + g[..., :3] * ga[..., None]) / np.maximum(out, 1e-3)[..., None]
rgba = np.dstack([col.clip(0, 255), out * 255]).round().astype(np.uint8)
ys, xs = np.where(rgba[..., 3] > 25)
rgba = rgba[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
Image.fromarray(rgba).save(f'{WORK}/cut/velvet-red__open.png')
print(rgba.shape)
