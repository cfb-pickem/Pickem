// tools/casino/cinema/engine.js: the offline renderer for the casino cutscenes (2026-12-13).
//
// Every story cinematic in the casino is pre-rendered to a short MP4 on the Windows PC
// (render.mjs) and the phone only plays video, so the look can cost far more per frame
// than a phone could afford live:
//   * 2.5D camera: each painted plate (img/cine, upscaled) becomes a dense mesh pushed
//     back by its depth map (Depth Anything V2), shot through a real pinhole camera, so
//     dollies and trucks get true parallax,
//   * sprites and procedural art stand in the same 3D space (their depth comes from the
//     floor under their feet), bend, breathe, squash, get the scene's light and a rim,
//   * deterministic particles (confetti, bills, coins, rain, sparks, embers, smoke, glints),
//     volumetric beams and glows,
//   * per subframe: depth of field from a circle-of-confusion buffer; 8 subframes per
//     frame make real motion blur; then bloom, a filmic tone map, grade, vignette,
//     chromatic fringe and grain.
// Stage units are the old SVG stage's (360 x 520, plates at -235..595 x -155..675), so
// the scenes keep their old blocking. Nothing reads the clock: frame(t) is pure.

export const W = 720, H = 1280, Z0 = 1000;
const PLATE = { x: -235, y: -155, s: 830 };
const EYE = [180, 260];

// ---------- tiny helpers ----------
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a, b, k) => a + (b - a) * k;
export const smooth = k => { k = clamp(k); return k * k * (3 - 2 * k); };
export const ease = {
  inOut: k => { k = clamp(k); return k < .5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2; },
  out: k => 1 - Math.pow(1 - clamp(k), 3),
  in: k => Math.pow(clamp(k), 3),
  outBack: k => { k = clamp(k); const c = 1.70158; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); },
  expo: k => (k >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp(k))),
  sine: k => -(Math.cos(Math.PI * clamp(k)) - 1) / 2,
};
// value of a keyframed track [[t, v], ...] (v number or array), eased per segment
export function track(keys, t, e = ease.inOut) {
  if (t <= keys[0][0]) return keys[0][1];
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, a] = keys[i - 1], [t1, b] = keys[i], k = (keys[i][2] || e)((t - t0) / (t1 - t0));
      return Array.isArray(a) ? a.map((v, j) => lerp(v, b[j], k)) : lerp(a, b, k);
    }
  }
  return keys[keys.length - 1][1];
}
export function hash(n) { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); }
export const rnd = (seed, i, k = 0) => hash(seed * 1000.13 + i * 7.31 + k * 13.7);
// smooth 1D noise in [-1, 1]
export function noise(x, seed = 0) {
  const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f);
  return lerp(hash(i + seed * 57) * 2 - 1, hash(i + 1 + seed * 57) * 2 - 1, u);
}
export const hex = (c, a = 1) => { const n = parseInt(c.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255, a]; };
const toLin = c => c.map((v, i) => (i < 3 ? Math.pow(v, 2.2) : v));

// ---------- GL plumbing ----------
function sh(gl, type, src) {
  const s = gl.createShader(type); gl.shaderSource(s, '#version 300 es\nprecision highp float;\n' + src); gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) + '\n' + src);
  return s;
}
function prog(gl, vs, fs) {
  const p = gl.createProgram(); gl.attachShader(p, sh(gl, gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl, gl.FRAGMENT_SHADER, fs)); gl.bindAttribLocation(p, 0, 'aUV'); gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  const u = {}; const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
  for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i); u[a.name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, a.name); }
  return { p, u };
}
function target(gl, w, h, n = 1) {
  const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  const tex = [];
  for (let i = 0; i < n; i++) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
    tex.push(t);
  }
  let depth = null;
  if (n > 1) { depth = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, depth); gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth); }
  gl.drawBuffers(tex.map((_, i) => gl.COLOR_ATTACHMENT0 + i));
  return { fb, tex, w, h };
}

const CAM_GLSL = `
uniform vec4 uCam;      // camera position x, y, z, and h (stage units visible at Z0)
uniform float uRoll;
uniform vec2 uShift;    // lens shift, px (frames the shot without moving the camera)
const float Z0 = ${Z0.toFixed(1)};
vec4 project(vec3 P) {
  float d = max(P.z - uCam.z, 1.0);
  vec2 rel = (P.xy - uCam.xy) * (${H.toFixed(1)} / uCam.w) * (Z0 / d) + uShift;
  float c = cos(uRoll), s = sin(uRoll);
  rel = vec2(c * rel.x - s * rel.y, s * rel.x + c * rel.y);
  vec2 ndc = vec2(rel.x / ${(W / 2).toFixed(1)}, -rel.y / ${(H / 2).toFixed(1)});
  return vec4(ndc, clamp(d / 20000.0, 0.0, 1.0) * 2.0 - 1.0, 1.0);
}
uniform float uFocus;   // Z in focus
uniform float uDof;     // px of blur per unit of Z0-disparity
float cocOf(float Z) { return clamp(uDof * (Z0 / uFocus - Z0 / max(Z - uCam.z + Z0 * 0.0, 1.0)), -18.0, 18.0); }
`;

// The plate: a grid pushed back by the depth map.
const PLATE_VS = `
in vec2 aUV;
uniform sampler2D uDepth;
uniform vec3 uPlate;    // x, y, size (stage units)
uniform vec2 uZ;        // Z of disparity 0 (far) and 1 (near)
${CAM_GLSL}
out vec2 vUV; out float vZ;
void main() {
  float disp = texture(uDepth, aUV).r;
  float Z = 1.0 / mix(1.0 / uZ.x, 1.0 / uZ.y, disp);
  vec2 w = uPlate.xy + aUV * uPlate.z;
  vec3 P = vec3(vec2(${EYE[0]}.0, ${EYE[1]}.0) + (w - vec2(${EYE[0]}.0, ${EYE[1]}.0)) * Z / Z0, Z);
  vUV = aUV; vZ = Z;
  gl_Position = project(P);
}`;
const PLATE_FS = `
in vec2 vUV; in float vZ;
uniform sampler2D uTex;
uniform vec4 uTint; uniform vec4 uCam; uniform float uFocus; uniform float uDof;
const float Z0 = ${Z0.toFixed(1)};
layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oD;
void main() {
  vec3 c = texture(uTex, vUV).rgb * uTint.rgb * uTint.a;
  oC = vec4(c, 1.0);
  float d = max(vZ - uCam.z, 1.0);
  oD = vec4(clamp(uDof * (Z0 / uFocus - Z0 / d), -18.0, 18.0), 0.0, 0.0, 1.0);
}`;

