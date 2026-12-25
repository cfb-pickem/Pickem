# tools/casino/downsart/woods.py: the photographed treelines behind Picky Downs (img/downs/woods-*.webp).
#   python3 woods.py get     download the panoramas from Poly Haven (CC0) into ./full
#   python3 woods.py day gold gray snow     project each onto a flat wall, take the sky out, join the ends, write ./out
# Needs numpy, scipy, pillow. Run it in an empty folder.
import numpy as np,sys,os
from PIL import Image
from scipy.ndimage import map_coordinates,gaussian_filter,distance_transform_edt as edt
W0=8192;F=W0/(2*np.pi)
def grab(name,cx,mode,half,ppu,top,bot,flip=False,H=None):
    im=np.asarray(Image.open(f'full/{name}.png'),'f4')/255   # rows: 1500 above the horizon
    w=int(2*half*ppu);h=int((top+bot)*ppu);X=(np.arange(w)+.5)/ppu-half;Y=top-(np.arange(h)+.5)/ppu
    X,Y=np.meshgrid(X,Y)
    if mode=='plane': ph=np.arctan(X);el=np.arctan(Y*np.cos(ph))
    else: ph=X;el=np.arctan(Y)
    sx=(cx+ph*F)%W0;sy=1500-el*F-.5
    im=np.concatenate([im,im[:,:4]],1);o=np.stack([map_coordinates(im[...,c],[sy,sx],order=1,mode='nearest') for c in range(3)],-1)
    return o[:,::-1] if flip else o
