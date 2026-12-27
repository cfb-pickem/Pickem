// js/casino/storyGl.js: the camera and the light of the story games. WebGL2, no library, no textures to download: everything is
// drawn from shapes built in storyKit.js. docs/story-games.md says why it looks the way it does.
//
// One frame:  the sun or moon's shadow picture -> the lantern's shadow picture -> the scene (antialiased; its alpha is how far away
// each pixel is) -> light hanging in the mist, marched at a quarter size through both shadow pictures -> glow -> grade, focus, grain.
//
// A scene hands over: { cam, light, items: [{ mesh, inst, bones }], water, bits } and nothing here knows what a story is.
export const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: a => Math.hypot(a[0], a[1], a[2]), mix: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  norm: a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
export const M = {
  id: () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]),
  mul(a, b, o = new Float32Array(16)) { for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; },
  at: (m, p) => [m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]],
  // turn (radians, x then z then y) and place
  trs(p, r = [0, 0, 0], s = 1) {
    const [sx, sy, sz] = Array.isArray(s) ? s : [s, s, s], a = Math.cos(r[0]), b = Math.sin(r[0]), c = Math.cos(r[1]), d = Math.sin(r[1]), e = Math.cos(r[2]), f = Math.sin(r[2]);
    return new Float32Array([(c * e + d * b * f) * sx, a * f * sx, (c * b * f - d * e) * sx, 0, (d * b * e - c * f) * sy, a * e * sy, (d * f + c * b * e) * sy, 0, d * a * sz, -b * sz, c * a * sz, 0, p[0], p[1], p[2], 1]);
  },
  look(eye, at, roll = 0) {
    const f = V.norm(V.sub(at, eye)); let r = V.norm(V.cross(f, [0, 1, 0])), u = V.cross(r, f); if (roll) { const c = Math.cos(roll), s = Math.sin(roll), r2 = V.add(V.mul(r, c), V.mul(u, s)); u = V.sub(V.mul(u, c), V.mul(r, s)); r = r2; }
    return { f, r, u, m: new Float32Array([r[0], u[0], -f[0], 0, r[1], u[1], -f[1], 0, r[2], u[2], -f[2], 0, -V.dot(r, eye), -V.dot(u, eye), V.dot(f, eye), 1]) };
  },
  persp(fov, asp, n, f, sy = 0) { const t = 1 / Math.tan(fov / 2); return new Float32Array([t / asp, 0, 0, 0, 0, t, 0, 0, 0, -sy, (f + n) / (n - f), -1, 0, 0, 2 * f * n / (n - f), 0]); },
};
export const rgb = h => { const n = typeof h === 'string' ? parseInt(h.replace('#', ''), 16) : h; return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255].map(c => Math.pow(c, 2.2)); };
export const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const lerp = (a, b, t) => a + (b - a) * t;

