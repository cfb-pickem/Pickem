// js/casino/raceSound.js: the sound of Picky Downs.
import { soundEnabled, unlock } from '../slotsound.js';
import { CUES, MORE, TRACK } from './raceVoice.js';
import { GAIT, lenOf, stepsOf, strideAt } from './downsHorse.js';
import { raceTime, pos, standings, TRACK_M } from './racingLogic.js';

// How it was worked out, and the numbers: docs/race-realism.md.
// ---- sound: opt in (the slots' switch), never allowed to break a race. Free recordings (TRACK); what is worked out below stands in
// for one that didn't come.
const SND = { c: null, bus: null, noise: null, crowd: null, voice: {}, retry: {}, talk: null, bits: {} };
// What each camera hears, the way a TV truck mixes it: [hooves, their lowpass, wind, the caller's lowpass, his level, crowd, how much of
// him comes back off the grandstand, the whole field rolling].
const MIX = { car: [.17, 8000, .01, 9000, .85, .8, .22, 1.6], jockey: [.36, 9500, .16, 2600, .55, .45, .5, 1.1], horse: [.30, 8500, .08, 3400, .62, .6, .45, 1.3], front: [.24, 8000, .02, 9000, .8, .7, .22, 2], break: [.26, 8000, 0, 9000, .85, .9, .25, 1.6], drone: [.09, 2600, .06, 9000, .85, .6, .4, 2], turn: [.11, 3000, .01, 9000, .85, .55, .35, 2], head: [.14, 4200, 0, 9000, .85, .9, .3, 2.2], drive: [.24, 8000, 0, 9000, .85, 1, .3, 2.2], wire: [.22, 7500, 0, 9000, .85, 1.1, .3, 1.8], out: [.18, 7000, 0, 9000, .85, 1.1, .35, 1.5], blimp: [.05, 1500, .08, 9000, .85, .55, .5, 1.8] };
function snd() {
  try {
    if (!soundEnabled() || document.hidden) return null;
    const c = unlock();
    if (!c || c.state !== 'running') return null;
    if (SND.c !== c) {
      SND.c = c; const G = (v, to) => { const g = c.createGain(); g.gain.value = v; g.connect(to); return g; }, LP = to => { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 9000; f.connect(to); return f; };
      // everything meets at a limiter; all but the caller also dips a little while he talks
      const lim = c.createDynamicsCompressor(); lim.threshold.value = -8; lim.knee.value = 4; lim.ratio.value = 12; lim.attack.value = 0.003; lim.release.value = 0.15; lim.connect(c.destination);
      SND.duck = G(1, lim); SND.bus = G(0.55, SND.duck); SND.packG = G(0.2, SND.duck); SND.packLP = LP(SND.packG); SND.crowdG = G(1, SND.duck); SND.windG = G(0, SND.duck); SND.voiceG = G(0.85, lim); SND.voiceLP = LP(SND.voiceG); SND.shot = ''; SND.st = [];
      SND.herdG = G(0, SND.packLP); SND.near = G(.5, SND.duck);
      // the loudspeakers: his voice again, twice, thinner and later, off the front of the stand
      SND.paG = G(.25, SND.duck); for (const [sec, g, hz] of [[.105, .8, 2600], [.245, .5, 1700]]) { const d = c.createDelay(.5), f = c.createBiquadFilter(), v = G(g, SND.paG); d.delayTime.value = sec; f.type = 'bandpass'; f.frequency.value = hz * .45; f.Q.value = .5; SND.voiceLP.connect(d); d.connect(f); f.connect(v); }
      const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      SND.noise = b; SND.crowd = null; SND.wind = null; SND.hoof = null; SND.people = null; SND.voice = {}; SND.talk = null; SND.herd = null; SND.bits = {}; SND.bug = null; SND.live = SND.real = 0; SND.whip = SND.yell = SND.stall = null;
      if (!SND.away && document.addEventListener) { SND.away = 1; document.addEventListener('visibilitychange', () => { if (document.hidden) { raceSound.crowd(0); raceSound.quiet(); raceSound.hush(); } }); }   // no frames run in a hidden tab, and a loop would play on
    }
    return SND;
  } catch { return null; }
}
// one hoof on dirt: a 4 ms noise blow rings four short modes (the thud), then a little thrown dirt. ~0.16 s
function hoofData(r) {
  const n = r * .16 | 0, d = new Float32Array(n);
  for (const [f, dec, g] of [[150, .05, .35], [300, .034, .8], [560, .024, 1], [1050, .014, 1], [1900, .008, .7]]) {
    const w = 6.2832 * f * (.88 + Math.random() * .24) / r, R = Math.exp(-1 / (dec * r)), a = 2 * R * Math.cos(w), b = R * R, k = g * Math.sin(w);
    let y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) { const y = (i < r * .02 ? k * (Math.random() * 2 - 1) * Math.exp(-i / (r * .004)) : 0) + a * y1 - b * y2; y2 = y1; y1 = y; d[i] += y; }
  }
  let lp = 0, hp = 0, pk = 0;
  for (let i = 0; i < n; i++) { const t = i / r; lp += .45 * (Math.random() * 2 - 1 - lp); hp += .15 * (lp - hp); d[i] += (lp - hp) * .8 * Math.min(1, t / .012) * Math.exp(-t / .03); pk = Math.max(pk, Math.abs(d[i])); }
  for (let i = 0; i < n; i++) d[i] *= Math.min(1, (n - i) / (r * .01)) / pk;
  return d;
}
// a breath: noise through nostril/throat resonances. out = the blow (exhale), else the shorter, thinner, higher intake
function breathData(r, out) {
  const len = out ? .19 : .13, n = r * len | 0, d = new Float32Array(n); let pk = 0;
  for (const [f, bw, g] of out ? [[480, 300, 1], [1000, 500, .9], [1900, 900, .4]] : [[1100, 600, .7], [2300, 1000, .8]]) {
    const R = Math.exp(-3.1416 * bw / r), a = 2 * R * Math.cos(6.2832 * f / r), b = R * R; let y1 = 0, y2 = 0;
    for (let i = 0; i < n; i++) { const y = g * (1 - R) * (Math.random() * 2 - 1) + a * y1 - b * y2; y2 = y1; y1 = y; d[i] += y; }
  }
  for (let i = 0; i < n; i++) { const u = i / n; d[i] *= Math.min(1, u / .18) * (1 - u) ** 1.3; pk = Math.max(pk, Math.abs(d[i])); }
  for (let i = 0; i < n; i++) d[i] /= pk;
  return d;
}
// people: N voices, each a buzzy glottis through three vowel formants with its own syllables, plus breath noise. Loops cleanly.
async function crowdData(r, sec, voices, hot) {
  const n = r * sec | 0, d = new Float32Array(n), B = 64;
  for (let v = 0; v < voices; v++) {
    await new Promise(k => setTimeout(k, 0));   // one voice at a time, so the picture never stalls
    const f0 = (v & 1 ? 115 : 210) * (.85 + Math.random() * .4) * (hot ? 1.6 : 1), syl = Math.round((hot ? 1.1 + Math.random() : 2.8 + Math.random() * 2) * sec), o = Math.random() * 6.28, loud = .4 + Math.random() * .6;
    const c = [[450 + Math.random() * 350, 110, 1], [950 + Math.random() * 700, 170, 1.8], [2300 + Math.random() * 700, 300, 1.4]].map(([f, bw, g]) => { const R = Math.exp(-3.1416 * bw / r); return [2 * R * Math.cos(6.2832 * f / r), R * R, g * (1 - R)]; });
    const [[a1, b1, g1], [a2, b2, g2], [a3, b3, g3]] = c; let p1 = 0, p2 = 0, q1 = 0, q2 = 0, s1 = 0, s2 = 0, ph = 0, off = Math.random() * n | 0;
    for (let j = 0; j < n; j += B) {
      const u = 6.2832 * j / n, e = loud * Math.max(0, Math.sin(u * syl + o)) ** (hot ? .6 : 1.5) * (.6 + .4 * Math.sin(2 * u + 3 * o)), dp = f0 * (1 + (hot ? .18 : .08) * Math.sin(u * syl + o - .8)) / r, m = Math.min(B, n - j);
      for (let i = 0; i < m; i++) {
        ph += dp; if (ph > 1) ph -= 1;
        const x = e * (1 - 2 * ph + (Math.random() - .5) * (hot ? 1.6 : .5));
        const p = g1 * x + a1 * p1 - b1 * p2; p2 = p1; p1 = p; const q = g2 * x + a2 * q1 - b2 * q2; q2 = q1; q1 = q; const s = g3 * x + a3 * s1 - b3 * s2; s2 = s1; s1 = s;
        d[off] += p + q + s; if (++off === n) off = 0;
      }
    }
  }
  let e = 0; for (let i = 0; i < n; i++) e += d[i] * d[i]; e = .16 / Math.sqrt(e / n); for (let i = 0; i < n; i++) d[i] *= e;
  return d;
}
// The footfall clock: every beat of every horse is booked once, when the drawn hoof lands. hs: [{ i, x (strides so far), f (strides
// a second), g (level), me, whip }], rate: slow motion 0..1. play(kind, seconds from now, level, playback rate).
const FEET = [['hl', .8], ['hr', .9], ['fl', 1], ['fr', .85]];
export function footfalls(st, hs, rate, play, ahead = .12) {
  for (const h of hs) {
    const f = h.f * rate, x = h.x, L = st[h.i] || (st[h.i] = { x, n: {} }); if (x < L.x - 1) L.n = {}; L.x = x; if (f < .3) continue;
    const beat = (key, at, fn) => { const n = Math.ceil(x - at), dt = (n + at - x) / f; if (dt < ahead && !(L.n[key] >= n)) { L.n[key] = n; fn(dt); } }, slow = .72 + .28 * rate;
    for (const [k, w] of FEET) beat(k, GAIT.gallop.at[k], dt => play('hoof', Math.max(0, dt + (Math.random() - .5) * .008), h.g * w * (.75 + Math.random() * .4), slow * (.9 + Math.random() * .2)));
    if (h.me) { beat('out', GAIT.gallop.at.fl, dt => play('out', dt, .55 * h.g, slow * (.95 + Math.random() * .1))); beat('in', .80, dt => play('in', dt, .22 * h.g, slow)); }   // a galloping horse breathes once a stride
    if (h.whip) beat('whip', .09, dt => play('whip', dt, .8 * h.g, .95 + Math.random() * .1));
  }
}
// What the caller says next, from the running order on the screen this very moment and nothing else: [key, horse or 0], or null to breathe.
// T: what he has said so far. st: the running order, m: metres run by each horse. Meant to be asked only when he has stopped talking.
const CARD = [['off', 0, 12], ['back', 110, 330], ['quarter', 402, 455], ['turn', 462, 540], ['three', 597, 650], ['whips', 775, 850], ['stretch', 868, 940], ['furlong', 999, 1050], ['wire', 1152, 1180]];
export function nextCall(T, st, m, lane = null) {
  const s = m[st[0] - 1], gap = k => m[st[k - 1] - 1] - m[st[k] - 1]; T.done = T.done || {};
  if (s >= 1199) {   // under the wire: nothing until the winner is named, then who ran second and third, once they have
    if (!T.over) return null; if (T.then && T.then.length) return [T.then.shift(), 0];   // by how much, and whether anybody saw it coming
    for (const [k, key] of [[1, 'c2'], [2, 'c3']]) if (!T.done[key]) { if (m[st[k] - 1] < 1200) return null; T.done[key] = 1; return [key, st[k]]; } return null;
  }
  for (const [key, a, b] of CARD) if (!T.done[key] && s >= a && s < b) { T.done[key] = 1; T.k = 0; return [key, 0]; }
  if (s < 12) return null;
  if (T.first && st[0] !== T.first && s > 90) { T.first = st[0]; T.k = 1; T.rank = st.slice(); T.last = st[0]; return [s < 1000 ? 'lead' : 'c1', st[0]]; }
  if (T.rank && s > 300 && s < 1100) { const up = st.slice(1, 4).find(n => T.rank.indexOf(n) - st.indexOf(n) >= 2); if (up) { T.rank = st.slice(); if (up !== T.last) { T.last = up; const [i, o] = lane ? lane(up) : [0, 0]; return [i && !o ? 'wide' : 'move', up]; } }
    const down = st.slice(3).find(n => st.indexOf(n) - T.rank.indexOf(n) >= 2 && !T.done['f' + n]); if (down && down !== T.last) { T.done['f' + down] = 1; T.last = down; return ['fade', down]; } }
  if (!T.rank) T.rank = st.slice();
  const late = s >= 850, sprint = s >= 999, n = sprint ? 2 : late ? 3 : s < 420 ? 6 : 5; let k = (T.k || 0) % n; if (!k) T.rank = st.slice();
  if (sprint && k === 0 && T.first) { const g = gap(1); if (g < 0.7 && !T.done.neck) { T.done.neck = 1; return ['neck', 0]; } if (g < 1.2 && !T.done.heads) { T.done.heads = 1; return ['heads', 0]; }
    if (g > 5 && g > (T.g || 99) + .3 && !T.done.away) { T.done.away = 1; T.last = st[0]; return ['away', st[0]]; } if (g > 9 && !T.done.clear) { T.done.clear = 1; return ['clear', 0]; } T.g = g; }
  // how far in front, said right after his name
  if (!late && k === 1 && T.last === st[0]) { const g = gap(1) / 2.5, key = g > .8 && g < 1.3 ? 'day1' : g > 1.7 && g < 2.4 ? 'day2' : g > 3 ? 'day3' : ''; if (key && s - (T.dayAt || -999) > 240) { T.dayAt = s; return [key, 0]; } }
  // somebody tucked in on the turn: the shortest way round, with company outside him
  if (lane && s > 500 && s < 840 && !T.done.rail && k > 0 && st[k] !== T.last) { const [i, o] = lane(st[k]); if (!i && o) { T.done.rail = 1; T.last = st[k]; T.k = k + 1; return ['rail', st[k]]; } }
  if (!late && k > 0 && T.gapAt !== st[k] && gap(k) > 4.4 && gap(k) < 6.2) { T.gapAt = st[k]; return ['gap', 0]; }
  if (!late && s > 420 && k === 0 && !T.done.bunch && s - Math.min(...m) < 11) { T.done.bunch = 1; return ['bunch', 0]; }
  if (st[k] === T.last && !sprint) k = (k + 1) % n;   // they swapped while he was talking: not the same name twice
  T.k = k + 1; const who = st[k]; T.last = who;
  if (k === 0) { const key = sprint ? (T.done.c1x = !T.done.c1x) ? 'c1' : 'd1' : late ? 'c1' : T.first || s > 420 ? 'b1' : 'a1'; T.first = who; return [key, who]; }
  return [sprint ? 'd1' : late ? ['c2', 'c3'][k - 1] : s < 420 ? ['a2', 'a3', 'a4', 'a3', 'a6'][k - 1] : ['b2', 'b3', 'b4', 'a4'][k - 1], who];
}
// what raceSound.pack needs: every horse's stride, how fast it is turning over, and how near the microphones it is
function beats(plan, rt, seed, mine, tv) {
  const t = raceTime(plan, Math.min(rt, plan.total)), t1 = Math.max(0, t - .05), S = [0, 1, 2, 3, 4, 5].map(i => pos(plan, i, t) * TRACK_M), st = standings(plan, t), own = tv.shot === 'jockey' || tv.shot === 'horse', ref = (own && st.find(n => mine.has(n)) || st[0]) - 1;
  return [S.map((s, i) => ({ i, x: stepsOf(seed, i, s), f: (pos(plan, i, t + .05) - pos(plan, i, t1)) / (t + .05 - t1) * TRACK_M / strideAt(s, lenOf(seed, i)), me: own && i === ref, g: own && i === ref ? 1.5 : 1 / (1 + Math.abs(s - S[ref]) * .09), whip: s > 905 && t < plan.T[i] && st.indexOf(i + 1) < 4 && Math.floor(s / 41 + i) % 3 === 0 })), tv.is3d ? tv.rate ?? 1 : 1];
}
function envG(c, t, peak, a, d) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  return g;
}
// one recording out of its file. The mp3 decoders differ by up to 50 ms in where they start, so the first hoof says where this one did.
function bit(name, g = 'field') {
  const S = SND, k = g + name; if (S.bits[k]) return S.bits[k]; const b = S.voice[g], cue = TRACK[g][name]; if (!b || b === 'loading' || !cue) return null;
  const r = b.sampleRate, d = b.getChannelData(0); if (S.off == null && g === 'field') { let i = 0; while (i < r * .2 && Math.abs(d[i]) < .12) i++; S.off = Math.max(0, i / r - .012); }
  const a = Math.round((cue[0] + (S.off || 0)) * r), n = Math.min(Math.round(cue[1] * r), d.length - a), o = S.c.createBuffer(1, n, r); o.getChannelData(0).set(d.subarray(a, a + n)); return (S.bits[k] = o);
}
const lost = g => SND.retry[g] > 0 && !SND.voice[g];   // it was asked for and didn't come: the worked-out sound stands in
function shot(b, to, { at = 0, gain = 1, rate = 1 } = {}) { const c = SND.c, n = c.createBufferSource(), v = c.createGain(); n.buffer = b; n.playbackRate.value = rate; v.gain.value = gain; n.connect(v).connect(to); n.start(c.currentTime + at); return { n, v }; }
let slowCtx;   // decodes to 24 kHz, half the memory of the phone's own rate
const decode = (c, b) => { try { slowCtx = slowCtx || new OfflineAudioContext(1, 1, 24000); } catch { slowCtx = c; } return new Promise((ok, no) => slowCtx.decodeAudioData(b, ok, no)); };
export const raceSound = {
  // the call to the post: a bugle's natural notes, brassy and a little rough
  bugle() {
    const s = snd(); if (!s) return false;
    try {
      const b = bit('bugle', 'crowd'); if (b) { s.bug = shot(b, s.duck, { gain: .5 }); return true; } if (!lost('crowd')) return false;
      const c = s.c; let t = c.currentTime + 0.05;
      const G4 = 392, C5 = 523.25, E5 = 659.25, G5 = 783.99;
      const tune = [[G4, .13], [C5, .13], [E5, .13], [G5, .3], [E5, .13], [G5, .13], [E5, .13], [C5, .26], [G4, .13], [C5, .13], [E5, .13], [G5, .13], [E5, .13], [C5, .13], [G4, .3], [C5, .55]];
      for (const [hz, d] of tune) {
        const o = c.createOscillator(), lp = c.createBiquadFilter();
        o.type = 'sawtooth'; o.frequency.setValueAtTime(hz * 0.985, t); o.frequency.exponentialRampToValueAtTime(hz, t + 0.03);
        lp.type = 'lowpass'; lp.frequency.value = 2600; lp.Q.value = 1.4;
        const g = c.createGain();
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.025);
        g.gain.setValueAtTime(0.14, t + d * 0.8); g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.05);
        o.connect(lp).connect(g).connect(s.bus); o.start(t); o.stop(t + d + 0.08);
        t += d + 0.02;
      }
    } catch {}
    return true;
  },
  // the horses in the stalls before the start: a snort, a hoof on the boards, steel
  stalls(tw) {
    const s = snd(); if (!s || (s.stall || 0) > s.c.currentTime) return; const r = Math.random; s.stall = s.c.currentTime + .35 + r() * .7;
    try { if (s.bug) { s.bug.v.gain.setTargetAtTime(.0001, s.c.currentTime, .25); s.bug = null; } const b = bit(r() < .35 ? 'snort' + (r() * 2 | 0) : r() < .5 ? 'clank' : 'hoof' + (r() * 12 | 0)); if (b) shot(b, s.near, { gain: .35 + r() * .5, rate: .85 + r() * .25 }); } catch {}
  },
  // the starter's bell, then the front doors banging open
  bell() {
    const s = snd(); if (!s) return;
    try {
      const B = bit('bell'), D = bit('gate'); if (B && D) { shot(B, s.near, { gain: .55 }); shot(D, s.near, { at: .03, gain: 1.5 }); return; }
      const c = s.c, t = c.currentTime + 0.01, dur = 1.15;
      const g = c.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.01);
      g.gain.setValueAtTime(0.2, t + dur - 0.1); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      const trem = c.createGain(); trem.gain.value = 0;
      const lfo = c.createOscillator(); lfo.type = 'square'; lfo.frequency.value = 24;
      const lg = c.createGain(); lg.gain.value = 0.5; lfo.connect(lg).connect(trem.gain);
      const k = c.createConstantSource ? c.createConstantSource() : null; if (k) { k.offset.value = 0.5; k.connect(trem.gain); k.start(t); k.stop(t + dur); }
      for (const hz of [1180, 1770, 2950]) { const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = hz; o.connect(trem); o.start(t); o.stop(t + dur); }
      trem.connect(g).connect(s.bus); lfo.start(t); lfo.stop(t + dur);
      // the doors: six stalls bang open a breath apart, a crack, the ring of the steel and a thump
      for (let i = 0; i < 6; i++) {
        const tt = t + 0.02 + Math.random() * 0.05, k = .9 + Math.random() * .2, src = c.createBufferSource(), bp = c.createBiquadFilter(); src.buffer = s.noise; bp.type = 'bandpass'; bp.frequency.value = 2400 * k; bp.Q.value = .8;
        src.connect(bp).connect(envG(c, tt, 0.3, 0.002, 0.05)).connect(s.bus); src.start(tt, Math.random()); src.stop(tt + 0.1);
        for (const [hz, g, d] of [[430, .10, .16], [870, .08, .12], [1520, .07, .08], [2650, .04, .05]]) { const o = c.createOscillator(); o.frequency.value = hz * k; o.connect(envG(c, tt, g, 0.002, d)).connect(s.bus); o.start(tt); o.stop(tt + d + .03); }
        const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(260 * k, tt); o.frequency.exponentialRampToValueAtTime(110, tt + 0.15); o.connect(envG(c, tt, 0.22, 0.003, 0.16)).connect(s.bus); o.start(tt); o.stop(tt + 0.22);
      }
    } catch {}
  },
  // The field going by, one thud for every hoof as it lands on the screen, plus your own horse's breath. shot: whose microphones.
  // far: metres from the camera to what it looks at. As they come at it the field grows from a patter to thunder.
  pack(hs, rate, shot, far = 0) {
    const s = snd(); if (!s) return;
    try {
      const c = s.c, t = c.currentTime, B = d => { const b = c.createBuffer(1, d.length, 22050); b.getChannelData(0).set(d); return b; };
      if (!s.real && bit('hoof0')) { s.real = 1; s.hoof = Array.from({ length: 12 }, (_, k) => bit('hoof' + k)); s.out = [bit('out0'), bit('out1')]; s.in = [bit('in0'), bit('in1')]; s.whip = [0, 1, 2].map(k => bit('whip' + k)); }
      if (!s.hoof && !lost('field')) return;
      if (!s.hoof) { s.hoof = Array.from({ length: 8 }, () => B(hoofData(22050))); s.out = B(breathData(22050, 1)); s.in = B(breathData(22050, 0)); s.whip = B(Float32Array.from({ length: 1323 }, (_, i) => { const u = i / 22050; return (Math.random() * 2 - 1) * Math.exp(-u / .004) + .8 * Math.sin(6.2832 * 420 * u) * Math.exp(-u / .018); }).map(x => x * .6)); }
      if (s.shot !== shot) { s.shot = shot; s.far0 = far; s.nearer = 1; const m = MIX[shot] || MIX.car, to = (p, v, k) => p.setTargetAtTime(v, t, k); to(s.packG.gain, m[0], .05); to(s.packLP.frequency, m[1], .05); to(s.windG.gain, m[2], .1); to(s.voiceLP.frequency, m[3], .05); to(s.voiceG.gain, m[4], .05); to(s.crowdG.gain, m[5], .1); to(s.paG.gain, m[6], .1); }
      const nearer = far && s.far0 ? Math.max(.6, Math.min(2, (s.far0 / far) ** .8)) : 1; if (Math.abs(nearer - s.nearer) > .03) { s.nearer = nearer; s.packG.gain.setTargetAtTime((MIX[shot] || MIX.car)[0] * nearer, t, .1); }
      if (!s.wind) { s.wind = c.createBufferSource(); s.wind.buffer = s.noise; s.wind.loop = true; const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500; bp.Q.value = .5; s.wind.connect(bp).connect(s.windG); s.wind.start(); }
      const own = shot === 'jockey' || shot === 'horse', any = a => (Array.isArray(a) ? a[Math.random() * a.length | 0] : a);
      footfalls(s.st, hs, rate, (k, dt, g, pr) => { const b = any(s[k]); if (!b) return; const n = c.createBufferSource(), v = c.createGain(); n.buffer = b; n.playbackRate.value = pr; v.gain.value = g; n.connect(v).connect(s.packLP); n.start(t + dt); });
      // the rest of what twenty-four feet do: a rolling body under the single beats, up with the pace, down with the slow motion
      const H = bit('herd'); if (H && !s.herd) { s.herd = shot(H, s.herdG); s.herd.n.loop = true; }
      if (s.herd) { const f = hs.reduce((a, h) => a + h.f, 0) / hs.length, v = Math.min(1, Math.max(0, f - .4) / 1.6) * (MIX[shot] || MIX.car)[7] * (.45 + .55 * rate); if (Math.abs(v - (s.herdV || 0)) > .01) { s.herdG.gain.setTargetAtTime(v, t, .12); s.herdV = v; } const pr = Math.max(.6, Math.min(1.15, .55 + .25 * f)) * (.7 + .3 * rate); if (Math.abs(pr - (s.herdR || 0)) > .01) { s.herd.n.playbackRate.setTargetAtTime(pr, t, .1); s.herdR = pr; } }
      // from the saddle you hear the riders
      if (own && rate > .9 && hs.some(h => h.whip) && (s.yell || 0) < t) { s.yell = t + 1.3 + Math.random() * 1.8; const y = CUES.race['j' + (Math.random() * 4 | 0)], b = s.voice.race; if (y && b && b !== 'loading') { const n = c.createBufferSource(), v = c.createGain(); n.buffer = b; v.gain.value = .5; n.connect(v).connect(s.packLP); n.start(t, y[0]); n.stop(t + y[1]); } }
    } catch {}
  },
  // one frame of a race, rt seconds after the break on the wall clock. a: the page's race (wire: when the winner gets there)
  race(a, rt, v, plan, mine, tv) {
    const t = raceTime(plan, Math.min(rt, plan.total)), m = [0, 1, 2, 3, 4, 5].map(i => pos(plan, i, t) * TRACK_M), st = standings(plan, t), lm = Math.min(TRACK_M, m[st[0] - 1]);
    if (soundEnabled()) { raceSound.pack(...beats(plan, rt, v.seed, mine, tv), tv.is3d ? tv.shot : 'car', tv.is3d ? Math.hypot(...tv.eye.map((x, j) => x - tv.tgt[j])) : 0); raceSound.call(a.talk = a.talk || { done: { off: 1 } }, v.horses, st, m, a.wire - rt, a.paths && (n => a.paths.lane(n, t))); }
    // the crowd climbs steadily all the way down the stretch, with something left for the wire
    raceSound.crowd(rt >= a.wire ? (rt < a.wire + 1.5 ? 1 : Math.max(.3, 1 - (rt - a.wire - 1.5) / 8)) : rt < 1 ? .5 : .12 + .63 * Math.max(0, Math.min(1, (lm - 760) / 440)));
  },
  // the crowd: a murmur, and over it a roar that follows a level in decibels (0 quiet, 1 the wire)
  crowd(level) {
    const s = level > 0 ? snd() : SND.c ? SND : null; if (!s || !s.c) return;
    try {
      const c = s.c, t = c.currentTime, M = bit('murmur', 'crowd'); if (M && !s.live) { s.live = 1; s.people = [M, bit('roar', 'crowd')]; } else if (lost('crowd')) raceSound.gather();
      if (level >= 1 && !s.cheered) { s.cheered = 1; const b = bit('cheer', 'crowd'); if (b) shot(b, s.crowdG, { gain: .75 }); } else if (level < .3) s.cheered = 0;
      if (!s.crowd && level > 0 && s.people && s.people.length) s.crowd = s.people.map(b => { const n = c.createBufferSource(), g = c.createGain(); n.buffer = b; n.loop = true; g.gain.value = 0.0001; n.connect(g).connect(s.crowdG); n.start(); return { n, g }; });
      if (s.crowd) [level > 0 ? (s.live ? .32 + .2 * level : .07 + .06 * level) : .0001, level < .02 ? .0001 : (s.live ? 1 : .5) * 10 ** (-24 * (1 - Math.min(1, level)) / 20)].forEach((v, k) => { const p = s.crowd[k].g.gain; if (Math.abs((s.crowd[k].v ?? -1) - v) > .002) { p.setTargetAtTime(v, t, v > (s.crowd[k].v || 0) ? .2 : .9); s.crowd[k].v = v; } });
    } catch {}
  },
  // worked out while the bets are open, never at the gate
  gather() { const s = SND; if (s.people || !s.c) return; s.people = []; const c = s.c, B = d => { const b = c.createBuffer(1, d.length, 16000); b.getChannelData(0).set(d); return b; }; (async () => { const a = B(await crowdData(16000, 4, 14, 0)), b = B(await crowdData(16000, 4, 18, 1)); if (s.c === c) s.people = [a, b]; })().catch(() => {}); },
  // the recordings and the track announcer: the race's own calls and its six horses, fetched only once sound is on.
  // Asked for again and again while the page is up: a clip that failed is tried again after 3 s.
  callers(names) {
    const s = snd(); if (!s) return;
    if (names.length) for (const k in s.voice) if (CUES[k] && k !== 'race' && !names.includes(k)) delete s.voice[k], delete s.voice[k + '+'];   // six horses in memory, not twenty
    for (const k of ['field', 'crowd', 'race', ...names, 'race+', ...names.map(n => n + '+')]) {   // +: his second file
      const f = TRACK[k] ? k : k.endsWith('+') ? MORE[k.slice(0, -1)].f : CUES[k] && CUES[k].f; if (!f || s.voice[k] || s.retry[k] > Date.now()) continue;
      s.voice[k] = 'loading';
      fetch(`audio/downs/${f}.mp3`).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .then(b => decode(s.c, b)).then(b => { s.voice[k] = b; }).catch(() => { s.voice[k] = null; s.retry[k] = Date.now() + 3000; });
    }
  },
  // one voice, so a line waits its turn or is dropped; the ones that can't be missed (now) cut in
  say(key, name = 'race', now = false, wait = 0) {
    const s = snd(), two = !CUES[name][key], b = s && s.voice[two ? name + '+' : name], cue = b && (two ? MORE : CUES)[name][key]; if (!cue || b === 'loading') return 0;
    try {
      const c = s.c, t = c.currentTime;
      if (s.talk && s.talk.until > t + .12) { if (!now) return 0; s.talk.g.gain.setTargetAtTime(0.0001, t, 0.03); s.talk.src.stop(t + 0.15); }
      const at = now || !s.talk ? t : Math.max(t, s.talk.until + wait), src = c.createBufferSource(), g = c.createGain(); src.buffer = b; g.gain.value = 1;
      src.connect(g).connect(s.voiceLP); src.start(at, cue[0], cue[1] + 0.05); const d = s.duck.gain; d.cancelScheduledValues(t); d.setTargetAtTime(.74, at, .04); d.setTargetAtTime(1, at + cue[1] + .15, .25); s.talk = { src, g, until: at + cue[1] }; return cue[1];
    } catch { return 0; }
  },
  // The running call: whenever he stops, he looks at the race and says what he sees. T is the race's own notebook ({} at the break);
  // left: seconds to the wire, so that the winner's name never lands on half a word.
  call(T, horses, st, m, left, lane = null) {
    const s = snd(); if (!s || (s.talk && s.talk.until > s.c.currentTime + .1) || (T.hold || 0) > s.c.currentTime) return;
    if (left > 0 && left < .55) return; const x = nextCall(T, st, m, lane); if (!x) return; const lead = m[st[0] - 1];
    if (!raceSound.say(x[0], x[1] ? horses[x[1] - 1].name : 'race', false, lead < 420 ? .16 : lead < 850 ? .08 : .03)) T.hold = s.c.currentTime + .4;
  },
  hush() { try { if (SND.talk) SND.talk.src.stop(); } catch {} SND.talk = null; },
  stop() { raceSound.hush(); try { for (const x of SND.crowd || []) x.n.stop(); SND.crowd = null; if (SND.wind) { SND.wind.stop(); SND.wind = null; } if (SND.herd) { SND.herd.n.stop(); SND.herd = null; SND.herdV = 0; } if (SND.bug) { SND.bug.n.stop(); SND.bug = null; } } catch {} },
  // the field is not running: nothing rolls
  quiet() { try { if (SND.herd && SND.herdV) { SND.herdG.gain.setTargetAtTime(0, SND.c.currentTime, .3); SND.herdV = 0; } } catch {} },
};
