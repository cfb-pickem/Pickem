// js/casino/raceSound.js: the sound of Picky Downs.
import { soundEnabled, unlock } from '../slotsound.js';
import { CUES } from './raceVoice.js';

// ---- sound: synthesized, opt in (the slots' switch), never allowed to break a race
const SND = { c: null, bus: null, noise: null, crowd: null, cg: null, hoofAt: 0, voice: {}, retry: {}, talk: null };
function snd() {
  try {
    if (!soundEnabled()) return null;
    const c = unlock();
    if (!c || c.state !== 'running') return null;
    if (SND.c !== c) {
      SND.c = c; SND.bus = c.createGain(); SND.bus.gain.value = 0.55; SND.bus.connect(c.destination);
      const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      SND.noise = b; SND.crowd = null; SND.hoofAt = 0; SND.voice = {}; SND.talk = null;
    }
    return SND;
  } catch { return null; }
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
      // the doors: a metal crack and a thump, staggered across the stalls
      for (let i = 0; i < 3; i++) {
        const tt = t + 0.02 + i * 0.03, src = c.createBufferSource(); src.buffer = s.noise;
        const hp = c.createBiquadFilter(); hp.type = 'bandpass'; hp.frequency.value = 1900 - i * 300; hp.Q.value = 2;
        src.connect(hp).connect(envG(c, tt, 0.5, 0.002, 0.14)).connect(s.bus); src.start(tt, Math.random()); src.stop(tt + 0.25);
        const o = c.createOscillator(); o.type = 'sine'; o.frequency.setValueAtTime(140, tt); o.frequency.exponentialRampToValueAtTime(50, tt + 0.15);
        o.connect(envG(c, tt, 0.45, 0.003, 0.16)).connect(s.bus); o.start(tt); o.stop(tt + 0.22);
      }
    } catch {}
  },
  // the drumming of the field, louder when the camera is close (level 0..1)
  hooves(level) {
    const s = snd(); if (!s || level <= 0) return;
    try {
      const c = s.c;
      if (s.hoofAt < c.currentTime) s.hoofAt = c.currentTime + 0.02;
      while (s.hoofAt < c.currentTime + 0.15) {
        const t = s.hoofAt, src = c.createBufferSource(); src.buffer = s.noise;
        const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 180 + Math.random() * 160;
        src.connect(lp).connect(envG(c, t, (0.35 + Math.random() * 0.35) * level, 0.003, 0.07)).connect(s.bus);
        src.start(t, Math.random() * 1.5); src.stop(t + 0.12);
        s.hoofAt += 0.038 + Math.random() * 0.05;
      }
    } catch {}
  },
  // the crowd: filtered noise that follows a level (0 quiet .. 1 the roar at the wire)
  crowd(level) {
    const s = level > 0 ? snd() : SND.c ? SND : null; if (!s || !s.c) return;
    try {
      const c = s.c;
      if (!s.crowd && level > 0) {
        const src = c.createBufferSource(); src.buffer = s.noise; src.loop = true;
        const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 900; bp.Q.value = 0.6;
        const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2400;
        s.cg = c.createGain(); s.cg.gain.value = 0.0001;
        src.connect(bp).connect(lp).connect(s.cg).connect(s.bus); src.start();
        s.crowd = src;
      }
      if (s.cg) s.cg.gain.setTargetAtTime(Math.max(0.0001, level * 0.55), c.currentTime, level > 0.6 ? 0.25 : 0.6);
    } catch {}
  },
  // the track announcer, over the loudspeakers: the race's own calls and its six horses, fetched only once sound is on.
  // Asked for again and again while the page is up: a clip that failed is tried again after 3 s.
  callers(names) {
    const s = snd(); if (!s) return;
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
      const src = c.createBufferSource(), g = c.createGain(); src.buffer = b; g.gain.value = 0.8;
      src.connect(g).connect(c.destination); src.start(t, cue[0], cue[1] + 0.05); s.talk = { src, g, until: t + cue[1] };
    } catch {}
  },
  hush() { try { if (SND.talk) SND.talk.src.stop(); } catch {} SND.talk = null; },
  stop() { raceSound.hush(); try { if (SND.crowd) { SND.crowd.stop(); SND.crowd = null; SND.cg = null; } } catch {} },
};