const LIGHT = `
uniform vec3 uL,uKey,uSkyT,uSkyH,uGnd,uFog,uSunC,uEye; uniform vec4 uFogP; uniform float uT,uStars,uCloud,uDisc,uFlash;
uniform vec4 uSpP,uSpD; uniform vec3 uSpC; uniform mat4 uSM,uSpM; uniform highp sampler2DShadow uSh,uShS; uniform sampler2D uNoise;
vec3 lin(vec3 c){ return c; }
float fogAt(vec3 a,vec3 b){ vec3 r=b-a; float t=length(r),dy=r.y/max(t,.001); dy=abs(dy)<.002?.002:dy; float od=uFogP.x/uFogP.y*exp(-max(a.y-uFogP.w,-3.)*uFogP.y)*(1.-exp(-t*dy*uFogP.y))/dy; return min(1.-exp(-max(od,0.)),uFogP.z); }
vec3 fogCol(vec3 rd){ float s=max(dot(rd,uL),0.); return mix(uFog,uSunC*.7,pow(s,5.)*.5)+uSunC*pow(s,60.)*.12+uFlash*.25; }
`;
const SKY = `
float n2(vec2 p){ return texture(uNoise,p).r; }
vec3 sky(vec3 rd,float disc){ float h=max(rd.y,0.); vec3 c=mix(uSkyH,uSkyT,1.-exp(-h*3.4)); float s=max(dot(rd,uL),0.);
 c=mix(c,fogCol(rd),exp(-h*9.)*.85); c+=uSunC*(pow(s,6.)*.10+pow(s,70.)*.22);
 if(disc>0.){ if(uStars>0.&&rd.y>0.){ vec2 q=rd.xz/(rd.y+.45)*9.; vec2 g=floor(q*6.),f=fract(q*6.)-.5; vec4 r=texture(uNoise,(g+.5)/64.); float st=step(.86,r.a)*smoothstep(.22,.02,length(f-(r.gb-.5)*.6))*(.5+.5*sin(uT*(1.+3.*r.g)+r.b*40.)); c+=st*uStars*smoothstep(.02,.3,rd.y)*(.5+r.a*.8); }
  float m=smoothstep(uDisc,uDisc+.0006,s); vec3 dc=uSunC*2.2; if(uStars>.3){ vec3 a=normalize(cross(uL,vec3(0.,1.,0.))),b=cross(a,uL); vec2 mp=vec2(dot(rd,a),dot(rd,b))*4.; dc*=.72+.5*n2(mp*.35+.3); } c=mix(c,dc,m); }
 if(uCloud>0.&&rd.y>.01){ vec2 q=rd.xz/(rd.y+.12); float a=n2(q*.035+uT*.0006)*.6+n2(q*.09-uT*.0009)*.3+n2(q*.24+.4)*.12; float k=smoothstep(.62-uCloud*.3,.86-uCloud*.12,a)*smoothstep(.01,.16,rd.y); float e=smoothstep(.5,1.,a); vec3 cc=mix(uSkyH*.75+uSunC*(.10+.55*pow(s,3.)),uSkyT*.55+uFog*.2,e*.7)+uFlash*.8; c=mix(c,cc,k*.8); }
 return c; }
`;
const HEAD = `#version 300 es
precision highp float; precision highp int;
`;
const VS_MAIN = HEAD + `
layout(location=0) in vec3 aP; layout(location=1) in vec4 aN; layout(location=2) in vec4 aC; layout(location=3) in vec4 aX; layout(location=4) in vec4 aB;
layout(location=5) in vec4 iA; layout(location=6) in vec4 iB;
uniform mat4 uVP,uB[30]; uniform float uT,uWind; uniform vec4 uPush[4]; uniform vec3 uTint;
out vec3 vW,vN,vC; out vec4 vX; out float vAO;
void main(){ ivec4 b=ivec4(aB*255.+.5); float k=aB.z; vec4 p=vec4(aP,1.); vec3 n=aN.xyz;
 vec4 w=mix(uB[b.x]*p,uB[b.y]*p,k); n=mix(mat3(uB[b.x])*n,mat3(uB[b.y])*n,k);
 w.xyz*=iA.w; vec3 q=vec3(w.x*iB.y+w.z*iB.x,w.y,-w.x*iB.x+w.z*iB.y); n=vec3(n.x*iB.y+n.z*iB.x,n.y,-n.x*iB.x+n.z*iB.y);
 vec3 o=iA.xyz+q; float sw=aX.x;
 if(sw>0.){ float a=uT*1.7+dot(iA.xz,vec2(.35,.23))+iB.w*6.; vec2 g=vec2(sin(a)+.5*sin(a*2.3+1.),cos(a*.8))*.06*uWind+vec2(.05*uWind,0.); o.xz+=g*sw*iA.w; o.x+=sin(uT*9.+q.x*7.+q.z*5.+iB.w*9.)*.012*sw*uWind;
  for(int i=0;i<4;i++){ if(uPush[i].w>0.){ vec2 d=o.xz-uPush[i].xz; float l=length(d),f=smoothstep(uPush[i].w,0.,l)*sw*step(abs(o.y-uPush[i].y),1.6); o.xz+=d/max(l,.05)*f*.32; o.y-=f*.22*iA.w; } } }
 vW=o; vN=n; vC=aC.rgb*aC.rgb*iB.z*uTint; vX=vec4(aX.yzw,aC.a); vAO=aN.w; gl_Position=uVP*vec4(o,1.); }`;
const FS_MAIN = HEAD + LIGHT + `
in vec3 vW,vN,vC; in vec4 vX; in float vAO; out vec4 o; uniform vec4 uPt[3]; uniform vec3 uPc[3]; uniform vec3 uRim; uniform float uFade,uWet;
float shade(vec3 p,vec3 n){ vec4 s=uSM*vec4(p+n*.045,1.); vec3 q=s.xyz*.5+.5; if(q.x<.01||q.y<.01||q.x>.99||q.y>.99||q.z>.999) return 1.; float r=0.; vec2 e=vec2(1./1024.); float a=texture(uNoise,gl_FragCoord.xy/128.).a*6.28; vec2 d=vec2(cos(a),sin(a))*1.3*e;
 r+=texture(uSh,q+vec3(d,0.)); r+=texture(uSh,q-vec3(d,0.)); r+=texture(uSh,q+vec3(-d.y,d.x,0.)); r+=texture(uSh,q+vec3(d.y,-d.x,0.)); vec2 m=smoothstep(vec2(.5),vec2(.42),abs(q.xy-.5)); return mix(1.,r*.25,m.x*m.y); }
void main(){ if(uFade<1.&&texture(uNoise,gl_FragCoord.xy/128.).a>uFade) discard; vec3 n=normalize(vN),v=normalize(uEye-vW); if(!gl_FrontFacing) n=-n; float leaf=vX.x,gloss=vX.y,em=vX.z;
 float nl=dot(n,uL),wrap=mix(smoothstep(-.12,.62,nl),max(nl*.5+.5,0.)*.8,leaf); float sh=nl>-.25||leaf>0.?shade(vW,n):0.; vec3 c=vC;
 vec3 amb=mix(uGnd,mix(uSkyH,uSkyT,.45),n.y*.5+.5)*mix(.35,1.,vAO); vec3 lt=amb+uKey*wrap*sh*mix(.6,1.,vAO)+uFlash*vec3(.8,.9,1.1)*(n.y*.4+.6);
 lt+=uKey*leaf*pow(max(dot(-v,uL),0.),3.)*1.1*sh;
 vec3 toL; float spec=0.;
 if(uSpP.w>0.){ toL=uSpP.xyz-vW; float d=length(toL); toL/=d; float cone=smoothstep(uSpD.w,mix(uSpD.w,1.,.35),dot(-toL,uSpD.xyz)),at=1./(1.+d*d*uSpP.w); vec4 s=uSpM*vec4(vW+n*.04,1.); vec3 q=s.xyz/s.w*.5+.5; float ss=s.w>0.&&cone>0.?texture(uShS,vec3(q.xy,q.z-.0006)):1.; float dl=max(dot(n,toL)*.8+.2,0.); lt+=uSpC*cone*at*ss*dl; spec+=pow(max(dot(n,normalize(toL+v)),0.),40.)*cone*at*ss*3.; }
 for(int i=0;i<3;i++){ if(uPt[i].w>0.){ toL=uPt[i].xyz-vW; float d2=dot(toL,toL); toL*=inversesqrt(d2); lt+=uPc[i]*max(dot(n,toL)*.7+.3,0.)/(1.+d2*uPt[i].w); } }
 float fr=pow(1.-max(dot(n,v),0.),3.); lt+=uRim*fr*(.35+.65*max(dot(n,normalize(uL*.6+vec3(0.,.8,0.)))*.6+.4,0.))*vAO;
 c*=lt; float g=gloss+uWet*.5*max(n.y,0.); if(g>0.){ vec3 hv=normalize(uL+v); c+=(uKey*pow(max(dot(n,hv),0.),mix(18.,90.,gloss))*sh*1.4+spec*uSpC*.2+mix(uSkyH,uSkyT,max(reflect(-v,n).y,0.))*fr*.7)*g; }
 c=mix(c,vC*3.2,em); vec3 rd=-v; float f=fogAt(uEye,vW); c=mix(c,fogCol(rd),f*(1.-em*.6)); float d=length(vW-uEye);
 c=c*(1.+c*.12)/(1.+c); o=vec4(pow(max(c*1.12,0.),vec3(1./2.2)),d/(d+20.)); }`;
