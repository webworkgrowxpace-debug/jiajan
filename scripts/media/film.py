"""Short looping product films, 720x900, 6 s, silent. usage: film.py WORK REPO part parts [slugs]
The camera moves; the product is the same real cutout as in the pictures. Wall and product move at
different speeds, so there is real depth between them. Nothing turns, because no photo shows every side.
"""
import sys, os, subprocess, glob
args = sys.argv[:]
OUT, REPO, part, parts = args[1], args[2], int(args[3]), int(args[4])
only = args[5].split(',') if len(args) > 5 else None
sys.argv = ['build.py', OUT, REPO, '0', '1', 'none']          # reuse picture() without rendering anything
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import sets
HERE = os.path.dirname(os.path.abspath(__file__))
src = open(HERE + '/build.py', encoding='utf8').read().split('jobs = list')[0]
exec(src)
part, parts = int(args[3]), int(args[4]); only = args[5].split(',') if len(args) > 5 else None
import imageio_ffmpeg
FF = imageio_ffmpeg.get_ffmpeg_exe()
w, h, fps, N = 720, 900, 25, 150
RW, RH = 800, 1000
SECOND = {'bottle': 'detail'}

def layers(slug, v, zoom=1.0):
    mode, name, size, focus = v[3], v[2], v[4] * zoom, (v[5] if len(v) > 5 else .5)
    grabbed = {}
    orig_wall, orig_table, orig_paste = wall, table, sets.paste_mask
    keep = []
    def paste(W_, H_, a, x, y):
        m = orig_paste(W_, H_, a, x, y); keep.append(m); return m
    def gw(*a, **k): grabbed['base'] = orig_wall(*a, **k); return grabbed['base'].copy()
    def gt(*a, **k): grabbed['base'] = orig_table(*a, **k); return grabbed['base'].copy()
    globals()['wall'], globals()['table'], sets.paste_mask = gw, gt, paste
    try: full = picture(slug, mode, name, size, focus, RW, RH, 0)
    finally: globals()['wall'], globals()['table'], sets.paste_mask = orig_wall, orig_table, orig_paste
    base, prod = grabbed['base'], keep[-1]                     # the product mask is the last one pasted
    front = prod.copy()
    if mode == 'plinth':                                       # the stand belongs to the front layer
        a = fit(cut(slug, name), RW*.62, RH*size); rx = max(RW*.31, a.shape[1]*.78); top = RH*.835; ry, dep = rx*.17, rx*.34
        st = np.zeros((RH, RW), np.float32)
        for oy in (top, top + dep): cv2.ellipse(st, (int(RW/2), int(oy)), (int(rx), int(ry)), 0, 0, 360, 1, -1, cv2.LINE_AA)
        st[int(top):int(top+dep), int(RW/2-rx):int(RW/2+rx)+1] = 1
        front = np.maximum(front, st)
    shade = np.clip(full / np.maximum(base, 1), 0, 1.02)
    shade = np.where(front[..., None] > .02, 1, shade)
    return base, shade.astype(np.float32), (full*front[..., None]).astype(np.float32), front, prod

def warp(im, s, dx, dy, border=cv2.BORDER_REFLECT):
    k = w / RW * s
    M = np.float32([[k, 0, w/2 - k*RW/2 + dx], [0, k, h/2 - k*RH/2 + dy]])
    return cv2.warpAffine(im, M, (w, h), flags=cv2.INTER_LINEAR, borderMode=border, borderValue=0)

yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
diag = (xx + yy*.35) / (w + h*.35)
def shot(L, t, mode, way):
    """t runs 0..1 over the shot."""
    base, shade, full, front, prod = L
    e = t*t*(3 - 2*t)*.6 + t*.4
    if mode == 'detail': s1, s2, dx, dy = 1.04, 1.03, 0, (e - .5)*h*.075*way
    else:
        z = e if way > 0 else 1 - e
        s1, s2, dx, dy = 1.03 + .035*z, 1.0 + .095*z, (e - .5)*w*.030*way, -h*.010*z
    pin = cv2.BORDER_REPLICATE if mode == 'detail' else cv2.BORDER_CONSTANT
    im = warp(base, s1, -dx*.7, dy*.3)*warp(shade, s2, dx, dy, cv2.BORDER_REPLICATE)
    A = warp(front, s2, dx, dy, pin)[..., None]
    im = im*(1 - A) + warp(full, s2, dx, dy, pin)
    band = np.exp(-((diag - (-.25 + 1.5*np.clip((t - .12)/.62, 0, 1)))/.075)**2)
    glow = warp(prod, s2, dx, dy, pin)*band*.17
    return im + (255 - im)*glow[..., None]

ease = lambda t: t*t*(3 - 2*t)
todo = [(s, v) for s, v in VIEWS.items() if not only or s in only]
for i, (slug, views) in enumerate(todo):
    if i % parts != part: continue
    first = next(v for v in views if v[0] == MAIN.get(slug, views[0][0])); rest = [v for v in views if v is not first]
    second = next((v for v in rest if v[3] == 'detail'), rest[0] if rest else None)
    A = layers(slug, first)
    if second is None: second = first; B = layers(slug, first, 1.22 if first[3] == 'flat' else 1.12)
    else: B = layers(slug, second)
    out = f'{REPO}/public/media/products/{slug}/jiajan-{slug}.mp4'
    p = subprocess.Popen([FF, '-y', '-loglevel', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{w}x{h}', '-r', str(fps), '-i', '-', '-an', '-c:v', 'libx264', '-preset', 'medium', '-crf', '24', '-threads', '1', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-metadata', f'title=JiaJan {slug}', out], stdin=subprocess.PIPE)
    X, half = 16, N//2                                         # cross-fade length, cut point
    for f in range(N):
        a = lambda g: shot(A, (g + X)/(half + X*2), first[3], 1)
        b = lambda g: shot(B, (g - half + X)/(half + X*2), second[3], -1)
        if f < half - X//2: im = a(f)
        elif f < half + X//2: k = ease((f - half + X/2 + .5)/X); im = a(f)*(1 - k) + b(f)*k
        elif f < N - X: im = b(f)
        else: k = ease((f - N + X + .5)/X); im = b(f)*(1 - k) + a(f - N)*k
        p.stdin.write(np.clip(im, 0, 255).astype(np.uint8).tobytes())
    p.stdin.close(); p.wait(); print(slug, first[0], second[0], os.path.getsize(out)//1024, 'KB', flush=True); cache.clear()
if parts == 1:                                                 # tell the site the films exist
    p = f'{REPO}/src/data/media.json'; site = json.load(open(p, encoding='utf8'))
    for s, _ in todo:
        if s in site: site[s]['film'] = True
    json.dump(site, open(p, 'w', encoding='utf8', newline='\n'), indent=1, ensure_ascii=False)
