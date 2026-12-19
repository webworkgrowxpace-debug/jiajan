"""Finish the weak cutouts from the graded crop and raw mask. Shapes are traced on the photo, in tenths of the crop.
add: solid product the model missed   drop: not product   keep: only this shape
base: below y0 only this outline counts (glass on white)   film: clear plastic, kept partly see-through
"""
import sys, os, glob
import numpy as np, cv2
from PIL import Image
OUT = sys.argv[1]
FIX = {
 'bare-glow__open': dict(add=[[(8.0,3.15),(9.15,3.2),(9.5,3.75),(9.93,4.9),(9.9,6.1),(9.75,6.2),(9.6,7.35),(8.3,7.4),(8.2,5)]],
    base=(.745, [(3.3,7.3),(3.32,8.79),(3.5,9.2),(3.9,9.39),(7.8,9.46),(8.25,9.2),(8.38,8.69),(8.45,7.3)])),
 'bare-glow__stack': dict(add=[[(7.7,3.0),(8.95,3.12),(9.3,3.9),(9.48,4.85),(9.4,5.95),(9.2,6.05),(9.0,6.92),(8.15,6.97),(8.1,5)]]),
 'beetroot-glow__stack': dict(add=[[(1.35,3.35),(2.4,3.15),(2.35,7.4),(1.0,7.4),(.75,6.0),(.62,4.8)],[(7.2,3.35),(8.6,3.35),(9.05,4.0),(9.47,4.75),(9.43,5.95),(9.15,6.1),(9.0,7.45),(7.3,7.45)]]),
 'beetroot-glow__open': {},
 'lavender-perfume__open': dict(base=(.76, [(3.55,7.4),(3.62,8.7),(3.8,9.155),(4.3,9.38),(7.8,9.44),(8.15,9.155),(8.3,8.59),(8.33,7.4)])),
 'lavender-perfume__lid': dict(add=[[(2.08,.71),(1.25,1.0),(.77,1.46),(.65,3.3),(.69,7.95),(.94,8.6),(1.44,9.12),(3.33,9.38),(7.67,9.42),(8.65,9.22),(9.1,8.6),(9.28,7.3),(9.4,3.3),(9.34,1.74),(9.0,1.26),(8.33,.96),(7.6,.82),(6.0,.72)]], keep=[(2.08,.71),(1.25,1.0),(.77,1.46),(.65,3.3),(.69,7.95),(.94,8.6),(1.44,9.12),(3.33,9.38),(7.67,9.42),(8.65,9.22),(9.1,8.6),(9.28,7.3),(9.4,3.3),(9.34,1.74),(9.0,1.26),(8.33,.96),(7.6,.82),(6.0,.72)]),
 'classic-red__stack': dict(base=(.715, [(2.71,6.96),(2.87,7.69),(3.14,8.24),(3.52,8.42),(3.95,8.44),(7.2,8.16),(7.525,7.96),(7.59,7.05)])),
 'chembarathi-shampoo__group': {}, 'shankupushpam-shampoo__group': {}, 'dish-wash__front': {}, 'dish-wash__back': {},
 'dish-wash__group': dict(drop=[[(6.3,.4),(7.37,.4),(7.35,1.31),(7.2,1.40),(6.935,1.55),(7.0,1.69),(7.045,1.935),(6.3,1.95)]]),
 'laundry-liquid__group': dict(drop=[[(6.3,0),(7.46,0),(7.45,.64),(7.33,.66),(6.95,.905),(7.04,1.05),(7.075,1.295),(6.3,1.315)]]),
 'shankupushpam__group': {}, 'sandal-multani__group': {}, 'aloe-goat-milk__tag': {}, 'aloe-goat-milk__group': {},
 'neem-kasthurimanjal__group': dict(add=[[(1.12,2.67),(4.3,2.42),(3.1,3.7),(4.05,6.4),(4.0,6.62),(.87,6.85),(.57,4.95)]]),
 'baby-care__tag': dict(add=[[(4.6,2.05),(4.95,2.7),(5.05,3.6),(5.2,4.4),(5.0,6.0),(4.9,7.3),(4.3,7.15),(3.85,6.75),(3.2,5.7),(2.95,4.9),(3.02,3.6),(3.4,2.5),(4.0,2.06)]],
    keep=[(2.7,3.3),(3.2,2.2),(4.1,1.9),(4.75,1.95),(5.15,2.6),(5.2,3.75),(6.2,3.5),(7.6,4.0),(8.3,5.5),(8.1,7.2),(7.2,8.3),(6.2,8.25),(6.5,9.5),(5.9,9.4),(5.2,8.0),(3.8,7.1),(3.0,5.85),(1.8,5.6),(1.8,5.0),(2.85,5.0)]),
 'vine-wash__green': dict(add=[[(1.37,3.44),(4.9,3.4),(4.68,5.53),(.76,5.58)]],
    hole=[[(2.13,2.17),(2.5,2.06),(3.0,2.15),(3.42,2.48),(3.6,2.95),(3.13,3.17),(2.63,3.29),(2.08,3.04),(1.93,2.66)],[(3.95,2.0),(4.4,1.5),(4.5,1.9),(4.6,2.1),(4.1,2.1)]],
    film=[(4.4,2.4),(6.4,2.2),(6.35,3.8),(7.5,4.85),(8.3,6.45),(9.3,8.4),(9.15,9.7),(6.7,9.75),(3.3,9.72),(1.75,9.4),(1.75,7.7),(2.02,6.45),(3.75,5.6)]),
 'vine-wash__amber': dict(add=[[(1.32,2.24),(5.9,1.85),(6.72,4.33),(1.82,4.95)]],
    film=[(4.4,.9),(6.5,1.1),(6.7,2.4),(7.3,4.5),(8.3,7.1),(9.25,8.4),(8.1,9.2),(7.9,9.4),(4.7,9.25),(2.6,9.05),(.78,8.65),(.78,8.2),(2.5,4.85),(4.7,2.3)]),
 'vine-wash__dark': dict(only=.40, add=[[(1.74,2.75),(4.4,1.75),(7.35,3.3),(3.72,5.45)],[(3.6,5.2),(3.55,7.1),(3.9,7.8),(3.8,8.5),(4.15,8.78),(4.6,8.83),(5.4,8.35),(6.3,8.52),(6.85,8.2),(7.0,7.1),(7.8,5.8),(7.75,4.1),(7.1,3.5),(5.5,4.2)]],
    film=[(5.3,.8),(6.6,1.1),(7.0,3.0),(7.9,4.0),(8.4,5.5),(8.55,6.5),(9.2,8.75),(6,9.0),(3,9.05),(.8,8.95),(1.65,6.3),(2.5,4.2),(4.5,2.0)]),
 # Only the open jar in front: the jars behind it are lip balm. See velvetjar.py.
 'velvet-red__jar': dict(add=[[(3.510,4.109),(3.938,4.061),(4.795,4.018),(6.079,4.018),(6.935,4.061),(7.363,4.096),(7.620,4.204),(7.812,4.399),(7.924,4.654),(7.979,4.974),(8.005,5.277),(8.044,5.709),(8.074,6.142),(8.091,6.574),(8.095,7.223),(8.086,7.872),(8.061,8.304),(8.027,8.694),(7.958,8.910),(7.830,9.092),(7.663,9.200),(7.363,9.273),(6.935,9.317),(6.293,9.351),(5.437,9.364),(4.366,9.338),(3.596,9.286),(3.296,9.243),(3.108,9.165),(2.979,9.035),(2.872,8.780),(2.821,8.391),(2.791,7.872),(2.787,7.223),(2.800,6.747),(2.830,6.228),(2.872,5.796),(2.915,5.363),(2.967,4.974),(3.014,4.654),(3.108,4.394),(3.296,4.196)]],
    keep=[(3.510,4.109),(3.938,4.061),(4.795,4.018),(6.079,4.018),(6.935,4.061),(7.363,4.096),(7.620,4.204),(7.812,4.399),(7.924,4.654),(7.979,4.974),(8.005,5.277),(8.044,5.709),(8.074,6.142),(8.091,6.574),(8.095,7.223),(8.086,7.872),(8.061,8.304),(8.027,8.694),(7.958,8.910),(7.830,9.092),(7.663,9.200),(7.363,9.273),(6.935,9.317),(6.293,9.351),(5.437,9.364),(4.366,9.338),(3.596,9.286),(3.296,9.243),(3.108,9.165),(2.979,9.035),(2.872,8.780),(2.821,8.391),(2.791,7.872),(2.787,7.223),(2.800,6.747),(2.830,6.228),(2.872,5.796),(2.915,5.363),(2.967,4.974),(3.014,4.654),(3.108,4.394),(3.296,4.196)]),
 'shankupushpam-shampoo__front': dict(src='shankupushpam-shampoo__group', keep=[(4.15,.75),(4.4,.55),(5.85,.55),(6.02,.75),(5.97,2.2),(6.8,2.34),(6.97,2.5),(6.92,3.25),(6.905,4.34),(6.895,5.37),(6.885,6.51),(6.875,7.32),(6.865,8.41),(6.86,9.0),(6.6,9.4),(5.2,9.5),(3.75,9.4),(3.43,9.0),(3.42,7.7),(3.33,4.8),(3.2,2.6),(3.33,2.36),(4.15,2.22)]),
}
def poly(shape, pts, soft=1.0):
    h, w = shape; k = 4
    m = np.zeros((h, w), np.uint8)
    cv2.fillPoly(m, [np.array([[p[0]*w/10*16, p[1]*h/10*16] for p in pts], np.int32)], 255, cv2.LINE_AA, 4)
    return cv2.GaussianBlur(m.astype(np.float32)/255, (0, 0), soft)