const FS_DEPTH = HEAD + 'void main(){}';
const VS_SKY = HEAD + 'uniform mat4 uInv; out vec3 vR; void main(){ vec2 v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2))*2.-1.; vec4 p=uInv*vec4(v,1.,1.); vR=p.xyz/p.w; gl_Position=vec4(v,.99999,1.); }';
const FS_SKY = HEAD + LIGHT + SKY + 'in vec3 vR; out vec4 o; void main(){ vec3 rd=normalize(vR-uEye); vec3 c=sky(rd,1.)+uFlash*.35; c=c*(1.+c*.12)/(1.+c); o=vec4(pow(max(c*1.12,0.),vec3(1./2.2)),1.); }';
const VS_WATER = HEAD + `layout(location=0) in vec3 aP; uniform mat4 uVP; uniform float uT,uChop,uY; out vec3 vW; out float vD;
void main(){ vec3 p=aP; vD=aP.y; float k=smoothstep(0.,1.6,vD); p.y=(sin(p.x*.55+uT*.9)+sin(p.z*.7-uT*1.1+p.x*.2)+.5*sin((p.x+p.z)*1.6+uT*1.9))*.045*uChop*k+uY; vW=p; gl_Position=uVP*vec4(p,1.); }`;
const FS_WATER = HEAD + LIGHT + SKY + `in vec3 vW; in float vD; out vec4 o; uniform vec3 uDeep,uShal; uniform float uChop,uFoam;
void main(){ vec2 p=vW.xz; float t=uT*.02; vec2 a=texture(uNoise,p*.045+vec2(t,t*.6)).rg+texture(uNoise,p*.11-vec2(t*1.4,t)).rg*.7+texture(uNoise,p*.31+vec2(-t*2.,t*2.4)).rg*.35-1.025; float d=length(uEye-vW); vec3 n=normalize(vec3(a.x*.34*uChop/(1.+d*.03),1.,a.y*.34*uChop/(1.+d*.03))),v=normalize(uEye-vW); 
 float fr=.03+.97*pow(1.-max(dot(n,v),0.),5.); vec3 r=reflect(-v,n); r.y=abs(r.y); vec3 c=mix(uShal,uDeep,smoothstep(0.,2.2,vD))*(uKey*.35+mix(uSkyH,uSkyT,.5)*.9+.02); c=mix(c,sky(r,0.),fr);
 float s=max(dot(r,uL),0.); c+=uSunC*(pow(s,220.)*2.4+pow(s,24.)*.12)*mix(.22,1.,uFoam);
 if(uSpP.w>0.){ vec3 l=uSpP.xyz-vW; float dl=length(l); l/=dl; float cone=smoothstep(uSpD.w,mix(uSpD.w,1.,.35),dot(-l,uSpD.xyz)); c+=uSpC*cone/(1.+dl*dl*uSpP.w)*(.055+pow(max(dot(r,l),0.),60.)*.45); }
 float w=vD+sin(uT*.7+p.x*.35+p.y*.22)*.10+(texture(uNoise,p*.12+t).r-.5)*.35; float fo=smoothstep(.34,.05,w)*smoothstep(.30,.62,texture(uNoise,p*.35+vec2(t*2.,0.)).r+.22)+smoothstep(.10,.0,abs(w-.62-.1*sin(uT*.7)))*.35*texture(uNoise,p*.5).r; c=mix(c,(uKey*.8+uSkyH*.8+.03),clamp(fo*uFoam,0.,.85));
 float f=fogAt(uEye,vW); c=mix(c,fogCol(-v),f); c=c*(1.+c*.12)/(1.+c); o=vec4(pow(max(c*1.12,0.),vec3(1./2.2)),d/(d+20.)); }`;
