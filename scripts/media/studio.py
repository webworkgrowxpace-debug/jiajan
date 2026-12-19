import numpy as np, cv2
from PIL import Image
BG={'classic-red':'#F1CDC8','velvet-red':'#E9C0BE','dusty-rose':'#EED3CF','redwood':'#E6C2BA','wild-ruby':'#E0BAB6','bare-glow':'#F0E5C9','beetroot-glow':'#E3C3CC',
'vanilla-perfume':'#EBD8AE','lavender-perfume':'#DBCEEA','coffee-perfume':'#DDC6B5','chembarathi-shampoo':'#F1CCC2','shankupushpam-shampoo':'#CED5EF','magic-hair-oil':'#E7E0AC',
'rubia-ritual':'#F2D6CB','lavender-shower-gel':'#DCCFEC','strawberry-shower-gel':'#F7D0D4','herbal-hand-wash':'#F1DF9F','pearly-hand-wash':'#F7DDBD','dish-wash':'#DCEAB1',
'fabric-softener':'#C9E5EA','laundry-liquid':'#CFDDF3','shankupushpam':'#C8DFE2','charcoal':'#D8D6CF','vine-wash':'#DCE3C2','sandal-multani':'#EADCC9','aloe-goat-milk':'#D8EDC7',
'coffee-honey':'#F0D99F','redsandal-almond':'#ECC9AF','neem-kasthurimanjal':'#E0E2B1','baby-care':'#DDE9EE','papaya':'#F7D8A4','ramacham':'#D2E2D2'}
def rgb(h): return np.array([int(h[i:i+2],16) for i in (1,3,5)],np.float32)
def backdrop(w,h,hexc,horizon=.66,seed=0):
    c=rgb(hexc); y,x=np.mgrid[0:h,0:w].astype(np.float32); v=y/h; u=x/w
    wall=c*1.0; floor=np.clip(c*1.07+6,0,255); t=1/(1+np.exp(-(v-horizon)/.035))           # seamless sweep
    im=wall*(1-t[...,None])+floor*t[...,None]
    glow=np.exp(-(((u-.36)/.55)**2+((v-.30)/.42)**2)); im+= (255-im)*(glow*.50)[...,None]     # key light, upper left
    crease=np.exp(-((v-horizon)/.05)**2)*.055; im*=(1-crease)[...,None]
    vig=np.clip(((u-.5)**2*1.5+(v-.5)**2*.9),0,1); im*=(1-vig*.20)[...,None]
    # soft window light falling across the wall
    g=np.zeros((h,w),np.float32); rs=np.random.RandomState(seed); ox=.52+rs.rand()*.1
    for i in range(2):
        for j in range(3):
            x0=(ox+i*.2)*w; y0=(.06+j*.17)*h; k=.16*w; H=.145*h; sk=.10*h
            cv2.fillConvexPoly(g,np.array([[x0,y0+sk*.2],[x0+k,y0-sk*.5],[x0+k,y0-sk*.5+H],[x0,y0+sk*.2+H]],np.int32),1)
    g=cv2.GaussianBlur(g,(0,0),w*.022)*(1-t); im+=(255-im)*(g*.30)[...,None]
    n=np.random.RandomState(1).normal(0,1.1,(h,w,1)); return np.clip(im+n,0,255).astype(np.float32)
def load(p): return np.array(Image.open(p).convert('RGBA')).astype(np.float32)
def fit(a,w=None,h=None):
    k=min((w or 1e9)/a.shape[1],(h or 1e9)/a.shape[0]); s=(max(1,int(a.shape[1]*k)),max(1,int(a.shape[0]*k)))
    pm=a.copy(); pm[...,:3]*=a[...,3:]/255
    r=cv2.resize(pm,s,interpolation=cv2.INTER_AREA if k<1 else cv2.INTER_LANCZOS4); al=np.clip(r[...,3:],0,255)
    r[...,:3]=np.where(al>1,r[...,:3]/np.maximum(al,1)*255,0); r[...,3:]=al; r=np.clip(r,0,255)
    if k<1.6: 
        bl=cv2.GaussianBlur(r[...,:3],(0,0),1.1); r[...,:3]=np.clip(r[...,:3]+(r[...,:3]-bl)*.45,0,255)
    return r
def paste_mask(W,H,a,x,y):
    m=np.zeros((H,W),np.float32); h,w=a.shape; x0,y0=max(0,x),max(0,y); x1,y1=min(W,x+w),min(H,y+h)
    if x1>x0 and y1>y0: m[y0:y1,x0:x1]=a[y0-y:y1-y,x0-x:x1-x]
    return m
def shadow(W,H,al,x,y,tint,flat=True,hang=False):
    h,w=al.shape; base=y+h; s=np.zeros((H,W),np.float32)
    if hang:
        m=paste_mask(W,H,al,x+int(w*.10),y+int(h*.05)); return cv2.GaussianBlur(m,(0,0),w*.055)*.22
    k=.10 if flat else .20
    sq=cv2.resize(al,(w,max(3,int(h*k)))); dx=int(w*.10); hh=sq.shape[0]
    sh=np.zeros((hh,w+dx),np.float32)
    for r in range(hh): off=int(dx*(1-r/hh)); sh[r,off:off+w]=sq[r]
    far=paste_mask(W,H,sh,x,base-hh+int(hh*.18)); s=np.maximum(s,cv2.GaussianBlur(far,(0,0),max(3,w*.035))*.42)
    amb=paste_mask(W,H,cv2.resize(al,(int(w*1.05),max(3,int(h*k*.8)))),x-int(w*.025),base-int(h*k*.62)); s=s+cv2.GaussianBlur(amb,(0,0),max(4,w*.07))*.30
    low=al.copy(); low[:int(h*(.975 if flat else .62))]*=0
    con=paste_mask(W,H,low,x,y+max(2,int(h*.008))); s=s+cv2.GaussianBlur(con,(0,0),max(2,w*.012))*(.62 if flat else .5)
    return np.clip(s,0,.82)
def place(im,a,cx,base,tint,flat=True,hang=False,reflect=0):
    H,W=im.shape[:2]; cx=int(cx); base=int(base); al=a[...,3]/255; h,w=al.shape; x,y=int(cx-w/2),int(base-h)
    s=shadow(W,H,al,x,y,tint,flat,hang)[...,None]; dark=np.clip(rgb(tint)*.26,0,255)
    im=im*(1-s)+dark*s
    if reflect:
        fl=a[::-1]; n=int(h*.16); fade=(np.linspace(1,0,n)**1.7)[:,None]*reflect; m=paste_mask(W,H,al[::-1][:n]*fade,x,base)[...,None]
        c=np.zeros_like(im); x0,x1=max(0,x),min(W,x+w); y1=min(H,base+n); c[base:y1,x0:x1]=fl[:y1-base,x0-x:x1-x,:3]; m=cv2.GaussianBlur(m[...,0],(0,0),1.6)[...,None]
        im=im*(1-m)+c*m
    m=paste_mask(W,H,al,x,y)[...,None]; c=np.zeros_like(im); x0,x1=max(0,x),min(W,x+w); y0,y1=max(0,y),min(H,y+h); c[y0:y1,x0:x1]=a[y0-y:y1-y,x0-x:x1-x,:3]
    return im*(1-m)+c*m
def save(im,p,q=84): Image.fromarray(np.clip(im,0,255).astype(np.uint8)).save(p,quality=q,method=6)