def fill(sol):
    f = sol.copy().astype(np.uint8); h, w = f.shape
    pad = np.zeros((h+2, w+2), np.uint8); pad[1:-1, 1:-1] = f; ff = pad.copy(); cv2.floodFill(ff, None, (0, 0), 2)
    return (ff[1:-1, 1:-1] != 2).astype(np.uint8)
ONLY = sys.argv[2].split(',') if len(sys.argv) > 2 else list(FIX)
for n, o in FIX.items():
    if n not in ONLY: continue
    src = o.get('src', n)
    x = np.array(Image.open(f'{OUT}/raw/{src}.jpg')).astype(np.float32); m = np.array(Image.open(f'{OUT}/raw/{src}.png')).astype(np.float32)/255
    H, W = m.shape; s = max(1.0, W/900)
    if 'only' in o: m[int(H*o['only']):] = 0
    for p in o.get('add', []): m = np.maximum(m, poly((H, W), p, s))
    if 'base' in o:
        y0 = int(o['base'][0]*H); m[y0:] = poly((H, W), o['base'][1], s)[y0:]
    for p in o.get('drop', []): m *= 1 - poly((H, W), p, s)
    if 'keep' in o: m *= poly((H, W), o['keep'], s)
    k = int(5*s)|1; sol = cv2.morphologyEx((m > .45).astype(np.uint8), cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    sol = fill(sol)
    num, lab, st, _ = cv2.connectedComponentsWithStats(sol); big = st[1:, 4].max()
    sol = np.isin(lab, [i for i in range(1, num) if st[i, 4] > big*.02]).astype(np.uint8)
    for p in o.get('hole', []): z = poly((H, W), p, s); m *= 1 - z; sol[z > .5] = 0
    inner = cv2.GaussianBlur(cv2.erode(sol, np.ones((3, 3), np.uint8)).astype(np.float32), (0, 0), .9*s)
    near = cv2.dilate(sol, np.ones((k, k), np.uint8))
    a = np.maximum(np.clip((m-.06)/.88, 0, 1)*near, inner)
    solid = cv2.erode((a > .95).astype(np.uint8), np.ones((3, 3), np.uint8)).astype(np.float32)
    nm, dn = cv2.GaussianBlur(x*solid[..., None], (0, 0), 3*s), cv2.GaussianBlur(solid, (0, 0), 3*s)[..., None]
    tint = np.where(dn > .02, nm/np.maximum(dn, .02), x); e = np.clip((.95-a)/.5, 0, 1)[..., None]*.85
    x = x*(1-e) + tint*e
    if 'film' in o:                                # clear bag: glints stay bright, the rest is faint
        raw = np.array(Image.open(f'{OUT}/raw/{src}.jpg')).astype(np.float32); f = poly((H, W), o['film'], s*1.5)
        lum = raw.mean(2); det = np.abs(lum - cv2.GaussianBlur(lum, (0, 0), 14*s)); fa = f*np.clip(.16 + det/70, 0, .62)
        grey = np.clip(.35*raw + .65*np.clip(lum*.35+165, 0, 250)[..., None], 0, 255)
        out = a + fa*(1-a); x = np.where(out[..., None] > 0, (x*a[..., None] + grey*(fa*(1-a))[..., None])/np.maximum(out, 1e-4)[..., None], x); a = out
    rgba = np.dstack([np.clip(x, 0, 255), a*255]).astype(np.uint8); ys, xs = np.where(a > .1)
    os.makedirs(OUT+'/cut', exist_ok=True); Image.fromarray(rgba[ys.min():ys.max()+1, xs.min():xs.max()+1], 'RGBA').save(f'{OUT}/cut/{n}.png')
names = ONLY; T = 440; C = 6; sh = Image.new('RGB', (C*T, -(-len(names)//C)*T), (225, 90, 200))
for i, n in enumerate(names):
    im = Image.open(f'{OUT}/cut/{n}.png'); im.thumbnail((T-12, T-12)); sh.paste(im, ((i % C)*T, (i//C)*T), im)
sh.save(OUT+'/sheets/fixed.jpg', quality=86)

# Cut away last, once, in pixels of the finished cutout: a Beetroot Glow jar behind Velvet Red, the shadow under Classic Red, the glass behind it.
AWAY = {
 'velvet-red__stack': [(216, 116), (215, 123), (214, 136), (213, 160), (214, 190), (215, 217), (216, 239), (218, 254), (219, 264), (219, 276), (193, 275), (164, 273), (121, 271), (93, 269), (70, 268), (59, 268), (59, 116)],
 'classic-red__label': [(182, 724), (263, 728), (335, 720), (415, 708), (479, 692), (504, 669), (606, 669), (606, 806), (144, 806), (144, 710)],
 'classic-red__angle': [(383, 85), (383, 181), (379, 202), (372, 231), (368, 258), (385, 260), (423, 239), (462, 219), (508, 208), (508, 85)],
}
for n, pts in AWAY.items():
    if n not in ONLY and len(sys.argv) > 2: continue
    a = np.array(Image.open(f'{OUT}/cut/{n}.png').convert('RGBA'))
    h, w = a.shape[:2]
    a[..., 3] = (a[..., 3] * (1 - poly((h, w), [(x*10/w, y*10/h) for x, y in pts], .7))).astype(np.uint8)
    ys, xs = np.where(a[..., 3] > 25)
    Image.fromarray(a[ys.min():ys.max()+1, xs.min():xs.max()+1]).save(f'{OUT}/cut/{n}.png')
