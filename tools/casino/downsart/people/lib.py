import bpy,math,os,glob,numpy as np
from mathutils import Matrix as M,Quaternion as Q,Vector as V
D='C:\\d3folk'
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True);s=bpy.context.scene
    s.render.engine='CYCLES';s.cycles.device='CPU';s.render.threads_mode='FIXED';s.render.threads=7;s.render.film_transparent=True;s.render.image_settings.file_format='PNG';s.render.image_settings.color_mode='RGBA';s.cycles.use_denoising=False;s.render.use_persistent_data=False;s.cycles.pixel_filter_type='BLACKMAN_HARRIS';s.cycles.filter_width=1.2
    return s
def fbx(f):
    a=set(bpy.data.objects);bpy.ops.import_scene.fbx(filepath=f);return [o for o in bpy.data.objects if o not in a]
def avatar(n):
    os_=fbx(f'{D}\\av\\{n}\\{n}.fbx');A=[o for o in os_ if o.type=='ARMATURE'][0];me=[o for o in os_ if o.type=='MESH'];A.animation_data_clear()
    for b in A.pose.bones: b.matrix_basis=M()
    return A,me[0]
_an={}
def anim(n):
    if n in _an: return _an[n]
    os_=fbx(f'{D}\\an\\{n}.fbx');A=[o for o in os_ if o.type=='ARMATURE'][0]
    for o in os_:
        if o.type=='MESH': o.hide_render=True
    _an[n]=(A,A.animation_data.action.frame_range[1]);return _an[n]
def order(A):
    r=[]
    def go(b): r.append(b.name);[go(c) for c in b.children]
    for b in A.data.bones:
        if not b.parent: go(b)
    return r
SKIP=('Eye','Mouth','Lip','Tongue','Jaw','Masseter','Caninus','brow','Cheek','Nose')
def copy(A,n,f,yaw=0,keep=None):   # the avatar takes the pose animation n has at frame f; returns nothing, moves pose bones only
    S,_=anim(n);bpy.context.scene.frame_set(int(f),subframe=f%1);bpy.context.view_layer.update()
    W=A.matrix_world;Wi=W.inverted();sp=S.pose.bones;k=(W@A.data.bones['Bip01 Pelvis'].head_local).z/.95
    mats={}
    for b in order(A):
        pb=A.pose.bones[b];rest=pb.bone.matrix_local;p=pb.parent
        if b in sp and not any(x in b for x in SKIP):
            r=(S.matrix_world@sp[b].matrix).to_quaternion()
            loc=(mats[p.name]@(p.bone.matrix_local.inverted()@rest)).translation if p else Wi@((S.matrix_world@sp[b].matrix).translation)
            m=M.Translation(loc)@(Wi.to_quaternion()@r).to_matrix().to_4x4()
        else: m=mats[p.name]@(p.bone.matrix_local.inverted()@rest) if p else rest.copy()
        mats[b]=m
    for b in order(A):
        pb=A.pose.bones[b];p=pb.parent;rest=pb.bone.matrix_local
        pb.matrix_basis=(rest.inverted() if not p else (mats[p.name]@p.bone.matrix_local.inverted()@rest).inverted())@mats[b]
    bpy.context.view_layer.update()
def cam(w,h,scale,z,x=0,pitch=0,dist=6):
    s=bpy.context.scene;c=bpy.data.objects.new('c',bpy.data.cameras.new('c'));s.collection.objects.link(c);c.data.type='ORTHO';c.data.ortho_scale=scale;p=math.radians(pitch);c.location=(x,-dist*math.cos(p),z+dist*math.sin(p));c.rotation_euler=(math.pi/2-p,0,0);s.camera=c;s.render.resolution_x,s.render.resolution_y=w,h;return c
def mesh(o):   # the posed body as a plain mesh in the world
    dg=bpy.context.evaluated_depsgraph_get();me=bpy.data.meshes.new_from_object(o.evaluated_get(dg),preserve_all_data_layers=True,depsgraph=dg);me.transform(o.matrix_world);b=bpy.data.objects.new('P',me);bpy.context.scene.collection.objects.link(b);return b
def mats(o,kind,mask=None):   # emission versions of the avatar's three materials: 'alb' color with small-gap shade, 'dat' facing x, up, and what is jacket
    for i,sl in enumerate(o.data.materials):
        t=[n for n in sl.node_tree.nodes if n.type=='TEX_IMAGE' and 'color' in n.image.filepath][0];im=t.image;key=f'{sl.name}_{kind}'
        m=bpy.data.materials.get(key)
        if not m:
            m=bpy.data.materials.new(key);m.use_nodes=True;T=m.node_tree;T.nodes.clear();N=T.nodes.new;L=T.links.new;out=N('ShaderNodeOutputMaterial');e=N('ShaderNodeEmission');x=N('ShaderNodeTexImage');x.image=im
            if kind=='alb':
                ao=N('ShaderNodeAmbientOcclusion');ao.inputs['Distance'].default_value=.28;mx=N('ShaderNodeMix');mx.data_type='RGBA';mx.blend_type='MULTIPLY';mx.inputs[0].default_value=.8;L(x.outputs[0],mx.inputs[6]);L(ao.outputs['Color'],mx.inputs[7]);L(mx.outputs[2],e.inputs[0])
            else:
                g=N('ShaderNodeNewGeometry');s=N('ShaderNodeSeparateXYZ');c=N('ShaderNodeCombineColor');L(g.outputs['Normal'],s.inputs[0])
                for j,k in((0,'X'),(1,'Z')): q=N('ShaderNodeMath');q.operation='MULTIPLY_ADD';q.inputs[1].default_value=.5;q.inputs[2].default_value=.5;L(s.outputs[k],q.inputs[0]);L(q.outputs[0],c.inputs[j])
                a=N('ShaderNodeVertexColor');a.layer_name='top';L(a.outputs[0],c.inputs[2]);L(c.outputs[0],e.inputs[0])
            if 'opacity' in sl.name: tr=N('ShaderNodeBsdfTransparent');mi=N('ShaderNodeMixShader');L(x.outputs['Alpha'],mi.inputs[0]);L(tr.outputs[0],mi.inputs[1]);L(e.outputs[0],mi.inputs[2]);L(mi.outputs[0],out.inputs[0])
            else: L(e.outputs[0],out.inputs[0])
        o.data.materials[i]=m
def shot(path,kind,spp):
    s=bpy.context.scene;s.cycles.samples=spp;s.view_settings.view_transform='Standard' if kind=='alb' else 'Raw';s.render.filepath=path;bpy.ops.render.render(write_still=True)
