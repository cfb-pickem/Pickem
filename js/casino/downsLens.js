// js/casino/downsLens.js: what happens between the 3D scene and the phone's screen, the way a TV camera does it.
//
// The scene is drawn into an antialiased buffer. Its alpha is not transparency: it says how far away the world is at
// that pixel (0 = a horse, never smeared). From that one number the last pass knows how each piece of background moved
// since the last frame, so a panning camera streaks the crowd and the rail while the field stays sharp, and how far
// out of focus it is. Then a little glow off the highlights, the grade, a vignette and grain. See docs/race-realism.md.
//
// Also here: the sun's shadow map (one depth picture that follows the pack).
const VS = `#version 300 es
precision highp float; out vec2 v; void main(){ v=vec2(float((gl_VertexID<<1)&2),float(gl_VertexID&2)); gl_Position=vec4(v*2.-1.,0.,1.); }`;
export const LENS = {
  // a third of the size: only what is out of focus (a horse or a sharp white rail would leave a halo), weight in alpha
  down: [VS, `#version 300 es
precision mediump float; in vec2 v; out vec4 o; uniform sampler2D uSc; uniform vec2 uPx; uniform highp float uFoc;
void main(){ vec4 s=vec4(0.); for(int i=0;i<4;i++){ vec4 t=texture(uSc,v+uPx*vec2(float(i&1)*2.-1.,float(i>>1)*2.-1.)); highp float d=20.*t.a/max(1.001-t.a,.001); float w=smoothstep(.02,.2,t.a)*(.04+smoothstep(uFoc*1.05,uFoc*1.5,d)+1.-smoothstep(uFoc*.35,uFoc*.7,d)); s+=vec4(t.rgb*w,w); } o=s*.25; }`],
  bright: [VS, `#version 300 es
precision mediump float; in vec2 v; out vec4 o; uniform sampler2D uSc; uniform vec2 uPx;
void main(){ vec3 s=vec3(0.); for(int i=0;i<4;i++){ vec3 t=texture(uSc,v+uPx*vec2(float(i&1)*4.-2.,float(i>>1)*4.-2.)).rgb; s+=t*smoothstep(.87,1.,max(t.r,max(t.g,t.b))); } o=vec4(s*.25,1.); }`],
  blur: [VS, `#version 300 es
precision mediump float; in vec2 v; out vec4 o; uniform sampler2D uSc; uniform vec2 uPx;
void main(){ o=texture(uSc,v)*.227; vec2 a=uPx*1.385,b=uPx*3.231; o+=(texture(uSc,v+a)+texture(uSc,v-a))*.3162+(texture(uSc,v+b)+texture(uSc,v-b))*.0703; }`],
  lens: [VS, `#version 300 es
precision highp float; in vec2 v; out vec4 o; uniform sampler2D uSc,uBl,uBr,uNoise; uniform mat4 uPrev; uniform vec3 uF,uR,uU,uEye,uLift,uGain; uniform vec2 uTan,uPx,uRnd; uniform float uShut,uDof,uFoc,uGlow,uSat,uGrain,uVig,uSharp,uCoc;
void main(){ vec4 s=texture(uSc,v); vec3 c=s.rgb; vec2 q=v*2.-1.; float d=20.*s.a/max(1.001-s.a,.001);
 vec4 e0=texture(uSc,v+vec2(uPx.x,0.)),e1=texture(uSc,v-vec2(uPx.x,0.)),e2=texture(uSc,v+vec2(0.,uPx.y)),e3=texture(uSc,v-vec2(0.,uPx.y));
 // a pixel half horse and half track keeps its soft edge: blurring it as track would leave the horse a staircase outline
 float r=s.a/max(max(max(e0.a,e1.a),max(e2.a,e3.a)),.001),edge=min(min(e0.a,e1.a),min(e2.a,e3.a))<.02?smoothstep(.65,1.,r):smoothstep(.3,.7,r);
 // sharpen the way a broadcast camera does, only what's in focus
 c+=clamp((c-(e0.rgb+e1.rgb+e2.rgb+e3.rgb)*.25)*uSharp,-.09,.09)*(1.-smoothstep(.25,.75,s.a))*(1.-smoothstep(.02,.12,max(max(e0.a,e1.a),max(e2.a,e3.a))-min(min(e0.a,e1.a),min(e2.a,e3.a))));   // never across an outline: that draws a pale line round a horse
 // the shutter's smear and a mild softness share the same seven looks; far out of focus comes from the small blurred copy
 if(s.a>.03){ float k=uDof*max(smoothstep(uFoc*1.06,uFoc*2.8,d),smoothstep(uFoc*.62,uFoc*.25,d)),coc=min(k,.6)*uPx.y*uCoc; vec2 m=vec2(0.); if(uShut>0.){ vec4 p=uPrev*vec4(uEye+(uF+uR*q.x*uTan.x+uU*q.y*uTan.y)*d,1.); m=(v-(p.xy/max(p.w,.05)*.5+.5))*uShut; } float l=length(m); m*=min(1.,.045/max(l,1e-5));
   if(l>uPx.x*.6||coc>uPx.y*.6){ float j=(texture(uNoise,gl_FragCoord.xy/256.+uRnd).a-.5)*smoothstep(2.,9.,l/uPx.x); vec4 a=vec4(c,1.); for(int i=0;i<7;i++){ float f=float(i),g=f*2.4; vec4 t=texture(uSc,v+m*((f+.5+j)/7.-.5)+vec2(cos(g)*uPx.x/uPx.y,sin(g))*coc*sqrt((f+.7)/7.)); float w=smoothstep(.02,.12,t.a)*mix(1.,.05+smoothstep(uFoc*.95,uFoc*1.25,20.*t.a/max(1.001-t.a,.001)),min(1.,k*2.)*step(uFoc,d)); a+=vec4(t.rgb*w,w); } c=mix(c,a.rgb/a.a,edge); }
   if(k>.3){ vec4 b=texture(uBl,v); c=mix(c,b.rgb/max(b.a,.01),smoothstep(.45,1.,k)*smoothstep(0.,.35,b.a)*edge); } }
 c+=texture(uBr,v).rgb*uGlow*(1.-c*.7);
 float y=dot(c,vec3(.2126,.7152,.0722)); c=mix(vec3(y),c,uSat); c=c*uGain+uLift*(1.-c);
 c*=1.-uVig*dot(q*vec2(.62,.8),q*vec2(.62,.8)); c+=(texture(uNoise,gl_FragCoord.xy/256.*.9+uRnd).a-.5)*uGrain*(1.-.6*y); o=vec4(c,1.); }`],
};

