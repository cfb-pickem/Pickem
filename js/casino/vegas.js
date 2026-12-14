// js/casino/vegas.js: PICKY'S CASINO LAS VEGAS, THE PLAYERS CLUBS, THE HEIST AND
// EVIL PICKY'S CASINO (Charlie, 2026-12-12).
//
// The server owns every rule (migration 20261212130000_casino_vegas.sql): the
// invite when a wallet crosses 100,000, the 50,000 gift (once per invite), the
// Vegas room (+2% on wins, Evil -2%), the kick-out under 100,000, the Players
// Clubs' automatic 1,000 reloads, and the heist's roll (drawn in Postgres; the
// odds are a house secret and never reach the page). This module is the show:
//   * the gold invitation (Accept / Not now; Not now asks again next visit),
//   * the trip: jet on the tarmac, the butler, the flight over the Strip, the
//     car, the doorman, the resort lobby, Picky's handshake, a seat and a game,
//   * the Vegas and Evil room looks, and the bar on the main floor,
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
// The gift already paid for this invitation (Picky's apology tops the wallet up
// instead): the same card without the money it won't pay.
export const INVITE_TEXT_PAID = pct => `You have been invited on an all-inclusive trip to Picky's Casino in Las Vegas. `
  + `As our guest you get a ${pct}% boost on every casino game. Would you like to accept?`;
export const KICK_TEXT = "Security has informed us that you are no longer welcome at Picky's Casino Las Vegas.";
export const EVIL_KICK_TEXT = "Evil Picky's demons have informed us that you are no longer welcome at Evil Picky's Casino.";
export const EVIL_GREETING = name => `Welcome to my casino, Mr. ${name}. I knew you'd be back. Everyone comes back.`;
export const EVIL_SIGN = 'The house always wins. Here it wins a little more.';
export const GREETING = name => `Welcome to my casino, Mr. ${name}. We're very thrilled to have you here.`;
export const clubToast = club => (club === 'evil'
  ? "Evil Picky's Players Club: $1,000 'loaned' to you. He'll be collecting."
  : 'Players Club courtesy: $1,000 added. Welcome back.');
// the same reload as one thin banner line, the full line behind a tap
export const clubNotice = (club, amount) => ({ icon: club === 'evil' ? '🔥' : '♠', amount: Number(amount) || 1000, key: 'club-reload',
  text: club === 'evil' ? "Evil Picky's Club" : 'Players Club', detail: clubToast(club) });
export const bailText = club => (club === 'evil'
  ? "Evil Picky's Players Club posted your bail: $1,000 'loaned' to you. He'll be collecting."
  : 'Players Club posted your bail: $1,000 added');

