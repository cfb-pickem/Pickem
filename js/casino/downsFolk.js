// js/casino/downsFolk.js: the people close enough to have a face: the six men at the gate, the winner's groom and his owner.
//
// Real modeled people (img/downs/near.bin and near.webp, credits in docs/race-realism.md), each stored in three poses the shader
// blends: standing, a small shift with the head turned, and a third (the gate men have let go of the bridles, the owner's hands
// are together). They arrive after the first picture is up; until then nobody stands there. One call for the gate crew, one for
// the winner's circle, and the same again for their shadows.
import { postW } from './downsTrack.js';

// near.bin: [verts, indices], then for the crew, the groom and the owner [first index, count, reach of pose B, of pose C in meters];
// 24-byte vertices: place (3 shorts), whose (0 crew or groom, 1 owner), to pose B, to pose C, normal (3 bytes each), picture (2 shorts)
export function readFolk(buf) {
  const h = new DataView(buf), nv = h.getUint32(0, true), ni = h.getUint32(4, true), who = [0, 1, 2].map(k => { const o = 8 + k * 16; return { at: h.getUint32(o, true), n: h.getUint32(o + 4, true), b: h.getFloat32(o + 8, true), c: h.getFloat32(o + 12, true) }; });
  return { v: new Uint8Array(buf, 56, nv * 24), i: new Uint16Array(buf, 56 + nv * 24, ni), who };
}
// the groom's right hand in his three poses, [forward, up, right] in meters: the lead shank starts there
const HAND = [[.448, 1.170, .155], [.478, 1.170, .145], [.448, 1.205, .135]];
const ease = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
const drift = (t, k) => ease(.5 + .8 * Math.sin(t * .61 * k) * Math.sin(t * .37 * k + 1.3));   // rests, moves, rests again

export class Folk {
  constructor(gl, buf) {
    const m = readFolk(buf), v = this.v = gl.createVertexArray(); this.gl = gl; this.who = m.who;
    gl.bindVertexArray(v); gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, m.v, gl.STATIC_DRAW);
    [[0, 3, gl.SHORT, true, 0], [1, 1, gl.UNSIGNED_SHORT, false, 6], [2, 3, gl.BYTE, true, 8], [3, 3, gl.BYTE, true, 12], [4, 3, gl.BYTE, true, 16], [5, 2, gl.UNSIGNED_SHORT, true, 20]].forEach(([l, n, t, z, o]) => { gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, n, t, z, 24, o); });
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, m.i, gl.STATIC_DRAW); gl.bindVertexArray(null);
    this.M = new Float32Array(96); this.W = new Float32Array(24); this.S = new Float32Array(4); this.hand = [0, 0, 0]; this.n = 0;
  }
  // where everyone is this frame. what: { crew: 0 holding .. 1 let go } or { s, w: the winner's bit }
  set(what, t, model) {
    const { M, W, who } = this, put = (k, m, y, b, c, lean, tint) => { M.set(m, k * 16); M[k * 16 + 13] = y; W[k * 4] = b; W[k * 4 + 1] = c; W[k * 4 + 2] = lean; W[k * 4 + 3] = tint; };
    if (what.crew != null) {
      this.r = [who[0].at, who[0].n]; this.n = 6; this.S.set([who[0].b, who[0].c, who[0].b, who[0].c]);
      for (let i = 0; i < 6; i++) { const out = i % 2 ? 1 : -1, let_ = ease(what.crew * 1.6 - (i % 3) * .2); put(i, model(-.72 - .1 * (i % 3), postW(i) - out * .55, out * (Math.PI / 2 - .10 * (i % 3))), .76, drift(t + i * 7.7, 1.3) * (1 - let_), let_, .012 * Math.sin(t * .8 + i * 2.3), .82 + .09 * (i * 5 % 4)); }
    } else {
      const g = who[1], o = who[2], b = drift(t, 1), c = drift(t + 20, .8) * (1 - b), f = t * 2.1, clap = Math.abs((f - Math.floor(f)) * 2 - 1);
      this.r = [g.at, g.n + o.n]; this.n = 1; this.S.set([g.b, g.c, o.b, o.c]); const turn = drift(t + 9, .7), shut = ease(1.15 - clap * 1.3);
      put(0, model(what.s + .62, what.w + .55, -2.7), 0, b, c, .010 * Math.sin(t * .7), 1); put(1, model(what.s - 2.99, what.w - .65, .1), 0, shut * (1 - turn), shut * turn, .014 * Math.sin(t * .9 + 1), 1);
      for (let j = 0; j < 3; j++) this.hand[j] = HAND[0][j] + (HAND[1][j] - HAND[0][j]) * b + (HAND[2][j] - HAND[0][j]) * c; this.hand[0] += W[2] * this.hand[1];
    }
  }
  draw(u) {
    const gl = this.gl; gl.uniformMatrix4fv(u.uM, false, this.M); gl.uniform4fv(u.uW, this.W); gl.uniform4fv(u.uS, this.S);
    gl.bindVertexArray(this.v); gl.drawElementsInstanced(gl.TRIANGLES, this.r[1], gl.UNSIGNED_SHORT, this.r[0] * 2, this.n);
  }
}
