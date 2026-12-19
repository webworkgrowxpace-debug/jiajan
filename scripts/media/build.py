"""Render the studio pictures from the cutouts (everything but the soaps). See scripts/media/README.md.
usage: build.py WORK REPO part parts [slugs | -] [sets]
"""
import sys, os, json
OUT, REPO, part, parts = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from sets import *
from views import *
cv2.setNumThreads(1)
BG.update(BGX)
W, H = 960, 1200
only = sys.argv[5].split(',') if len(sys.argv) > 5 and sys.argv[5] != '-' else None
MODES = sys.argv[6].split(',') if len(sys.argv) > 6 else None
cache = {}
def cut(slug, name):
    p = f'{OUT}/cut/{slug}__{name}.png'
    if not os.path.exists(p): p = f'{REPO}/assets/cutouts/jiajan-{slug}-{name}.webp'
    if p not in cache: cache[p] = load(p)
    return cache[p]
def picture(slug, mode, name, size, focus=.5, w=W, h=H, seed=0):
    bg, a = BG[slug], cut(slug, name)
    if mode == 'plinth':
        a = fit(a, w*.62, h*size); top = h*.835
        im = plinth(wall(w, h, bg, seed=seed), w/2, top, max(w*.31, a.shape[1]*.78), bg)
        return put(im, a, w/2, top + max(w*.31, a.shape[1]*.78)*.06, bg)
    if mode == 'stand':
        a = fit(a, w*.86, h*size); return put(wall(w, h, bg, seed=seed), a, w/2, h*(.80 if a.shape[0] < h*.5 else .88), bg)
    if mode == 'flat':
        a = fit(a, w*size, h*.80); return put(table(w, h, bg, seed), a, w/2, h/2 + a.shape[0]/2, bg, 'flat')
    if mode == 'hang':
        a = fit(a, w*.80, h*size); return put(wall(w, h, bg, 2.0, seed), a, w/2, a.shape[0] - 2, bg, 'hang')
    a = fit(a, w*size); y = h/2 + a.shape[0]*(1-focus)
    if a.shape[0]*(1-focus) < h/2: y = min(y, h*.93)
    return put(wall(w, h, bg, seed=seed), a, w/2, y, bg)
jobs = list(VIEWS.items()); meta = {}
for i, (slug, views) in enumerate(jobs):
    if only and slug not in only or i % parts != part: continue
    d = f'{REPO}/public/media/products/{slug}'; os.makedirs(d, exist_ok=True); os.makedirs(f'{REPO}/assets/cutouts', exist_ok=True)
    done = set()
    for j, v in enumerate(views):
        vid, label, name, mode, size = v[:5]
        if MODES and mode not in MODES: continue
        im = grain(picture(slug, mode, name, size, *(v[5:6] or (.5,)), seed=j))
        write(im, f'{d}/jiajan-{slug}-{vid}-960.webp', 82); write(cv2.resize(im, (480, 600), interpolation=cv2.INTER_AREA), f'{d}/jiajan-{slug}-{vid}-480.webp', 80)
        if name not in done and not MODES:
            done.add(name); m = fit(cut(slug, name), 1600, 2000) if max(cut(slug, name).shape) > 2000 else cut(slug, name)
            Image.fromarray(m.astype(np.uint8), 'RGBA').save(f'{REPO}/assets/cutouts/jiajan-{slug}-{name}.webp', quality=90, method=4)
    main = CUTOUT.get(slug, MAIN.get(slug, views[0][0])); name = next(v[2] for v in views if v[0] == main); a = cut(slug, name)
    big, small = fit(a, min(900, a.shape[1]), min(900, a.shape[0])), fit(a, 360, 360)
    if not MODES:
     for q, n in ((big, 'cutout'), (small, 'cutout-small')): Image.fromarray(q.astype(np.uint8), 'RGBA').save(f'{d}/jiajan-{slug}-{n}.webp', quality=84, method=6)
    bg = BG[slug]; s = fit(a, 620, 520); write(grain(put(wall(1200, 630, bg, .72), s, 600, 590, bg)), f'{d}/jiajan-{slug}-share.jpg', 84)
    meta[slug] = dict(bg=bg, main=MAIN.get(slug, views[0][0]), cutout=dict(width=big.shape[1], height=big.shape[0]), film=True, views=[dict(id=v[0], label=v[1]) for v in views])
    print(slug, len(views), flush=True)
json.dump(meta, open(f'{OUT}/meta{part}.json', 'w'))
if parts == 1 and meta:  # tell the site what exists now
    p = f'{REPO}/src/data/media.json'; site = json.load(open(p, encoding='utf8')); site.update(meta)
    for s in meta: site[s]['film'] = os.path.exists(f'{REPO}/public/media/products/{s}/jiajan-{s}.mp4')
    json.dump(site, open(p, 'w', encoding='utf8', newline='\n'), indent=1, ensure_ascii=False)