export class Lens {
  // program(name, [vs, fs]) -> { p, u }
  constructor(gl, program) {
    this.gl = gl; this.p = {}; for (const k of Object.keys(LENS)) this.p[k] = program(k, LENS[k]);
    this.vao = gl.createVertexArray(); this.prev = null; this.w = 0; this.level = -1; this.fbs = [];
  }
  target(w, h) {
    const gl = this.gl, t = gl.createTexture(), f = gl.createFramebuffer(); gl.activeTexture(gl.TEXTURE0 + 8); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, f, w, h };
  }
  drop() { const gl = this.gl; for (const x of this.fbs) { gl.deleteFramebuffer(x.f); if (x.t) gl.deleteTexture(x.t); for (const r of x.r || []) gl.deleteRenderbuffer(r); } this.fbs = []; }
  // level 3: everything. 2: half the antialiasing. 1: no focus falloff. 0: no glow either
  size(w, h, level) {
    if (w === this.w && h === this.h && level === this.level) return; this.drop(); this.w = w; this.h = h; this.level = level; const gl = this.gl;
    const ms = { f: gl.createFramebuffer(), r: [gl.createRenderbuffer(), gl.createRenderbuffer()] }, n = Math.min(level > 2 ? 4 : 2, gl.getParameter(gl.MAX_SAMPLES)); gl.bindFramebuffer(gl.FRAMEBUFFER, ms.f);
    gl.bindRenderbuffer(gl.RENDERBUFFER, ms.r[0]); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.RGBA8, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, ms.r[0]);
    gl.bindRenderbuffer(gl.RENDERBUFFER, ms.r[1]); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, ms.r[1]);
    this.ms = ms; this.sc = this.target(w, h); this.fbs = [ms, this.sc]; const s = k => [Math.max(2, Math.round(w / k)), Math.max(2, Math.round(h / k))];
    if (level > 1) { this.bg = [this.target(...s(3)), this.target(...s(3))]; this.fbs.push(...this.bg); }
    if (level > 0) { this.br = [this.target(...s(5)), this.target(...s(5))]; this.fbs.push(...this.br); }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); this.prev = null;
  }
  begin() { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.ms.f); gl.viewport(0, 0, this.w, this.h); }
  pass(k, src, dst, set) {
    const gl = this.gl, { p, u } = this.p[k]; gl.bindFramebuffer(gl.FRAMEBUFFER, dst ? dst.f : null); gl.viewport(0, 0, dst ? dst.w : this.w, dst ? dst.h : this.h); gl.useProgram(p);
    gl.activeTexture(gl.TEXTURE0 + 8); gl.bindTexture(gl.TEXTURE_2D, src.t); gl.uniform1i(u.uSc, 8); set(u); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  // o: { VP, bas, eye, dt, foc (meters), dof 0..1, cut, grade: { sat, gain, lift, glow, vig, grain, sharp } }
  end(o) {
    const gl = this.gl, { w, h, level } = this; gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.ms.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.sc.f); gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0]); gl.disable(gl.DEPTH_TEST); gl.disable(gl.BLEND); gl.depthMask(false); gl.bindVertexArray(this.vao);
    const px = (u, x, a = 1, b = 1) => gl.uniform2f(u.uPx, a / x.w, b / x.h), dof = level > 1 ? o.dof : 0, G = o.grade;
    if (dof > 0) { const [a, b] = this.bg; this.pass('down', this.sc, a, u => { px(u, this.sc); gl.uniform1f(u.uFoc, o.foc); }); this.pass('blur', a, b, u => px(u, a, 1, 0)); this.pass('blur', b, a, u => px(u, a, 0, 1)); }
    if (level > 0) { const [a, b] = this.br; this.pass('bright', this.sc, a, u => px(u, this.sc)); this.pass('blur', a, b, u => px(u, a, 1.4, 0)); this.pass('blur', b, a, u => px(u, a, 0, 1.4)); }
    this.pass('lens', this.sc, null, u => {
      const T = (n, k, t) => { gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(u[n], k); }; T('uBl', 9, dof > 0 ? this.bg[0].t : this.sc.t); T('uBr', 10, level > 0 ? this.br[0].t : this.sc.t); gl.uniform1i(u.uNoise, 0);
      const still = !this.prev || o.cut || o.dt <= 0; gl.uniformMatrix4fv(u.uPrev, false, still ? o.VP : this.prev); gl.uniform1f(u.uShut, still ? 0 : Math.min(1, (1 / 110) / o.dt));   // the shutter stays open for the same time however fast the phone draws
      gl.uniform3fv(u.uF, o.bas.f); gl.uniform3fv(u.uR, o.bas.r); gl.uniform3fv(u.uU, o.bas.u); gl.uniform2fv(u.uTan, o.bas.tan); gl.uniform3fv(u.uEye, o.eye); px(u, this.sc); gl.uniform2f(u.uRnd, Math.random(), Math.random());
      gl.uniform1f(u.uDof, dof); gl.uniform1f(u.uCoc, h / 90); gl.uniform1f(u.uFoc, o.foc); gl.uniform1f(u.uGlow, level > 0 ? G.glow : 0); gl.uniform1f(u.uSat, G.sat); gl.uniform3fv(u.uGain, G.gain); gl.uniform3fv(u.uLift, G.lift); gl.uniform1f(u.uVig, G.vig); gl.uniform1f(u.uGrain, G.grain); gl.uniform1f(u.uSharp, G.sharp);
    });
    this.prev = Float32Array.from(o.VP); gl.bindVertexArray(null);
  }
}

