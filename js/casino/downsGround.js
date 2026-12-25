// js/casino/downsGround.js: the dirt at Picky Downs, and what the horses do to it.
//
// Nothing is downloaded for it: when racing opens the phone's own graphics chip sculpts two five meter squares of track, one
// fresh from the harrow and one that horses have run over, crumb by crumb (heights in meters, so the slopes are true ones),
// and keeps them as pictures. The ground shader (downsWorld.js) mixes the two and lights the real slopes. Every hoof that lands
// in the race then leaves its own print, which stays until the race is over.
const FULL = `#version 300 es
precision highp float; out vec2 v; void main(){ v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); gl_Position=vec4(v*2.-1.,0.,1.); }`;
export const TILE = 5;
export const EARTH = {
  // pass 1: the shape. r: how much of this spot is loose crumb, g b: height in 16 bits, a: height again, for the blurred copies
  shape: [FULL, `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform float uRun;
vec4 h4(vec2 i){ vec4 p=vec4(dot(i,vec2(127.1,311.7)),dot(i,vec2(269.5,183.3)),dot(i,vec2(419.2,371.9)),dot(i,vec2(97.3,157.7))); return fract(sin(p)*43758.5453); }
float vn(vec2 p,float n){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); float a=h4(mod(i,n)).x,b=h4(mod(i+vec2(1.,0.),n)).x,c=h4(mod(i+vec2(0.,1.),n)).x,d=h4(mod(i+1.,n)).x; return mix(mix(a,b,f.x),mix(c,d,f.x),f.y); }
// lumps lying on the ground: n cells across the tile, r0 the biggest one's radius (m), some cells empty
float lumps(vec2 u,float n,float r0,float full){ vec2 p=u*n,i=floor(p),f=fract(p); float m=0.; for(int y=-1;y<2;y++) for(int x=-1;x<2;x++){ vec2 g=vec2(float(x),float(y)); vec4 h=h4(mod(i+g,n)+n*7.); if(h.w>full) continue; float r=r0*(.35+.65*h.z*h.z); vec2 d=(g+.15+.7*h.xy-f)*${TILE}.0/n; float a=h.w*39.,c=cos(a),s=sin(a); d=vec2(d.x*c-d.y*s,(d.x*s+d.y*c)*(1.+.5*h.y)); float q=1.-dot(d,d)/(r*r); if(q>0.) m=max(m,r*.85*pow(q,.42)*(.8+.4*h.x)); } return m; }
float prints(vec2 u,float n,float full,float k){ vec2 p=u*n,i=floor(p),f=fract(p); float m=0.; for(int y=-1;y<2;y++) for(int x=-1;x<2;x++){ vec2 g=vec2(float(x),float(y)); vec4 h=h4(mod(i+g,n)+k); if(h.z>full) continue; vec2 d=(g+.1+.8*h.xy-f)*${TILE}.0/n; float a=(h.w-.5)*.7,c=cos(a),s=sin(a); d=vec2(d.x*c-d.y*s,d.x*s+d.y*c)/(.55+.70*h.z/full);
  d+=(vec2(vn(u*97.,97.),vn(u*97.+31.,97.))-.5)*.085+(vec2(vn(u*211.,211.),vn(u*211.+57.,211.))-.5)*.040; float e=length(d*vec2(d.x>0.?11.:8.5,13.)); float hole=smoothstep(1.35,.35,e)*(.009+.017*smoothstep(-.07,.06,d.x)), rim=smoothstep(.7,1.2,e)*smoothstep(2.1,1.2,e)*(.006+.014*smoothstep(.02,-.10,d.x)); m+=(rim-hole)*(.12+.88*h.y*h.y); } return m; }
float H(vec2 u,out float loose){ float big=vn(u*7.,7.)*.6+vn(u*19.,19.)*.4,mid=vn(u*53.,53.)*.6+vn(u*131.,131.)*.4; vec2 w=u+vec2(0.,(vn(u*vec2(5.,9.),45.)-.5)*.010+(vn(u*31.,31.)-.5)*.0022);
 float g=fract(w.y*65.),tine=(smoothstep(.0,.40,g)*smoothstep(1.,.55,g)-.5)*(.25+.75*vn(u*vec2(9.,23.),207.)),h; float c1=lumps(u,46.,.030,.34+.25*uRun),c2=lumps(u+.37,118.,.019,.88),c3=lumps(u+.71,236.,.0105,.95),c4=lumps(u+.13,430.,.0060,.95);
 if(uRun>.5) h=(big-.5)*.030+(mid-.5)*.014+prints(u,15.,.66,3.)+prints(u+.29,11.,.62,41.)+tine*.0025; else h=(big-.5)*.014+(mid-.5)*.008+tine*.0125+prints(u,9.,.16,11.);
 float cr=max(max(c1,c2),max(c3,c4)); loose=smoothstep(.002,.012,cr); return h+cr*(uRun>.5?1.:.8); }
void main(){ float l,h=clamp(H(v,l)/.12+.5,0.,.999); o=vec4(l,floor(h*255.)/255.,fract(h*255.),h); }`],
  // pass 2: the color that shape would have. Tops dry pale first, holes stay damp and see less sky
  paint: [FULL, `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D uSh; float h1(vec2 p){ return fract(sin(dot(p,vec2(12.99,78.23)))*43758.5); }
float hh(ivec2 p){ vec4 a=texelFetch(uSh,p&1023,0); return (a.g+a.b/255.)*.12; }
void main(){ ivec2 I=ivec2(gl_FragCoord.xy); vec2 sl=vec2(hh(I+ivec2(1,0))-hh(I-ivec2(1,0)),hh(I+ivec2(0,1))-hh(I-ivec2(0,1)))*1024./(2.*${TILE}.0); vec4 a=texture(uSh,v); float m3=textureLod(uSh,v,3.).a,m5=textureLod(uSh,v,5.).a,up=(a.a-m3)*1.3+(a.a-m5)*1.1; float g=h1(floor(v*1024.)); o=vec4(clamp(.48+up*2.5+(a.r-.5)*.10+(g-.5)*.12,0.,1.),clamp(sl/3.+.5,0.,1.),a.a); }`],
  // a print pressed into the track just now: how much lighter or darker each spot of it is than the flat dirt was (0.5 = the same)
  print: [`#version 300 es
precision highp float; layout(location=0) in vec4 aP; layout(location=1) in vec4 aD; uniform mat4 uVP; uniform vec3 uSunT; uniform vec3 uEye; out vec2 q; out vec4 k; flat out vec2 L; void main(){ vec2 c=vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.; q=c*.21; vec2 f=aD.xy; vec3 p=vec3(aP.x+f.x*q.x-f.y*q.y,.034,aP.y+f.y*q.x+f.x*q.y); k=vec4(aP.z,aP.w,aD.z,aD.w*(1.-smoothstep(35.,75.,distance(uEye,p)))); vec2 s=uSunT.xz/max(uSunT.y,.18); L=vec2(dot(s,f),dot(s,vec2(-f.y,f.x))); gl_Position=uVP*vec4(p,1.); }`,
  `#version 300 es
precision highp float; in vec2 q; in vec4 k; flat in vec2 L; out vec4 o; uniform sampler2D uNoise; uniform float uFlat;
float H(vec2 d){ float n=texture(uNoise,d*.9+k.y).b-.5,n2=texture(uNoise,d*3.1+k.y*3.).a-.5; d/=k.x; float e=length(d*vec2(d.x>0.?12.5:10.5,14.5))+n*.95+n2*.35; float hole=smoothstep(1.08,.70,e)*(.022+.026*smoothstep(-.06,.07,d.x)),back=smoothstep(.05,-.02,abs(d.y)-.03)*smoothstep(-.06,-.10,d.x)*smoothstep(-.20,-.12,d.x)*.022; return smoothstep(.85,1.15,e)*smoothstep(2.0,1.2,e)*.014-hole+back*(1.+n2*2.)+n2*.010*smoothstep(2.3,.9,e); }
void main(){ float r=length(q/k.x),a=smoothstep(.20,.12,r)*k.w; if(a<.01) discard; float h=H(q),e=.004; vec2 s=vec2(H(q+vec2(e,0.))-H(q-vec2(e,0.)),H(q+vec2(0.,e))-H(q-vec2(0.,e)))/(2.*e);
 float lit=clamp(1.-dot(s,L),.0,2.2)/sqrt(1.+dot(s,s)),sh=1.; for(int i=1;i<4;i++){ float t=float(i)*.020; vec2 d=normalize(L+1e-4); sh*=1.-.55*smoothstep(.0,.012,H(q+d*t)-h-t/max(length(L),.2)); } lit=mix(lit*sh,1.,uFlat*.6);
 float ao=1.-.45*smoothstep(.0,-.040,h),wet=1.-.22*smoothstep(1.2,.5,r/.12); float g=pow(max((.30+.70*lit)*ao*wet,.02),.52); o=vec4(vec3(clamp(mix(1.,g,a)*.5,0.,1.)),1.); }`],
};