// An original skyline: plain towers with neon trim (no real casino's shapes or names). The room decor uses it.
export function skyline(y = 330, evil = false) {
  const towers = [[0, 90, 40], [36, 150, 34], [66, 110, 30], [92, 190, 38], [128, 130, 30], [156, 220, 44], [198, 140, 32], [226, 175, 36], [260, 120, 30], [288, 200, 40], [326, 100, 34]];
  const neonC = evil ? ['#ef4444', '#f97316', '#b91c1c'] : ['#f472b6', '#22d3ee', '#F0C75E', '#a78bfa'];
  return `<g class="cv-skyline">${towers.map(([x, h, w], i) => `
    <rect x="${x}" y="${y - h}" width="${w}" height="${h}" fill="${evil ? '#140303' : '#0b0d1f'}"/>
    <rect x="${x}" y="${y - h}" width="${w}" height="3" fill="${neonC[i % neonC.length]}" class="cv-neon" style="animation-delay:${(i * 0.3).toFixed(1)}s"/>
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

export function cinematic({ key, scenes, ctx = {}, theme = '', onHold, onDone }) {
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
    <button type="button" class="cv-skip" data-testid="casino-cine-skip" ${seen || still ? '' : 'hidden'}>Skip</button>`;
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
    el.innerHTML = `<div class="cv-rig"><img class="cv-poster" alt="" decoding="async" src="${clipUrl(sc, 'jpg')}">
      ${still ? '' : `<video class="cv-vid" muted playsinline webkit-playsinline disablepictureinpicture disableremoteplayback preload="auto"${sc.hold ? ' loop' : ''}></video>`}
      <div class="cv-names"></div></div>
      ${sc.bubble ? bubble(sc.bubble(ctx), sc.id.startsWith('evil') ? 'is-evil' : '') : ''}`;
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
    const h = scenes.findIndex(s => s.hold);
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

const GAMES = [['blackjack', 'Blackjack'], ['slots', 'Slots'], ['vp', 'Video poker'], ['holdem', "Hold'em"], ['racing', 'Racing']];

function gamePicker(me, onPick) {
  me.ui.innerHTML += `<div class="cv-picker" data-testid="casino-cine-picker">${GAMES.map(([k, n]) =>
    `<button type="button" class="cv-gold-btn" data-game="${k}">${n}</button>`).join('')}</div>`;
  me.ui.querySelectorAll('[data-game]').forEach(b => b.addEventListener('click', () => onPick(b.dataset.game)));
}

function enterRoom(game) {
  location.hash = game || 'blackjack';
  location.reload();
}

const bar = () => document.getElementById('cz-room');

function vipDoor(v, casino) {
  // On the main floor: the way back in for a current guest.
  const evil = v.status === 'evil';
  return `<div class="cv-door ${evil ? 'is-evil' : ''}" data-testid="casino-vip-door">
    <div><h2 class="cv-sign">${evil ? "Evil Picky's Casino" : "Picky's Casino Las Vegas"}</h2>
      <p class="cv-line">${evil ? `${esc(EVIL_SIGN)} Wins pay ${v.evil_pct}%.` : `Your suite is ready. Wins pay +${v.vegas_pct}% inside.`}</p></div>
    <button type="button" class="cv-gold-btn" data-testid="casino-vip-enter">${evil ? 'Go back down' : 'Back to Vegas'}</button></div>`;
}

function insideBar(v, room) {
  const evil = room === 'evil';
  return `<div class="cv-inside ${evil ? 'is-evil' : ''}" data-testid="casino-vip-inside" data-room="${room}">
    <div><h2 class="cv-sign">${evil ? "Evil Picky's Casino" : "Picky's Casino Las Vegas"}</h2>
      <small>${evil ? `${esc(EVIL_SIGN)} Wins pay ${v.evil_pct}%.` : `Vegas VIP: wins pay +${v.vegas_pct}%. No max bet.`}</small></div>
    <button type="button" class="chh-out" data-testid="casino-vip-leave">Main floor</button></div>`;
}

let decorated = '';
function decorate(room) {
  if (decorated === room) return;
  decorated = room;
  document.body.classList.toggle('cz-vegas', room === 'vegas');
  document.body.classList.toggle('cz-evil', room === 'evil');
  document.querySelectorAll('.cv-deco').forEach(x => x.remove());
  if (!room) return;
  const d = document.createElement('div');
  d.className = 'cv-deco';
  d.setAttribute('aria-hidden', 'true');
  d.innerHTML = room === 'evil'
    ? `<div class="cv-deco-flames"></div><svg class="cv-deco-volcano" viewBox="0 0 360 120" preserveAspectRatio="none"><path d="M0 120 L120 30 L160 46 L180 10 L200 46 L240 30 L360 120 Z" fill="#1a0202"/><path class="cv-lava" d="M172 14 L180 10 L188 14 L196 50 L164 50 Z" fill="#f97316"/></svg>`
    : `<div class="cv-deco-skyline"><svg viewBox="0 0 360 200" preserveAspectRatio="none">${skyline(200)}</svg></div><div class="cv-deco-sparkle"></div>`;
  document.body.appendChild(d);
}

async function go(room, btn, casino) {
  btn.disabled = true;
  try {
    await casino.rpc('casino_room', { p_room: room });
    location.reload();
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
let inviteShown = 0;      // the invite number already shown on this page
let kickBusy = false;
let curbShownFor = 0;
let lastAuto = null;

function showInvite(v, casino) {
  inviteShown = v.invite_no;
  injectOnce();
  const m = document.createElement('div');
  m.className = 'cv-modal';
  m.dataset.testid = 'casino-vip-invite';
  m.innerHTML = `<div class="cv-card" role="dialog" aria-modal="true" aria-labelledby="cv-inv-h">
    <div class="cv-card-crest" aria-hidden="true">P</div>
    <p class="cv-card-kicker">By private invitation</p>
    <h2 id="cv-inv-h" class="cv-card-h">Picky's Casino Las Vegas</h2>
    <p class="cv-card-body" data-testid="casino-vip-invite-text">${esc(v.paid ? INVITE_TEXT_PAID(v.vegas_pct) : INVITE_TEXT(v.gift, v.vegas_pct))}</p>
    <ul class="cv-perks">${v.paid ? '' : `<li>${fmt(v.gift)} Picky Bucks on arrival</li>`}<li>+${v.vegas_pct}% on every win while you stay at or above ${fmt(v.at)}</li>
      <li>Lifetime ${esc(v.club_name)} membership: never type the reload again</li></ul>
    <div class="cv-card-actions"><button type="button" class="cv-gold-btn" data-act="yes" data-testid="casino-vip-accept">Accept</button>
      <button type="button" class="cv-plain-btn" data-act="no" data-testid="casino-vip-later">Not now</button></div>
    <p class="cv-card-err" aria-live="polite"></p></div>`;
  document.body.appendChild(m);
  casino.say("A gold envelope? For you? Somebody in Vegas has terrible judgment. I'd say yes before they check your record.");
  m.querySelector('[data-act="no"]').addEventListener('click', () => {
    m.remove();
    casino.say("Not now? Bold. The jet will wait. The caviar won't.");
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
        key: 'cz-cine-vegas', scenes: VEGAS_SCENES, ctx: ctxOf(vv),
        onHold: (id, me) => gamePicker(me, g => { me.finish(true); enterRoom(g); }),
        onDone: () => enterRoom('blackjack'),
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
        <button type="button" class="cv-plain-btn" data-act="back" data-testid="casino-curb-back">Go back to the regular casino</button></div>`;
      me.ui.querySelector('[data-act="back"]').addEventListener('click', async () => {
        try { await casino.rpc('casino_vip_back'); } catch (e) { /* the curb shows again next visit */ }
        me.finish(true);
        casino.say('Back to the regular floor. The carpet is thinner here, but so are you.');
      });
      me.ui.querySelector('[data-act="rob"]')?.addEventListener('click', async ev => {
        ev.target.disabled = true;
        let r;
        try { r = await casino.rpc('casino_rob'); } catch (e) {
          ev.target.disabled = false;
          casino.toast(/finish your hands/i.test(String(e?.message)) ? 'Finish your hands first. Even robbers have manners.'
            : /one heist/i.test(String(e?.message)) ? 'One try per throw-out. Security remembers your face.' : 'The getaway driver flaked. Try again.');
          return;
        }
        me.finish(true);
        heist(r, v, casino);
      });
    },
  });
}

