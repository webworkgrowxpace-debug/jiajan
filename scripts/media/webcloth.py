"""The satin and the laid-down products the site itself uses.
usage: webcloth.py REPO [cloth | products]   (only the cloth, or only the products)
- cloth-map.webp: slope and shade of one cloth. The home page lights it live, in any colour.
- cloth.webp: the same cloth in grey, coloured with CSS where nothing moves.
- <product>-lay.webp: a cutout with its shadow, ready to lie on the cloth.
"""
import os
import sys

import cv2
import numpy as np
from PIL import Image

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from satin import cloth, light
from soappics import laid, save

REPO = sys.argv[1]
OUT = f'{REPO}/public/media/satin'
os.makedirs(OUT, exist_ok=True)

if 'products' not in sys.argv[2:]:
    W, H = 1600, 1200
    z = cv2.resize(cloth(800, 600, seed=31, angle=64, folds=3.4), (W, H), interpolation=cv2.INTER_CUBIC) * 2
    z = cv2.GaussianBlur(z, (0, 0), 5)
    gx, gy = cv2.Sobel(z, cv2.CV_32F, 1, 0, ksize=5) / 128, cv2.Sobel(z, cv2.CV_32F, 0, 1, ksize=5) / 128
    wide = cv2.GaussianBlur(z, (0, 0), W * .035)
    ao = np.clip(1 - np.clip((wide - z) / (W * .040), 0, 1) * .62, 0, 1)
    # Lossless and spread over the whole 0-255 range, or the soft folds show steps.
    REACH = 1.6
    print('steepest', float(np.abs(gx).max()), float(np.abs(gy).max()))
    pack = lambda g: np.clip(g / (2 * REACH) + .5, 0, 1)
    flat = cv2.resize(np.dstack([pack(gx), pack(gy), ao]), (800, 600), interpolation=cv2.INTER_AREA)
    Image.fromarray((flat * 255).round().astype(np.uint8)).save(f'{OUT}/cloth-map.webp', lossless=True, method=6)
    b = cv2.resize(light(cloth(800, 600, seed=31, angle=64, folds=3.4)), (W, H), interpolation=cv2.INTER_CUBIC)
    n = np.random.RandomState(2).normal(0, 1, (H, W)).astype(np.float32)
    b = .13 + .47 * np.clip((b - .10) * 1.02, 0, 1) ** .9 + cv2.GaussianBlur(n, (0, 0), 1) * .012
    Image.fromarray((np.clip(b, 0, 1) * 255).astype(np.uint8)).save(f'{OUT}/cloth.webp', quality=78, method=6)

if 'cloth' in sys.argv[2:]:
    sys.exit()

# The front jar of the open Classic Red group, on its own. Outline traced by hand, in pixels of that cutout.
JAR = np.float32([(455, 32), (640, 32), (780, 38), (835, 55), (872, 90), (893, 160), (903, 260), (912, 400), (917, 540), (915, 680), (908, 780), (890, 840), (855, 880), (800, 895),
                  (600, 897), (400, 893), (190, 893), (130, 880), (90, 845), (65, 800), (50, 720), (42, 600), (38, 440), (40, 280), (48, 160), (65, 110), (95, 78), (140, 58), (220, 42), (330, 36)]) / 3 + (130, 160)
a = np.array(Image.open(f'{REPO}/assets/cutouts/jiajan-classic-red-open.webp').convert('RGBA'))
m = np.zeros((a.shape[0] * 4, a.shape[1] * 4), np.uint8)
cv2.fillPoly(m, [(JAR * 4).astype(np.int32)], 255)
a[..., 3] = np.minimum(a[..., 3], cv2.resize(cv2.GaussianBlur(m, (0, 0), 5), a.shape[1::-1], interpolation=cv2.INTER_AREA))
(x0, y0), (x1, y1) = JAR.min(0).astype(int) - 2, JAR.max(0).astype(int) + 3
Image.fromarray(a[y0:y1, x0:x1]).save(f'{REPO}/assets/cutouts/jiajan-classic-red-jar.webp', quality=94, method=6)

# The products at the top of the home page: which cutout, and its longest side. Sizes go in src/data/stage.js.
LAY = {
    'strawberry-shower-gel': ('front', 1200), 'laundry-liquid': ('front', 1200), 'chembarathi-shampoo': ('front', 1200), 'shankupushpam-shampoo': ('front', 1200),
    'coffee-honey': ('front', 760), 'shankupushpam': ('front', 900), 'classic-red': ('jar', 760), 'lavender-perfume': ('lid', 760),
}
for slug, (view, side) in LAY.items():
    a = np.array(Image.open(f'{REPO}/assets/cutouts/jiajan-{slug}-{view}.webp').convert('RGBA')).astype(np.float32)
    k = min(1, side / max(a.shape[:2]))
    a = cv2.resize(a, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
    q = laid(a)
    size = save(q, f'{OUT}/{slug}-lay.webp', 2000, 82)
    print(slug, a.shape[1::-1], size, save(q, f'{OUT}/{slug}-lay-small.webp', round(max(size) * .6), 82), flush=True)
