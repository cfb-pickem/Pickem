// js/casino/vegas.js: PICKY'S CASINO LAS VEGAS, THE PLAYERS CLUBS, THE HEIST AND
// EVIL PICKY'S CASINO (Charlie, 2026-12-12).
//
// The server owns every rule (migration 20261212130000_casino_vegas.sql): the
// invite when a wallet crosses 100,000, the 50,000 gift (at most once every 24 hours), the
// Vegas room (+2% on wins, Evil -2%), the kick-out under 100,000, the Players
// Clubs' automatic 1,000 reloads, and the heist's roll (drawn in Postgres; the
// odds are a house secret and never reach the page). This module is the show:
//   * the gold invitation (Accept / Not now; Not now asks again next visit),
//   * the trip: jet on the tarmac, the butler, the flight over the Strip, the
//     car, the doorman, the resort lobby, Picky's handshake, a seat and a game,
//   * the Vegas and Evil room tints, and the bar on the main floor,
//   * security's throw-out (once per kick), the curb in the rain, the heist
//     (undercover, the vault, the shootout with Mr. Picky, then the getaway or
//     the jail cell), Evil Picky's welcome, and the club reload toasts.
// Every cinematic is a short pre-rendered clip (img/cine/v/<clip>.mp4, made by
// tools/casino/cinema on the PC: painted plates in 3D, depth of field, motion blur,
// bloom), so a phone only decodes video. Captions, bubbles, objectives and the
// player's name on signs and cards are live HTML on top. Cinematics can be skipped
// after the first viewing; prefers-reduced-motion gets still frames (the clip's
// poster). No em dashes in copy.

import { EASE } from './fx.js';
import { travel, land, warm } from './travel.js';

const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = n => Number(n || 0).toLocaleString('en-US');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get: k => { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } },
};

export const VEGAS_ROOMS = ['vegas', 'evil'];
export const INVITE_TEXT = (gift, pct) => `You have been invited on an all-inclusive trip to Picky's Casino in Las Vegas. `
  + `As a token of our gratitude for your loyalty, we would like to offer you ${fmt(gift)} Picky Bucks `
  + `and a ${pct}% boost on every casino game while you are our guest. Would you like to accept?`;
// They had the gift in the last 24 hours, or Picky's apology topped the
// wallet up instead: the same card without the money it won't pay.
export const INVITE_TEXT_PAID = pct => `You have been invited on an all-inclusive trip to Picky's Casino in Las Vegas. `
  + `As our guest you get a ${pct}% boost on every casino game. Would you like to accept?`;
export const KICK_TEXT = "Security has informed us that you are no longer welcome at Picky's Casino Las Vegas.";
export const EVIL_KICK_TEXT = "Evil Picky's demons have informed us that you are no longer welcome at Evil Picky's Casino.";
export const EVIL_GREETING = name => `Welcome to my casino, Mr. ${name}. I knew you'd be back. Everyone comes back.`;
export const EVIL_SIGN = 'The house always wins. Here it wins a little more.';
export const GREETING = name => `Welcome to my casino, Mr. ${name}. We're very thrilled to have you here.`;
export const clubToast = (club, amount = 1000) => (amount > 1000 ? `Your rich friends bailed you out: $${fmt(amount)} added.`   // lost a Margin Call (margin.js)
  : club === 'evil' ? "Evil Picky's Players Club: $1,000 'loaned' to you. He'll be collecting."
  : 'Players Club courtesy: $1,000 added. Welcome back.');
// the same reload as one thin banner line, the full line behind a tap
export const clubNotice = (club, amount) => ({ amount: Number(amount) || 1000, key: 'club-reload',
  text: Number(amount) > 1000 ? 'Your rich friends' : club === 'evil' ? "Evil Picky's Club" : 'Players Club', detail: clubToast(club, Number(amount) || 1000) });
export const bailText = (club, amount = 1000) => (Number(amount) > 1000 ? 'Your rich friends posted your bail' : club === 'evil'
  ? "Evil Picky's Players Club posted your bail: $1,000 'loaned' to you. He'll be collecting."
  : 'Players Club posted your bail: $1,000 added');

// An original skyline: plain towers with neon trim (no real casino's shapes or names). The $10M Club decor uses it.
export function skyline(y = 330, evil = false) {
  const towers = [[0, 90, 40], [36, 150, 34], [66, 110, 30], [92, 190, 38], [128, 130, 30], [156, 220, 44], [198, 140, 32], [226, 175, 36], [260, 120, 30], [288, 200, 40], [326, 100, 34]];
  const neonC = evil ? ['#ef4444', '#f97316', '#b91c1c'] : ['#f472b6', '#22d3ee', '#F0C75E', '#a78bfa'];
  return `<g class="cv-skyline">${towers.map(([x, h, w], i) => `
    <rect x="${x}" y="${y - h}" width="${w}" height="${h}" fill="${evil ? '#140303' : '#0b0d1f'}"/>
    <rect x="${x}" y="${y - h}" width="${w}" height="3" fill="${neonC[i % neonC.length]}"/>
    ${Array.from({ length: Math.floor(h / 22) }, (_, r) => `<rect x="${x + 6}" y="${y - h + 12 + r * 22}" width="${w - 12}" height="4" fill="${neonC[(i + r) % neonC.length]}" opacity=".35"/>`).join('')}`).join('')}</g>`;
}

const bubble = (text, cls = '') => `<div class="cv-bubble ${cls}" data-testid="casino-cine-bubble">${esc(text)}</div>`;

// ---------- the scenes ----------
// Every scene: id, ms (the clip's length; hold scenes loop until the player picks),
// clip (file name, default id), cam (the poster's camera move when video can't
// play), cap / bubble / mission, names (live text over the clip's name anchors).
const NAME = c => `MR. ${String(c.name || '').toUpperCase()}`;

const VEGAS_SCENES = [
  { id: 'tarmac', ms: 4400, cam: 'push', cap: c => `Your jet is fueled and waiting, Mr. ${c.name}.` },
  { id: 'cabin', ms: 5200, cam: 'push', bubble: c => `Your seafood and caviar, Mr. ${c.name}.` },
  { id: 'flyover', ms: 4400, cam: 'pan', cap: () => "Las Vegas, tonight. Picky's Casino has your name on the marquee." },
  { id: 'strip', ms: 5200, cam: 'pan', cap: () => 'Down the Strip.', names: { name: { text: NAME, size: 10, cls: 'is-marquee' } } },
  { id: 'door', ms: 4600, cam: 'push', cap: c => `Welcome to Picky's Casino Las Vegas, Mr. ${c.name}.` },
  { id: 'lobby', ms: 4600, cam: 'pan', cap: () => 'Marble, gold, and a fountain that never stops showing off.' },
  { id: 'greet', ms: 5600, cam: 'push', bubble: c => GREETING(c.name) },
  { id: 'table', hold: true, ms: 4000, cam: 'push', cap: () => 'Your table is ready. What are we playing?', names: { name: { text: NAME, size: 9 } } },
];

