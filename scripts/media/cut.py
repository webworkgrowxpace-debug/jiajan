import sys,os,json,time
OUT,W,D,part,parts=sys.argv[1],sys.argv[2],sys.argv[3],int(sys.argv[4]),int(sys.argv[5])
os.environ['U2NET_HOME']=OUT+'/models'; os.environ['OMP_NUM_THREADS']='2'
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from shots import SHOTS
import numpy as np, cv2, pillow_heif
from PIL import Image, ImageOps
from rembg import new_session, remove
pillow_heif.register_heif_opener()
A={x['key']:x for x in json.load(open(OUT+'/audit.json'))}; SRC={'W':W,'D':D}
s=new_session('isnet-general-use')
def mask(im): return np.array(remove(im,session=s,only_mask=True)).astype(np.float32)/255
def main_blob(m,frac=.04):
    n,l,st,_=cv2.connectedComponentsWithStats((m>.4).astype(np.uint8))
    if n<2: return np.ones_like(m)
    big=st[1:,4].max(); keep=np.isin(l,[i for i in range(1,n) if st[i,4]>big*frac]).astype(np.uint8)
    return cv2.dilate(keep,np.ones((15,15),np.uint8)).astype(np.float32)
for i,(slug,view,key,reg) in enumerate(SHOTS):
    if i%parts!=part: continue
    out=f'{OUT}/cut/{slug}__{view}.png'
    if os.path.exists(out): continue
    t=time.time()
    im=ImageOps.exif_transpose(Image.open(os.path.join(SRC[key[0]],A[key]['file']))).convert('RGB'); w,h=im.size
    im=im.crop((int(reg[0]*w),int(reg[1]*h),int(reg[2]*w),int(reg[3]*h))); w,h=im.size
    sm=im.copy(); sm.thumbnail((1100,1100)); m=mask(sm); m=m*main_blob(m)
    ys,xs=np.where(m>.4); k=w/sm.width; pad=.07*max(xs.max()-xs.min(),ys.max()-ys.min())
    b=[int(max(0,(xs.min()-pad)*k)),int(max(0,(ys.min()-pad)*k)),int(min(w,(xs.max()+pad)*k)),int(min(h,(ys.max()+pad)*k))]
    c=im.crop(b)
    if max(c.size)>2200: c.thumbnail((2200,2200),Image.LANCZOS)
    m2=mask(c); m2=m2*main_blob(m2)
    coarse=cv2.resize(m,(w,h))[b[1]:b[3],b[0]:b[2]]; coarse=cv2.resize(coarse,c.size)
    m2=np.where(cv2.dilate(coarse,np.ones((25,25)))<.05,0,m2)
    rgb=np.array(c).astype(np.float32)
    # white balance and exposure from the white cloth round the product
    full=np.array(sm).astype(np.float32); hsv=cv2.cvtColor(np.array(sm),cv2.COLOR_RGB2HSV)
    cloth=(m<.02)&(hsv[...,2]>135)&(hsv[...,1]<45)&(np.arange(sm.height)[:,None]>sm.height*.45)
    gain=np.ones(3)
    if cloth.sum()>3000:
        ref=np.median(full[cloth],axis=0); gain=np.clip(np.clip(232/ref.mean(),1,1.22)*(ref.mean()/ref),.86,1.34)
    x=rgb*gain; x=np.where(x>225,225+30*(1-np.exp(-(x-225)/30)),x)   # soft shoulder keeps highlights
    x=np.clip(x,0,255)
    a=np.clip((m2-.06)/.88,0,1)
    # pull edge colour from inside so no dark shelf or white cloth shows round the outline
    solid=(a>.93).astype(np.uint8); solid=cv2.erode(solid,np.ones((3,3),np.uint8))
    num=cv2.GaussianBlur(x*solid[...,None],(0,0),4); den=cv2.GaussianBlur(solid.astype(np.float32),(0,0),4)[...,None]
    inner=np.where(den>.02,num/np.maximum(den,.02),x); e=np.clip((.93-a)/.5,0,1)[...,None]*.85
    x=x*(1-e)+inner*e
    rgba=np.dstack([np.clip(x,0,255),a*255]).astype(np.uint8)
    ys,xs=np.where(a>.1); rgba=rgba[ys.min():ys.max()+1,xs.min():xs.max()+1]
    Image.fromarray(rgba,'RGBA').save(out)
    print(slug,view,key,rgba.shape[1],'x',rgba.shape[0],'gain',np.round(gain,2).tolist(),round(time.time()-t,1),'s',flush=True)
print('part done',part)
