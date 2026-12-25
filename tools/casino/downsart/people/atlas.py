# the crowd: 21 people x 9 frames, each drawn twice: color with small-gap shade, and which way it faces + what is jacket. atlas.py part parts
import sys;sys.path.insert(0,r'C:\d3folk')
from lib import *
import json,random,time
P='Male_Adult_02 Female_Adult_09 Male_Adult_17 Business_Female_02 Male_Adult_12 Female_Adult_05 Male_Adult_03 Delivery_Male_01 Female_Adult_07 Male_Adult_10 Male_Adult_13 Security_Female_01 Male_Adult_07 Female_Adult_14 Wood_Male_01 Male_Adult_05 Female_Adult_04 Male_Adult_18 Business_Male_03 Male_Adult_08 Male_Adult_04'.split()
FR=json.load(open(D+r'\frames.json'))   # {m:{stand:[..],alt,cheer:[[..3]],clap:[[..2]],sit,sit2}, f:{...}}
part,parts=int(sys.argv[-2]),int(sys.argv[-1]);s=reset();s.render.threads=4;C=cam(72,128,2.24,1.06,pitch=2);os.makedirs(D+r'\at',exist_ok=True);t0=time.time()
for k,n in enumerate(P):
    if k%parts!=part: continue
    r=random.Random(k*7+3);A,O=avatar(n);g='f' if 'Female' in n else 'm';F=FR[g]
    for m in O.data.materials:
        for x in m.node_tree.nodes:
            if x.type=='TEX_IMAGE' and 'color' in x.image.filepath and x.image.size[0]>1024: x.image.scale(1024,1024)
    gn=[v.name for v in O.vertex_groups];top=[any(w in b for w in('Spine','Clavicle','UpperArm','Forearm','Pelvis')) for b in gn];mi=np.empty(len(O.data.polygons),'i4');O.data.polygons.foreach_get('material_index',mi)
    body={i for i,m in enumerate(O.data.materials) if 'body' in m.name};bv=set()
    for p in O.data.polygons:
        if p.material_index in body: bv.update(p.vertices)
    w=np.zeros(len(O.data.vertices))
    for v in O.data.vertices:
        if v.index in bv: w[v.index]=min(1,sum(q.weight for q in v.groups if top[q.group]))
    pel=np.array([sum(q.weight for q in v.groups if gn[q.group]=='Bip01 Pelvis') for v in O.data.vertices]);z=np.array([(O.matrix_world@v.co).z for v in O.data.vertices]);w*=np.where(z<.86,0,1)
    c=O.data.color_attributes.new('top','FLOAT_COLOR','POINT');c.data.foreach_set('color',np.repeat(w[:,None],4,1).astype('f4').ravel())
    ch=F['cheer'][r.randrange(len(F['cheer']))];cl=F['clap'][r.randrange(len(F['clap']))];pick=lambda a:a[r.randrange(len(a))]
    seq=[pick(F['stand']),pick(F['alt']),*[(ch[0],x) for x in ch[1:]],*[(cl[0],x) for x in cl[1:]],pick(F['sit']),pick(F['sit2'])]
    yaw=r.uniform(-18,18)
    h=lambda f:(copy(A,cl[0],f),(A.pose.bones['Bip01 L Hand'].head-A.pose.bones['Bip01 R Hand'].head).length)[1]
    q=sorted((h(f),f) for f in range(cl[1],cl[2],3));seq[5]=(cl[0],q[0][1]);seq[6]=(cl[0],q[-1][1])
    for j,(a,f) in enumerate(seq):
        copy(A,a,f);y=yaw if j<7 else r.uniform(-14,14);O.hide_render=False;b=mesh(O);O.hide_render=True
        piv=A.matrix_world@A.pose.bones['Bip01 Pelvis'].head;hd=A.matrix_world@A.pose.bones['Bip01 Head'].head;R=M.Rotation(math.radians(y),4,'Z');b.data.transform(R@M.Translation(-V((piv.x*.5+hd.x*.5,piv.y,0))))
        for kind,spp in(('alb',28),('dat',10)):
            save=list(O.data.materials);bb=b
            for i,m in enumerate(save): bb.data.materials[i]=m
            mats(bb,kind);shot(f'{D}\\at\\{kind}_{k}_{j}.png',kind,spp)
        bpy.data.meshes.remove(b.data)
    print(k,n,round(time.time()-t0,1),flush=True);bpy.data.objects.remove(O);bpy.data.objects.remove(A)