const HEIST_SCENES = [
  { id: 'undercover', ms: 5000, cam: 'pan', mission: "Blend in. Don't get spotted." },
  { id: 'vault', ms: 5200, cam: 'push', mission: 'Crack the vault.' },
  { id: 'shootout', ms: 5800, cam: 'push', mission: 'Mr. Picky knows.' },
];
const GETAWAY = { id: 'helicopter', ms: 5600, cam: 'pull', mission: 'Getaway. +150,000 Picky Bucks.' };
const BUSTED = { id: 'busted', ms: 3800, cam: 'push', mission: 'Busted.', names: { quip: { text: c => `Nice mustache, ${c.name}.`, size: 11, cls: 'is-quip' } } };
const JAIL = { id: 'jail', hold: true, ms: 4000, cam: 'push', mission: 'All your Picky Bucks have been seized.', names: { name: { text: c => String(c.name || '').toUpperCase(), size: 8, cls: 'is-inmate' }, bunk: { text: () => "Top bunk's mine.", size: 10, cls: 'is-quip' } } };

const EVIL_SCENES = [
  { id: 'evil-lobby', ms: 4400, cam: 'pan', cap: () => "Evil Picky's Casino. You broke in. He's been expecting you." },
  { id: 'evil-greet', ms: 5800, cam: 'push', bubble: c => EVIL_GREETING(c.name) },
  { id: 'evil-table', hold: true, ms: 4000, cam: 'push', cap: () => `${EVIL_SIGN} What are we losing at?`, names: { name: { text: NAME, size: 9, cls: 'is-evil' } } },
];

// evil_only: he didn't break in, he was sent
const EVIL_ESCORTED = EVIL_SCENES.map((s, i) => (i ? s : { ...s, cap: () => "Evil Picky's Casino. The only door in town still open to you." }));

// Locked in Evil Picky's (casino_evil_locks): security walks him over, and the warning is the last stop. c.lock = the server's two lines.
const LOCK_SCENES = [
  { id: 'escort', ms: 3800, cam: 'pan', cap: () => 'Casino security. Step away from the table.' },
  { id: 'escort-evil', ms: 3800, cam: 'pan', cap: () => 'Evil Picky asked for you by name.' },
  { id: 'evil-greet', ms: 5800, cam: 'push', bubble: c => c.lock.why },
  { id: 'evil-lobby', hold: true, ms: 4400, cam: 'pan' },
];

const KICK_SCENES = evil => [
  { id: 'escort', clip: evil ? 'escort-evil' : 'escort', ms: 3800, cam: 'pan', cap: () => (evil ? 'Two of his demons would like a word.' : 'Two gentlemen from security would like a word.') },
  { id: 'toss', clip: evil ? 'toss-evil' : 'toss', ms: 3800, cam: 'push', cap: () => (evil ? EVIL_KICK_TEXT : KICK_TEXT) },
];

const CURB = evil => ({ id: 'curb', clip: evil ? 'curb-evil' : 'curb', hold: true, ms: 4000, cam: 'push', cap: () => (evil ? 'Thrown out of the Evil casino too. Impressive.' : 'Down on your luck on the Strip.') });

// ---------- the cinematic player ----------

let active = null;
const CLIPS = new URL('../../img/cine/v/', import.meta.url).href;
const clipUrl = (sc, ext) => `${CLIPS}${sc.clip || sc.id}.${ext}${window.__czBuild ? `?v=${window.__czBuild}` : ''}`;
const tracks = new Map();
const trackOf = sc => {
  const k = sc.clip || sc.id;
  if (!tracks.has(k)) tracks.set(k, fetch(clipUrl(sc, 'json')).then(r => (r.ok ? r.json() : null)).catch(() => null));
  return tracks.get(k);
};

// A pre-rendered room behind a takeover (the coronation, the Diamond reveals): the clip
// plays muted under the live text; with reduced motion, or if it can't play, its still.
export function backdropClip(host, id, { loop = false } = {}) {
  injectOnce();
  const url = ext => clipUrl({ id }, ext);
  const el = document.createElement(reduced() ? 'img' : 'video');
  el.className = 'cv-backdrop';
  el.setAttribute('aria-hidden', 'true');
  if (reduced()) { el.alt = ''; el.src = url('jpg'); } else {
    Object.assign(el, { muted: true, playsInline: true, loop, preload: 'auto', poster: url('jpg') });
    el.setAttribute('playsinline', '');
    el.src = url('mp4');
    el.play?.()?.catch?.(() => {});
  }
  host.prepend(el);
  return el;
}

// The poster's camera, only when the clip can't play (Low Power Mode, a blocked
// autoplay): a slow move on the still so the scene never just sits there.
const CAMS = {
  push: { from: [1, 0, 0], to: [1.1, 0, -1.5] },
  pull: { from: [1.14, 0, 2], to: [1, 0, 0] },
  pan: { from: [1.08, 3.5, 0], to: [1.08, -3.5, 0] },
};
const camKf = ([s, x, y]) => `translate3d(${x}%,${y}%,0) scale(${s})`;
function camera(layer, cam, ms) {
  const c = CAMS[cam] || CAMS.push;
  return layer.animate([{ transform: camKf(c.from) }, { transform: camKf(c.to) }], { duration: ms, easing: 'cubic-bezier(.33,.1,.3,1)', fill: 'both' });
}

// Captions arrive a word at a time. textContent stays the exact sentence.
const words = text => esc(text).split(/(\s+)/).map((w, i) => (/^\s+$/.test(w) || !w ? w
  : `<span class="cv-w" style="--i:${i >> 1}">${w}</span>`)).join('');

// The player's name rides the clip: each anchor's track (one entry per video frame:
// x, y in video px, px per stage unit, roll, alpha) placed through the same fit the
// video uses (cover on phones, contain on wide screens).
function trackNames(el, sc, ctx, vid, isLive) {
  const layer = el.querySelector('.cv-names');
  if (!layer || !sc.names) return;
  trackOf(sc).then(data => {
    if (!data || !isLive()) return;
    const tags = Object.entries(sc.names).map(([k, n]) => {
      const t = document.createElement('div');
      t.className = `cv-name ${n.cls || ''}`;
      t.textContent = n.text(ctx);
      t.dataset.testid = 'casino-cine-name';
      layer.appendChild(t);
      return { t, k, n, f0: 0 };
    });
    let box = null;
    const measure = () => {
      const r = el.getBoundingClientRect(), fit = vid ? getComputedStyle(vid).objectFit : 'cover';
      const s = (fit === 'contain' ? Math.min : Math.max)(r.width / data.w, r.height / data.h);
      box = { s, ox: (r.width - data.w * s) / 2, oy: (r.height - data.h * s) / 2 };
    };
    const place = time => {
      if (!box) measure();
      for (const g of tags) {
        const tr = data.a[g.k]; if (!tr) continue;
        const f = tr[Math.min(tr.length - 1, Math.max(0, Math.floor(time * data.fps)))];
        const px = g.n.size * f[2] * box.s;
        if (!g.f0) { g.f0 = px; g.t.style.fontSize = `${px.toFixed(2)}px`; }
        g.t.style.opacity = f[4];
        g.t.style.transform = `translate3d(${(box.ox + f[0] * box.s).toFixed(1)}px,${(box.oy + f[1] * box.s).toFixed(1)}px,0) translate(-50%,-50%) rotate(${f[3]}rad) scale(${(px / g.f0).toFixed(4)})`;
      }
    };
    addEventListener('resize', measure);
    const playing = () => vid && !el.classList.contains('is-poster');
    if (!playing()) { place(data.poster || 0); return; }
    const tick = vid.requestVideoFrameCallback
      ? () => vid.requestVideoFrameCallback((now, m) => { if (!isLive()) return removeEventListener('resize', measure); place(m.mediaTime); tick(); })
      : () => requestAnimationFrame(() => { if (!isLive()) return removeEventListener('resize', measure); place(vid.currentTime); tick(); });
    place(vid.currentTime || 0);
    tick();
  });
}

