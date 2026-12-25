import os,sys,numpy as np
from PIL import Image,ImageFilter
D='at/';W,H=72,128;A=np.zeros((1152,1536,4),'f4');N=np.zeros((1152,1536,3),'f4');N[...,:2]=.5
def dil(c,a,n=6):   # spread colors outward under the transparent part
    c=c*a[...,None];w=a.copy()
    for _ in range(n):
        m=w<1e-3;C=c.copy();S=w.copy()
        for dy,dx in((0,1),(1,0),(0,-1),(-1,0)): C+=np.roll(c,(dy,dx),(0,1));S+=np.roll(w,(dy,dx),(0,1))
        k=S>1e-6;C[k]/=S[k][:,None];new=m&k;c[new]=C[new];w[new]=1;kk=~m;
        c[kk&(w<1)]/=np.maximum(w[kk&(w<1)],1e-3)[:,None];w[kk]=1
    return c
for k in range(21):
    lum=[];tiles=[]
    for j in range(9):
        a=np.asarray(Image.open(f'{D}alb_{k}_{j}.png').convert('RGBA'),'f4')/255;d=np.asarray(Image.open(f'{D}dat_{k}_{j}.png').convert('RGBA'),'f4')/255;tiles.append((a,d));m=(d[...,2]>.8)&(a[...,3]>.9);lum.append((a[m][:,:3]**2.2)@[.3,.55,.15])
    ml=max(.012,float(np.mean(np.concatenate(lum))))
    for j,(a,d) in enumerate(tiles):
        al=a[...,3];c=dil(a[...,:3].copy(),al);n=dil(d[...,:3].copy(),d[...,3]);L=(c**2.2)@np.array([.3,.55,.15]);n[...,2]=np.where(n[...,2]>.5,np.clip(.5*(L/ml)**.8,.2,1),0)
        y,x=j*H,k*W;al=np.clip((al-.02)*1.04,0,1);al[0]=al[-1]=0;al[:,0]=al[:,-1]=0;A[y:y+H,x:x+W,:3]=c;A[y:y+H,x:x+W,3]=al;N[y:y+H,x:x+W]=n
# where nothing is, color goes flat so the file stays small
im=Image.fromarray((A*255+.5).astype('u1'),'RGBA');im=im.filter(ImageFilter.UnsharpMask(.6,45,0));O=sys.argv[1]
im.save(O+'/crowd.webp',quality=int(sys.argv[2]),alpha_quality=80,method=6);Image.fromarray((N*255+.5).astype('u1')).resize((768,576),Image.BOX).save(O+'/crowd-n.webp',quality=int(sys.argv[3]),method=6)
bg=Image.new('RGBA',im.size,(120,130,140,255));bg.alpha_composite(Image.open(O+'/crowd.webp').convert('RGBA'));bg.convert('RGB').save('at.jpg',quality=90);Image.open(O+'/crowd-n.webp').save('an.jpg')
print(os.path.getsize(O+'/crowd.webp'),os.path.getsize(O+'/crowd-n.webp'))