// Sprites and procedural layers: a bendable billboard.
const SPRITE_VS = `
in vec2 aUV;            // u 0..1 across, v 0..1 bottom..top
uniform vec3 uPos;      // anchor point in 3D
uniform vec2 uSize;     // stage units at Z0 (w, h)
uniform vec2 uAnchor;   // 0..1 of the box that sits at uPos (0.5, 0 = bottom center)
uniform vec4 uXf;       // rot, squashX, squashY, bend (stage units of top offset)
uniform vec2 uFlip;     // flipX (1/-1), skew
uniform vec4 uCrop;     // uv rect
${CAM_GLSL}
out vec2 vUV; out float vZ;
void main() {
  vec2 l = vec2((aUV.x - uAnchor.x) * uSize.x * uXf.y, (aUV.y - uAnchor.y) * uSize.y * uXf.z);
  float hk = clamp(aUV.y - uAnchor.y, 0.0, 1.0);
  l.x += uXf.w * hk * hk + uFlip.y * l.y;
  float c = cos(uXf.x), s = sin(uXf.x);
  l = vec2(c * l.x - s * l.y, s * l.x + c * l.y);
  vec3 P = uPos + vec3(l.x, -l.y, 0.0) * (uPos.z / Z0);
  vec2 uv = vec2(uFlip.x > 0.0 ? aUV.x : 1.0 - aUV.x, 1.0 - aUV.y);
  vUV = uCrop.xy + uv * uCrop.zw; vZ = uPos.z;
  gl_Position = project(P);
}`;
const SPRITE_FS = `
in vec2 vUV; in float vZ;
uniform sampler2D uTex;
uniform vec4 uTint;     // rgb multiply, alpha
uniform vec3 uAdd;      // emissive add (linear)
uniform float uEmit;    // brightness multiplier (bloom)
uniform vec4 uRim;      // rgb, strength
uniform vec2 uRimDir;   // uv offset toward the light
uniform vec4 uCam; uniform float uFocus; uniform float uDof; uniform float uBlurAdd;
uniform float uSil;     // 1: silhouette (shadow) color only
const float Z0 = ${Z0.toFixed(1)};
layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oD;
void main() {
  vec4 t = texture(uTex, vUV);
  float a = t.a * uTint.a;
  if (a < 0.003) discard;
  vec3 c = t.rgb * uTint.rgb * uEmit + uAdd * t.a;
  if (uRim.a > 0.0) {
    float back = texture(uTex, vUV + uRimDir).a;
    c += uRim.rgb * uRim.a * clamp(t.a - back, 0.0, 1.0);
  }
  if (uSil > 0.5) c = uTint.rgb;
  oC = vec4(c * a, a);
  float d = max(vZ - uCam.z, 1.0);
  float coc = clamp(uDof * (Z0 / uFocus - Z0 / d), -18.0, 18.0);
  coc = coc + sign(coc + 0.0001) * uBlurAdd;
  oD = vec4(coc * a, 0.0, 0.0, a);
}`;

// Glows and beams: additive, procedural.
const LIGHT_FS = `
in vec2 vUV; in float vZ;
uniform vec4 uTint; uniform float uEmit; uniform int uKind; uniform float uTime; uniform float uSoft;
layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oD;
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
void main() {
  vec2 p = vUV * 2.0 - 1.0;
  float v = 0.0;
  if (uKind == 0) {            // glow
    float r = length(p); v = pow(max(0.0, 1.0 - r), 2.2) + 0.35 * exp(-r * r * 18.0);
  } else {                     // beam: origin at v=1 (top of uv flipped), fades to the far end
    float along = 1.0 - vUV.y, across = abs(p.x);
    float soft = smoothstep(1.0, 1.0 - uSoft, across);
    float dust = 0.75 + 0.5 * n2(vec2(p.x * 6.0, along * 10.0 - uTime * 0.6));
    v = soft * pow(1.0 - along, 1.4) * dust;
  }
  oC = vec4(uTint.rgb * uTint.a * uEmit * v, 0.0);
  oD = vec4(0.0);
}`;