// skippable: Skip shows on the first viewing too. A scene's html(ctx) sits over its clip;
// art: true = no clip, the html is the picture.
export function cinematic({ key, scenes, ctx = {}, theme = '', skippable = false, onHold, onDone }) {
  if (active) active.finish(true);
  injectOnce();
  const seen = store.get(key) === '1';
  const still = reduced();
  const ov = document.createElement('div');
  ov.className = `cv-cine ${theme ? 'is-' + theme : ''} ${still ? 'is-still' : ''}`;
  ov.dataset.testid = 'casino-cine';
  ov.dataset.cine = key;
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.innerHTML = `<div class="cv-stage"></div>
    <div class="cv-lb cv-lb-t"></div><div class="cv-lb cv-lb-b"></div><div class="cv-ui"></div>
    <button type="button" class="cv-skip" data-testid="casino-cine-skip" ${seen || still || skippable ? '' : 'hidden'}>Skip</button>`;
  document.body.appendChild(ov);
  if (!still) requestAnimationFrame(() => ov.classList.add('is-on'));
  const stage = ov.querySelector('.cv-stage');
  const ui = ov.querySelector('.cv-ui');
  let i = -1;
  let timer = null;
  let done = false;
  let cur = null;
  const prepared = new Map();
  const speed = () => Number(window.__czCineSpeed || 1);
  const me = {
    el: ov, stage, ui,
    next() { clearTimeout(timer); show(i + 1); },
    finish(silent = false, result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      store.set(key, '1');
      ov.querySelectorAll('video').forEach(v => { v.pause(); v.removeAttribute('src'); v.load(); });
      ov.remove();
      if (active === me) { active = null; window.__czCineNext = undefined; }
      if (!silent) onDone?.(result);
    },
  };
  // A scene's DOM (detached): the poster under the video, the name layer, the bubble.
  // The next one is built while this one plays, so its clip is already loading.
  function prepare(n) {
    if (prepared.has(n)) return prepared.get(n);
    const sc = scenes[n];
    const el = document.createElement('div');
    el.className = `cv-scene cv-s-${sc.id}`;
    el.dataset.scene = sc.id;
    el.innerHTML = `<div class="cv-rig">${sc.art ? '' : `<img class="cv-poster" alt="" decoding="async" src="${clipUrl(sc, 'jpg')}">`}
      ${still || sc.art ? '' : `<video class="cv-vid" muted playsinline webkit-playsinline disablepictureinpicture disableremoteplayback preload="auto"${sc.hold ? ' loop' : ''}></video>`}
      <div class="cv-names"></div></div>
      ${sc.bubble ? bubble(sc.bubble(ctx), sc.id.startsWith('evil') ? 'is-evil' : '') : ''}${sc.html ? sc.html(ctx) : ''}`;
    const vid = el.querySelector('video');
    if (vid) { vid.muted = true; vid.src = clipUrl(sc, 'mp4'); }
    if (sc.names) trackOf(sc);
    prepared.set(n, el);
    return el;
  }
  const idle = fn => (window.requestIdleCallback ? requestIdleCallback(fn, { timeout: 600 }) : setTimeout(fn, 250));
  function leave(old) {
    if (!old) return;
    old.querySelector('.cv-bubble')?.remove();
    old.classList.add('is-leaving');
    const bye = () => { old.querySelector('video')?.pause(); old.remove(); };
    if (still || !old.animate) { bye(); return; }
    old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: EASE.inOut, fill: 'forwards' }).finished.catch(() => {}).then(bye);
  }
  function show(n) {
    if (n >= scenes.length) { me.finish(); return; }
    i = n;
    const sc = scenes[n];
    const el = prepare(n);
    prepared.delete(n);
    el.classList.add('is-entering');
    stage.appendChild(el);
    const vid = el.querySelector('video');
    let cut = false;
    // Cut when the clip's first frame is up (no black flash), or on the poster if the
    // network is slow or the phone won't autoplay; the video joins when it can.
    const go = () => { if (cut || done || i !== n) return; cut = true; enter(n, el, vid); };
    if (!vid) { go(); return; }
    vid.playbackRate = Math.min(16, speed());
    vid.addEventListener('playing', () => { el.classList.remove('is-poster'); go(); }, { once: true });
    const p = vid.play();
    if (p && p.catch) p.catch(() => { el.classList.add('is-poster'); go(); });
    setTimeout(() => { if (!cut) { if (vid.paused) el.classList.add('is-poster'); go(); } }, 900);
  }
  function enter(n, el, vid) {
    const sc = scenes[n];
    ov.dataset.scene = sc.id;
    ov.classList.toggle('is-hold', !!sc.hold);
    el.classList.remove('is-entering');
    const prev = cur;
    cur = el;
    leave(prev);
    if (!still && cur.animate && prev) cur.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: EASE.inOut });
    if (!still && el.classList.contains('is-poster')) camera(el.querySelector('.cv-poster'), sc.cam, sc.ms);
    trackNames(el, sc, ctx, vid, () => !done && cur === el);
    ui.innerHTML = sc.mission
      ? `<div class="cv-mission" data-testid="casino-cine-mission"><small>Objective</small><b>${words(sc.mission)}</b></div>`
      : sc.cap ? `<p class="cv-cap" data-testid="casino-cine-caption">${words(sc.cap(ctx))}</p>` : '';
    if (scenes[n + 1]) idle(() => { if (!done && i === n) prepare(n + 1); });
    if (sc.hold) { onHold?.(sc.id, me); return; }
    if (window.__czCineHold === sc.id) return;   // tests: freeze a frame for a screenshot
    const next = () => { clearTimeout(timer); if (!done && i === n) show(n + 1); };
    const playing = vid && !el.classList.contains('is-poster');
    if (playing) {
      vid.addEventListener('ended', next, { once: true });
      // a stalled stream never strands anyone: the scene's length plus a grace
      timer = setTimeout(next, sc.ms / speed() + 2500);
      // the clip may start late (poster first): when it does, it plays out from there
    } else {
      vid?.addEventListener('playing', () => { el.classList.remove('is-poster'); }, { once: true });
      timer = setTimeout(next, (still ? Math.max(sc.ms, 2600) : sc.ms) / speed());
    }
  }
  ov.querySelector('.cv-skip').addEventListener('click', () => {
    const h = scenes.map(s => !!s.hold).lastIndexOf(true);   // the last stop
    if (h >= 0 && h > i) { clearTimeout(timer); show(h); } else if (h < 0) me.finish();
  });
  // A tap retries a clip the phone refused to autoplay (it counts as a gesture).
  stage.addEventListener('click', () => {
    const v = cur?.querySelector('video');
    if (v && v.paused && !still) v.play().then(() => cur?.classList.remove('is-poster')).catch(() => {});
    if (still && !scenes[i]?.hold) me.next();
  });
  active = me;
  window.__czCineNext = () => me.next();
  show(0);
  return me;
}

// ---------- the room look and the bar ----------