function heist(r, v, casino) {
  const ctx = ctxOf(v);
  const scenes = [...HEIST_SCENES, ...(r.success ? [GETAWAY, ...EVIL_SCENES] : [BUSTED, JAIL])];
  const vip = r.diamond?.vip || {};
  const auto = !r.success && vip.last_auto && Number(r.balance) > 0 ? vip.last_auto : null;
  if (auto) { lastAuto = auto.id; store.set('cz-club-auto', String(auto.id)); }
  cinematic({
    key: 'cz-cine-heist', scenes, ctx, theme: r.success ? 'evil' : '',
    onHold: (id, me) => {
      if (id === 'evil-table') {
        casino.setBalance(r.balance);
        gamePicker(me, g => { me.finish(true); enterRoom(g); });
        return;
      }
      // the jail cell
      casino.setBalance(r.balance);
      me.ui.innerHTML += `<div class="cv-choices" data-testid="casino-jail">
        <p class="cv-seized">Seized: ${fmt(r.seized)} Picky Bucks.</p>
        <button type="button" class="${auto ? 'cv-gold-btn' : 'cv-plain-btn'}" data-testid="casino-jail-bail">${auto ? esc(bailText(auto.club)) : 'Post bail'}</button></div>`;
      me.ui.querySelector('button').addEventListener('click', () => {
        me.finish(true);
        if (auto) casino.say('Your club bailed you out. Picky is appalled at the membership standards.');
        else casino.roundOver();   // 0 and nothing riding: the normal reload, statement and all
      });
    },
    onDone: () => (r.success ? enterRoom('blackjack') : casino.roundOver()),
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
export function vipUpdate(d, casino, { settled = false, afterRound = false } = {}) {
  const v = d && d.vip;
  if (!v) return;
  injectOnce();
  if (holding) { heldView = d; return; }
  if (settled && afterRound && !active && !kickBusy) {
    const kick = v.status === 'out' && v.kick.unseen;
    const invite = v.status === 'invited' && inviteShown !== v.invite_no && !document.querySelector('.cv-modal');
    if (kick || invite) { afterTheHand(d, casino, kick); return; }
  }
  const room = VEGAS_ROOMS.includes(d.room) ? d.room : '';
  decorate(room);
  const b = bar();
  if (b) {
    const key = [d.room, v.status].join('|');
    if (b.dataset.vipKey !== key) {
      b.dataset.vipKey = key;
      if (room) {
        b.innerHTML = insideBar(v, room);
        const out = b.querySelector('[data-testid="casino-vip-leave"]');
        out.addEventListener('click', () => go('main', out, casino));
      } else {
        document.getElementById('cz-vip-door')?.remove();
        if (['vegas', 'evil'].includes(v.status)) {
          const w = document.createElement('div');
          w.id = 'cz-vip-door';
          w.innerHTML = vipDoor(v, casino);
          b.after(w);
          const btn = w.querySelector('button');
          btn.addEventListener('click', () => go(v.status, btn, casino));
        }
      }
    }
  }
  // the rooms' table minimum (casino_take_bet): on every bet box and in every box's caption
  const min = Number(d.min_bet || 1);
  document.querySelectorAll('.cbet-cap').forEach(x => {
    if (room === 'vegas') x.textContent = `Vegas: +${v.vegas_pct}% on wins. Table minimum ${fmt(min)}, no max`;
    if (room === 'evil') x.textContent = `Evil odds: ${v.evil_pct}% on wins. Table minimum ${fmt(min)}, no max`;
  });
  if (room) {
    document.querySelectorAll('.cbet-input').forEach(i => {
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
  if (v.status === 'out' && v.kick.unseen) { showKick(v, casino, v.kick.from === 'evil'); return; }
  if (v.status === 'out' && v.kick.curb && curbShownFor !== v.kick.no) { showCurb(v, casino, v.kick.from === 'evil'); return; }
  if (v.status === 'invited' && inviteShown !== v.invite_no && !document.querySelector('.cv-modal')) showInvite(v, casino);
}

// Leaderboard badges (casino_badges, public like the leaderboard).
export function badgeTags(b) {
  if (!b) return [];
  const t = [];
  if (b.vegas) t.push('<span class="clb-tag is-vegas" data-testid="leaderboard-vegas-mark">🎰 Vegas VIP</span>');
  if (b.evil) t.push('<span class="clb-tag is-evil" data-testid="leaderboard-evil-mark">😈 Evil Picky\'s</span>');
  if (b.club) t.push('<span class="clb-tag is-club" data-testid="leaderboard-club-mark">♠ Players Club</span>');
  if (b.evil_club) t.push('<span class="clb-tag is-evil" data-testid="leaderboard-evilclub-mark">🔥 Evil Club</span>');
  if (b.tenm) t.push('<span class="clb-tag is-tenm" data-testid="leaderboard-tenm-mark">💠 $10M Club</span>');
  return t;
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
.cv-cap{margin:0;max-width:34rem;text-align:center;font:600 clamp(1rem,4.4vw,1.3rem)/1.3 Georgia,'Times New Roman',serif;color:#fff7d6;text-shadow:0 2px 6px #000}
.cv-mission{display:flex;flex-direction:column;align-items:center;gap:.1rem;padding:.5rem 1.1rem;border-left:4px solid #22d3ee;border-right:4px solid #22d3ee;
  background:rgba(8,12,20,.86);transform:skewX(-8deg)}
.cv-mission small{font:700 .66rem/1 'Oswald',sans-serif;letter-spacing:.3em;text-transform:uppercase;color:#22d3ee}
.cv-mission b{font:800 clamp(1.05rem,5vw,1.5rem)/1.15 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:#fff;text-shadow:2px 2px 0 #000}
.cv-skip{position:absolute;top:calc(.7rem + env(safe-area-inset-top));right:.7rem;min-height:44px;padding:0 1rem;border-radius:999px;cursor:pointer;
  background:rgba(0,0,0,.55);color:#fff;border:1px solid rgba(255,255,255,.4);font:600 .8rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase}
.cv-bubble{position:absolute;left:50%;top:9%;z-index:3;transform:translateX(-50%);transform-origin:70% 130%;width:min(86vw,22rem);padding:.8rem 1rem;border-radius:1rem;background:#fffdf5;color:#1a0f02;
  font:600 clamp(.95rem,4vw,1.1rem)/1.35 Georgia,serif;box-shadow:0 14px 34px rgba(0,0,0,.55),0 2px 0 rgba(0,0,0,.2);animation:cvBubbleIn .8s .55s both;animation-timing-function:var(--cz-spring,cubic-bezier(.34,1.56,.64,1))}
@keyframes cvBubbleIn{from{opacity:0;transform:translateX(-50%) translate3d(0,26px,0) scale(.35)}30%{opacity:1}to{opacity:1;transform:translateX(-50%) scale(1)}}
.cv-bubble::after{content:'';position:absolute;bottom:-12px;right:30%;border:12px solid transparent;border-top-color:#fffdf5;border-bottom:0}
.cv-bubble.is-evil{background:#1a0202;color:#fecaca;border:2px solid #dc2626;box-shadow:0 0 24px rgba(220,38,38,.5)}
.cv-bubble.is-evil::after{border-top-color:#dc2626}
.cv-picker,.cv-choices{display:flex;flex-wrap:wrap;justify-content:center;gap:.5rem;max-width:30rem}
.cv-choices{flex-direction:column;align-items:center;text-align:center}
.cv-choices small{color:#e5e7eb;font-size:.8rem;max-width:22rem}
.cv-seized{margin:0;font:700 1rem 'Oswald',sans-serif;letter-spacing:.06em;color:#fca5a5}
.cv-gold-btn,.cv-red-btn,.cv-plain-btn{min-height:46px;padding:0 1.1rem;border-radius:.6rem;cursor:pointer;font:700 .85rem 'Oswald',sans-serif;letter-spacing:.12em;text-transform:uppercase}
.cv-gold-btn{color:#1a0f02;border:1px solid #fff2b8;background:linear-gradient(180deg,#fff2b8,#F0C75E 45%,#b8892b);box-shadow:0 2px 0 #5c3d0a,0 0 16px rgba(240,199,94,.35)}
.cv-red-btn{color:#fff;border:1px solid #fca5a5;background:linear-gradient(180deg,#ef4444,#991b1b);box-shadow:0 2px 0 #450a0a}
.cv-plain-btn{color:#f5f0e0;background:rgba(0,0,0,.4);border:1px solid rgba(255,255,255,.35)}
.cv-gold-btn:disabled,.cv-red-btn:disabled{opacity:.6;cursor:wait}
/* security walking over (after the hand, before the throw-out): the table stays visible above it */
.cv-hold{position:fixed;left:50%;bottom:max(1rem,env(safe-area-inset-bottom));transform:translateX(-50%);z-index:385;width:min(calc(100% - 1.5rem),27rem);
  display:flex;align-items:center;gap:.8rem;padding:.8rem .9rem;border-radius:.8rem;color:#f5f0e0;background:rgba(12,9,4,.94);border:1px solid #b8892b;
  box-shadow:0 12px 40px rgba(0,0,0,.6);animation:cvPop .4s both}
.cv-hold div{flex:1;display:grid;gap:.2rem;text-align:left}
.cv-hold b{font:700 1rem Georgia,serif;color:#F0C75E}
.cv-hold small{font-size:.8rem;opacity:.85}
.cv-hold .cv-gold-btn:disabled{cursor:default;opacity:.45}
/* the invitation */
.cv-modal{position:fixed;inset:0;z-index:390;display:grid;place-items:center;padding:1rem;background:rgba(5,4,2,.78);backdrop-filter:blur(3px)}
.cv-card{position:relative;width:min(100%,27rem);max-height:calc(100vh - 2rem);overflow:auto;padding:1.6rem 1.3rem 1.2rem;border-radius:.9rem;text-align:center;
  background:radial-gradient(120% 90% at 50% 0%,#2a2010,#120d06 70%);border:1px solid #b8892b;
  box-shadow:inset 0 0 0 4px #120b06,inset 0 0 0 5px rgba(240,199,94,.6),inset 0 0 0 9px #120b06,inset 0 0 0 10px rgba(240,199,94,.3),0 20px 60px rgba(0,0,0,.7);animation:cvPop .5s both}
.cv-card-crest{width:56px;height:56px;margin:0 auto .4rem;border-radius:50%;display:grid;place-items:center;font:700 1.7rem Georgia,serif;color:#1a0f02;
  background:radial-gradient(circle at 35% 30%,#fff7d6,#F0C75E 45%,#8a5d14);box-shadow:inset 0 -3px 6px rgba(0,0,0,.4),0 0 18px rgba(240,199,94,.5)}
.cv-card-kicker{margin:0;font:600 .7rem 'Oswald',sans-serif;letter-spacing:.32em;text-transform:uppercase;color:#d6b25e}
.cv-card-h,.cv-sign{margin:.2rem 0 .6rem;font:700 clamp(1.3rem,6vw,1.8rem)/1.1 Georgia,'Times New Roman',serif;font-variant:small-caps;letter-spacing:.08em;
  background:linear-gradient(180deg,#fff7d6 0%,#F0C75E 45%,#a16207 55%,#F0C75E 75%,#fff2b8 100%);-webkit-background-clip:text;background-clip:text;color:transparent;
  filter:drop-shadow(0 1px 0 rgba(0,0,0,.9)) drop-shadow(0 0 8px rgba(240,199,94,.35))}
.cv-card-body{margin:0 0 .7rem;color:#efe3c4;font:400 .98rem/1.5 Georgia,serif}
.cv-perks{list-style:none;margin:0 0 1rem;padding:0;display:grid;gap:.3rem;color:#e7d9b8;font-size:.85rem}
.cv-perks li::before{content:'✦ ';color:#F0C75E}
.cv-card-actions{display:flex;gap:.6rem;justify-content:center;flex-wrap:wrap}
.cv-card-err{min-height:1.2em;margin:.5rem 0 0;color:#fca5a5;font-size:.85rem}
/* the bar and the rooms */
.cv-door,.cv-inside{display:flex;align-items:center;justify-content:space-between;gap:.6rem;padding:.65rem .85rem;border-radius:.9rem;margin:0 0 .75rem;
  background:linear-gradient(160deg,#1c1626,#0b0812 60%,#231a10);border:1px solid #b8892b;box-shadow:inset 0 0 0 3px #120b06,inset 0 0 0 4px rgba(240,199,94,.45)}
.cv-door.is-evil,.cv-inside.is-evil{background:linear-gradient(160deg,#2b0505,#0d0101 60%,#3b0a0a);border-color:#dc2626;box-shadow:inset 0 0 0 3px #120202,inset 0 0 0 4px rgba(220,38,38,.5),0 0 22px rgba(220,38,38,.25)}
.cv-door .cv-sign,.cv-inside .cv-sign{margin:0;font-size:clamp(1.05rem,4.8vw,1.4rem)}
.is-evil .cv-sign{background:linear-gradient(180deg,#fecaca,#ef4444 45%,#7f1d1d 55%,#f87171);-webkit-background-clip:text;background-clip:text}
.cv-line,.cv-inside small{display:block;margin:.2rem 0 0;color:#e7d9b8;font:600 .74rem/1.35 'Oswald',sans-serif;letter-spacing:.08em}
.is-evil .cv-line,.cv-inside.is-evil small{color:#fecaca}
body.cz-vegas{background:radial-gradient(120% 60% at 50% 0%,#2a1f3d,#0b0812 70%) fixed}
body.cz-vegas .cz-panel{border-radius:1.1rem;padding:.6rem;background:radial-gradient(ellipse at 50% 15%,#13684a,#063a28 60%,#031a12);border:2px solid #b8892b;
  box-shadow:inset 0 0 0 5px #2a1a0c,inset 0 0 0 7px rgba(240,199,94,.55),0 12px 34px rgba(0,0,0,.6)}
body.cz-vegas .cz-hero{border:1px solid #b8892b;background:linear-gradient(160deg,#2a1f3d,#0b0812 60%,#3a2a12)}
body.cz-evil .cz-hero{border:1px solid #991b1b;background:linear-gradient(160deg,#3b0a0a,#0a0000 60%,#2b0505)}
body.cz-evil .cz-title{color:#fca5a5}
body.cz-vegas .cz-tab[aria-selected="true"]{background:linear-gradient(180deg,#fff2b8,#F0C75E 45%,#b8892b);color:#1a0f02}
body.cz-evil{background:radial-gradient(120% 60% at 50% 100%,#5c0b0b,#120202 60%,#050000) fixed}
body.cz-evil .cz-panel{border-radius:1.1rem;padding:.6rem;background:radial-gradient(ellipse at 50% 15%,#3b0a0a,#1a0303 60%,#0a0000);border:2px solid #991b1b;
  box-shadow:inset 0 0 0 5px #120202,inset 0 0 0 7px rgba(220,38,38,.45),0 0 30px rgba(220,38,38,.25)}
body.cz-evil .cz-tab[aria-selected="true"]{background:linear-gradient(180deg,#f87171,#b91c1c);color:#fff}
body.cz-evil .cbet-chip{background:radial-gradient(circle at 35% 30%,#a16207,#57300a 60%,#1a0d02);border:2px solid #dc2626;color:#fecaca;text-shadow:0 0 6px #ef4444}
body.cz-evil .cbet-chip::before{content:'☠ ';font-size:.7rem}
.cv-deco{position:fixed;inset:auto 0 0 0;height:22vh;pointer-events:none;z-index:0}
.cv-deco svg{width:100%;height:100%;display:block}
.cv-deco-skyline{position:absolute;inset:0;opacity:.45}
.cv-deco-flames{position:absolute;inset:auto 0 0 0;height:60%;background:linear-gradient(0deg,rgba(249,115,22,.55),rgba(185,28,28,.25) 50%,transparent);animation:cvFlameBg 2.4s ease-in-out infinite alternate}
.cv-deco-volcano{position:absolute;inset:0;opacity:.85}
body.cz-vegas .cz-wrap,body.cz-evil .cz-wrap{position:relative;z-index:1}
.clb-tag.is-vegas{background:linear-gradient(180deg,#fff2b8,#F0C75E 45%,#b8892b);color:#1a0f02}
.clb-tag.is-club{background:#1c1626;color:#F0C75E;border:1px solid #b8892b}
.clb-tag.is-evil{background:#450a0a;color:#fecaca;border:1px solid #dc2626}
.clb-tag.is-tenm{background:linear-gradient(180deg,#fff,#cfefff 50%,#8fd3ff);color:#05070b}
@keyframes cvIn{from{opacity:0}to{opacity:1}}
@keyframes cvPop{from{opacity:0;transform:translateX(-50%) scale(.85)}to{opacity:1;transform:translateX(-50%) scale(1)}}
.cv-card{animation-name:cvCardPop}
@keyframes cvCardPop{from{opacity:0;transform:scale(.9) translateY(12px)}to{opacity:1;transform:none}}
/* the room decor: skyline neon and the Evil volcano */
.cv-neon{animation:cvNeon 2.4s ease-in-out infinite}
.cv-lava{animation:cvGlow 1.2s ease-in-out infinite}
@keyframes cvNeon{0%,100%{opacity:1}48%{opacity:1}50%{opacity:.45}52%{opacity:1}}
@keyframes cvFlameBg{from{opacity:.7}to{opacity:1}}
@keyframes cvGlow{0%,100%{opacity:.7}50%{opacity:1}}
@media (prefers-reduced-motion:reduce){
  .cv-deco-flames,.cv-neon,.cv-lava{animation:none}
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
