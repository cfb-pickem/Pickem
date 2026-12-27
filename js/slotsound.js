// js/slotsound.js — the noise a slot machine makes, synthesised.
//
// WHY THERE ARE NO AUDIO FILES. Every sound below is built out of oscillators
// and a noise buffer at runtime. A handful of WAVs would have been less code and
// would also have been a few hundred KB on a page whose whole job is a table,
// downloaded by everybody including the people who never turn sound on. This
// module is a few KB and costs nothing until somebody asks for it.
//
// OFF BY DEFAULT, AND THAT IS NOT TIMIDITY. The reveal plays on page load, and a
// leaderboard that starts making casino noises at you because you opened it is
// hostile. Browsers agree: audio started without a user gesture is blocked
// outright, so an on-by-default setting would mostly produce silence plus a
// console error. So it is opt-in, it persists, and the first gesture after that
// is what actually unlocks the context.
//
// EVERYTHING IS BEST-EFFORT. There is no Web Audio on some browsers, the context
// can be refused, a tab can be throttled. Not one line here is allowed to break
// a spin: every entry point is wrapped, and failure means silence.

const KEY = 'cfb-slots-sound';

let ctx = null;
let master = null;
let enabled = read();

function read() {
  try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
}

export function soundEnabled() { return enabled; }

export function setSoundEnabled(on) {
  enabled = !!on;
  try { localStorage.setItem(KEY, enabled ? '1' : '0'); } catch {}
  if (enabled) unlock(); else rest();
  try { document.dispatchEvent(new CustomEvent('casino:sound')); } catch {}   // every sound button repaints
  return enabled;
}

// On an iPhone the ring/silent switch mutes Web Audio unless the page says it is
// playing media (Safari 16.4 and up). That also pauses the player's own music, so
// it is only claimed while sound is on, and sound off hands it back.
function session(type) {
  try { if (navigator.audioSession && navigator.audioSession.type !== type) navigator.audioSession.type = type; } catch {}
}
function rest() {
  try { if (ctx && ctx.state !== 'closed') ctx.suspend().catch(() => {}); } catch {}
  session('auto');
}

/**
 * Make or resume the audio context. Safe to call on every gesture.
 *
 * A context created before a user gesture starts in state "suspended" and stays
 * there, so this is called again on the click that turns sound on rather than
 * only once at import.
 */
export function unlock() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (enabled) session('playback');
    if (!ctx) {
      ctx = new AC();
      master = ctx.createGain();
      master.gain.value = 0.22;        // the whole thing sits well under the page
      master.connect(ctx.destination);
    }
    // 'interrupted' is the iPhone's own: a call, Siri or the lock screen took the audio
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') ctx.resume().catch(() => {});
    return ctx;
  } catch { return null; }
}

function live() {
  if (!enabled) return null;
  const c = unlock();
  return c && c.state === 'running' ? c : null;
}

// One second of white noise, made once and reused. Clicks, thunks and the burst
// are all this buffer through different filters and envelopes - which is also
// how the real thing works, acoustically.
let noiseBuf = null;
function noise(c) {
  if (noiseBuf && noiseBuf.sampleRate === c.sampleRate) return noiseBuf;
  const n = c.sampleRate;
  noiseBuf = c.createBuffer(1, n, n);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  return noiseBuf;
}

function env(c, at, peak, attack, decay) {
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), at + attack);
  g.gain.exponentialRampToValueAtTime(0.0001, at + attack + decay);
  return g;
}

/** Raw parts for a game that builds its own sounds (the roulette ball): null while sound is off or locked. */
export function sfx() {
  const c = live(); if (!c) return null;
  return { c, out: master, noise: noise(c) };
}

/**
 * A reel detent. The click a mechanical reel makes as a symbol passes the stop.
 *
 * `at` is an absolute context time, because these are scheduled ALL AT ONCE at
 * the start of a spin rather than fired from timers. A decelerating click track
 * driven by setTimeout drifts audibly - and drift is the exact thing that stops
 * it sounding mechanical.
 */
export function scheduleClick(at, gain = 1, fatness = 0, pitch = 1) {
  const c = live(); if (!c) return;
  try {
    const t = c.currentTime + at;
    const src = c.createBufferSource();
    src.buffer = noise(c);
    src.playbackRate.value = 1.6 - fatness * 0.7;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    // FATTER AS IT SLOWS. A reel at full speed is a thin rattle; the last few
    // detents of a real one are lower, rounder and take longer to die away. One
    // parameter carries all three, and it is the crawl that makes it audible -
    // six clicks a second apart, each heavier than the one before.
    bp.frequency.value = (2400 - fatness * 1500) * pitch;
    bp.Q.value = 7 - fatness * 3;
    const g = env(c, t, (0.5 + fatness * 0.45) * gain, 0.001, 0.028 + fatness * 0.09);
    src.connect(bp).connect(g).connect(master);
    src.start(t); src.stop(t + 0.2);

    // A little pitched body under the slow ones, so the crawl has a note in it
    // rather than just a knock.
    if (fatness > 0.45) {
      const o = c.createOscillator();
      o.type = 'triangle';
      o.frequency.setValueAtTime(320 - fatness * 140, t);
      o.frequency.exponentialRampToValueAtTime(120, t + 0.1);
      o.connect(env(c, t, 0.22 * fatness, 0.002, 0.11)).connect(master);
      o.start(t); o.stop(t + 0.2);
    }
  } catch {}
}