// Particles: instanced quads from an atlas.
const PART_VS = `
in vec2 aUV;
in vec4 iPos;    // x, y, z, size
in vec4 iRot;    // rot, aspect, flipScale(3D tumble), frame
in vec4 iCol;    // rgba (linear premult later)
in vec2 iVel;    // screen-ish stretch in stage units
${CAM_GLSL}
out vec2 vUV; out vec4 vCol; out float vZ;
uniform vec2 uAtlas; // cells x, y
void main() {
  vec2 q = aUV - 0.5;
  q.x *= iRot.y * iRot.z;
  float L = length(iVel);
  vec2 dir = L > 0.001 ? iVel / L : vec2(0.0, 1.0);
  float c = cos(iRot.x), s = sin(iRot.x);
  vec2 l = vec2(c * q.x - s * q.y, s * q.x + c * q.y) * iPos.w;
  if (L > 0.001) { l += dir * dot(l, dir) * (L / max(iPos.w, 0.001)); }
  vec3 P = vec3(vec2(${EYE[0]}.0, ${EYE[1]}.0) + (iPos.xy - vec2(${EYE[0]}.0, ${EYE[1]}.0)) * iPos.z / Z0 + l * iPos.z / Z0, iPos.z);
  float f = iRot.w;
  vec2 cell = vec2(mod(f, uAtlas.x), floor(f / uAtlas.x));
  vUV = (cell + vec2(aUV.x, 1.0 - aUV.y)) / uAtlas;
  vCol = iCol; vZ = iPos.z;
  gl_Position = project(P);
}`;
const PART_FS = `
in vec2 vUV; in vec4 vCol; in float vZ;
uniform sampler2D uTex; uniform float uAdditive; uniform float uEmit;
uniform vec4 uCam; uniform float uFocus; uniform float uDof;
const float Z0 = ${Z0.toFixed(1)};
layout(location = 0) out vec4 oC; layout(location = 1) out vec4 oD;
void main() {
  vec4 t = texture(uTex, vUV);
  float a = t.a * vCol.a;
  if (a < 0.003) discard;
  vec3 c = t.rgb * vCol.rgb * uEmit;
  if (uAdditive > 0.5) { oC = vec4(c * a, 0.0); oD = vec4(0.0); return; }
  oC = vec4(c * a, a);
  float d = max(vZ - uCam.z, 1.0);
  oD = vec4(clamp(uDof * (Z0 / uFocus - Z0 / d), -18.0, 18.0) * a, 0.0, 0.0, a);
}`;

