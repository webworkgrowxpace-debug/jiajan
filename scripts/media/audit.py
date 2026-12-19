import sys, os, json, hashlib, glob
from concurrent.futures import ProcessPoolExecutor
from PIL import Image, ImageOps
import pillow_heif, numpy as np, cv2
pillow_heif.register_heif_opener()
OUT=sys.argv[1]; SRC={'W':sys.argv[2],'D':sys.argv[3]}
def work(a):
    key,p=a
    b=open(p,'rb').read()
    im=ImageOps.exif_transpose(Image.open(p)).convert('RGB')
    w,h=im.size
    pv=im.copy(); pv.thumbnail((1600,1600),Image.LANCZOS); pv.save(f'{OUT}/prev/{key}.jpg',quality=90)
    g=np.array(pv.convert('L')); s=800/max(g.shape); g8=cv2.resize(g,None,fx=s,fy=s,interpolation=cv2.INTER_AREA)
    sharp=float(cv2.Laplacian(g8,cv2.CV_64F).var())
    d=np.array(im.convert('L').resize((17,16),Image.LANCZOS)).astype(int); bits=(d[:,1:]>d[:,:-1]).flatten()
    return dict(key=key,file=os.path.basename(p),w=w,h=h,kb=len(b)//1024,md5=hashlib.md5(b).hexdigest(),sharp=round(sharp),luma=round(float(g.mean())),dh=''.join('1' if x else '0' for x in bits))
if __name__=='__main__':
    jobs=[]
    for k,d in SRC.items():
        fs=sorted(f for f in os.listdir(d) if f.lower().endswith(('.jpg','.jpeg','.heic','.png')))
        jobs+=[(f'{k}{i+1:02d}',os.path.join(d,f)) for i,f in enumerate(fs)]
    with ProcessPoolExecutor(3) as ex: r=list(ex.map(work,jobs))
    json.dump(r,open(f'{OUT}/audit.json','w'),indent=1)
    from collections import Counter,defaultdict
    print(len(r),'images; sizes',Counter((x['w'],x['h']) for x in r).most_common(12))
    m=defaultdict(list)
    for x in r: m[x['md5']].append(x['key'])
    print('exact dup groups',[v for v in m.values() if len(v)>1])
    near=[]
    for i,a in enumerate(r):
        for b in r[i+1:]:
            dist=sum(c!=d for c,d in zip(a['dh'],b['dh']))
            if dist<=40: near.append((dist,a['key'],b['key']))
    print('near pairs',len(near),sorted(near)[:60])
    print('softest',[(x['key'],x['sharp']) for x in sorted(r,key=lambda x:x['sharp'])[:15]])
