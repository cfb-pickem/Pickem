# the people close by as small meshes with three poses each (the shader blends them) and one shared picture.
# near.bin: Int32 [people, then per person verts, indices], per person 24 byte vertices (pose A 3xi16, spare u16; B-A 3xi8 + u8; C-A 3xi8 + u8; normal 3xi8 + open u8; uv 2xu16) and u16 triangles
import sys;sys.path.insert(0,r'C:\d3folk')
from lib import *
import json
from mathutils import Vector as V
s=reset();O_=D+r'\nr';os.makedirs(O_,exist_ok=True)
def rot(A,b,q):   # turn a bone and all below by world rotation q
    W=A.matrix_world;pb=A.pose.bones[b];c=W@pb.head;X=M.Translation(c)@q.to_matrix().to_4x4()@M.Translation(-c);pb.matrix=W.inverted()@X@W@pb.matrix;bpy.context.view_layer.update()
def aim(A,b,child,d):
    W=A.matrix_world;rot(A,b,(W@A.pose.bones[child].head-W@A.pose.bones[b].head).rotation_difference(V(d)))
def reach(A,side,T,pole):   # the hand goes to T, the elbow toward pole
    B=lambda n:A.matrix_world@A.pose.bones[f'Bip01 {side} {n}'].head;S=B('UpperArm');l1=(B('Forearm')-S).length;l2=(B('Hand')-B('Forearm')).length;T=V(T);d=T-S;L=min(d.length,(l1+l2)*.995);u=d.normalized();a=math.acos(max(-1,min(1,(l1*l1+L*L-l2*l2)/(2*l1*L))));p=V(pole);p=(p-u*p.dot(u)).normalized();e=S+u*math.cos(a)*l1+p*math.sin(a)*l1
    aim(A,f'Bip01 {side} UpperArm',f'Bip01 {side} Forearm',e-S);aim(A,f'Bip01 {side} Forearm',f'Bip01 {side} Hand',T-B('Forearm'))
def grip(A,side,deg):
    for f in '1234':
        for j,k in(('',.8),('1',1.1),('2',.7)):
            b=f'Bip01 {side} Finger{f}{j}';pb=A.pose.bones[b];ax=(A.matrix_world@A.pose.bones[f'Bip01 {side} Finger4'].head-A.matrix_world@A.pose.bones[f'Bip01 {side} Finger1'].head).normalized();rot(A,b,Q(ax,math.radians(deg*k*(1 if side=='R' else -1))))
H=lambda A,side:A.matrix_world@A.pose.bones[f'Bip01 {side} Hand'].head
fr,up=V((0,-1,0)),V((0,0,1))   # he faces -y; his right is -x
def groom(A,k):
    copy(A,'m_idle_neutral_01',[88,193,263][k]);reach(A,'R',(-.16+.01*k,-.40-.03*(k==1),1.17+.035*(k==2)),(-.6,.3,-1));aim(A,'Bip01 R Hand','Bip01 R Finger2',(.10,-1,.05));grip(A,'R',62);reach(A,'L',(.10,-.30,1.00+.01*k),(.7,.2,-1));aim(A,'Bip01 L Hand','Bip01 L Finger2',(-.5,-1,-.1));grip(A,'L',58)
    rot(A,'Bip01 Head',Q((0,0,1),math.radians([4,-20,14][k]))@Q((1,0,0),math.radians([-4,-7,3][k])))
def crew(A,k):   # one hand on the bridle, one on the rail behind; C: he has let go
    copy(A,'m_idle_neutral_03',[351,551,751][k]);rot(A,'Bip01 Spine',Q((1,0,0),math.radians([9,11,2][k])))
    if k<2: reach(A,'R',(-.12,-.46,.97+.02*k),(-.7,.2,-1));aim(A,'Bip01 R Hand','Bip01 R Finger2',(.2,-1,.1));grip(A,'R',55);reach(A,'L',(.16,-.40,1.10-.02*k),(.8,.2,-1));aim(A,'Bip01 L Hand','Bip01 L Finger2',(-.2,-1,.1));grip(A,'L',45)
    else: reach(A,'R',(-.36,-.14,1.20),(-.5,.8,-.6));grip(A,'R',20);reach(A,'L',(.33,-.20,1.12),(.6,.6,-.8));grip(A,'L',20)
    rot(A,'Bip01 Head',Q((0,0,1),math.radians([6,-10,34][k]))@Q((1,0,0),math.radians([-10,-14,0][k])))