// The sun's own picture of the pack: depth only, straight down its rays, snapped to its own pixels so edges don't crawl.
export class SunMap {
  constructor(gl, n = 1536) {
    this.gl = gl; this.n = n; this.VP = new Float32Array(16); const t = this.t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + 7); gl.bindTexture(gl.TEXTURE_2D, t); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.DEPTH_COMPONENT16, n, n);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_COMPARE_MODE, gl.COMPARE_REF_TO_TEXTURE], [gl.TEXTURE_COMPARE_FUNC, gl.LEQUAL]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.f = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, t, 0); gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }
  // c: the middle of what matters [x, z]; r: meters around it
  aim(sun, c, r, V = this.VP, n = this.n) {
    const f = [-sun[0], -sun[1], -sun[2]], l = Math.hypot(f[0], f[2]) || 1, s = [-f[2] / l, 0, f[0] / l], u = [s[1] * f[2] - s[2] * f[1], s[2] * f[0] - s[0] * f[2], s[0] * f[1] - s[1] * f[0]], D = 90, t = 2 * r / n;
    const o = [c[0], 0, c[1]], dot = a => a[0] * o[0] + a[1] * o[1] + a[2] * o[2], cs = Math.round(dot(s) / t) * t, cu = Math.round(dot(u) / t) * t, cf = dot(f); this.r = r;
    for (let j = 0; j < 3; j++) { V[j * 4] = s[j] / r; V[j * 4 + 1] = u[j] / r; V[j * 4 + 2] = f[j] / D; V[j * 4 + 3] = 0; } V[12] = -cs / r; V[13] = -cu / r; V[14] = -cf / D; V[15] = 1;
  }
  begin() { const gl = this.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.f); gl.viewport(0, 0, this.n, this.n); gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND); gl.clear(gl.DEPTH_BUFFER_BIT); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(1.6, 3); }
  tile(k) { const m = this.n / 2; this.gl.viewport((k & 1) * m, (k >> 1) * m, m, m); }   // four lamps share the map at night
  end() { this.gl.disable(this.gl.POLYGON_OFFSET_FILL); }
}