// sculpts the two squares: returns [run over, harrowed]
export function sculpt(gl, P, n = 1024) {   // P: the two compiled programs
  const vao = gl.createVertexArray(), fb = gl.createFramebuffer(), out = [], x = gl.getExtension('EXT_texture_filter_anisotropic');
  gl.bindVertexArray(vao); gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST); gl.colorMask(true, true, true, true); gl.activeTexture(gl.TEXTURE0 + 8);
  const tex = () => { const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, Math.log2(n) + 1, gl.RGBA8, n, n); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); return t; };
  const draw = t => { gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); gl.viewport(0, 0, n, n); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.bindTexture(gl.TEXTURE_2D, t); gl.generateMipmap(gl.TEXTURE_2D); };
  const a = tex(); for (const run of [1, 0]) {
    gl.useProgram(P.shape.p); gl.uniform1f(P.shape.u.uRun, run); gl.bindTexture(gl.TEXTURE_2D, null); draw(a);
    const b = tex(); gl.bindTexture(gl.TEXTURE_2D, a); gl.useProgram(P.paint.p); gl.uniform1i(P.paint.u.uSh, 8); draw(b); if (x) gl.texParameterf(gl.TEXTURE_2D, x.TEXTURE_MAX_ANISOTROPY_EXT, 8); out.push(b);
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(fb); gl.deleteTexture(a); gl.deleteVertexArray(vao); return out;
}