def owner(A,k):
    copy(A,'m_claphands_01',[32,32,95][k]);w=[.15,.02,.02][k];z=[1.24,1.26,1.25][k]
    reach(A,'R',(-w-.01,-.36,z),(-.7,.1,-1));reach(A,'L',(w+.01,-.36,z+.015),(.7,.1,-1));aim(A,'Bip01 R Hand','Bip01 R Finger2',(.35,-.7,.6));aim(A,'Bip01 L Hand','Bip01 L Finger2',(-.35,-.7,.7));rot(A,'Bip01 Head',Q((0,0,1),math.radians([0,0,14][k])))
WHO=[('groom','Wood_Male_01',groom,3900),('crew','Construction_Male_08',crew,3300),('owner','Male_Adult_03',owner,3000)]
only=sys.argv[-1] if sys.argv[-1] in [w[0] for w in WHO] else None;hands={}
for n,av,fn,tris in WHO:
    if only and n!=only: continue
    A,O=avatar(av);import bmesh
    bm=bmesh.new();bm.from_mesh(O.data);op=[i for i,m in enumerate(O.data.materials) if 'opacity' in m.name];print(n,'opacity faces',sum(f.material_index in op for f in bm.faces),'all',len(bm.faces));bmesh.ops.delete(bm,geom=[f for f in bm.faces if f.material_index in op],context='FACES');bm.to_mesh(O.data);bm.free()
    # keep the face and the hands, thin out the rest
    gn=[g.name for g in O.vertex_groups];keep=O.vertex_groups.new(name='thin')
    for v in O.data.vertices:
        h=sum(q.weight for q in v.groups if q.group<len(gn) and any(w in gn[q.group] for w in('Head','Hand','Finger','Nose','Lip','Mouth','Jaw','Eye','Cheek','brow','Caninus','Masseter')));keep.add([v.index],max(.12,1-h*.75),'REPLACE')
    m=O.modifiers.new('d','DECIMATE');m.ratio=min(1,tris/sum(len(p.vertices)-2 for p in O.data.polygons));m.vertex_group='thin';m.use_collapse_triangulate=True
    while O.modifiers[0]!=m: 
        with bpy.context.temp_override(object=O): bpy.ops.object.modifier_move_up(modifier='d')
    P=[]
    for k in range(3):
        for b in A.pose.bones: b.matrix_basis=M()
        fn(A,k);b=mesh(O);co=np.empty(len(b.data.vertices)*3,'f4');b.data.vertices.foreach_get('co',co);P.append(co.reshape(-1,3));h=[H(A,'R'),A.matrix_world@A.pose.bones['Bip01 R Finger2'].head];hands.setdefault(n,[]).append([round(-(h[0].y+h[1].y)/2,3),round((h[0].z+h[1].z)/2,3),round(-(h[0].x+h[1].x)/2,3)])
        if k==0: B=b
        else: bpy.data.objects.remove(b)
    O.hide_render=True;me=B.data;z0=P[0][:,2].min()
    # a new layout: every piece of skin and cloth as big as it deserves, packed tight
    old=me.uv_layers[0];oname=str(old.name)+'';nu=me.uv_layers.new(name='pk');a=np.empty(len(me.loops)*2,'f4');me.uv_layers[oname].data.foreach_get('uv',a);a=a.reshape(-1,2);mi=np.empty(len(me.polygons),'i4');me.polygons.foreach_get('material_index',mi);head=np.repeat(np.array(['head' in m.name for m in me.materials])[mi],3);li=np.empty(len(me.loops),'i4');me.loops.foreach_get('vertex_index',li)
    c3=P[0][li].reshape(-1,3,3);t=a.reshape(-1,3,2);area=lambda q:np.abs(q)
    for hd in(False,True):
        f=head[::3]==hd;e=t[f][:,1]-t[f][:,0];g=t[f][:,2]-t[f][:,0];A2=np.abs(e[:,0]*g[:,1]-e[:,1]*g[:,0]).sum();A3=np.linalg.norm(np.cross(c3[f][:,1]-c3[f][:,0],c3[f][:,2]-c3[f][:,0]),axis=1).sum();a[head==hd]*=math.sqrt(A3/A2)*(1.7 if hd else 1)*.3
    a[head]+=5;me.uv_layers['pk'].data.foreach_set('uv',a.ravel());me.uv_layers.active=me.uv_layers['pk']
    bpy.ops.object.select_all(action='DESELECT');B.select_set(True);bpy.context.view_layer.objects.active=B;bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.context.scene.tool_settings.use_uv_select_sync=True;bpy.ops.uv.select_all(action='SELECT');bpy.ops.uv.pack_islands(rotate=True,scale=True,margin=.004,shape_method='CONCAVE');bpy.ops.object.mode_set(mode='OBJECT')
    N=512;SRC=[]
    for m in O.data.materials:
        f=[x.image.filepath+'' for x in m.node_tree.nodes if x.type=='TEX_IMAGE' and 'color' in x.image.filepath][0];SRC.append(str(bpy.path.abspath(f)))
    print(SRC,flush=True)
    for kind in('col','ao'):
        im=bpy.data.images.new('bk'+n+kind,N*2,N*2,is_data=kind=='ao')
        for i,m in enumerate(me.materials):
            nm=SRC[i].replace('_color','_normal');src=bpy.data.images.load(SRC[i],check_existing=False);q=bpy.data.materials.new(n+kind+str(i));q.use_nodes=True;T=q.node_tree;T.nodes.clear();n_=T.nodes.new;L=T.links.new;out=n_('ShaderNodeOutputMaterial');e=n_('ShaderNodeEmission');uv=n_('ShaderNodeUVMap');uv.uv_map=oname;L(e.outputs[0],out.inputs[0])
            if kind=='col': x=n_('ShaderNodeTexImage');x.image=src;L(uv.outputs[0],x.inputs[0]);L(x.outputs[0],e.inputs[0])
            else:
                x=n_('ShaderNodeTexImage');x.image=bpy.data.images.load(nm) if os.path.exists(nm) else src;x.image.colorspace_settings.name='Non-Color';L(uv.outputs[0],x.inputs[0]);nn=n_('ShaderNodeNormalMap');nn.uv_map=oname;nn.inputs[0].default_value=1.3 if os.path.exists(nm) else 0;L(x.outputs[0],nn.inputs[1]);ao=n_('ShaderNodeAmbientOcclusion');ao.inputs['Distance'].default_value=.22;L(nn.outputs[0],ao.inputs['Normal']);L(ao.outputs['Color'],e.inputs[0])
            t_=n_('ShaderNodeTexImage');t_.image=im;T.nodes.active=t_;me.materials[i]=q
        s.cycles.samples=2 if kind=='col' else 40;s.render.bake.margin=6;bpy.ops.object.bake(type='EMIT');im.filepath_raw=f'{O_}\\{n}_{kind}.png';im.file_format='PNG';im.save()
    F=np.empty(len(me.loops),'i4');me.loops.foreach_get('vertex_index',F);uv=np.empty(len(me.loops)*2,'f4');me.uv_layers['pk'].data.foreach_get('uv',uv);me.shade_smooth();nr=np.empty(len(me.vertices)*3,'f4');me.vertices.foreach_get('normal',nr)
    np.savez_compressed(f'{O_}\\{n}.npz',P=np.stack(P),N=nr.reshape(-1,3),F=F.reshape(-1,3),UV=uv.reshape(-1,3,2),z0=z0);print(n,len(me.vertices),len(F)//3,hands[n],flush=True)
    # a look at it
    C=cam(400,600,2.0,.93,pitch=4)
    for i,q in enumerate(me.materials):
        T=q.node_tree
    for w,ang in(('a',0),('b',50)):
        for k in range(3):
            me.vertices.foreach_set('co',P[k].astype('f4').ravel());me.update();B.rotation_euler=(0,0,math.radians(ang));bpy.context.view_layer.update()
            for i in range(len(me.materials)):
                q=me.materials[i];T=q.node_tree;x=[u for u in T.nodes if u.type=='TEX_IMAGE'][-1]
                if not T.nodes.get('Diff'): d=T.nodes.new('ShaderNodeBsdfDiffuse');d.name='Diff';x2=T.nodes.new('ShaderNodeTexImage');x2.image=bpy.data.images['bk'+n+'col'];uu=T.nodes.new('ShaderNodeUVMap');uu.uv_map='pk';T.links.new(uu.outputs[0],x2.inputs[0]);T.links.new(x2.outputs[0],d.inputs[0]);T.links.new(d.outputs[0],[u for u in T.nodes if u.type=='OUTPUT_MATERIAL'][0].inputs[0])
            if 'sun' not in bpy.data.objects:
                l=bpy.data.objects.new('sun',bpy.data.lights.new('sun','SUN'));l.data.energy=3;l.rotation_euler=(.8,0,.6);s.collection.objects.link(l);wd=bpy.data.worlds.new('w');s.world=wd;wd.use_nodes=True;wd.node_tree.nodes['Background'].inputs[1].default_value=.7;wd.node_tree.nodes['Background'].inputs[0].default_value=(.7,.8,1,1)
            shot(f'{O_}\\{n}-{w}{k}.png','alb',12)
    for o in (O,A,B): bpy.data.objects.remove(o)
json.dump(hands,open(O_+r'\hands_'+(only or 'all')+'.json','w'))