// little soft things: sparks, rain, fireflies, dust, splashes, breath. additive when aC.a < 0
const VS_BIT = HEAD + `layout(location=0) in vec4 aP; layout(location=1) in vec4 aC; layout(location=2) in vec4 aV; uniform mat4 uVP; uniform vec3 uR,uU,uEye; out vec2 vQ; out vec4 vC; out float vK,vD;
void main(){ vec2 q=vec2(float(gl_VertexID&1),float(gl_VertexID>>1))*2.-1.; vec3 c=aP.xyz; float l=length(aV.xyz); vec3 p; if(l>.001){ vec3 d=aV.xyz/l,s=normalize(cross(d,c-uEye)); p=c+s*q.x*aP.w+d*q.y*(aP.w+l); } else p=c+(uR*q.x+uU*q.y)*aP.w; vQ=q; vC=vec4(aC.rgb,abs(aC.a)); vK=aC.a<0.?1.:0.; vD=length(c-uEye); gl_Position=uVP*vec4(p,1.); }`;
const FS_BIT = HEAD + 'in vec2 vQ; in vec4 vC; in float vK,vD; out vec4 o; void main(){ float a=pow(max(1.-dot(vQ,vQ),0.),mix(1.2,2.2,vK))*vC.a*smoothstep(.2,1.,vD); o=vec4(pow(vC.rgb,vec3(1./2.2))*a,a*(1.-vK)*0.); o.rgb=o.rgb; o.a=a*(1.-vK); }';
const VS_FULL = HEAD + 'out vec2 v; void main(){ v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); gl_Position=vec4(v*2.-1.,0.,1.); }';
const FS_VOL = HEAD + LIGHT + `in vec2 v; out vec4 o; uniform sampler2D uSc; uniform mat4 uInv; uniform float uSteps,uShaft;
float hg(float c,float g){ return (1.-g*g)/pow(1.+g*g-2.*g*c,1.5)*.0796; }
void main(){ float a=texture(uSc,v).a,d=min(20.*a/max(1.001-a,.001),46.); vec4 q=uInv*vec4(v*2.-1.,1.,1.); vec3 rd=normalize(q.xyz/q.w-uEye); float n=uSteps,dt=d/n,t=dt*fract(texture(uNoise,gl_FragCoord.xy/128.).a+uT*7.13),c=dot(rd,uL); vec3 s=vec3(0.); float ph=hg(c,.72)+hg(c,.2)*.5+.02;
 for(float i=0.;i<n;i++,t+=dt){ vec3 p=uEye+rd*t; float de=uFogP.x*exp(-max(p.y-uFogP.w,-1.)*uFogP.y)*(.45+1.1*texture(uNoise,p.xz*.035+vec2(uT*.006,p.y*.05)).r); 
  if(uShaft>0.){ vec4 l=uSM*vec4(p,1.); vec3 k=l.xyz*.5+.5; float sh=all(lessThan(abs(k.xy-.5),vec2(.49)))?texture(uSh,k):1.; s+=uSunC*uShaft*sh*ph*de*dt; }
  if(uSpP.w>0.){ vec3 l=uSpP.xyz-p; float dl=length(l); l/=dl; float cn=smoothstep(uSpD.w,mix(uSpD.w,1.,.5),dot(-l,uSpD.xyz)); if(cn>0.){ vec4 k=uSpM*vec4(p,1.); vec3 e=k.xyz/k.w*.5+.5; s+=uSpC*cn*texture(uShS,e)/(1.+dl*dl*uSpP.w*.45)*(de+.012)*dt*(.10+hg(dot(rd,l),.55)*.9); } } }
 o=vec4(s/(1.+s),1.); }`;
const FS_BLUR = HEAD + 'in vec2 v; out vec4 o; uniform sampler2D uSc; uniform vec2 uPx; void main(){ vec4 c=texture(uSc,v)*.227; vec2 a=uPx*1.385,b=uPx*3.231; c+=(texture(uSc,v+a)+texture(uSc,v-a))*.3162+(texture(uSc,v+b)+texture(uSc,v-b))*.0703; o=c; }';
const FS_BRIGHT = HEAD + 'in vec2 v; out vec4 o; uniform sampler2D uSc; uniform vec2 uPx; void main(){ vec3 s=vec3(0.); for(int i=0;i<4;i++){ vec3 t=texture(uSc,v+uPx*vec2(float(i&1)*4.-2.,float(i>>1)*4.-2.)).rgb; s+=t*smoothstep(.80,1.,max(t.r,max(t.g,t.b))); } o=vec4(s*.25,1.); }';
const FS_DOWN = HEAD + 'in vec2 v; out vec4 o; uniform sampler2D uSc; uniform vec2 uPx; void main(){ vec4 s=vec4(0.); for(int i=0;i<4;i++) s+=texture(uSc,v+uPx*vec2(float(i&1)*2.-1.,float(i>>1)*2.-1.)); o=s*.25; }';
const FS_END = HEAD + `in vec2 v; out vec4 o; uniform sampler2D uSc,uBl,uVo,uFar,uNoise; uniform vec2 uPx,uRnd; uniform vec3 uLift,uGain; uniform float uFoc,uDof,uGlow,uSat,uVig,uGrain,uDim,uCon;
void main(){ vec4 s=texture(uSc,v); vec3 c=s.rgb; float d=20.*s.a/max(1.001-s.a,.001);
 if(uDof>0.){ float k=uDof*max(smoothstep(uFoc*1.25,uFoc*4.5,d)*.75,smoothstep(uFoc*.55,uFoc*.18,d)); if(k>.02) c=mix(c,texture(uFar,v).rgb,min(k,1.)); }
 else c+=clamp((c-.25*(texture(uSc,v+vec2(uPx.x,0.)).rgb+texture(uSc,v-vec2(uPx.x,0.)).rgb+texture(uSc,v+vec2(0.,uPx.y)).rgb+texture(uSc,v-vec2(0.,uPx.y)).rgb))*.35,-.06,.06);
 vec3 vo=texture(uVo,v).rgb; c=1.-(1.-c)*(1.-min(sqrt(vo)*.62,vec3(.7))); c+=texture(uBl,v).rgb*uGlow*(1.-c*.6);
 float y=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(y),c,uSat); c=c*uGain+uLift*(1.-c); c=mix(c,c*c*(3.-2.*c),uCon); vec2 q=v*2.-1.; c*=1.-uVig*dot(q*vec2(.55,.62),q*vec2(.55,.62));
 c+=(texture(uNoise,gl_FragCoord.xy/128.*.93+uRnd).a+texture(uNoise,gl_FragCoord.yx/128.*.71+uRnd.yx).a-1.)*uGrain*(1.-.5*y); o=vec4(c*uDim,1.); }`;