// the prints left in this race: a ring of the last N
export class Prints {
  constructor(gl, N = 1400) {
    this.gl = gl; this.N = N; this.d = new Float32Array(N * 8); this.n = 0; this.at = 0; this.v = gl.createVertexArray(); this.b = gl.createBuffer(); this.lo = N; this.hi = 0;
    gl.bindVertexArray(this.v); gl.bindBuffer(gl.ARRAY_BUFFER, this.b); gl.bufferData(gl.ARRAY_BUFFER, this.d.byteLength, gl.DYNAMIC_DRAW); [0, 1].forEach(l => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, 4, gl.FLOAT, false, 32, l * 16); gl.vertexAttribDivisor(l, 1); }); gl.bindVertexArray(null);
  }
  clear() { this.n = this.at = 0; this.lo = this.N; this.hi = 0; }
  add(x, z, dx, dz, size, deep) { const k = this.at; this.d.set([x, z, size, Math.random(), dx, dz, 0, deep], k * 8); this.at = (k + 1) % this.N; this.n = Math.min(this.N, this.n + 1); this.lo = Math.min(this.lo, k); this.hi = Math.max(this.hi, k + 1); }
  draw(u, noise) {
    const gl = this.gl; if (!this.n) return; gl.bindVertexArray(this.v);
    if (this.hi > this.lo) { gl.bindBuffer(gl.ARRAY_BUFFER, this.b); gl.bufferSubData(gl.ARRAY_BUFFER, this.lo * 32, this.d, this.lo * 8, (this.hi - this.lo) * 8); this.lo = this.N; this.hi = 0; }
    gl.uniform1i(u.uNoise, noise); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, this.n);
  }
}