const GAMES = [['blackjack', 'Blackjack'], ['slots', 'Slots'], ['poker/vp', 'Video poker'], ['poker/holdem', "Hold'em"], ['racing', 'Racing']];

function gamePicker(me, onPick) {
  me.ui.innerHTML += `<div class="cv-picker" data-testid="casino-cine-picker">${GAMES.map(([k, n]) =>
    `<button type="button" class="cv-gold-btn" data-game="${k}">${n}</button>`).join('')}</div>`;
  me.ui.querySelectorAll('[data-game]').forEach(b => b.addEventListener('click', () => onPick(b.dataset.game)));
}

function enterRoom(game, room) {
  location.hash = game || 'blackjack';
  land('main', room);
}

const bar = () => document.getElementById('cz-room');

const plate = f => `url('${new URL(`../../img/cine/${f}.webp`, import.meta.url).href}')`;

function vipDoor(v, casino) {
  // On the main floor: the way back in for a current guest.
  const evil = v.status === 'evil';
  return `<div class="cv-door is-door ${evil ? 'is-evil' : ''}" data-testid="casino-vip-door">
    <i class="cz-plate" style="background-image:${plate(evil ? 'evil-lobby' : 'strip')}" aria-hidden="true"></i><div><h2 class="cv-sign">${evil ? "Evil Picky's Casino" : "Picky's Casino Las Vegas"}</h2>
      <p class="cv-line">${evil ? `${esc(EVIL_SIGN)} Wins pay ${v.evil_pct}%.` : `Your suite is ready. Wins pay +${v.vegas_pct}% inside.`}</p></div>
    <button type="button" class="cv-gold-btn" data-testid="casino-vip-enter">Go in</button></div>`;
}

// Locked in Evil Picky's for a while (casino_evil_locks): the server holds the door, this says until when.
const until = l => new Date(l.until).toLocaleString('en-US', { timeZone: 'America/Chicago', weekday: 'long', hour: 'numeric', minute: '2-digit' });
function timeLeft(l) {
  const m = Math.max(1, Math.ceil((lockEnds - Date.now()) / 60000)), h = Math.floor(m / 60), n = (x, w) => `${x} ${w}${x === 1 ? '' : 's'}`;
  return `${[h && n(h, 'hour'), m % 60 && n(m % 60, 'minute')].filter(Boolean).join(' ')} left. The door opens ${until(l)} (Central).`;
}
let lockEnds = 0, lockTimer = 0, lockShown = null;
function lockTick(l, casino) {
  document.body.classList.toggle('cz-evil-lock', !!l);
  clearInterval(lockTimer);
  if (!l) return;
  lockEnds = Date.now() + Number(l.left_s) * 1000;   // the server's clock, not the phone's
  const tick = () => {
    if (Date.now() > lockEnds + 1000) { clearInterval(lockTimer); document.querySelector('.cv-modal.is-lock')?.remove(); casino.sync(); return; }
    document.querySelectorAll('[data-lock-left]').forEach(x => { x.textContent = timeLeft(l); });
  };
  tick();
  lockTimer = setInterval(tick, 5000);
}
// The pop-up with the warning: at the end of the scene, or by itself if he left in the middle of it. It stays until he closes it.
function lockCard(l, into, onClose) {
  const m = document.createElement('div');
  m.className = 'cv-modal is-lock';
  m.dataset.testid = 'casino-evil-lock';
  m.innerHTML = `<div class="cv-card" role="dialog" aria-modal="true" aria-labelledby="cv-lock-h">
    <p class="cv-card-kicker">A warning from Evil Picky</p>
    <h2 id="cv-lock-h" class="cv-card-h">You're not going anywhere</h2>
    ${l.why ? `<p class="cv-card-body">${esc(l.why)}</p>` : ''}
    <p class="cv-card-body" data-testid="casino-evil-lock-say"><b>${esc(l.say)}</b></p>
    ${l.ads_every ? `<p class="cv-card-body" data-testid="casino-evil-lock-ads">Also part of your punishment: an ad every ${l.ads_every} minutes.</p>` : ''}
    <p class="cv-lock-left" data-lock-left data-testid="casino-evil-lock-left">${esc(timeLeft(l))}</p>
    <div class="cv-card-actions"><button type="button" class="cv-gold-btn" data-testid="casino-evil-lock-ok">Understood</button></div></div>`;
  into.appendChild(m);
  const b = m.querySelector('button');
  b.addEventListener('click', () => { b.disabled = true; onClose(m); });
}
const lockSeen = casino => casino.rpc('casino_vip_seen', { p_kick: 0 }).catch(() => { /* the card comes back next visit */ });
// Caught (shell.js, on the server's say-so): the clock is already running, so a closed page dodges nothing.
export async function lockScene(d, casino) {
  const v = d.vip, l = v.lock;
  lockShown = l.id;
  lockEnds = Date.now() + Number(l.left_s) * 1000;
  document.querySelectorAll('.cv-modal').forEach(x => x.remove());
  await new Promise(done => cinematic({
    key: 'cz-cine-evil-lock', scenes: LOCK_SCENES, ctx: { ...ctxOf(v), lock: l }, theme: 'evil', onDone: done,
    onHold: (id, me) => { me.el.querySelector('.cv-skip').hidden = true; lockCard(l, me.el, async () => { await lockSeen(casino); me.finish(); }); },
  }));
  land('main', 'evil');
  if (l.offer) kidnap(l, casino);
}
function showLock(l, casino) {
  lockShown = l.id;
  lockCard(l, document.body, async m => { m.remove(); await lockSeen(casino); if (l.offer) kidnap(l, casino); });
}
// The way out (kidnap.js): offered once the warning is closed, by itself once, then from the bar for as long as he's in. ?kidnap: Picky's text.
let offered = false;
const offerDue = l => l?.offer && l.seen && !offered && (new URLSearchParams(location.search).has('kidnap') || !store.get(`cz-kidnap-${l.id}`));
function kidnap(l, casino) {
  offered = true;
  return import('./kidnap.js').then(m => m.offer(casino, () => store.set(`cz-kidnap-${l.id}`, '1'))).catch(() => { offered = false; });
}

function insideBar(v, room) {
  const evil = room === 'evil';
  if (evil && v.lock) return `<div class="cv-inside is-inside is-evil" style="--plate:${plate('evil-lobby')}" data-testid="casino-vip-inside" data-room="evil">
    <div><h2 class="cv-sign">Evil Picky's Casino</h2>
      <small>Locked in. <span data-lock-left data-testid="casino-evil-lock-bar">${esc(timeLeft(v.lock))}</span> Wins pay ${v.evil_pct}%.</small></div>
    ${v.lock.offer ? '<button type="button" class="chh-out" data-testid="casino-kidnap-open">Get out early</button>' : ''}</div>`;
  return `<div class="cv-inside is-inside ${evil ? 'is-evil' : ''}" style="--plate:${plate(evil ? 'evil-lobby' : 'strip')}" data-testid="casino-vip-inside" data-room="${room}">
    <div><h2 class="cv-sign">${evil ? "Evil Picky's Casino" : "Picky's Casino Las Vegas"}</h2>
      <small>${evil ? `${esc(EVIL_SIGN)} Wins pay ${v.evil_pct}%.` : `Wins pay +${v.vegas_pct}%. No max bet.`}</small></div>
    <button type="button" class="chh-out" data-testid="casino-vip-leave">Main floor</button></div>`;
}

