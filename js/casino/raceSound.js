// js/casino/raceSound.js: the sound of Picky Downs.
import { soundEnabled, unlock } from '../slotsound.js';
import { CUES } from './raceVoice.js';
import { GAIT } from './downsHorse.js';

// How it was worked out, and the numbers: docs/race-realism.md.
// ---- sound: synthesized, opt in (the slots' switch), never allowed to break a race
const SND = { c: null, bus: null, noise: null, crowd: null, voice: {}, retry: {}, talk: null };
// What each camera hears, the way a TV truck mixes it: [hooves, their lowpass, wind, the caller's lowpass, his level, crowd].
const MIX = { car: [.20, 7000, 0, 9000, .8, 1], jockey: [.35, 9000, .10, 1800, .4, .45], horse: [.30, 8000, .06, 2600, .55, .6], front: [.26, 8000, .02, 9000, .8, .8], break: [.28, 8000, 0, 9000, .8, 1], heli: [.12, 2500, .03, 9000, .8, .7], turn: [.11, 2200, 0, 9000, .8, .6], head: [.12, 2600, 0, 9000, .8, 1], wire: [.22, 7000, 0, 9000, .8, 1.25], blimp: [.05, 1200, .05, 9000, .8, .6] };
function snd() {
  try {
    if (!soundEnabled()) return null;
    const c = unlock();
    if (!c || c.state !== 'running') return null;
    if (SND.c !== c) {
      SND.c = c; const G = (v, to) => { const g = c.createGain(); g.gain.value = v; g.connect(to); return g; }, LP = to => { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 9000; f.connect(to); return f; };
      // everything meets at a limiter; all but the caller also dips a little while he talks
      const lim = c.createDynamicsCompressor(); lim.threshold.value = -8; lim.knee.value = 4; lim.ratio.value = 12; lim.attack.value = 0.003; lim.release.value = 0.15; lim.connect(c.destination);
      SND.duck = G(1, lim); SND.bus = G(0.55, SND.duck); SND.packG = G(0.2, SND.duck); SND.packLP = LP(SND.packG); SND.crowdG = G(1, SND.duck); SND.windG = G(0, SND.duck); SND.voiceG = G(0.8, lim); SND.voiceLP = LP(SND.voiceG); SND.shot = ''; SND.st = [];
      const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      SND.noise = b; SND.crowd = null; SND.wind = null; SND.hoof = null; SND.people = null; SND.voice = {}; SND.talk = null;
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
function envG(c, t, peak, a, d) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
  return g;
}
export const raceSound = {
  // the call to the post: a bugle's natural notes, brassy and a little rough
  bugle() {
    const s = snd(); if (!s) return;
    try {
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
  },
  // the starter's bell, then the front doors banging open
  bell() {
    const s = snd(); if (!s) return;
    try {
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
  pack(hs, rate, shot) {
    const s = snd(); if (!s) return;
    try {
      const c = s.c, t = c.currentTime, B = d => { const b = c.createBuffer(1, d.length, 22050); b.getChannelData(0).set(d); return b; };
      if (!s.hoof) { s.hoof = Array.from({ length: 8 }, () => B(hoofData(22050))); s.out = B(breathData(22050, 1)); s.in = B(breathData(22050, 0)); s.whip = B(Float32Array.from({ length: 1323 }, (_, i) => { const u = i / 22050; return (Math.random() * 2 - 1) * Math.exp(-u / .004) + .8 * Math.sin(6.2832 * 420 * u) * Math.exp(-u / .018); }).map(x => x * .6)); }
      if (s.shot !== shot) { s.shot = shot; const m = MIX[shot] || MIX.car, to = (p, v, k) => p.setTargetAtTime(v, t, k); to(s.packG.gain, m[0], .05); to(s.packLP.frequency, m[1], .05); to(s.windG.gain, m[2], .1); to(s.voiceLP.frequency, m[3], .05); to(s.voiceG.gain, m[4], .05); to(s.crowdG.gain, m[5], .1); }
      if (!s.wind) { s.wind = c.createBufferSource(); s.wind.buffer = s.noise; s.wind.loop = true; const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 500; bp.Q.value = .5; s.wind.connect(bp).connect(s.windG); s.wind.start(); }
      footfalls(s.st, hs, rate, (k, dt, g, pr) => { const n = c.createBufferSource(), v = c.createGain(); n.buffer = k === 'hoof' ? s.hoof[Math.random() * 8 | 0] : s[k]; n.playbackRate.value = pr; v.gain.value = g; n.connect(v).connect(s.packLP); n.start(t + dt); });
    } catch {}
  },
  // the crowd: a murmur, and over it a roar that follows a level in decibels (0 quiet, 1 the wire)
  crowd(level) {
    const s = level > 0 ? snd() : SND.c ? SND : null; if (!s || !s.c) return;
    try {
      const c = s.c, t = c.currentTime; raceSound.gather();
      if (!s.crowd && level > 0 && s.people && s.people.length) s.crowd = s.people.map(b => { const n = c.createBufferSource(), g = c.createGain(); n.buffer = b; n.loop = true; g.gain.value = 0.0001; n.connect(g).connect(s.crowdG); n.start(); return { n, g }; });
      if (s.crowd) [level > 0 ? .07 + .06 * level : .0001, level < .02 ? .0001 : .5 * 10 ** (-24 * (1 - Math.min(1, level)) / 20)].forEach((v, k) => { const p = s.crowd[k].g.gain; if (Math.abs((s.crowd[k].v ?? -1) - v) > .002) { p.setTargetAtTime(v, t, v > (s.crowd[k].v || 0) ? .2 : .9); s.crowd[k].v = v; } });
    } catch {}
  },
  // worked out while the bets are open, never at the gate
  gather() { const s = SND; if (s.people || !s.c) return; s.people = []; const c = s.c, B = d => { const b = c.createBuffer(1, d.length, 16000); b.getChannelData(0).set(d); return b; }; (async () => { const a = B(await crowdData(16000, 4, 14, 0)), b = B(await crowdData(16000, 4, 18, 1)); if (s.c === c) s.people = [a, b]; })().catch(() => {}); },
  // the track announcer, over the loudspeakers: the race's own calls and its six horses, fetched only once sound is on.
  // Asked for again and again while the page is up: a clip that failed is tried again after 3 s.
  callers(names) {
    const s = snd(); if (!s) return; raceSound.gather();
    for (const k of ['race', ...names]) {
      if (!CUES[k] || s.voice[k] || s.retry[k] > Date.now()) continue;
      s.voice[k] = 'loading';
      fetch(`audio/downs/${CUES[k].f}.mp3`).then(r => { if (!r.ok) throw new Error(r.status); return r.arrayBuffer(); })
        .then(b => new Promise((ok, no) => s.c.decodeAudioData(b, ok, no))).then(b => { s.voice[k] = b; }).catch(() => { s.voice[k] = null; s.retry[k] = Date.now() + 3000; });
    }
  },
  // one voice, so a line waits its turn or is dropped; the ones that can't be missed (now) cut in
  say(key, name = 'race', now = false) {
    const s = snd(), b = s && s.voice[name], cue = b && CUES[name][key]; if (!cue || b === 'loading') return;
    try {
      const c = s.c, t = c.currentTime;
      if (s.talk && s.talk.until > t) { if (!now) return; s.talk.g.gain.setTargetAtTime(0.0001, t, 0.03); s.talk.src.stop(t + 0.15); }
      const src = c.createBufferSource(), g = c.createGain(); src.buffer = b; g.gain.value = 1;
      src.connect(g).connect(s.voiceLP); src.start(t, cue[0], cue[1] + 0.05); const d = s.duck.gain; d.cancelScheduledValues(t); d.setTargetAtTime(.63, t, .04); d.setTargetAtTime(1, t + cue[1], .25); s.talk = { src, g, until: t + cue[1] };
    } catch {}
  },
  hush() { try { if (SND.talk) SND.talk.src.stop(); } catch {} SND.talk = null; },
  stop() { raceSound.hush(); try { for (const x of SND.crowd || []) x.n.stop(); SND.crowd = null; if (SND.wind) { SND.wind.stop(); SND.wind = null; } } catch {} },
};
