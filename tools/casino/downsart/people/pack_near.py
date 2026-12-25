import sys,json,struct,numpy as np
from PIL import Image,ImageFilter
out,q=sys.argv[1],int(sys.argv[2]);D=sys.argv[3].rstrip('/')+'/';N=576;W=[('crew',0),('groom',0),('owner',1)]
sheet=Image.new('RGB',(N*3,N));bufV=[];bufI=[];head=[];base=0;first=0;hands={}
def fill(rgb,mask):   # spread the edge colors over the empty part, so the small sizes of the picture don't bleed black
    a=rgb*mask[...,None];lv=[(a,mask)]
    while lv[-1][0].shape[0]>1:
        x,m=lv[-1];h=x.shape[0]//2*2
        if x.shape[0]%2: x=np.pad(x,((0,1),(0,1),(0,0)));m=np.pad(m,((0,1),(0,1)))
        f=lambda z:(z[0::2,0::2]+z[1::2,0::2]+z[0::2,1::2]+z[1::2,1::2]);x,m=f(x),f(m);k=np.where(m>0,np.minimum(m,1)/np.maximum(m,1e-6),0);lv.append((x*k[...,None],m*k))
    r=lv[-1][0]/np.maximum(lv[-1][1],1e-6)[...,None]
    for x,m in reversed(lv[:-1]):
        u=np.repeat(np.repeat(r,2,0),2,1)[:x.shape[0],:x.shape[1]];r=x+u*(1-m)[...,None]
    return r
for k,(n,slot) in enumerate(W):
    z=np.load(D+n+'.npz');P=z['P'].copy();z0=float(z['z0']);P[...,2]-=z0;B=np.stack([-P[...,1],P[...,2],-P[...,0]],-1);Nn=np.stack([-z['N'][:,1],z['N'][:,2],-z['N'][:,0]],-1);F=z['F'];UV=z['UV']
    c=Image.open(D+n+'_col.png').convert('RGB');ao=Image.open(D+n+'_ao.png').convert('L').filter(ImageFilter.GaussianBlur(1));S=c.width
    m=Image.new('L',(S,S));from PIL import ImageDraw;d=ImageDraw.Draw(m)
    for t in UV: d.polygon([(float(u)*S,(1-float(v))*S) for u,v in t],fill=255,outline=255)
    m=np.asarray(m)>0;C=(np.asarray(c)/255.)**2.2;a=np.asarray(ao)/255.
    if n=='crew':   # a maroon vest over charcoal: nobody's uniform
        r,g,b=C[...,0],C[...,1],C[...,2];L=.3*r+.6*g+.1*b;y=np.clip((np.minimum(r,g)-b*1.6)/np.maximum(r,.02)*2.2-.25,0,1)*(r<g*2.2)*(r>g*.75);bl=np.clip((b-np.maximum(r,g)*1.35)/np.maximum(b,.01)*3,0,1)
        C=C*(1-y[...,None])+y[...,None]*L[...,None]*np.array([.30,.034,.040]);C=C*(1-bl[...,None])+bl[...,None]*(L[...,None]*np.array([.62,.72,.95])*.75+.004)
    C=C*(.22+.78*a**1.15)[...,None]
    C=fill(C,m.astype(float));im=Image.fromarray((np.clip(C,0,1)**(1/2.2)*255).astype('u1')).resize((N,N),Image.LANCZOS).filter(ImageFilter.UnsharpMask(1,45,0));sheet.paste(im,(k*N,0))
    uv=UV.reshape(-1,2).copy();uv[:,0]=(uv[:,0]+k)/3;uv[:,1]=1-uv[:,1];uq=np.round(uv*65535).astype('u2');key=np.concatenate([F.reshape(-1,1).astype('i8'),uq.astype('i8')],1);u_,ix,inv=np.unique(key,axis=0,return_index=True,return_inverse=True)
    # in the order the triangles use them
    inv=inv.ravel();o=np.full(len(u_),-1,'i8');cnt=0;I=np.empty(len(inv),'u4')
    for j,v in enumerate(inv):
        if o[v]<0:o[v]=cnt;cnt+=1
        I[j]=o[v]
    inv_o=np.argsort(o);vi=u_[inv_o,0];uu=uq[ix[inv_o]];sb=max(np.abs(B[1]-B[0]).max(),1e-3);sc=max(np.abs(B[2]-B[0]).max(),1e-3);rec=np.zeros(cnt,dtype=[('p','<i2',3),('s','<u2'),('b','i1',3),('x','u1'),('c','i1',3),('y','u1'),('n','i1',3),('z','u1'),('t','<u2',2)])
    rec['p']=np.round(B[0][vi]/2.4*32767);rec['s']=slot;rec['b']=np.round((B[1]-B[0])[vi]/sb*127);rec['c']=np.round((B[2]-B[0])[vi]/sc*127);rec['n']=np.round(Nn[vi]*127);rec['t']=uu
    bufV.append(rec.tobytes());bufI.append((I+base).astype('<u2').tobytes());head.append((first,len(I),sb,sc));print(n,cnt,len(I)//3,'moves',round(float(sb),3),round(float(sc),3),'tall',round(float(B[0][:,1].max()),3));base+=cnt;first+=len(I);hands[n]=json.load(open(D+'hands_'+n+'.json'))[n]
b=struct.pack('<2I',base,first)+b''.join(struct.pack('<2I2f',*h) for h in head)+b''.join(bufV)+b''.join(bufI);open(out+'/near.bin','wb').write(b)
sheet.save(out+'/near.webp',quality=q,method=6);import os
print(len(b),os.path.getsize(out+'/near.webp'),{k:[[round(x[0],3),round(x[1]-float(np.load(D+k+'.npz')['z0']),3),x[2]] for x in v] for k,v in hands.items()})