let decorated = '';
function decorate(room) {
  if (decorated === room) return;
  decorated = room;
  document.body.classList.toggle('cz-vegas', room === 'vegas');
  document.body.classList.toggle('cz-evil', room === 'evil');
}

async function go(room, btn, casino) {
  btn.disabled = true;
  try {
    await travel(casino.room(), room, () => casino.rpc('casino_room', { p_room: room }));
  } catch (e) {
    btn.disabled = false;
    const m = String(e?.message || e || '');
    casino.toast(/finish your hand/i.test(m) ? 'Finish your hand and cash out of your table first.'
      : /invitation only/i.test(m) ? "Picky's Casino Las Vegas is invitation only. Get back over 100,000."
      : /break in/i.test(m) ? "Evil Picky's Casino doesn't take guests." : "The doorman didn't hear you. Try again.");
  }
}

// ---------- the flows ----------

const ctxOf = v => ({ name: v.last_name || v.name || 'Loser' });
let inviteShown = '';     // the invite already shown on this page (an escape spin, escape.js, turns a black one gold)
const inviteKey = v => `${v.invite_no}${v.evil_only ? 'e' : ''}`;
let kickBusy = false;
let curbShownFor = 0;
let curbOwed = false;       // left the curb to settle an open bet: it comes back when nothing's riding
let riding = 0;             // chips on open hands and bets, as of the last status
let lastAuto = null;

function showInvite(v, casino) {
  inviteShown = inviteKey(v);
  injectOnce();
  const m = document.createElement('div');
  m.className = 'cv-modal';
  m.dataset.testid = 'casino-vip-invite';
  // caught with a bot (arrest.js): Las Vegas is closed to him, Evil Picky's is all he gets
  m.innerHTML = v.evil_only ? `<div class="cv-card" role="dialog" aria-modal="true" aria-labelledby="cv-inv-h">
    <p class="cv-card-kicker">You're back over ${fmt(v.at)}</p>
    <h2 id="cv-inv-h" class="cv-card-h">Evil Picky's Casino</h2>
    <p class="cv-card-body" data-testid="casino-vip-invite-text">Las Vegas remembers the robot. Your name is off that list for good. Evil Picky kept your chair warm. It still has the rope on it.</p>
    <ul class="cv-perks"><li>No jet, no gift, no caviar</li><li>${v.evil_pct}% on every win. ${esc(EVIL_SIGN)}</li>
      <li>Lifetime ${esc(v.evil_club_name)} membership, whether you like it or not</li></ul>
    <div class="cv-card-actions"><button type="button" class="cv-gold-btn" data-act="yes" data-testid="casino-vip-accept">Go downstairs</button>
      <button type="button" class="cv-plain-btn" data-act="no" data-testid="casino-vip-later">Not now</button></div>
    <p class="cv-card-err" aria-live="polite"></p></div>` : `<div class="cv-card" role="dialog" aria-modal="true" aria-labelledby="cv-inv-h">
    <p class="cv-card-kicker">By private invitation</p>
    <h2 id="cv-inv-h" class="cv-card-h">Picky's Casino Las Vegas</h2>
    <p class="cv-card-body" data-testid="casino-vip-invite-text">${esc(v.paid ? INVITE_TEXT_PAID(v.vegas_pct) : INVITE_TEXT(v.gift, v.vegas_pct))}</p>
    <ul class="cv-perks">${v.paid ? '' : `<li>${fmt(v.gift)} Picky Bucks on arrival</li>`}<li>+${v.vegas_pct}% on every win while you stay at or above ${fmt(v.at)}</li>
      <li>Lifetime ${esc(v.club_name)} membership: never type the reload again</li></ul>
    <div class="cv-card-actions"><button type="button" class="cv-gold-btn" data-act="yes" data-testid="casino-vip-accept">Accept</button>
      <button type="button" class="cv-plain-btn" data-act="no" data-testid="casino-vip-later">Not now</button></div>
    <p class="cv-card-err" aria-live="polite"></p></div>`;
  document.body.appendChild(m);
  casino.say(v.evil_only ? 'A black envelope. The goons slid it under the door. I would not open it.' : "A gold envelope? For you? Somebody in Vegas has terrible judgment. I'd say yes before they check your record.");
  m.querySelector('[data-act="no"]').addEventListener('click', () => {
    m.remove();
    casino.say(v.evil_only ? 'Not now? The goons can wait. It is most of the job.' : "Not now? Bold. The jet will wait. The caviar won't.");
  });
  const yes = m.querySelector('[data-act="yes"]');
  yes.addEventListener('click', async () => {
    yes.disabled = true;
    try {
      const r = await casino.rpc('casino_vip_accept');
      casino.setBalance(r.balance);
      m.remove();
      const vv = r.diamond?.vip || v;
      cinematic({
        key: r.evil ? 'cz-cine-evil' : 'cz-cine-vegas', scenes: r.evil ? EVIL_ESCORTED : VEGAS_SCENES, ctx: ctxOf(vv), theme: r.evil ? 'evil' : '',
        onHold: (id, me) => gamePicker(me, g => { me.finish(true); enterRoom(g, r.evil ? 'evil' : 'vegas'); }),
        onDone: () => enterRoom('blackjack', r.evil ? 'evil' : 'vegas'),
      });
    } catch (e) {
      yes.disabled = false;
      m.querySelector('.cv-card-err').textContent = /no invitation/i.test(String(e?.message))
        ? 'This invitation has expired. Win it back over 100,000.' : 'The concierge dropped the call. Try again.';
    }
  });
}

function showKick(v, casino, evil) {
  kickBusy = true;
  const kickNo = v.kick.no;
  const fin = async () => {
    try { await casino.rpc('casino_vip_seen', { p_kick: kickNo }); } catch (e) { /* plays again next visit */ }
    kickBusy = false;
    showCurb(v, casino, evil);
  };
  cinematic({ key: 'cz-cine-kick', scenes: KICK_SCENES(evil), ctx: ctxOf(v), theme: evil ? 'evil' : '', onDone: fin });
}

function showCurb(v, casino, evil) {
  curbShownFor = v.kick.no;
  cinematic({
    key: 'cz-cine-curb', scenes: [CURB(evil)], ctx: ctxOf(v), theme: evil ? 'evil' : '',
    onHold: (id, me) => {
      me.el.querySelector('.cv-skip').hidden = true;
      me.ui.innerHTML += `<div class="cv-choices" data-testid="casino-curb">
        ${v.kick.can_rob ? `<button type="button" class="cv-red-btn" data-act="rob" data-testid="casino-curb-rob">Try to rob the casino</button>
          <small>Pull it off and walk away with ${fmt(v.rob_loot)}. The odds are a house secret. Get caught and they seize every Picky Buck you have.</small>` : ''}
        <p class="cv-card-err" aria-live="polite" data-testid="casino-curb-why"></p>
        <button type="button" class="cv-plain-btn" data-act="back" data-testid="casino-curb-back">Go back to the regular casino</button></div>`;
      const why = me.ui.querySelector('[data-testid="casino-curb-why"]');
      const settleFirst = () => { why.textContent = 'Not while you have chips riding. Finish your hands and cash out your sports bets, or let them settle. Go back to do that and this offer waits for you.'; };
      curbOwed = false;
      if (v.kick.can_rob && riding > 0) settleFirst();
      me.ui.querySelector('[data-act="back"]').addEventListener('click', async () => {
        if (v.kick.can_rob && riding > 0) {   // casino_vip_back would close the curb for good
          curbOwed = true;
          me.finish(true);
          casino.say('Settle up, then come see me. The getaway car is double-parked.');
          return;
        }
        try { await casino.rpc('casino_vip_back'); } catch (e) { /* the curb shows again next visit */ }
        me.finish(true);
        casino.say('Back to the regular floor. The carpet is thinner here, but so are you.');
      });
      me.ui.querySelector('[data-act="rob"]')?.addEventListener('click', async ev => {
        ev.target.disabled = true;
        let r;
        const held = casino.hold();   // the header waits for the getaway or the jail cell
        try { r = await casino.rpc('casino_rob'); held.land(r.balance); } catch (e) {
          held.release();
          ev.target.disabled = false;
          // on the curb itself: this scene covers the notice line
          const m = String(e?.message || '');
          if (/finish your hands/i.test(m)) { riding = riding || 1; settleFirst(); }
          else why.textContent = /one heist/i.test(m) ? 'One try per throw-out. Security remembers your face.' : 'The getaway driver flaked. Try again.';
          return;
        }
        me.finish(true);
        heist(r, v, casino, held);
      });
    },
  });
}