const QUAD_VS = `in vec2 aUV; out vec2 vUV; void main() { vUV = aUV; gl_Position = vec4(aUV * 2.0 - 1.0, 0.0, 1.0); }`;
// Depth of field: gather over a golden-angle disk; far taps only reach as far as the
// center's own blur (so a sharp subject never gets background smeared over it).
const DOF_FS = `
in vec2 vUV; uniform sampler2D uC; uniform sampler2D uD; uniform vec2 uPx; uniform float uW;
out vec4 o;
void main() {
  vec4 c0 = texture(uC, vUV); float k0 = texture(uD, vUV).r;
  vec3 acc = c0.rgb; float wsum = 1.0;
  float R = 18.0;
  for (int i = 1; i < 48; i++) {
    float r = sqrt(float(i) / 48.0) * R, a = float(i) * 2.39996;
    vec2 off = vec2(cos(a), sin(a)) * r;
    vec2 uv = vUV + off * uPx;
    float k = texture(uD, uv).r;
    float reach = k < 0.0 ? -k : min(k, max(k0, 0.0));
    if (k0 < 0.0) reach = max(reach, -k0);
    float w = smoothstep(r - 1.0, r + 0.5, reach);
    acc += texture(uC, uv).rgb * w; wsum += w;
  }
  vec3 col = acc / wsum;
  o = vec4(col * uW, 1.0);
}`;
const DOWN_FS = `in vec2 vUV; uniform sampler2D uT; uniform vec2 uPx; uniform float uThresh; out vec4 o;
void main() {
  vec3 c = texture(uT, vUV + uPx * vec2(-1, -1)).rgb + texture(uT, vUV + uPx * vec2(1, -1)).rgb
         + texture(uT, vUV + uPx * vec2(-1, 1)).rgb + texture(uT, vUV + uPx * vec2(1, 1)).rgb;
  c = c * 0.25;
  if (uThresh > 0.0) { float b = max(c.r, max(c.g, c.b)); c *= smoothstep(uThresh, uThresh * 1.8, b); }
  o = vec4(c, 1.0);
}`;
const UP_FS = `in vec2 vUV; uniform sampler2D uT; uniform vec2 uPx; out vec4 o;
void main() {
  vec3 c = texture(uT, vUV + uPx * vec2(-1, 0)).rgb * 2.0 + texture(uT, vUV + uPx * vec2(1, 0)).rgb * 2.0
         + texture(uT, vUV + uPx * vec2(0, -1)).rgb * 2.0 + texture(uT, vUV + uPx * vec2(0, 1)).rgb * 2.0
         + texture(uT, vUV + uPx * vec2(-1, -1)).rgb + texture(uT, vUV + uPx * vec2(1, -1)).rgb
         + texture(uT, vUV + uPx * vec2(-1, 1)).rgb + texture(uT, vUV + uPx * vec2(1, 1)).rgb;
  o = vec4(c / 12.0, 1.0);
}`;
const FINAL_FS = `in vec2 vUV; uniform sampler2D uT; uniform sampler2D uB; uniform float uBloom; uniform float uExpo;
uniform vec3 uLift; uniform vec3 uGain; uniform float uSat; uniform float uContrast; uniform float uVig; uniform float uGrain;
uniform float uSeed; uniform float uCA; uniform vec4 uFlash; uniform float uFade; uniform float uTame;
out vec4 o;
float h2(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed) * 43758.5453); }
vec3 aces(vec3 x) { return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0); }
void main() {
  vec2 d = vUV - 0.5;
  vec3 c;
  c.r = texture(uT, vUV - d * uCA).r; c.g = texture(uT, vUV).g; c.b = texture(uT, vUV + d * uCA).b;
  c += texture(uB, vUV).rgb * uBloom;
  c = c * uExpo + uFlash.rgb * uFlash.a;
  c = aces(c);
  c = pow(c, vec3(1.0 / 2.2));
  c = (c - 0.5) * uContrast + 0.5;
  c = c * uGain + uLift * (1.0 - c);
  float l = dot(c, vec3(0.299, 0.587, 0.114));
  c = mix(vec3(l), c, uSat);
  // tame the neon: purples, magentas and electric blues lose most of their saturation
  float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), ch = mx - mn;
  if (ch > 1e-4) {
    float hue = mx == c.r ? mod((c.g - c.b) / ch, 6.0) : mx == c.g ? (c.b - c.r) / ch + 2.0 : (c.r - c.g) / ch + 4.0;
    hue *= 60.0;
    float w = smoothstep(195.0, 225.0, hue) * (1.0 - smoothstep(320.0, 345.0, hue));
    float l2 = dot(c, vec3(0.299, 0.587, 0.114));
    c = mix(c, vec3(l2) * vec3(1.02, 1.0, 0.98), w * uTame);
  }
  float v = smoothstep(0.95, 0.25, length(d * vec2(1.0, 0.75)) * 1.25);
  c *= mix(1.0, v, uVig);
  c += (h2(vUV * 1000.0) - 0.5) * uGrain;
  c *= uFade;
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

// ---------- the stage ----------
export class Stage {
  constructor(canvas, { sub = 8, base = './art/' } = {}) {
    this.cv = canvas; canvas.width = W; canvas.height = H;
    const gl = this.gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: true, premultipliedAlpha: false });
    if (!gl) throw new Error('webgl2');
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('float targets');
    this.sub = sub; this.base = base;
    this.P = {
      plate: prog(gl, PLATE_VS, PLATE_FS), sprite: prog(gl, SPRITE_VS, SPRITE_FS), light: prog(gl, SPRITE_VS, LIGHT_FS),
      part: prog(gl, PART_VS, PART_FS), dof: prog(gl, QUAD_VS, DOF_FS), down: prog(gl, QUAD_VS, DOWN_FS),
      up: prog(gl, QUAD_VS, UP_FS), fin: prog(gl, QUAD_VS, FINAL_FS),
    };
    // geometry
    const grid = (nx, ny) => { const v = [], idx = [];
      for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) v.push(i / nx, j / ny);
      for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
      return { v: new Float32Array(v), i: new Uint32Array(idx) }; };
    this.mesh = {};
    for (const [k, nx, ny] of [['plate', 220, 220], ['sprite', 2, 12], ['quad', 1, 1]]) {
      const g = grid(nx, ny), vao = gl.createVertexArray(); gl.bindVertexArray(vao);
      const vb = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.bufferData(gl.ARRAY_BUFFER, g.v, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const ib = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, g.i, gl.STATIC_DRAW);
      this.mesh[k] = { vao, n: g.i.length, vb };
    }
    // particle instancing
    const pv = gl.createVertexArray(); gl.bindVertexArray(pv);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.mesh.quad.vb); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array([0, 1, 2, 1, 3, 2]), gl.STATIC_DRAW);
    this.pbuf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, this.pbuf);
    const pp = this.P.part.p, stride = 18 * 4;
    [['iPos', 4, 0], ['iRot', 4, 4], ['iCol', 4, 8], ['iVel', 2, 12]].forEach(([n, sz, off]) => {
      const loc = gl.getAttribLocation(pp, n); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, sz, gl.FLOAT, false, stride, off * 4); gl.vertexAttribDivisor(loc, 1);
    });
    this.pvao = pv;
    // targets
    this.T = { scene: target(gl, W, H, 2), acc: target(gl, W, H), bloom: [] };
    for (let i = 1, w = W, h = H; i <= 5; i++) { w = Math.max(1, w >> 1); h = Math.max(1, h >> 1); this.T.bloom.push(target(gl, w, h)); }
    this.tex = new Map(); this.depth = new Map(); this.atlas = null;
    this.makeAtlas();
  }

  // ----- textures -----
  upload(src, { srgb = true, key } = {}) {
    const gl = this.gl, t = (key && this.tex.get(key)?.t) || gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const e = { t, w: src.width, h: src.height };
    if (key) this.tex.set(key, e);
    return e;
  }
  async image(name) {
    if (this.tex.has(name)) return this.tex.get(name);
    const im = new Image(); im.src = this.base + name + '.png'; await im.decode();
    const e = this.upload(im, { key: name });
    if (name.endsWith('-depth')) {
      const c = document.createElement('canvas'); c.width = 256; c.height = 256;
      const g = c.getContext('2d'); g.drawImage(im, 0, 0, 256, 256);
      const d = g.getImageData(0, 0, 256, 256).data, a = new Float32Array(256 * 256);
      for (let i = 0; i < a.length; i++) a[i] = d[i * 4] / 255;
      this.depth.set(name, a);
      // depth must be linear, not sRGB
      this.upload(im, { key: name, srgb: false });
    }
    return this.tex.get(name);
  }
  // a procedural texture: draw(ctx, w, h) on a canvas; cached by key unless dynamic
  canvasTex(key, w, h, draw, dynamic = false) {
    let e = this.tex.get(key);
    if (e && !dynamic) return e;
    const c = e?.canvas || Object.assign(document.createElement('canvas'), { width: w, height: h });
    const g = c.getContext('2d'); g.clearRect(0, 0, w, h); draw(g, w, h);
    e = this.upload(c, { key }); e.canvas = c; this.tex.set(key, e);
    return e;
  }
  makeAtlas() {
    // 8 x 2 cells of 128: 0 dot, 1 glint, 2 confetti, 3 bill, 4 coin, 5 rain, 6 smoke, 7 spark, 8 ember, 9 gem, 10 star4, 11 heart(unused), 12 bokeh ring
    this.atlas = this.canvasTex('__atlas', 1024, 256, (g) => {
      const cell = (i, fn) => { g.save(); g.translate((i % 8) * 128 + 64, Math.floor(i / 8) * 128 + 64); fn(); g.restore(); };
      const rad = (r, stops) => { const gr = g.createRadialGradient(0, 0, 0, 0, 0, r); stops.forEach(([o, c]) => gr.addColorStop(o, c)); return gr; };
      cell(0, () => { g.fillStyle = rad(60, [[0, 'rgba(255,255,255,1)'], [.4, 'rgba(255,255,255,.5)'], [1, 'rgba(255,255,255,0)']]); g.fillRect(-64, -64, 128, 128); });
      cell(1, () => { g.fillStyle = rad(18, [[0, '#fff'], [1, 'rgba(255,255,255,0)']]); g.fillRect(-64, -64, 128, 128);
        g.fillStyle = '#fff'; for (const r of [0, Math.PI / 2]) { g.save(); g.rotate(r); g.beginPath(); g.moveTo(-62, 0); g.quadraticCurveTo(0, -3, 62, 0); g.quadraticCurveTo(0, 3, -62, 0); g.fill(); g.restore(); } });
      cell(2, () => { g.fillStyle = '#fff'; g.fillRect(-30, -44, 60, 88); });
      cell(3, () => { g.fillStyle = '#d9f2d0'; g.fillRect(-56, -26, 112, 52); g.strokeStyle = '#2f7d3a'; g.lineWidth = 5; g.strokeRect(-50, -20, 100, 40);
        g.fillStyle = '#2f7d3a'; g.beginPath(); g.ellipse(0, 0, 13, 15, 0, 0, 7); g.fill(); g.fillStyle = '#9fd39a'; g.font = 'bold 20px Georgia'; g.textAlign = 'center'; g.fillText('$', 0, 7);
        g.fillStyle = '#2f7d3a'; g.font = 'bold 13px Georgia'; g.fillText('100', -34, -4); g.fillText('100', 34, 14); });
      cell(4, () => { g.fillStyle = rad(56, [[0, '#fff6c4'], [.55, '#f5c542'], [.85, '#b7791f'], [1, '#7a4a0c']]); g.beginPath(); g.arc(0, 0, 54, 0, 7); g.fill();
        g.strokeStyle = 'rgba(122,74,12,.8)'; g.lineWidth = 5; g.beginPath(); g.arc(0, 0, 40, 0, 7); g.stroke(); g.fillStyle = '#8a5a12'; g.font = 'bold 46px Georgia'; g.textAlign = 'center'; g.fillText('P', 0, 16); });
      cell(5, () => { const gr = g.createLinearGradient(0, -60, 0, 60); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(.8, 'rgba(255,255,255,.9)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(-3, -60, 6, 120); });
      cell(6, () => { for (let k = 0; k < 9; k++) { const a = k * 2.4, r = 14 + (k % 3) * 6; g.fillStyle = rad(34, [[0, 'rgba(255,255,255,.55)'], [1, 'rgba(255,255,255,0)']]);
        g.save(); g.translate(Math.cos(a) * r, Math.sin(a) * r); g.fillRect(-40, -40, 80, 80); g.restore(); } });
      cell(7, () => { const gr = g.createLinearGradient(0, -60, 0, 60); gr.addColorStop(0, 'rgba(255,255,255,0)'); gr.addColorStop(.5, '#fff'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(-5, -60, 10, 120); });
      cell(8, () => { g.fillStyle = rad(40, [[0, '#fff'], [.3, 'rgba(255,255,255,.7)'], [1, 'rgba(255,255,255,0)']]); g.fillRect(-64, -64, 128, 128); });
      cell(9, () => { g.beginPath(); g.moveTo(0, -56); g.lineTo(44, -16); g.lineTo(0, 58); g.lineTo(-44, -16); g.closePath();
        const gr = g.createLinearGradient(-44, -56, 44, 58); gr.addColorStop(0, '#ffffff'); gr.addColorStop(.5, '#bfe9ff'); gr.addColorStop(1, '#6cc6ff'); g.fillStyle = gr; g.fill();
        g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 3; g.stroke(); g.beginPath(); g.moveTo(-44, -16); g.lineTo(44, -16); g.moveTo(-20, -16); g.lineTo(0, 58); g.lineTo(20, -16); g.stroke(); });
      cell(10, () => { g.fillStyle = '#fff'; g.beginPath(); for (let k = 0; k < 8; k++) { const r = k % 2 ? 12 : 58, a = k * Math.PI / 4; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.fill(); });
      cell(12, () => { g.strokeStyle = 'rgba(255,255,255,.9)'; g.lineWidth = 5; g.fillStyle = 'rgba(255,255,255,.35)'; g.beginPath(); g.arc(0, 0, 54, 0, 7); g.fill(); g.stroke(); });
    });
  }

  // Z of the floor under a stage point, from the current plate's depth map
  zAt(x, y) {
    const sc = this.scene, a = this.depth.get(sc.plate + '-depth');
    if (!a) return Z0;
    const u = clamp((x - PLATE.x) / PLATE.s, 0, .999), v = clamp((y - PLATE.y) / PLATE.s, 0, .999);
    const d = a[Math.floor(v * 256) * 256 + Math.floor(u * 256)];
    const [zf, zn] = sc.zRange || [3200, 520];
    return 1 / lerp(1 / zf, 1 / zn, d);
  }
  // 3D point for a stage point at depth Z (the reference camera sees it at (x, y))
  P3(x, y, Z) { return [EYE[0] + (x - EYE[0]) * Z / Z0, EYE[1] + (y - EYE[1]) * Z / Z0, Z]; }
  // screen px of a stage point at Z through camera cam
  project(x, y, Z, cam = this.cam) {
    const [X, Y] = this.P3(x, y, Z), [cx, cy, cz] = this.camPos(cam), sh = this.camShift(cam);
    const d = Math.max(Z - cz, 1), k = (H / cam.h) * (Z0 / d);
    let rx = (X - cx) * k + sh[0], ry = (Y - cy) * k + sh[1];
    const c = Math.cos(cam.roll || 0), s = Math.sin(cam.roll || 0);
    [rx, ry] = [c * rx - s * ry, s * rx + c * ry];
    return { x: W / 2 + rx, y: H / 2 + ry, k: k * Z / Z0, roll: cam.roll || 0 };
  }

  async load(scene) {
    this.scene = scene;
    const names = new Set([scene.plate, scene.plate + '-depth', ...(scene.images || [])].filter(Boolean));
    for (const n of names) await this.image(n);
    await scene.init?.(this);
  }

  // cam: x, y = the point (on the Z0 plane) framed at the center; h = stage units visible there;
  // z = dolly; px, py = physical truck off the reference eye (parallax); roll.
  camPos(cam) { return [EYE[0] + (cam.px || 0), EYE[1] + (cam.py || 0), cam.z || 0]; }
  camShift(cam) { const [cx, cy, cz] = this.camPos(cam), k = (H / cam.h) * (Z0 / Math.max(Z0 - cz, 1)); return [-(cam.x - cx) * k, -(cam.y - cy) * k]; }
  setCam(p, cam) {
    const gl = this.gl, [cx, cy, cz] = this.camPos(cam), sh = this.camShift(cam);
    gl.uniform4f(p.u.uCam, cx, cy, cz, cam.h);
    gl.uniform1f(p.u.uRoll, cam.roll || 0);
    gl.uniform2f(p.u.uShift, sh[0], sh[1]);
    if (p.u.uFocus) gl.uniform1f(p.u.uFocus, this.focus);
    if (p.u.uDof) gl.uniform1f(p.u.uDof, this.dof);
  }

  // ---------- draw one subframe ----------
  drawScene(t) {
    const gl = this.gl, sc = this.scene, P = this.P;
    const cam = this.cam = { x: 180, y: 260, z: 0, h: 780, roll: 0, px: 0, py: 0, ...sc.camera(t, this) };
    const lens = sc.lens?.(t, this) || {};
    this.focus = lens.focus ?? Z0; this.dof = lens.dof ?? 7;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.T.scene.fb); gl.viewport(0, 0, W, H);
    gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]); gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 1]); gl.clear(gl.DEPTH_BUFFER_BIT);
    // plate
    if (sc.plate) {
      gl.useProgram(P.plate.p); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.disable(gl.BLEND);
      this.setCam(P.plate, cam);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.tex.get(sc.plate).t); gl.uniform1i(P.plate.u.uTex, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.tex.get(sc.plate + '-depth').t); gl.uniform1i(P.plate.u.uDepth, 1);
      gl.uniform3f(P.plate.u.uPlate, PLATE.x, PLATE.y, PLATE.s);
      const [zf, zn] = sc.zRange || [3200, 520];
      gl.uniform2f(P.plate.u.uZ, zf, zn);
      const pt = toLin(sc.plateTint?.(t) || [1, 1, 1, 1]);
      gl.uniform4f(P.plate.u.uTint, pt[0], pt[1], pt[2], sc.plateGain?.(t) ?? 1);
      gl.bindVertexArray(this.mesh.plate.vao); gl.drawElements(gl.TRIANGLES, this.mesh.plate.n, gl.UNSIGNED_INT, 0);
      gl.disable(gl.DEPTH_TEST);
    }
    // layers, far to near
    const items = (sc.layers(t, this) || []).flat(3).filter(Boolean);
    for (const it of items) if (it.z == null) it.z = it.type === 'parts' ? Z0 : this.zAt(it.x, it.y);
    items.sort((a, b) => (b.z - a.z) || ((a.order || 0) - (b.order || 0)));
    gl.enable(gl.BLEND);
    for (const it of items) {
      if (it.type === 'parts') this.drawParts(it, cam);
      else if (it.type === 'glow' || it.type === 'beam') this.drawLight(it, cam, t);
      else this.drawSprite(it, cam);
    }
    gl.disable(gl.BLEND);
  }

  drawSprite(it, cam) {
    const gl = this.gl, p = this.P.sprite, tx = it.tex || this.tex.get(it.img);
    if (!tx) throw new Error('missing texture ' + it.img);
    gl.useProgram(p.p); this.setCam(p, cam);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const h = it.h, w = it.w || h * (tx.w / tx.h) * (it.crop ? it.crop[2] / it.crop[3] : 1);
    const [X, Y, Z] = this.P3(it.x, it.y, it.z);
    gl.uniform3f(p.u.uPos, X, Y, Z);
    gl.uniform2f(p.u.uSize, w, h);
    gl.uniform2f(p.u.uAnchor, ...(it.anchor || [0.5, 0]));
    gl.uniform4f(p.u.uXf, -(it.rot || 0), (it.sx ?? 1) * (it.s ?? 1), (it.sy ?? 1) * (it.s ?? 1), it.bend || 0);
    gl.uniform2f(p.u.uFlip, it.flip ? -1 : 1, it.skew || 0);
    gl.uniform4f(p.u.uCrop, ...(it.crop || [0, 0, 1, 1]));
    const tint = toLin(it.tint || [1, 1, 1]);
    gl.uniform4f(p.u.uTint, tint[0], tint[1], tint[2], it.alpha ?? 1);
    const add = toLin(it.add || [0, 0, 0]); gl.uniform3f(p.u.uAdd, add[0], add[1], add[2]);
    gl.uniform1f(p.u.uEmit, it.emit ?? 1);
    const rim = it.rim ? toLin(it.rim) : [0, 0, 0]; gl.uniform4f(p.u.uRim, rim[0], rim[1], rim[2], it.rim ? (it.rim[3] ?? 1.5) : 0);
    const rd = it.rimDir || [-1, -0.4];
    gl.uniform2f(p.u.uRimDir, rd[0] * 4 / tx.w * (it.flip ? -1 : 1), rd[1] * 4 / tx.h);
    gl.uniform1f(p.u.uBlurAdd, it.blur || 0);
    gl.uniform1f(p.u.uSil, it.sil ? 1 : 0);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tx.t); gl.uniform1i(p.u.uTex, 0);
    gl.bindVertexArray(this.mesh.sprite.vao); gl.drawElements(gl.TRIANGLES, this.mesh.sprite.n, gl.UNSIGNED_INT, 0);
  }

  drawLight(it, cam, t) {
    const gl = this.gl, p = this.P.light;
    gl.useProgram(p.p); this.setCam(p, cam);
    gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
    const [X, Y, Z] = this.P3(it.x, it.y, it.z);
    gl.uniform3f(p.u.uPos, X, Y, Z);
    if (it.type === 'glow') { gl.uniform2f(p.u.uSize, it.r * 2 * (it.sx || 1), it.r * 2 * (it.sy || 1)); gl.uniform2f(p.u.uAnchor, .5, .5); gl.uniform4f(p.u.uXf, -(it.rot || 0), 1, 1, 0); }
    else { gl.uniform2f(p.u.uSize, it.w, it.len); gl.uniform2f(p.u.uAnchor, .5, 1); gl.uniform4f(p.u.uXf, -(it.rot || 0), 1, 1, 0); }
    gl.uniform2f(p.u.uFlip, 1, it.skew || 0); gl.uniform4f(p.u.uCrop, 0, 0, 1, 1);
    const c = toLin(it.color || [1, 1, 1]);
    gl.uniform4f(p.u.uTint, c[0], c[1], c[2], it.alpha ?? 1);
    gl.uniform1f(p.u.uEmit, it.emit ?? 1); gl.uniform1i(p.u.uKind, it.type === 'glow' ? 0 : 1); gl.uniform1f(p.u.uTime, t); gl.uniform1f(p.u.uSoft, it.soft ?? .9);
    gl.bindVertexArray(this.mesh.sprite.vao); gl.drawElements(gl.TRIANGLES, this.mesh.sprite.n, gl.UNSIGNED_INT, 0);
  }

  // it.list: [[x, y, z, size, rot, aspect, tumble, frame, r, g, b, a, vx, vy], ...]
  drawParts(it, cam) {
    if (!it.list.length) return;
    const gl = this.gl, p = this.P.part;
    gl.useProgram(p.p); this.setCam(p, cam);
    if (it.additive) gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE); else gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    const n = it.list.length, buf = new Float32Array(n * 18);
    it.list.forEach((q, i) => { const o = i * 18; const c = toLin([q[8], q[9], q[10]]);
      buf.set([q[0], q[1], q[2], q[3], q[4], q[5], q[6], q[7], c[0], c[1], c[2], q[11], q[12] || 0, q[13] || 0], o); });
    gl.bindVertexArray(this.pvao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.pbuf); gl.bufferData(gl.ARRAY_BUFFER, buf, gl.STREAM_DRAW);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.atlas.t); gl.uniform1i(p.u.uTex, 0);
    gl.uniform2f(p.u.uAtlas, 8, 2); gl.uniform1f(p.u.uAdditive, it.additive ? 1 : 0); gl.uniform1f(p.u.uEmit, it.emit ?? 1);
    gl.drawElementsInstanced(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0, n);
  }

  pass(prog, out, w, h, bind) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, out ? out.fb : null); gl.viewport(0, 0, w, h);
    gl.useProgram(prog.p); bind(prog.u);
    gl.bindVertexArray(this.mesh.quad.vao); gl.drawElements(gl.TRIANGLES, 6, gl.UNSIGNED_INT, 0);
  }
  bindTex(u, name, tex, unit) { const gl = this.gl; gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tex); gl.uniform1i(u[name], unit); }

  // ---------- one output frame at time t (seconds) ----------
  frame(t, fps = 60) {
    const gl = this.gl, sc = this.scene, n = this.sub, shutter = sc.shutter ?? 0.5;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.T.acc.fb); gl.clearBufferfv(gl.COLOR, 0, [0, 0, 0, 1]);
    for (let s = 0; s < n; s++) {
      const ts = t + ((s + 0.5) / n - 0.5) * shutter / fps;
      this.drawScene(sc.loop ? ((ts % sc.dur) + sc.dur) % sc.dur : ts);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      this.pass(this.P.dof, this.T.acc, W, H, u => {
        this.bindTex(u, 'uC', this.T.scene.tex[0], 0); this.bindTex(u, 'uD', this.T.scene.tex[1], 1);
        gl.uniform2f(u.uPx, 1 / W, 1 / H); gl.uniform1f(u.uW, 1 / n);
      });
      gl.disable(gl.BLEND);
    }
    // bloom
    const g = { bloom: .55, thresh: .9, expo: 1, lift: [0, 0, 0], gain: [1, 1, 1], sat: 1.1, contrast: 1.08, vig: .55, grain: .022, ca: .004, flash: [1, 1, 1, 0], fade: 1, ...(sc.grade?.(t, this) || {}) };
    // the house look (Charlie, 2026-12-13: no neon wash, no glow on everything): every scene's
    // grade is pulled toward a plain filmic image, whatever it asked for
    g.bloom = Math.min(g.bloom, 1.2) * .32; g.thresh = Math.max(g.thresh, .94); g.sat = Math.min(g.sat, 1.05) * .94;
    g.contrast = Math.min(g.contrast, 1.08); g.ca = Math.min(g.ca, .0015); g.tame = g.tame ?? .55;
    let src = this.T.acc;
    this.T.bloom.forEach((b, i) => { this.pass(this.P.down, b, b.w, b.h, u => { this.bindTex(u, 'uT', src.tex[0], 0); gl.uniform2f(u.uPx, .5 / src.w, .5 / src.h); gl.uniform1f(u.uThresh, i === 0 ? g.thresh : 0); }); src = b; });
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.T.bloom.length - 1; i > 0; i--) {
      const from = this.T.bloom[i], to = this.T.bloom[i - 1];
      this.pass(this.P.up, to, to.w, to.h, u => { this.bindTex(u, 'uT', from.tex[0], 0); gl.uniform2f(u.uPx, .5 / from.w, .5 / from.h); });
    }
    gl.disable(gl.BLEND);
    this.pass(this.P.fin, null, W, H, u => {
      this.bindTex(u, 'uT', this.T.acc.tex[0], 0); this.bindTex(u, 'uB', this.T.bloom[0].tex[0], 1);
      gl.uniform1f(u.uBloom, g.bloom); gl.uniform1f(u.uExpo, g.expo);
      gl.uniform3f(u.uLift, ...g.lift); gl.uniform3f(u.uGain, ...g.gain); gl.uniform1f(u.uSat, g.sat); gl.uniform1f(u.uContrast, g.contrast);
      gl.uniform1f(u.uVig, g.vig); gl.uniform1f(u.uGrain, g.grain); gl.uniform1f(u.uSeed, (t * 60) % 97); gl.uniform1f(u.uCA, g.ca);
      gl.uniform4f(u.uFlash, ...g.flash); gl.uniform1f(u.uFade, g.fade); gl.uniform1f(u.uTame, g.tame);
    });
    gl.finish();
  }

  // name anchors at t: { key: [x, y, scale(px per stage unit), roll] }
  anchors(t) {
    const sc = this.scene; if (!sc.anchors) return null;
    sc.camera && (this.cam = { x: 180, y: 260, z: 0, h: 780, roll: 0, ...sc.camera(sc.loop ? t % sc.dur : t, this) });
    const out = {};
    for (const [k, f] of Object.entries(sc.anchors)) {
      const a = f(sc.loop ? t % sc.dur : t, this); const z = a.z ?? this.zAt(a.x, a.y);
      const p = this.project(a.x, a.y, z);
      out[k] = [+p.x.toFixed(1), +p.y.toFixed(1), +p.k.toFixed(4), +(p.roll + (a.rot || 0)).toFixed(4), +(a.alpha ?? 1).toFixed(2)];
    }
    return out;
  }
}

// ---------- particles ----------
// An emitter, evaluated at time t with no state: particle i is born at start + i / rate.
// opts: kind (atlas frame), rate, start, end, life, box [x, y, w, h] (stage), z (or zJitter),
// v [vx, vy], spread (rad), speed [min, max], g (gravity, stage units/s^2), drag,
// size [min, max], colors, spin, tumble, fade [in, out] (fraction of life), additive,
// loop (seconds: births repeat every loop, for seamless hold scenes), seed, stretch.
const FRAMES = { dot: 0, glint: 1, confetti: 2, bill: 3, coin: 4, rain: 5, smoke: 6, spark: 7, ember: 8, gem: 9, star: 10, bokeh: 12 };
export function emit(t, o) {
  // no generic sparkles: twinkles and stars only as a night sky (o.sky)
  if ((o.kind === 'glint' || o.kind === 'star') && !o.sky) return { type: 'parts', list: [], additive: true, emit: 1, z: o.z ?? Z0 };
  const list = [], rate = o.rate, life = o.life || 2, seed = o.seed || 1, start = o.start || 0, end = o.end ?? 1e9;
  const born = (i) => start + i / rate;
  let i0, i1;
  if (o.loop) { i0 = 0; i1 = Math.floor(rate * o.loop); } else { i0 = Math.max(0, Math.floor((t - life - start) * rate)); i1 = Math.floor((Math.min(t, end) - start) * rate) + 1; }
  for (let i = i0; i < i1; i++) {
    const [bx, by, bw, bh] = typeof o.box === 'function' ? o.box(born(i)) : o.box;
    let age;
    if (o.loop) { const b = (i / rate); age = ((t - b) % o.loop + o.loop) % o.loop; if (born(i) > end) continue; }
    else { const b = born(i); if (b > Math.min(t, end) || b < start) continue; age = t - b; }
    const L = life * (o.lifeJ ? 1 - o.lifeJ * rnd(seed, i, 9) : 1);
    if (age < 0 || age > L) continue;
    const r = k => rnd(seed, i, k);
    const x0 = bx + r(1) * bw, y0 = by + r(2) * bh;
    const sp = o.speed ? lerp(o.speed[0], o.speed[1], r(3)) : 0;
    const ang = (o.dir ?? -Math.PI / 2) + (r(4) - .5) * (o.spread ?? 0);
    let vx = (o.v?.[0] || 0) + Math.cos(ang) * sp, vy = (o.v?.[1] || 0) + Math.sin(ang) * sp;
    const k = o.drag || 0, gy = o.g || 0, gx = o.wind || 0;
    const f = k ? (1 - Math.exp(-k * age)) / k : age;
    const tt = k ? (age - f) / k : age * age / 2;
    let x = x0 + vx * f + gx * tt, y = y0 + vy * f + gy * tt;
    const cvx = vx * Math.exp(-k * age) + gx * (k ? (1 - Math.exp(-k * age)) / k : age), cvy = vy * Math.exp(-k * age) + gy * (k ? (1 - Math.exp(-k * age)) / k : age);
    if (o.flutter) { x += Math.sin(age * o.flutter * 6 + r(5) * 6) * 8; }
    if (o.ground != null && y > o.ground) continue;
    const a = age / L, fi = o.fade?.[0] ?? .1, fo = o.fade?.[1] ?? .3;
    const alpha = Math.min(1, a / Math.max(fi, 1e-3), (1 - a) / Math.max(fo, 1e-3)) * (o.alpha ?? 1);
    const size = lerp(o.size[0], o.size[1], r(6)) * (o.grow ? 1 + o.grow * a : 1);
    const col = o.colors[Math.floor(r(7) * o.colors.length)];
    const c = typeof col === 'string' ? hex(col) : col;
    const tw = o.twinkle ? (0.55 + 0.45 * Math.sin(age * o.twinkle + r(8) * 6.28)) : 1;
    const z = o.z ?? Z0;
    const zz = o.zJitter ? z * (1 + (r(10) - .5) * o.zJitter) : z;
    const rot = (o.rot0 ?? r(11) * 6.28) + (o.spin || 0) * (r(12) - .5) * 2 * age + (o.align ? Math.atan2(cvy, cvx) - Math.PI / 2 : 0);
    const tum = o.tumble ? Math.cos(age * o.tumble * (0.6 + r(13)) + r(14) * 6) : 1;
    const st = o.stretch ? [cvx * o.stretch, cvy * o.stretch] : [0, 0];
    list.push([x, y, zz, size, rot, o.aspect || 1, Math.abs(tum) < .08 ? .08 : tum, FRAMES[o.kind] ?? 0, c[0], c[1], c[2], alpha * tw * (c[3] ?? 1), st[0], st[1]]);
  }
  return { type: 'parts', list, additive: !!o.additive, emit: o.emit ?? 1, z: o.z ?? Z0, order: o.order || 0 };
}