/** The reel coming to rest: a low wooden thud with a click on top of it. pitch 1 = as is. */
export function scheduleStop(at, pitch = 1) {
  const c = live(); if (!c) return;
  try {
    const t = c.currentTime + at;
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(180 * pitch, t);
    o.frequency.exponentialRampToValueAtTime(52 * pitch, t + 0.16);
    const g = env(c, t, 0.85, 0.004, 0.2);
    o.connect(g).connect(master);
    o.start(t); o.stop(t + 0.3);
    scheduleClick(at, 1.3, 0, pitch);
  } catch {}
}

// ---------------------------------------------------------------------------
// THE STRAIN. One held drone that climbs while the football is being stretched,
// which is the sound every machine in the world uses to tell you something is
// about to happen. Kept as module state because it has to be stoppable from a
// different beat than the one that started it.

let strainNodes = null;

export function strainStart(seconds) {
  const c = live(); if (!c) return;
  strainStop();
  try {
    const t = c.currentTime;
    const o = c.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(110, t);
    // Climbing the whole way, so that where it has got to IS how close the ball
    // is. The listener works that out in about two seconds and never loses it.
    o.frequency.exponentialRampToValueAtTime(660, t + seconds);

    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.exponentialRampToValueAtTime(5200, t + seconds);
    lp.Q.value = 6;

    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.5);
    g.gain.exponentialRampToValueAtTime(0.30, t + seconds);

    o.connect(lp).connect(g).connect(master);
    o.start(t);
    strainNodes = { o, g };
  } catch {}
}

export function strainStop() {
  if (!strainNodes || !ctx) return;
  try {
    const { o, g } = strainNodes;
    const t = ctx.currentTime;
    g.gain.cancelScheduledValues(t);
    g.gain.setValueAtTime(Math.max(g.gain.value, 0.0002), t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    o.stop(t + 0.2);
  } catch {}
  strainNodes = null;
}

/** It held. The drone gives up and the air goes out of it. */
export function hold() {
  const c = live(); if (!c) return;
  strainStop();
  try {
    const t = c.currentTime;
    const src = c.createBufferSource();
    src.buffer = noise(c);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1800, t);
    bp.frequency.exponentialRampToValueAtTime(320, t + 0.7);   // a descending hiss
    bp.Q.value = 2;
    const g = env(c, t, 0.32, 0.02, 0.75);
    src.connect(bp).connect(g).connect(master);
    src.start(t); src.stop(t + 0.9);
  } catch {}
}

/** It went. A burst, a coin shower, and a fanfare that does not apologise. */
export function pop() {
  const c = live(); if (!c) return;
  strainStop();
  try {
    const t = c.currentTime;

    // The burst: full-band noise, gone in a quarter of a second.
    const src = c.createBufferSource();
    src.buffer = noise(c);
    const hp = c.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 300;
    const g = env(c, t, 1.4, 0.002, 0.28);
    src.connect(hp).connect(g).connect(master);
    src.start(t); src.stop(t + 0.4);

    // A low thump under it, so it has some weight.
    const o = c.createOscillator();
    o.type = 'sine';
    o.frequency.setValueAtTime(220, t);
    o.frequency.exponentialRampToValueAtTime(38, t + 0.35);
    o.connect(env(c, t, 1.1, 0.004, 0.4)).connect(master);
    o.start(t); o.stop(t + 0.5);

    // THE COIN SHOWER. Forty bright little hits scattered over two seconds,
    // thickest at the front and thinning out - which is what a payout sounds
    // like, and what a tidy arpeggio never does.
    for (let i = 0; i < 40; i++) {
      const when = t + 0.22 + Math.pow(i / 40, 1.7) * 2.1 + Math.random() * 0.06;
      coin(c, when, 1400 + Math.random() * 2600, 0.20 + Math.random() * 0.18);
    }

    // And the fanfare over the top of it: a major triad walked up twice, the
    // second an octave higher, the way a machine keeps telling you long after
    // you have worked out that you won.
    const root = 523.25;
    const up = [0, 4, 7, 12, 16, 19, 24];               // semitones
    up.forEach((semi, i) => bell(c, t + 0.24 + i * 0.1, root * Math.pow(2, semi / 12), 0.55));
    [12, 16, 19, 24, 28].forEach((semi, i) =>
      bell(c, t + 1.25 + i * 0.085, root * Math.pow(2, semi / 12), 0.4));
  } catch {}
}