function heist(r, v, casino, held) {
  const ctx = ctxOf(v);
  const scenes = [...HEIST_SCENES, ...(r.success ? [GETAWAY, ...EVIL_SCENES] : [BUSTED, JAIL])];
  const vip = r.diamond?.vip || {};
  const auto = !r.success && vip.last_auto && Number(r.balance) > 0 ? vip.last_auto : null;
  if (auto) { lastAuto = auto.id; store.set('cz-club-auto', String(auto.id)); }
  cinematic({
    key: 'cz-cine-heist', scenes, ctx, theme: r.success ? 'evil' : '',
    onHold: (id, me) => {
      if (id === 'evil-table') {
        held.release();
        gamePicker(me, g => { me.finish(true); enterRoom(g, 'evil'); });
        return;
      }
      // the jail cell
      held.release();
      me.ui.innerHTML += `<div class="cv-choices" data-testid="casino-jail">
        <p class="cv-seized">Seized: ${fmt(r.seized)} Picky Bucks.</p>
        <button type="button" class="${auto ? 'cv-gold-btn' : 'cv-plain-btn'}" data-testid="casino-jail-bail">${auto ? esc(bailText(auto.club, auto.amount)) : 'Post bail'}</button></div>`;
      me.ui.querySelector('button').addEventListener('click', () => {
        me.finish(true);
        if (auto) casino.say('Your club bailed you out. Picky is appalled at the membership standards.');
        else casino.roundOver();   // 0 and nothing riding: the normal reload, statement and all
      });
    },
    onDone: () => { held.release(); if (r.success) enterRoom('blackjack', 'evil'); else casino.roundOver(); },
  });
}

// ---------- after the hand ----------
// The server flips the status the moment the money moves (casino_vip_sync), but
// the player sees the round first: every card flipped, the result up, the chips
// swept. Then, for a throw-out, security walks over: the table stays on screen,
// locked (no more bets), at least HOLD_MIN, until Continue (or HOLD_MAX passes).
// An invite just waits for the table to come to rest plus a beat.
const HOLD_MIN = 5000, HOLD_MAX = 15000, INVITE_BEAT = 2500;
let holding = false;
let heldView = null;      // the newest diamond view that came in during the hold
export const vipHolding = () => holding;
const sleep = ms => new Promise(r => setTimeout(r, ms));

// Every finite animation on the casino floor (card flips and deals, chip sweeps,
// result banners) has finished, or capMs passed. Re-checks after each wave
// because a re-render can start new ones.
async function tableAtRest(capMs = 8000) {
  const end = Date.now() + capMs;
  while (Date.now() < end) {
    const busy = (document.getAnimations?.() || []).filter(a => {
      const t = a.effect?.target;
      return a.playState !== 'finished' && a.playState !== 'idle' && t?.closest?.('.cz-wrap')
        && Number.isFinite(a.effect.getComputedTiming().endTime);
    });
    if (!busy.length) return;
    await Promise.race([Promise.allSettled(busy.map(a => a.finished)), sleep(end - Date.now())]);
    await sleep(50);
  }
}

function securityHold() {
  return new Promise(resolve => {
    const m = document.createElement('div');
    m.className = 'cv-hold';
    m.dataset.testid = 'casino-vip-security';
    m.setAttribute('role', 'status');
    m.innerHTML = `<div><b>Security is walking over...</b><small>Take a last look at the table. You're done betting in here.</small></div>
      <button type="button" class="cv-gold-btn" data-testid="casino-vip-security-go" disabled>Continue</button>`;
    document.body.appendChild(m);
    const go = m.querySelector('button');
    let timer = 0;
    const done = () => { clearTimeout(timer); m.remove(); resolve(); };
    setTimeout(() => { go.disabled = false; }, HOLD_MIN);
    timer = setTimeout(done, HOLD_MAX);
    go.addEventListener('click', done);
  });
}

async function afterTheHand(d, casino, kick) {
  holding = true;
  heldView = d;
  const table = document.querySelector('.cz-wrap');
  if (kick && table) table.inert = true;   // no more bets while the hand plays out
  try {
    await tableAtRest();
    if (kick) await securityHold();
    else await sleep(INVITE_BEAT);
  } finally {
    if (table) table.inert = false;
    holding = false;
  }
  const latest = heldView;
  heldView = null;
  vipUpdate(latest, casino);   // the room look and bar catch up now
  const v = latest.vip;
  if (kick) showKick(v, casino, v.kick.from === 'evil');
  else if (v.status === 'invited' && !document.querySelector('.cv-modal')) showInvite(v, casino);
}

