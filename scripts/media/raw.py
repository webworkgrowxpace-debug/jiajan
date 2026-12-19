# Re-run the cutout for the weak shots, but keep the graded crop and the raw mask, so edges can be repaired by hand.
import sys, os, json
OUT, W, D, part, parts = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5])
os.environ['U2NET_HOME'] = OUT + '/models'; os.environ['OMP_NUM_THREADS'] = '2'
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from shots import SHOTS
import numpy as np, cv2, pillow_heif
from PIL import Image, ImageOps
from rembg import new_session, remove
pillow_heif.register_heif_opener()
FIX = ['bare-glow__open', 'bare-glow__stack', 'beetroot-glow__open', 'beetroot-glow__stack', 'lavender-perfume__open', 'lavender-perfume__lid',
       'classic-red__stack', 'classic-red__label', 'chembarathi-shampoo__group', 'shankupushpam-shampoo__group', 'dish-wash__front', 'dish-wash__back', 'dish-wash__group',
       'laundry-liquid__group', 'shankupushpam__group', 'vine-wash__green', 'vine-wash__amber', 'vine-wash__dark', 'sandal-multani__group',
       'aloe-goat-milk__tag', 'aloe-goat-milk__group', 'neem-kasthurimanjal__group', 'baby-care__tag', 'velvet-red__jar']
A = {x['key']: x for x in json.load(open(OUT + '/audit.json'))}; SRC = {'W': W, 'D': D}
s = new_session('isnet-general-use'); os.makedirs(OUT + '/raw', exist_ok=True)
mask = lambda im: np.array(remove(im, session=s, only_mask=True)).astype(np.float32) / 255
todo = [x for x in SHOTS if f'{x[0]}__{x[1]}' in FIX]
for i, (slug, view, key, reg) in enumerate(todo):
    n = f'{slug}__{view}'
    if i % parts != part or os.path.exists(f'{OUT}/raw/{n}.png'): continue
    im = ImageOps.exif_transpose(Image.open(os.path.join(SRC[key[0]], A[key]['file']))).convert('RGB'); w, h = im.size
    im = im.crop((int(reg[0]*w), int(reg[1]*h), int(reg[2]*w), int(reg[3]*h))); w, h = im.size
    sm = im.copy(); sm.thumbnail((1100, 1100)); m = mask(sm)
    ys, xs = np.where(m > .25); k = w / sm.width; pad = .06 * max(np.ptp(xs), np.ptp(ys))
    c = im.crop((int(max(0, (xs.min()-pad)*k)), int(max(0, (ys.min()-pad)*k)), int(min(w, (xs.max()+pad)*k)), int(min(h, (ys.max()+pad)*k))))
    if max(c.size) > 2200: c.thumbnail((2200, 2200), Image.LANCZOS)
    m2 = mask(c)
    full = np.array(sm).astype(np.float32); hsv = cv2.cvtColor(np.array(sm), cv2.COLOR_RGB2HSV)
    cloth = (m < .02) & (hsv[..., 2] > 135) & (hsv[..., 1] < 45) & (np.arange(sm.height)[:, None] > sm.height*.45)
    gain = np.ones(3)
    if cloth.sum() > 3000:
        ref = np.median(full[cloth], axis=0); gain = np.clip(np.clip(232/ref.mean(), 1, 1.22)*(ref.mean()/ref), .86, 1.34)
    x = np.array(c).astype(np.float32)*gain; x = np.where(x > 225, 225+30*(1-np.exp(-(x-225)/30)), x)
    Image.fromarray(np.clip(x, 0, 255).astype(np.uint8)).save(f'{OUT}/raw/{n}.jpg', quality=96, subsampling=0)
    Image.fromarray((m2*255).astype(np.uint8)).save(f'{OUT}/raw/{n}.png')
    print(n, c.size, flush=True)