/**
 * The once-a-year fanfare, for the celebration that takes the whole screen.
 *
 * Longer and harmonically busier than pop(), because it is playing under six
 * seconds of confetti rather than punctuating a reveal - and because a thing
 * that happens annually can afford to be the loudest thing on the page.
 */
export function fanfare() {
  const c = live(); if (!c) return;
  try {
    const t = c.currentTime;
    const root = 523.25, out = winBus(c);

    // A rising run into a held chord, twice.
    const run = [0, 2, 4, 5, 7, 9, 11, 12];
    run.forEach((semi, i) => bell(c, t + i * 0.075, root * Math.pow(2, semi / 12), 0.45, out));
    [0, 4, 7, 12].forEach(semi => bell(c, t + 0.66, root * Math.pow(2, semi / 12), 0.6, out));

    run.forEach((semi, i) => bell(c, t + 1.5 + i * 0.07, root * 2 * Math.pow(2, semi / 12), 0.34, out));
    [0, 4, 7, 12, 16].forEach(semi => bell(c, t + 2.15, root * Math.pow(2, semi / 12), 0.55, out));

    // Coins for the whole six seconds, thinning out.
    for (let i = 0; i < 90; i++) {
      const when = t + 0.1 + Math.pow(i / 90, 1.5) * 5.2 + Math.random() * 0.08;
      coin(c, when, 1300 + Math.random() * 3000, 0.16 + Math.random() * 0.16, out);
    }

    // One last chord to land on.
    [0, 4, 7, 12, 19].forEach(semi => bell(c, t + 4.4, root * Math.pow(2, semi / 12), 0.5, out));
  } catch {}
}

// Everything a win plays goes through one tap, so it can be turned down as one: a
// phrase already scheduled seconds ahead must not ring over the next spin.
let wins = null;
function winBus(c) {
  if (!wins) { wins = c.createGain(); wins.gain.value = 1; wins.connect(master); }
  return wins;
}

/** Fade out whatever a win is still playing (collected, or the next spin started). */
export function winStop() {
  if (!wins || !ctx) return;
  const g = wins.gain, t = ctx.currentTime;
  wins = null;   // the next win gets a fresh one
  try { g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + 0.15); } catch {}
}

const NOTE = 392;   // G: every note a slot plays is a step from here, so they sit together

/** A win's phrase on bells: notes = [[semitones, at seconds, level], ...] (ladder() in js/casino/reelfx.js). */
export function winNotes(notes) {
  const c = live(); if (!c) return;
  try {
    const t = c.currentTime + 0.02, out = winBus(c);
    for (const [semi, at, level] of notes) bell(c, t + at, NOTE * Math.pow(2, semi / 12), level, out, 0.8);
  } catch {}
}

/** A scatter has landed: the n-th on the glass (from 0), each a step above the last. */
export function scatterNote(n, at = 0) {
  const c = live(); if (!c) return;
  const semi = [0, 2, 4, 7, 9][n % 5] + 12 * Math.floor(n / 5);
  bell(c, c.currentTime + 0.04 + at, NOTE * Math.pow(2, semi / 12), 0.4);
}

/**
 * One step of a slot's win meter rolling up (js/casino/reelfx.js). k in 0..1
 * is how far along the count is: the ping climbs with it, the way a credit
 * meter's tick rises as the total goes up.
 */
export function rollTick(k = 0) {
  const c = live(); if (!c) return;
  coin(c, c.currentTime, 1500 + Math.min(1, Math.max(0, k)) * 1700, 0.12);
}

/** One coin: a short bright ping with a noise transient on the front of it. */
function coin(c, t, freq, peak, out = master) {
  try {
    const o = c.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(freq, t);
    o.frequency.exponentialRampToValueAtTime(freq * 0.55, t + 0.09);
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 4;
    o.connect(bp).connect(env(c, t, peak, 0.002, 0.1)).connect(out);
    o.start(t); o.stop(t + 0.16);
  } catch {}
}

/** One bell: two detuned sines and a fast decay, which is most of a chime. */
function bell(c, t, freq, peak, out = master, decay = 0.55) {
  try {
    const g = env(c, t, peak, 0.004, decay);
    g.connect(out);
    for (const [mult, level] of [[1, 1], [2.01, 0.32], [3.02, 0.12]]) {
      const o = c.createOscillator();
      o.type = 'sine';
      o.frequency.value = freq * mult;
      const gg = c.createGain();
      gg.gain.value = level;
      o.connect(gg).connect(g);
      o.start(t); o.stop(t + decay + 0.05);
    }
  } catch {}
}

/** The lever. A mechanical clunk, for the sandbox's Roll and nothing else yet. */
export function lever() {
  const c = live(); if (!c) return;
  try {
    const t = c.currentTime;
    const o = c.createOscillator();
    o.type = 'square';
    o.frequency.setValueAtTime(300, t);
    o.frequency.exponentialRampToValueAtTime(80, t + 0.12);
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 1400;
    o.connect(lp).connect(env(c, t, 0.6, 0.003, 0.18)).connect(master);
    o.start(t); o.stop(t + 0.25);
  } catch {}
}