// Every diamond view (casino_enter / casino_status / casino_broke / roundOver).
// settled: the call came after a round finished (or on entry), so a throw-out
// can play without spoiling a hand that's still animating. afterRound: a game's
// round just ended on screen, so the throw-out or invite waits for it (above).
export function vipUpdate(d, casino, { settled = false, afterRound = false, riding: chips } = {}) {
  if (chips !== undefined) riding = Number(chips) || 0;
  const v = d && d.vip;
  if (!v) return;
  injectOnce();
  if (holding) { heldView = d; return; }
  if (settled && afterRound && !active && !kickBusy) {
    const kick = v.status === 'out' && v.kick.unseen;
    const invite = v.status === 'invited' && inviteShown !== inviteKey(v) && !document.querySelector('.cv-modal');
    if (kick || invite) { afterTheHand(d, casino, kick); return; }
  }
  const room = VEGAS_ROOMS.includes(d.room) ? d.room : '';
  decorate(room);
  lockTick(v.lock, casino);
  const b = bar();
  if (b) {
    const key = [d.room, v.status, v.lock?.id, v.lock?.offer].join('|');
    if (b.dataset.vipKey !== key) {
      b.dataset.vipKey = key;
      if (room) {
        b.innerHTML = insideBar(v, room);
        const out = b.querySelector('[data-testid="casino-vip-leave"]');
        out?.addEventListener('click', () => go('main', out, casino));   // no way out while he's locked in
        b.querySelector('[data-testid="casino-kidnap-open"]')?.addEventListener('click', () => { if (!active) kidnap(v.lock, casino); });
        warm(room);
      } else {
        document.getElementById('cz-vip-door')?.remove();
        if (['vegas', 'evil'].includes(v.status)) {
          const w = document.createElement('div');
          w.id = 'cz-vip-door';
          w.innerHTML = vipDoor(v, casino);
          b.after(w);
          const btn = w.querySelector('button');
          btn.addEventListener('click', () => go(v.status, btn, casino));
          warm(v.status);
        }
      }
    }
  }
  // the rooms' table minimum (casino_take_bet): on every bet box and in every box's caption
  const min = Number(d.min_bet || 1);
  document.querySelectorAll('.cbet-cap:not([data-own])').forEach(x => {
    if (room === 'vegas') x.textContent = `Vegas: +${v.vegas_pct}% on wins. Table minimum ${fmt(min)}, no max`;
    if (room === 'evil') x.textContent = `Evil odds: ${v.evil_pct}% on wins. Table minimum ${fmt(min)}, no max`;
  });
  if (room) {
    document.querySelectorAll('.cbet-input:not([data-own])').forEach(i => {   // hold'em has its own limits
      i.min = String(min);
      if (Number(i.value) < min) i.value = String(min);
    });
  }
  // The clubs' automatic 1,000.
  if (v.last_auto && String(v.last_auto.id) !== String(lastAuto ?? store.get('cz-club-auto'))) {
    lastAuto = v.last_auto.id;
    store.set('cz-club-auto', String(v.last_auto.id));
    casino.notify(clubNotice(v.last_auto.club, v.last_auto.amount));
  }
  if (active || kickBusy || !settled) return;
  if (v.lock && !v.lock.seen && lockShown !== v.lock.id && !document.querySelector('.cv-modal')) { showLock(v.lock, casino); return; }
  if (offerDue(v.lock) && !document.querySelector('.cv-modal')) { kidnap(v.lock, casino); return; }
  if (v.status === 'out' && v.kick.unseen) { showKick(v, casino, v.kick.from === 'evil'); return; }
  if (v.status === 'out' && v.kick.curb && (curbShownFor !== v.kick.no || (curbOwed && !riding))) { showCurb(v, casino, v.kick.from === 'evil'); return; }
  if (v.status === 'invited' && inviteShown !== inviteKey(v) && !document.querySelector('.cv-modal')) showInvite(v, casino);
}

// ---------- styles ----------