def join(P,ov):   # crossfade the pieces, and the end into the start
    n=len(P);w=sum(p[0].shape[1] for p in P)-ov*n;h=P[0][0].shape[0];C=np.zeros((h,w,3),'f4');A=np.zeros((h,w),'f4');T=np.zeros((h,w),'f4');x=0;rg=np.random.default_rng(9);N=gaussian_filter(rg.standard_normal((h,w)),(3.5,3.5));N/=N.std();N2=gaussian_filter(rg.standard_normal((h,w)),(26,14));N=(N*.10+N2/N2.std()*.16)
    for c,a in P:
        m=c.shape[1];r=np.ones(m,'f4');u=(np.arange(ov)+.5)/ov;u=u*u*(3-2*u);r[:ov]=u;r[-ov:]=u[::-1];ix=(x+np.arange(m))%w;sg=np.zeros(m,'f4');sg[:ov]=1;sg[-ov:]=-1;R=np.clip((r[None]-.5+N[:,ix]*sg[None]*(4*r*(1-r))[None])/.09+.5,1e-4,1);
        for q in (slice(0,m//2),slice(m//2,m)): C[:,ix[q]]+=(c*R[...,None])[:,q];A[:,ix[q]]+=(a*R)[:,q];T[:,ix[q]]+=R[:,q]
        x+=m-ov
    return C/T[...,None],A/T
def fit(C,A,W,H):
    z=lambda x:np.asarray(Image.fromarray(np.ascontiguousarray(x,'f4')).resize((W,H),Image.LANCZOS));pa=z(A);C=np.stack([z(C[...,k]) for k in range(3)],-1);return np.clip(C,0,1),np.clip(pa,0,1)
def save(C,A,f,q,aq=60):
    Image.fromarray((np.dstack([C,A])*255+.5).astype('u1'),'RGBA').save(f,quality=q,alpha_quality=aq,method=6,exact=True)
    print(f,C.shape,os.path.getsize(f)>>10,'KB','mean',C[A>.9].mean(0).round(3))
def look(C,A,f,sky=(.72,.80,.90)): Image.fromarray(((C*A[...,None]+np.array(sky)*(1-A[...,None]))*255).astype('u1')).save(f,quality=90)
def get():
    import json,io,urllib.request as U
    from concurrent.futures import ThreadPoolExecutor
    Image.MAX_IMAGE_PIXELS=None;os.makedirs('full',exist_ok=True)
    g=lambda u:U.urlopen(U.Request(u,headers={'User-Agent':'Mozilla/5.0'}),timeout=300).read()
    def f(k):
        t=json.loads(g(f'https://api.polyhaven.com/files/{k}'))['tonemapped'];i=Image.open(io.BytesIO(g(t['url']))).convert('RGB');W,H=i.size;i.crop((0,H//2-1500,W,H//2+300)).save(f'full/{k}.png');print(k,flush=True)
    with ThreadPoolExecutor(4) as p: list(p.map(f,['epping_forest_02','small_rural_road_02','gothic_manor_01','autumn_road','snowy_forest_path_02']))
def bkey(o,b0,soft,reach=90,mask=None):
    s=np.clip((o[...,2]-b0)/soft,0,1)
    if mask is not None: s=s*mask
    sure=gaussian_filter((s>.95).astype('f4'),4)>.7;d=edt(~sure);s=s*np.clip(2-d/reach,0,1);i=edt(~sure,return_distances=False,return_indices=True);S=gaussian_filter(o[i[0],i[1]],(10,10,0))
    a=1-s;C=np.clip((o-(1-a[...,None])*S)/np.maximum(a[...,None],.2),0,1);sol=a>.93;i=edt(~sol,return_distances=False,return_indices=True);N=gaussian_filter(o[i[0],i[1]],(4,4,0));k=np.clip((a-.6)/.35,0,1)[...,None]
    return C*k+N*(1-k),a
sat=lambda c,k:(lambda y:np.clip(y+(c-y)*k,0,1))((c@np.array([.3,.55,.15]))[...,None])
def soften(C,A,k,holes=None):   # a far wood seen through air: no black, and the pinpricks of sky between leaves painted over
    if holes is not None:
        m=np.clip((C[...,2]-holes)/.12,0,1)*(A>.5);ok=(m<.05)&(A>.9);i=edt(~ok,return_distances=False,return_indices=True);N=gaussian_filter(C[i[0],i[1]],(3,3,0));C=C*(1-m[...,None])+N*m[...,None]*1.12
    W=(A>.9).astype('f4');B=gaussian_filter(W,60)+1e-3;M=np.stack([gaussian_filter(C[...,c]*W,60)/B for c in range(3)],-1);L=(C@np.array([.3,.55,.15]))[...,None];Lm=(M@np.array([.3,.55,.15]))[...,None]
    q=np.clip(1-L/np.maximum(Lm*1.0,.05),0,1);return np.clip(C+(M-C)*k*q*(1.15),0,1)
which=sys.argv[1:];os.makedirs('out',exist_ok=True)
if 'get' in which: get()
if 'day' in which:
    o=grab('epping_forest_02',2330,'cyl',1.70,1000,.50,.012);C,A=bkey(o,.68,.16);C=C[:,340:];A=A[:,340:];C,A=join([(C,A)],180);C=np.clip(soften(C,A,.55)**.92*1.04,0,1).astype('f4');C,A=fit(C,A,2880,512);save(C,A,'out/woods-day.webp',64);look(C,A,'out/day.jpg')
if 'gold' in which:
    o=grab('small_rural_road_02',7930,'plane',1.36,850,.60,.002);a_=bkey(o,.42,.2)
    p=grab('gothic_manor_01',2560,'cyl',1.02/1.35,850*1.35,.60/1.35,-.002/1.35)
    p=np.asarray([np.asarray(Image.fromarray(np.ascontiguousarray(p[...,k],'f4')).resize((p.shape[1],o.shape[0]),Image.LANCZOS)) for k in range(3)]).transpose(1,2,0);p=p[:,190:];b_=bkey(p,.62,.2)
    C,A=join([a_,b_],150);C=sat(C,.80)*np.array([1.06,.97,1.0]);C=soften(np.clip(C,0,1),A,.5,.42).astype('f4');C,A=fit(C,A,3584,512);save(C,A,'out/woods-gold.webp',66);look(C,A,'out/gold.jpg',(.93,.80,.66))
if 'gray' in which:
    P=[bkey(grab('autumn_road',x,'plane',1.22,850,.60,.0),.46,.16) for x in (2950,7000)];C,A=join(P,160);C=sat(np.clip(C,0,1)**.70,.85);C=soften(C,A,.5,.60).astype('f4');C,A=fit(C,A,3328,512);save(C,A,'out/woods-gray.webp',50,40);look(C,A,'out/gray.jpg',(.78,.80,.82))
if 'snow' in which:
    o=grab('snowy_forest_path_02',1500,'cyl',2.45,560,1.55,.012);H,W=o.shape[:2]
    C,A=bkey(o,.50,.18,60);u=(np.arange(512)+.5)/512;v=1-u;hgt=(.62*v+.93*v**2.6)/1.55;row=(1-hgt*1.55/1.562)*H-.5   # crowns pressed down a little, so whole trees fit
    yy,xx=np.meshgrid(row,np.arange(W),indexing='ij');g=lambda x:map_coordinates(gaussian_filter(x,(.6,0)),[yy,xx],order=1,mode='nearest');C=np.stack([g(C[...,k]) for k in range(3)],-1);A=g(A);Y=u[:,None]
    rng=np.random.default_rng(4);N=gaussian_filter(rng.standard_normal((512,W)),(5,5));N/=N.std();M=gaussian_filter(rng.standard_normal(W),70);M/=M.std();A=A*np.clip((Y-.13-.07*M[None]-.035*N)/.05,0,1)
    C=sat(C*np.array([1.16,1.03,.90]),.55)**.85;m=np.clip((Y-.55)/.2,0,1);B=A+(1-A)*m;C=(C*A[...,None]+np.array([.70,.73,.78])*((1-A)*m)[...,None])/np.maximum(B,.02)[...,None];C=np.where(B[...,None]>.05,C,np.array([.4,.4,.42]));A=B
    C,A=join([(np.clip(C,0,1).astype('f4'),A.astype('f4'))],150);C=soften(C,A,.4).astype('f4');C,A=fit(C,A,2560,512);save(C,A,'out/woods-snow.webp',38,20);look(C,A,'out/snow.jpg',(.80,.83,.88))
