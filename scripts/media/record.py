"""Write media/assets.csv and media/photos.csv: which photo became which picture. usage: record.py WORK REPO"""
import csv, json, os, sys
WORK, REPO = sys.argv[1], sys.argv[2]
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from photos import PHOTOS
from shots import SHOTS
from soaps import PHOTO, SOAP_VIEWS
from views import VIEWS

FOLDER = {'W': 'WhatsApp Unknown 2026-12-19 at 11.38.41 AM', 'D': 'Jia jan Products (Google Drive)'}
photo = {p['key']: p for p in json.load(open(f'{WORK}/audit.json'))}
source = {(slug, view): key for slug, view, key, _ in SHOTS}
source['shankupushpam-shampoo', 'front'] = 'D68'  # traced out of the group photo, see finish.py
owner = {key: slug for slug, ks in PHOTOS.items() for key in ks}
SMALLER = dict(W01='D67', W02='D66', W03='D68', W04='D64', W05='D63', W06='D65', W09='D62')  # WhatsApp copy -> full-size original
BURST = {'D02': 'D01', 'D31': 'D32', 'D35': 'D36', 'D37': 'D38', 'D06': 'D07', 'W78': 'W79'}
SOFT = 'W14 W53 W37 W42 W10 W36 W50 W23'.split()
OLD = {s: f'jars/{s}.webp' for s in ('classic-red', 'velvet-red', 'dusty-rose', 'redwood', 'wild-ruby')}
OLD |= {s: f'soaps/{s}.webp' for s in ('charcoal', 'papaya', 'ramacham', 'shankupushpam')}

source['velvet-red', 'open'] = 'W62'  # in front of the closed jars of W49, see velvetjar.py

def where(name): return f'assets/cutouts/jiajan-{name}.webp'
used, rows = {}, []
for slug, views in VIEWS.items():
    for i, v in enumerate(views):
        view, label, cut, style = v[:4]
        key = source[slug, cut]; used.setdefault(key, []).append(f'{slug}/{view}')
        src, folder, master = photo[key]['file'], FOLDER[key[0]], where(f'{slug}-{cut}')
        if (slug, cut) == ('velvet-red', 'open'): src += ' + ' + photo['W49']['file']
        base = f'public/media/products/{slug}/jiajan-{slug}-{view}'
        files = [master, f'{base}-960.webp', f'{base}-480.webp']
        for f in files: assert os.path.exists(f'{REPO}/{f}'), f
        rows.append([slug, view, label, style, folder, src, *files, 'assets/previous-site-media/' + OLD[slug] if i == 0 and slug in OLD else ''])
def soap(slug, view, label, folder, src, master, first):
    base = f'public/media/products/{slug}/jiajan-{slug}-{view}'
    files = [master, f'{base}-960.webp', f'{base}-480.webp']
    for f in files: assert os.path.exists(f'{REPO}/{f}'), f
    rows.append([slug, view, label, 'satin', folder, src, *files, 'assets/previous-site-media/' + OLD[slug] if first and slug in OLD else ''])
for slug, views in SOAP_VIEWS.items():
    for i, (view, v) in enumerate(views.items()):
        key = PHOTO[f'{slug}-{view}'][0]; used.setdefault(key, []).append(f'{slug}/{view}')
        soap(slug, view, v[0], FOLDER[key[0]], photo[key]['file'], where(f'{slug}-{view}'), i == 0)
for slug, n in (('papaya', 5), ('ramacham', 4)): soap(slug, 'group', 'Bars together', 'owner posters', f'assets/posters/{n}.jpg', where(f'{slug}-{slug}-previous'), True)
os.makedirs(f'{REPO}/media', exist_ok=True)
with open(f'{REPO}/media/assets.csv', 'w', newline='', encoding='utf-8-sig') as f:
    w = csv.writer(f); w.writerow('product,view,label,set,source folder,source photo,cutout,picture 960x1200,picture 480x600,replaces'.split(',')); w.writerows(rows)
with open(f'{REPO}/media/photos.csv', 'w', newline='', encoding='utf-8-sig') as f:
    w = csv.writer(f); w.writerow('id,folder,file,width,height,sharpness,product,used for,note'.split(','))
    for key, p in sorted(photo.items()):
        note = [f'smaller copy of {SMALLER.get(key)}'] * (key in SMALLER) + [f'almost the same as {BURST.get(key)}'] * (key in BURST) + ['soft focus'] * (key in SOFT)
        w.writerow([key, FOLDER[key[0]], p['file'], p['w'], p['h'], p['sharp'], owner[key], ' '.join(used.get(key, [])), '; '.join(note)])
print(len(rows), 'pictures;', len(photo), 'photos,', len(used), 'used')