const CSS = `
.cv-cine{position:fixed;inset:0;z-index:400;background:#05060f;display:flex;flex-direction:column;overflow:hidden;color:#f5f0e0}
.cv-cine.is-evil{background:#120202}
.cv-stage{position:relative;flex:1;min-height:0}
.cv-scene{position:absolute;inset:0;overflow:hidden}
.cv-scene.is-entering{opacity:0}
.cv-rig{position:absolute;inset:0;overflow:hidden;background:#05060f}
/* the clip fills a phone (cover) and sits whole on a wide screen (contain) over its own blurred poster */
.cv-poster,.cv-vid{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;display:block}
.cv-poster{will-change:transform;backface-visibility:hidden}
.cv-scene.is-poster .cv-vid{opacity:0}
@media (min-aspect-ratio:3/4){
  .cv-vid{object-fit:contain}
  .cv-scene:not(.is-poster) .cv-poster{filter:blur(28px) brightness(.55);transform:scale(1.15)}
  .cv-scene.is-poster .cv-poster{object-fit:contain}
}
.cv-names{position:absolute;inset:0;pointer-events:none}
.cv-name{position:absolute;left:0;top:0;white-space:nowrap;font:700 10px/1 Georgia,'Times New Roman',serif;letter-spacing:.06em;color:#fff7d6;
  text-shadow:0 0 .35em rgba(240,199,94,.75),0 .06em .1em rgba(0,0,0,.8);will-change:transform;transform-origin:50% 50%}
.cv-name.is-marquee{color:#fff7d6;text-shadow:0 0 .3em #F0C75E,0 0 .8em rgba(240,199,94,.7)}
.cv-name.is-evil{color:#fecaca;text-shadow:0 0 .35em rgba(248,113,113,.8),0 .06em .1em #000}
.cv-backdrop{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;pointer-events:none;opacity:.55}
.czl .cv-backdrop{opacity:.34}
.cv-name.is-quip{font-style:italic;font-weight:600;letter-spacing:0;color:#1a0f02;background:#fffdf5;padding:.35em .7em;border-radius:.9em;box-shadow:0 .15em .4em rgba(0,0,0,.45)}
.cv-name.is-inmate{font-family:'Oswald',sans-serif;color:#e5e7eb;letter-spacing:.12em;text-shadow:0 .06em .1em #000}
.cv-lb{position:absolute;left:0;right:0;height:6.5vh;background:#000;z-index:4;pointer-events:none;transition:transform 1s cubic-bezier(.16,1,.3,1)}
.cv-lb-t{top:0;transform:translate3d(0,-100%,0)}.cv-lb-b{bottom:0;transform:translate3d(0,100%,0)}
.cv-cine.is-on:not(.is-hold) .cv-lb{transform:none}
.cv-cine .cv-ui,.cv-cine .cv-skip{z-index:5}
.cv-w{display:inline-block;opacity:0;transform:translate3d(0,.5em,0);animation:cvWord .55s cubic-bezier(.16,1,.3,1) both;animation-delay:calc(.3s + var(--i) * 60ms)}
@keyframes cvWord{to{opacity:1;transform:none}}
.cv-mission{animation:cvMission .75s both;animation-timing-function:var(--cz-spring,cubic-bezier(.34,1.56,.64,1))}
@keyframes cvMission{from{opacity:0;transform:skewX(-8deg) translate3d(-48px,0,0) scaleX(1.25)}to{opacity:1;transform:skewX(-8deg)}}
.cv-cine.is-still .cv-lb{display:none}
.cv-cine.is-still .cv-w{opacity:1;transform:none}
.cv-cine.is-still *,.cv-cine.is-still *::before,.cv-cine.is-still *::after{animation:none !important}
.cv-ui{position:absolute;left:0;right:0;bottom:0;padding:1rem 1rem calc(1rem + env(safe-area-inset-bottom));display:flex;flex-direction:column;align-items:center;gap:.7rem;
  background:linear-gradient(transparent,rgba(0,0,0,.75) 40%)}
.cv-cap{margin:0;max-width:34rem;text-align:center;font:500 clamp(1rem,4.4vw,1.25rem)/1.35 'Roboto',sans-serif;color:var(--cz-ivory,#efe8d6);text-shadow:0 1px 1px rgba(0,0,0,.8)}
.cv-mission{display:flex;flex-direction:column;align-items:center;gap:.25rem;padding:.5rem 1rem;border-left:3px solid var(--cz-brass,#c9a24a);border-right:3px solid var(--cz-brass,#c9a24a);
  background:rgba(12,15,13,.88);transform:skewX(-8deg)}
.cv-mission small{font:500 .66rem/1 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.cv-mission b{font:600 clamp(1.05rem,5vw,1.45rem)/1.15 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--cz-ivory,#efe8d6);text-shadow:0 1px 1px rgba(0,0,0,.8)}
.cv-skip{position:absolute;top:calc(.75rem + env(safe-area-inset-top));right:.75rem;min-height:44px;padding:0 1rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;
  background:rgba(0,0,0,.55);color:var(--cz-ivory,#efe8d6);border:1px solid var(--cz-line,rgba(233,222,193,.14));font:600 .8rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.cv-bubble{position:absolute;left:50%;top:9%;z-index:3;transform:translateX(-50%);transform-origin:70% 130%;width:min(86vw,22rem);padding:.8rem 1rem;border-radius:1rem;background:#fffdf5;color:#1a0f02;
  font:500 clamp(.95rem,4vw,1.1rem)/1.35 'Roboto',sans-serif;box-shadow:0 14px 34px rgba(0,0,0,.55),0 2px 0 rgba(0,0,0,.2);animation:cvBubbleIn .8s .55s both;animation-timing-function:var(--cz-spring,cubic-bezier(.34,1.56,.64,1))}
@keyframes cvBubbleIn{from{opacity:0;transform:translateX(-50%) translate3d(0,26px,0) scale(.35)}30%{opacity:1}to{opacity:1;transform:translateX(-50%) scale(1)}}
.cv-bubble::after{content:'';position:absolute;bottom:-12px;right:30%;border:12px solid transparent;border-top-color:#fffdf5;border-bottom:0}
.cv-bubble.is-evil{background:#1a0d0d;color:var(--cz-ivory,#efe8d6);border:2px solid var(--cz-red,#8e2626)}
.cv-bubble.is-evil::after{border-top-color:var(--cz-red,#8e2626)}
.cv-picker,.cv-choices{display:flex;flex-wrap:wrap;justify-content:center;gap:.5rem;max-width:30rem}
.cv-choices{flex-direction:column;align-items:center;text-align:center}
.cv-choices small{color:var(--cz-ivory,#efe8d6);font-size:.8rem;max-width:22rem}
.cv-seized{margin:0;font:600 1rem 'Oswald',sans-serif;letter-spacing:.04em;font-variant-numeric:tabular-nums;color:var(--cz-loss,#e07b6e)}
/* one button family: primary (brass) and secondary (outline) */
.cv-gold-btn,.cv-red-btn,.cv-plain-btn{min-height:46px;padding:0 1rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;font:600 .85rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.cv-gold-btn,.cv-red-btn{color:#17130a;border:0;background:var(--cz-brass,#c9a24a)}
.cv-gold-btn:active,.cv-red-btn:active{background:var(--cz-brass-lo,#a8863a)}
.cv-plain-btn{color:var(--cz-ivory,#efe8d6);background:rgba(0,0,0,.4);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.cv-gold-btn:disabled,.cv-red-btn:disabled{opacity:.6;cursor:wait}
/* security walking over (after the hand, before the throw-out): the table stays visible above it */
.cv-hold{position:fixed;left:50%;bottom:max(1rem,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:385;width:min(calc(100% - 1.5rem),27rem);
  display:flex;align-items:center;gap:.75rem;padding:.75rem 1rem;border-radius:var(--cz-r,10px);color:var(--cz-ivory,#efe8d6);background:var(--cz-panel,#131815);
  border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));animation:cvPop .4s both}
.cv-hold div{flex:1;display:grid;gap:.25rem;text-align:left}
.cv-hold b{font:600 1rem 'Oswald',sans-serif;letter-spacing:.02em;color:var(--cz-brass-hi,#dfbd6e)}
.cv-hold small{font-size:.8rem;color:var(--cz-muted,#a29d8e)}
.cv-hold .cv-gold-btn:disabled{cursor:default;opacity:.45}
/* the invitation */
.cv-modal{position:fixed;inset:0;z-index:390;display:grid;place-items:center;padding:1rem;background:rgba(5,6,5,.8)}
.cv-card{position:relative;width:min(100%,27rem);max-height:calc(100dvh - 2rem);overflow:auto;padding:1.5rem 1.25rem 1.25rem;border-radius:var(--cz-r,10px);text-align:center;
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4))}
.cv-cine .cv-modal.is-lock{z-index:6}.cv-lock-left{margin:.25rem 0 1rem;font-size:.85rem;line-height:1.4;color:var(--cz-muted,#a29d8e)}
.cv-card-kicker{margin:0;font:500 .7rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.cv-card-h{margin:.25rem 0 .75rem;font:600 clamp(1.3rem,6vw,1.6rem)/1.1 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.cv-card-body{margin:0 0 .75rem;color:var(--cz-ivory,#efe8d6);font-size:.95rem;line-height:1.5}
.cv-perks{margin:0 0 1rem;padding:0 0 0 1.1rem;display:grid;gap:.25rem;text-align:left;color:var(--cz-ivory,#efe8d6);font-size:.85rem}
.cv-perks li::marker{color:var(--cz-muted,#a29d8e)}
.cv-card-actions{display:flex;gap:.5rem;justify-content:center;flex-wrap:wrap}
.cv-choices .cv-card-err{max-width:22rem;margin:0}.cv-choices .cv-card-err:empty{display:none}
.cv-card-err{min-height:1.2em;margin:.5rem 0 0;color:var(--cz-loss,#e07b6e);font-size:.85rem}
/* the bar: the way back in on the main floor, the room's terms inside */
.cv-door,.cv-inside{display:flex;align-items:center;justify-content:space-between;gap:.75rem;padding:.75rem 1rem;border-radius:var(--cz-r,10px);margin:0 0 .75rem;
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.cv-door.is-evil,.cv-inside.is-evil{border-color:var(--cz-red,#8e2626)}
.cv-sign{margin:0;font:600 1.1rem/1.1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.cv-line{margin:.25rem 0 0;color:var(--cz-ivory,#efe8d6);font-size:.84rem;line-height:1.35}
.cv-inside small{display:block;margin:.25rem 0 0;color:var(--cz-muted,#a29d8e);font-size:.8rem;line-height:1.3}
/* the rooms: a page tint and an accent line, the same panels as the main floor */
body.cz-vegas{background:radial-gradient(120% 60% at 50% 0%,#1d1910 0%,#0b0a08 70%) fixed,#0b0a08}
body.cz-vegas .cz-hero{border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
body.cz-evil{background:radial-gradient(120% 60% at 50% 0%,#221010 0%,#0d0808 70%) fixed,#0d0808}
body.cz-evil .cz-hero{border-color:var(--cz-red,#8e2626)}
body.cz-evil .cz-title{color:var(--cz-ivory,#efe8d6)}
body.cz-evil .cz-tab[aria-selected="true"]{border-bottom-color:var(--cz-red,#8e2626)}
@keyframes cvPop{from{opacity:0;transform:translateX(-50%) scale(.85)}to{opacity:1;transform:translateX(-50%) scale(1)}}
.cv-card{animation:cvCardPop .3s both}
@keyframes cvCardPop{from{opacity:0;transform:scale(.9) translateY(12px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){
  .cv-card,.cv-hold{animation:none}
}
`;

function injectOnce() {
  if (document.getElementById('casino-vegas-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-vegas-css';
  s.textContent = CSS;
  document.head.appendChild(s);
  document.documentElement.style.setProperty('--cz-spring', EASE.spring);
}

// Every scene list, for the cinema tools (tools/casino/cinema) and the review harness.
export const CINE_SCENES = { VEGAS_SCENES, HEIST_SCENES, GETAWAY, BUSTED, JAIL, EVIL_SCENES, KICK_SCENES, CURB };