const PROGS = { main: [VS_MAIN, FS_MAIN], depth: [VS_MAIN, FS_DEPTH], sky: [VS_SKY, FS_SKY], water: [VS_WATER, FS_WATER], bit: [VS_BIT, FS_BIT], vol: [VS_FULL, FS_VOL], blur: [VS_FULL, FS_BLUR], bright: [VS_FULL, FS_BRIGHT], down: [VS_FULL, FS_DOWN], end: [VS_FULL, FS_END] };
const GEARS = [{ px: 300e3, ms: 0, vol: 0, dof: 0, spot: 0 }, { px: 420e3, ms: 2, vol: 8, dof: 0, spot: 512 }, { px: 620e3, ms: 2, vol: 10, dof: 1, spot: 512 }, { px: 900e3, ms: 4, vol: 14, dof: 1, spot: 512 }];
const ID = M.id();

export class Stage {
  constructor(canvas) {
    this.cv = canvas; const gl = this.gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' }); if (!gl) throw new Error('no webgl2');
    this.p = {}; this.par = gl.getExtension('KHR_parallel_shader_compile'); this.gear = 3; this.meshes = new Set(); this.w = 0;
    for (const k in PROGS) { const p = gl.createProgram(), sh = PROGS[k].map((src, i) => { const s = gl.createShader(i ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); return s; }); gl.linkProgram(p); this.p[k] = { p, sh, u: null }; }
    // one little picture of noise does the clouds, the ripples, the mist and the grain: r, g smooth; b, a white
    const n = 128, d = new Uint8Array(n * n * 4), rnd = (s => () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)(7), lat = [0, 1].map(() => [8, 16, 32, 64].map(f => Float32Array.from({ length: f * f }, rnd)));
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const o = (y * n + x) * 4; for (let c = 0; c < 2; c++) { let v = 0, a = .5; lat[c].forEach((L, k) => { const f = 8 << k, X = x / n * f, Y = y / n * f, i = X | 0, j = Y | 0, u = smooth(0, 1, X - i), w = smooth(0, 1, Y - j), g = (a, b) => L[(b % f) * f + a % f]; v += a * lerp(lerp(g(i, j), g(i + 1, j), u), lerp(g(i, j + 1), g(i + 1, j + 1), u), w); a /= 2; }); d[o + c] = Math.max(0, Math.min(255, ((v / .9375 - .5) * 1.7 + .5) * 255)); } d[o + 2] = rnd() * 255; d[o + 3] = rnd() * 255; }
    const t = this.noise = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, n, n, 0, gl.RGBA, gl.UNSIGNED_BYTE, d); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    this.sun = this.shadow(1024, 1); this.spot = this.shadow(512, 2); this.vao = gl.createVertexArray(); this.bitBuf = gl.createBuffer(); this.bitVao = gl.createVertexArray(); this.bitData = new Float32Array(12 * 700);
    gl.bindVertexArray(this.bitVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.bitBuf); gl.bufferData(gl.ARRAY_BUFFER, this.bitData.byteLength, gl.DYNAMIC_DRAW); for (let i = 0; i < 3; i++) { gl.enableVertexAttribArray(i); gl.vertexAttribPointer(i, 4, gl.FLOAT, false, 48, i * 16); gl.vertexAttribDivisor(i, 1); } gl.bindVertexArray(null);
  }
  /** True once the shaders are compiled (off the main thread where the phone can). */
  ready() {
    const gl = this.gl; if (this.ok) return true;
    if (this.par) for (const k in this.p) if (!gl.getProgramParameter(this.p[k].p, this.par.COMPLETION_STATUS_KHR)) return false;
    for (const k in this.p) { const q = this.p[k]; if (!gl.getProgramParameter(q.p, gl.LINK_STATUS)) throw new Error(k + ': ' + (gl.getProgramInfoLog(q.p) || '') + q.sh.map(s => gl.getShaderInfoLog(s)).join('\n')); q.u = {}; const n = gl.getProgramParameter(q.p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(q.p, i), nm = a.name.replace('[0]', ''); q.u[nm] = gl.getUniformLocation(q.p, nm); } q.sh.forEach(s => gl.deleteShader(s)); }
    return this.ok = true;
  }
  shadow(n, unit) {
    const gl = this.gl, t = gl.createTexture(), f = gl.createFramebuffer(); gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT16, n, n);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null); return { t, f, n, m: M.id(), unit };
  }
  /** geo (storyKit.js) -> a mesh. inst: Float32Array of 8 numbers each [x, y, z, size, sin, cos, tint, phase]. */
  mesh(g, inst) {
    const gl = this.gl, m = { n: 0, vao: gl.createVertexArray(), bufs: [], count: inst ? inst.length / 8 : 1 }, buf = (t, d) => { const b = gl.createBuffer(); gl.bindBuffer(t, b); gl.bufferData(t, d, gl.STATIC_DRAW); m.bufs.push(b); return b; };
    const { v, i } = g.pack ? g.pack() : g; gl.bindVertexArray(m.vao); buf(gl.ARRAY_BUFFER, v); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 28, 0);
    [[1, gl.BYTE, 12], [2, gl.UNSIGNED_BYTE, 16], [3, gl.UNSIGNED_BYTE, 20], [4, gl.UNSIGNED_BYTE, 24]].forEach(([a, t, o]) => { gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 4, t, true, 28, o); });
    if (inst) { buf(gl.ARRAY_BUFFER, inst); for (const a of [5, 6]) { gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 4, gl.FLOAT, false, 32, (a - 5) * 16); gl.vertexAttribDivisor(a, 1); } }
    buf(gl.ELEMENT_ARRAY_BUFFER, i); m.n = i.length; m.inst = !!inst; gl.bindVertexArray(null); this.meshes.add(m); return m;
  }
  /** Water: a flat sheet that knows how deep the ground is under it. */
  sheet(size, step, depth, cx = 0, cz = 0) {
    const n = Math.round(size / step), v = new Float32Array((n + 1) * (n + 1) * 3), ix = []; for (let z = 0, k = 0; z <= n; z++) for (let x = 0; x <= n; x++) { const X = cx + (x - n / 2) * step, Z = cz + (z - n / 2) * step; v[k++] = X; v[k++] = Math.max(-1, depth(X, Z)); v[k++] = Z; }
    for (let z = 0; z < n; z++) for (let x = 0; x < n; x++) { const a = z * (n + 1) + x, q = [a, a + 1, a + n + 1, a + n + 2].map(j => v[j * 3 + 1]); if (Math.max(...q) < -.4) continue; ix.push(a, a + n + 1, a + 1, a + 1, a + n + 1, a + n + 2); }
    const gl = this.gl, m = { vao: gl.createVertexArray(), bufs: [gl.createBuffer(), gl.createBuffer()], n: ix.length }; gl.bindVertexArray(m.vao); gl.bindBuffer(gl.ARRAY_BUFFER, m.bufs[0]); gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.bufs[1]); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(ix), gl.STATIC_DRAW); gl.bindVertexArray(null); this.meshes.add(m); return m;
  }
  free(m) { const gl = this.gl; if (!this.meshes.delete(m)) return; gl.deleteVertexArray(m.vao); m.bufs.forEach(b => gl.deleteBuffer(b)); }
  tex(w, h) { const gl = this.gl, t = gl.createTexture(), f = gl.createFramebuffer(); gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h); for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v); gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, f, w, h }; }
  size() {
    const gl = this.gl, G = GEARS[this.gear], cw = this.cv.clientWidth || 375, ch = this.cv.clientHeight || 667, k = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(G.px / (cw * ch))), w = Math.max(2, Math.round(cw * k)), h = Math.max(2, Math.round(ch * k));
    if (w === this.w && h === this.h && this.g === this.gear) return; for (const x of this.fbs || []) { gl.deleteFramebuffer(x.f); if (x.t) gl.deleteTexture(x.t); (x.r || []).forEach(r => gl.deleteRenderbuffer(r)); }
    this.w = this.cv.width = w; this.h = this.cv.height = h; this.g = this.gear; const ms = this.ms = { f: gl.createFramebuffer(), r: [gl.createRenderbuffer(), gl.createRenderbuffer()] }, n = Math.min(G.ms, gl.getParameter(gl.MAX_SAMPLES)); gl.bindFramebuffer(gl.FRAMEBUFFER, ms.f);
    [[gl.RGBA8, gl.COLOR_ATTACHMENT0], [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT]].forEach(([f, a], i) => { gl.bindRenderbuffer(gl.RENDERBUFFER, ms.r[i]); if (n) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, f, w, h); else gl.renderbufferStorage(gl.RENDERBUFFER, f, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, a, gl.RENDERBUFFER, ms.r[i]); });
    const s = k => [Math.max(2, Math.round(w / k)), Math.max(2, Math.round(h / k))]; this.sc = this.tex(w, h); this.vo = [this.tex(...s(4)), this.tex(...s(4))]; this.br = [this.tex(...s(5)), this.tex(...s(5))]; this.fa = [this.tex(...s(3)), this.tex(...s(3))]; this.fbs = [ms, this.sc, ...this.vo, ...this.br, ...this.fa];
  }
  use(k) { const q = this.p[k]; this.gl.useProgram(q.p); return q.u; }
  lights(u, L, cam) {
    const gl = this.gl, f3 = (n, v) => u[n] && gl.uniform3fv(u[n], v), f1 = (n, v) => u[n] && gl.uniform1f(u[n], v); f3('uL', L.dir); f3('uKey', L.key); f3('uSkyT', L.top); f3('uSkyH', L.hor); f3('uGnd', L.gnd); f3('uFog', L.fog); f3('uSunC', L.sun); f3('uEye', cam.eye); f3('uRim', L.rim || [0, 0, 0]);
    if (u.uFogP) gl.uniform4fv(u.uFogP, L.fogp); f1('uT', L.t); f1('uStars', L.stars || 0); f1('uCloud', L.cloud || 0); f1('uDisc', L.disc || .9992); f1('uFlash', L.flash || 0); f1('uWet', L.wet || 0);
    const S = L.spot, on = S && S.on > 0; if (u.uSpP) { gl.uniform4f(u.uSpP, ...(on ? S.at : [0, 0, 0]), on ? S.fall : 0); if (on) { gl.uniform4f(u.uSpD, ...S.dir, Math.cos(S.cone)); gl.uniform3fv(u.uSpC, V.mul(S.col, S.on)); } } if (u.uSpM) gl.uniformMatrix4fv(u.uSpM, false, this.spot.m);
    if (u.uSM) gl.uniformMatrix4fv(u.uSM, false, this.sun.m); if (u.uSh) gl.uniform1i(u.uSh, 1); if (u.uShS) gl.uniform1i(u.uShS, 2); if (u.uNoise) gl.uniform1i(u.uNoise, 0);
    if (u.uPt) { const p = new Float32Array(12), c = new Float32Array(9); (L.pts || []).slice(0, 3).forEach((q, i) => { p.set([...q.at, q.on > 0 ? q.fall : 0], i * 4); c.set(V.mul(q.col, q.on), i * 3); }); gl.uniform4fv(u.uPt, p); gl.uniform3fv(u.uPc, c); }
  }
  items(u, S, VP, shadow) {
    const gl = this.gl; gl.uniformMatrix4fv(u.uVP, false, VP); gl.uniform1f(u.uT, S.light.t); if (u.uWind) gl.uniform1f(u.uWind, S.wind ?? 1); if (u.uPush) { const p = new Float32Array(16); (S.push || []).slice(0, 4).forEach((q, i) => p.set(q, i * 4)); gl.uniform4fv(u.uPush, p); }
    let tint = '', bones = null, fade = 1; if (u.uFade) gl.uniform1f(u.uFade, 1); gl.uniform3f(u.uTint, 1, 1, 1); gl.uniformMatrix4fv(u.uB, false, ID);
    for (const it of S.items) { if (!it || it.off || (shadow && it.noShadow)) continue; const b = it.bones || ID; if (b !== bones) { gl.uniformMatrix4fv(u.uB, false, b); bones = b; } const f = it.fade ?? 1; if (u.uFade && f !== fade) { gl.uniform1f(u.uFade, f); fade = f; } if (f <= 0) continue; const tk = it.tint ? it.tint.join() : ''; if (tk !== tint) { gl.uniform3fv(u.uTint, it.tint || [1, 1, 1]); tint = tk; }
      gl.bindVertexArray(it.mesh.vao); if (!it.mesh.inst) { gl.vertexAttrib4f(5, 0, 0, 0, 1); gl.vertexAttrib4f(6, 0, 1, 1, 0); } gl.drawElementsInstanced(gl.TRIANGLES, it.mesh.n, gl.UNSIGNED_INT, 0, it.count ?? it.mesh.count); this.calls++; this.tris += it.mesh.n / 3 * (it.count ?? it.mesh.count); }
  }
  /** S: { cam: {eye, at, fov, roll, shift, foc}, light, items, water: {mesh, deep, shal, chop}, bits: [[x,y,z,size, r,g,b,a, vx,vy,vz,0]], wind, push, grade, focus: [x,y,z], reach } */
  draw(S) {
    const gl = this.gl; this.size(); const G = GEARS[this.gear], { cam, light: L } = S, w = this.w, h = this.h; this.calls = this.tris = 0;
    const lk = M.look(cam.eye, cam.at, cam.roll || 0), P = M.persp(cam.fov, w / h, .12, 400, cam.shift || 0), VP = M.mul(P, lk.m), INV = invert(VP); this.VP = VP; this.look = lk;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.noise); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.disable(gl.CULL_FACE);
    // shadows
    { const r = S.reach || 13, m = this.sun, f = V.mul(L.dir, -1), s = V.norm(V.cross(f, Math.abs(f[1]) > .95 ? [1, 0, 0] : [0, 1, 0])), u = V.cross(s, f), t = 2 * r / m.n, c = S.focus || cam.at, cs = Math.round(V.dot(s, c) / t) * t, cu = Math.round(V.dot(u, c) / t) * t, D = 45, cf = V.dot(f, c), X = m.m;
      for (let j = 0; j < 3; j++) { X[j * 4] = s[j] / r; X[j * 4 + 1] = u[j] / r; X[j * 4 + 2] = f[j] / D; X[j * 4 + 3] = 0; } X[12] = -cs / r; X[13] = -cu / r; X[14] = -cf / D; X[15] = 1; this.cast(S, m, X); }
    if (L.spot && L.spot.on > 0 && G.spot) { const q = L.spot, k = M.look(q.at, V.add(q.at, q.dir)); this.spot.m = M.mul(M.persp(Math.min(2.6, q.cone * 2.1), 1, .3, 50), k.m); this.cast(S, this.spot, this.spot.m); }
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.sun.t); gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, this.spot.t);
    // the scene
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.ms.f); gl.viewport(0, 0, w, h); gl.clear(gl.DEPTH_BUFFER_BIT);
    let u = this.use('main'); this.lights(u, L, cam); this.items(u, S, VP);
    if (S.water && !S.water.off) { u = this.use('water'); this.lights(u, L, cam); gl.uniformMatrix4fv(u.uVP, false, VP); gl.uniform3fv(u.uDeep, S.water.deep); gl.uniform3fv(u.uShal, S.water.shal); gl.uniform1f(u.uChop, S.water.chop ?? 1); gl.uniform1f(u.uY, S.water.y ?? 0); gl.uniform1f(u.uFoam, S.water.foam ?? 1); gl.bindVertexArray(S.water.mesh.vao); gl.drawElements(gl.TRIANGLES, S.water.mesh.n, gl.UNSIGNED_INT, 0); this.calls++; }
    u = this.use('sky'); this.lights(u, L, cam); gl.uniformMatrix4fv(u.uInv, false, INV); gl.bindVertexArray(this.vao); gl.depthFunc(gl.LEQUAL); gl.drawArrays(gl.TRIANGLES, 0, 3); gl.depthFunc(gl.LESS); this.calls++;
    const n = Math.min(S.bits ? S.bits.length : 0, 700); if (n) { for (let i = 0; i < n; i++) this.bitData.set(S.bits[i], i * 12); u = this.use('bit'); gl.uniformMatrix4fv(u.uVP, false, VP); gl.uniform3fv(u.uR, lk.r); gl.uniform3fv(u.uU, lk.u); gl.uniform3fv(u.uEye, cam.eye); gl.bindVertexArray(this.bitVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.bitBuf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.bitData, 0, n * 12);
      gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n); gl.disable(gl.BLEND); gl.depthMask(true); this.calls++; }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.ms.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.sc.f); gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST); gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]);
    // after the shutter
    gl.disable(gl.DEPTH_TEST); gl.depthMask(false); gl.bindVertexArray(this.vao); const g = S.grade || {};
    if (G.vol) this.pass('vol', this.sc, this.vo[0], u => { this.lights(u, L, cam); gl.uniformMatrix4fv(u.uInv, false, INV); gl.uniform1f(u.uSteps, G.vol); gl.uniform1f(u.uShaft, L.shaft ?? 1); }), this.soft(this.vo); else this.wipe(this.vo[0]);
    this.pass('bright', this.sc, this.br[0], u => gl.uniform2f(u.uPx, 1 / w, 1 / h)); this.soft(this.br); if (G.dof) { this.pass('down', this.sc, this.fa[0], u => gl.uniform2f(u.uPx, 1 / w, 1 / h)); this.soft(this.fa); }
    this.pass('end', this.sc, null, u => { const T = (n, k, t) => { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(u[n], k); }; T('uBl', 9, this.br[0].t); T('uVo', 10, this.vo[0].t); T('uFar', 11, this.fa[0].t); gl.uniform1i(u.uNoise, 0); gl.uniform2f(u.uPx, 1 / w, 1 / h); gl.uniform2f(u.uRnd, Math.random(), Math.random());
      gl.uniform3fv(u.uLift, g.lift || [0, 0, 0]); gl.uniform3fv(u.uGain, g.gain || [1, 1, 1]); gl.uniform1f(u.uFoc, cam.foc || V.len(V.sub(cam.at, cam.eye))); gl.uniform1f(u.uDof, G.dof ? cam.dof ?? .8 : 0); gl.uniform1f(u.uGlow, g.glow ?? .7); gl.uniform1f(u.uSat, g.sat ?? 1.06); gl.uniform1f(u.uVig, g.vig ?? .55); gl.uniform1f(u.uGrain, g.grain ?? .03); gl.uniform1f(u.uDim, g.dim ?? 1); gl.uniform1f(u.uCon, g.con ?? .25); });
    gl.bindVertexArray(null);
  }
  cast(S, m, X) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, m.f); gl.viewport(0, 0, m.n, m.n); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.5, 3); this.items(this.use('depth'), S, X, true); gl.disable(gl.POLYGON_OFFSET_FILL); }
  pass(k, src, dst, set) { const gl = this.gl, u = this.use(k); gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.f : null); gl.viewport(0, 0, dst ? dst.w : this.w, dst ? dst.h : this.h); gl.activeTexture(gl.TEXTURE8); gl.bindTexture(gl.TEXTURE_2D, src.t); gl.uniform1i(u.uSc, 8); set(u); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  soft([a, b]) { const gl = this.gl; this.pass('blur', a, b, u => gl.uniform2f(u.uPx, 1 / a.w, 0)); this.pass('blur', b, a, u => gl.uniform2f(u.uPx, 0, 1 / a.h)); }
  wipe(t) { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, t.f); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT); }
  /** Where a point in the world is on the screen, 0..1 from the top left; z < 0 = behind you. */
  spotOn(p) { const m = this.VP, x = m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12], y = m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13], w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15]; return [x / w * .5 + .5, .5 - y / w * .5, w]; }
  drop() { for (const m of [...this.meshes]) this.free(m); this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
export function invert(m) {
  const o = new Float32Array(16), [a, b, c, d, e, f, g, h, i, j, k, l, n, p, q, r] = m, A = a * f - b * e, B = a * g - c * e, C = a * h - d * e, D = b * g - c * f, E = b * h - d * f, F = c * h - d * g, G = i * p - j * n, H = i * q - k * n, I = i * r - l * n, J = j * q - k * p, K = j * r - l * p, L = k * r - l * q, t = 1 / (A * L - B * K + C * J + D * I - E * H + F * G);
  o.set([(f * L - g * K + h * J) * t, (c * K - b * L - d * J) * t, (p * F - q * E + r * D) * t, (k * E - j * F - l * D) * t, (g * I - e * L - h * H) * t, (a * L - c * I + d * H) * t, (q * C - n * F - r * B) * t, (i * F - k * C + l * B) * t, (e * K - f * I + h * G) * t, (b * I - a * K - d * G) * t, (n * E - p * C + r * A) * t, (j * C - i * E - l * A) * t, (f * H - e * J - g * G) * t, (a * J - b * H + c * G) * t, (p * B - n * D - q * A) * t, (i * D - j * B + k * A) * t]); return o;
}
