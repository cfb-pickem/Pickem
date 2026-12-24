// js/casino/downsCam.js: the person behind the camera. Pure math, no DOM, no GL.
//
// Nobody holds a camera perfectly still or follows a horse without a lag. An operator learns how fast the subject is
// moving (about a fifth of a second), swings a hair past and comes back; the zoom hand is slower than the pan hand; the
// hands drift, more on a drone or a shoulder than on a tower. The numbers and where they come from: docs/race-realism.md.

// w, z: how quick and how damped the hands are. Then the wobble, in % of the picture's height, at .35, 1.2 and 4 Hz; roll in
// degrees; how far the rig itself sways, in meters
export const OPS = { tower: [7, 0.6, 0.35, 0.12, 0.05, 0, 0], truck: [8, 0.75, 0.5, 0.12, 0.02, 0.15, 0.03], drone: [4.5, 0.85, 0.9, 0.15, 0, 0.5, 0.3], hand: [6, 0.6, 1.2, 0.5, 0.15, 0.4, 0.012] };
const hash = n => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
export const wob = (x, k) => { const i = Math.floor(x), u = x - i, a = hash(i + k * 57), b = hash(i + 1 + k * 57); return (a + (b - a) * u * u * (3 - 2 * u)) * 2 - 1; };

// One hand on one control: o keeps its state, T is where it should be (radians), off how far out a fresh cut lands. The same
// path at 30, 60 or 120 frames a second.
export function follow(o, T, dt, w, z, off = 0) {
  if (o.T == null) { o.T = T; o.a = T + off; o.fresh = true; return o.a; }
  if (!(dt > 0)) return o.a;
  T = o.T + Math.atan2(Math.sin(T - o.T), Math.cos(T - o.T));
  const n = Math.ceil(dt * 240), h = dt / n, V = (T - o.T) / dt; if (o.fresh) { o.v = o.tv = V; o.fresh = false; }   // a cut joins a pan already moving
  for (let i = 1; i <= n; i++) { o.tv += (V - o.tv) * (1 - Math.exp(-h / 0.2)); o.v += (w * w * (o.T + V * h * i - o.a) + 2 * z * w * (o.tv - o.v)) * h; o.a += o.v * h; }
  o.T = T; return o.a;
}

// Where to point (radians) and how wide (radians) so every bearing in `at` is in the picture with `pad` of its width to spare.
// at[0] is the leader: when the field won't fit in `hi`, the back of it goes, never him.
export function cover(at, lo, hi, pad = 0.09) {
  let a = 0, b = 0; for (const x of at) { const d = Math.atan2(Math.sin(x - at[0]), Math.cos(x - at[0])); a = Math.min(a, d); b = Math.max(b, d); }
  const need = (b - a) / (1 - 2 * pad), h = Math.max(lo, Math.min(hi, need));
  return [at[0] + (need > h ? (b > -a ? 1 : -1) * h * (0.5 - pad) : (a + b) / 2), h];
}
