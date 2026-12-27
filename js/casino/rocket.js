// js/casino/rocket.js: Moonshot, in the Members' Lounge (docs/casino.md, "The Members' Lounge").
//
// Picky straps himself to a rocket. The multiplier climbs with him; get out before it blows up. Where it ends is drawn in Postgres
// before liftoff and never sent while it flies. The clock is the server's: a tap pays the height when it ARRIVES there. This page
// starts its own clock when the launch is answered, so its number runs a hair behind the server's and a cash out pays what the
// button said or a little more, unless the rocket was already gone. One call waits for the end of the flight (casino_rocket_state,
// 4 s at a time) instead of asking over and over.
import { fmt } from './ui.js';
import { height, secsTo, reach, payout, climbed, parseAuto, sayFlight, xText, MOON } from './rocketLogic.js';
import { drawPicky, stage, fitView, reduced, css, GAME_CSS, INK } from './loungeArt.js';
import { balanceAfterResult, sleep } from './pace.js';
import { historyPanel } from './history.js';
import { ladder, ring, bigWin, smallWin, injectReelCss } from './reelfx.js';
import { FX, shake } from './fx.js';
import { unlock, sfx, scheduleClick, scheduleStop, winStop } from '../slotsound.js';
import { freshShell } from './fresh.js';

const CSS = `
.lr-x{position:absolute;left:0;right:0;top:12%;text-align:center;pointer-events:none;font:600 3.6rem/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-ivory,#efe8d6);text-shadow:0 2px 0 rgba(0,0,0,.55),0 0 14px rgba(0,0,0,.6)}
.lr-x small{display:block;margin-top:.3rem;font:500 .95rem/1.2 'Oswald',sans-serif;letter-spacing:.02em}
.lr-x.w{color:var(--cz-win,#7cc48a)}.lr-x.l{color:#f0a094}
.lr-auto{display:flex;flex:1;align-items:center;gap:.5rem;min-height:40px;font:500 .9rem 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6)}
.lr-auto label{display:flex;align-items:center;gap:.45rem;min-height:40px;cursor:pointer}
.lr-auto input[type=checkbox]{width:22px;height:22px;accent-color:var(--cz-brass,#c9a24a)}
.lr-auto input[type=text]{width:4.6rem;min-height:38px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-input,#0a0c0b);color:var(--cz-ivory,#efe8d6);text-align:center;font:500 1rem 'Oswald',sans-serif}
.lr-auto span{margin-left:auto;color:var(--cz-muted,#a29d8e);font-size:.82rem;text-align:right}
.lg .cz-btn.is-out{background:var(--cz-ivory,#efe8d6)}
`;
const KEY = 'cz-rocket';
const STARS = Array.from({ length: 70 }, (_, i) => [(i * 73 % 97) / 97, (i * 41 % 89) / 89, 0.6 + (i * 29 % 13) / 13]);
const CLOUDS = [[0.2, 0.1, 1], [0.78, 0.15, 0.8], [0.42, 0.21, 1.2], [0.9, 0.27, 1], [0.1, 0.32, 0.9]];
const mix = (a, b, k) => `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join(',')})`;
const SKY = [[0, [38, 74, 92], [96, 128, 122]], [0.25, [22, 50, 84], [60, 104, 130]], [0.5, [11, 22, 48], [28, 52, 86]], [0.8, [6, 9, 18], [12, 19, 36]], [1, [5, 6, 11], [9, 12, 22]]];
function sky(k) { const i = Math.max(1, SKY.findIndex(s => s[0] >= k)), a = SKY[i - 1], b = SKY[i], u = (k - a[0]) / (b[0] - a[0]); return [mix(a[1], b[1], u), mix(a[2], b[2], u)]; }

/** The engine: filtered noise that rises with the climb. Returns stop(), or null with the sound off. */
function engine(secs) {
  const s = sfx(); if (!s) return null;
  try {
    const { c, out, noise } = s, t = c.currentTime, src = c.createBufferSource(), f = c.createBiquadFilter(), v = c.createGain(), end = t + secsTo(MOON) + 2;
    src.buffer = noise; src.loop = true; f.type = 'lowpass'; f.Q.value = 2.5;
    f.frequency.setValueAtTime(170 + secs * 28, t); f.frequency.linearRampToValueAtTime(1400, end);
    v.gain.setValueAtTime(0.0001, t); v.gain.exponentialRampToValueAtTime(0.5, t + 0.4); v.gain.linearRampToValueAtTime(0.26, t + 6);
    src.connect(f).connect(v).connect(out); src.start(t); src.stop(end);
    return () => { try { v.gain.cancelScheduledValues(c.currentTime); v.gain.setTargetAtTime(0.0001, c.currentTime, 0.05); src.stop(c.currentTime + 0.4); } catch { /* already over */ } };
  } catch { return null; }
}
function boom() {
  const s = sfx(); if (!s) return;
  try {
    const { c, out, noise } = s, t = c.currentTime, src = c.createBufferSource(), f = c.createBiquadFilter(), v = c.createGain();
    src.buffer = noise; f.type = 'lowpass'; f.frequency.setValueAtTime(1800, t); f.frequency.exponentialRampToValueAtTime(70, t + 0.9);
    v.gain.setValueAtTime(0.9, t); v.gain.exponentialRampToValueAtTime(0.0001, t + 1);
    src.connect(f).connect(v).connect(out); src.start(t); src.stop(t + 1.05);
  } catch { /* silent */ }
}

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  css('casino-lounge-games-css', GAME_CSS); css('casino-rocket-css', CSS);
  injectReelCss();
  let auto = 200, autoOn = false;
  try { const s = JSON.parse(localStorage.getItem(KEY) || '{}'); auto = parseAuto(s.auto / 100) || 200; autoOn = !!s.on; } catch { /* private mode */ }
  el.innerHTML = `<div class="lg" data-testid="rocket">
    <div class="lg-view" data-testid="rocket-sky"><div class="lr-x" data-testid="rocket-x"></div></div>
    <div class="lg-msg" data-testid="rocket-msg" role="status">Get out before it blows up</div>
    <div class="lg-bet"></div>
    <div class="lg-row"><div class="lr-auto"><label><input type="checkbox" data-testid="rocket-auto-on" ${autoOn ? 'checked' : ''}>Get out at</label>
      <input type="text" inputmode="decimal" data-testid="rocket-auto" aria-label="Get out by itself at, times the bet" value="${(auto / 100).toFixed(2)}"><span data-testid="rocket-chance"></span></div></div>
    <button type="button" class="cz-btn" data-testid="rocket-go">Launch</button>
    <p class="lg-note"><b>96.0%</b> comes back over time, whenever you get out. Diamond and room bonuses don't count in here.</p>
    <details class="lg-odds" data-testid="rocket-odds"><summary>How far it goes, and how often</summary><div><table><thead><tr><th scope="col">It gets to</th><th scope="col">How often</th></tr></thead>
      <tbody>${[110, 150, 200, 300, 500, 1000, 2500, MOON].map(x => `<tr><td>${xText(x)}</td><td>${(reach(x) * 100).toFixed(reach(x) < 0.1 ? 2 : 1)}%</td></tr>`).join('')}</tbody></table>
      <p>The chance of getting to any height is 96 divided by it. About 1 in 20 blow up on the pad. The height is drawn by the casino's server before liftoff, and nothing you do, and nothing about you, changes it. 100x is the moon: it lands there and pays by itself.</p>
      <p>What counts is when your tap reaches the server. On a slow connection, set "Get out at": the server does that one itself.</p></div></details>
    <div class="lg-hist"></div></div>`;
  const $ = s => el.querySelector(s);
  const view = $('.lg-view'), xEl = $('.lr-x'), msg = $('.lg-msg'), go = $('.cz-btn'), autoIn = $('.lr-auto input[type=text]'), autoBox = $('.lr-auto input[type=checkbox]');
  const bet = casino.betInput($('.lg-bet'), { initial: 100, testid: 'rocket-bet' });
  const hist = historyPanel($('.lg-hist'), casino, 'rocket', { testid: 'rocket-history' });

  // --- one flight: null, or {round, bet, auto, t0 (this page's liftoff), held, cashing, over}
  let f = null, busy = false, scene = { x: 100, on: 'pad' }, fx = null, engineOff = null;
  const now = () => performance.now();
  const secs = () => (f ? (now() - f.t0) / 1000 : 0);

  // --- the picture. Up is time: every second climbs the same, so the last stretch isn't a blur.
  const sizeView = () => fitView(view, go, 236, Math.round(Math.min(view.clientWidth || 340, 480) * 0.95));
  view.style.height = '300px';
  const st = stage(view, () => {
    draw();
    if (!fx) fx = new FX(view, { z: 6, max: 200, size: { width: view.clientWidth, height: view.clientHeight } });
  });
  const WORLD = 5.5;   // the climb, in screens
  st.size();
  function draw(t = now()) {
    const { g } = st, w = view.clientWidth, h = view.clientHeight;
    if (!w || !h) return;
    const k = climbed(scene.x), cam = Math.max(0, k * WORLD * h - h * 0.24), still = reduced();
    const yOf = up => h * 0.86 - (up * WORLD * h - cam);   // up: 0 the pad, 1 the moon
    const [top, low] = sky(k), sk = g.createLinearGradient(0, 0, 0, h); sk.addColorStop(0, top); sk.addColorStop(1, low);
    g.fillStyle = sk; g.fillRect(0, 0, w, h);
    const night = Math.min(1, Math.max(0, (k - 0.3) / 0.3));
    if (night) { g.fillStyle = INK.ivory; for (const [sx, sy, r] of STARS) { g.globalAlpha = night * (0.35 + r * 0.4); g.beginPath(); g.arc(sx * w, ((sy * h * 1.2 + cam * 0.12) % (h * 1.2)), r, 0, 7); g.fill(); } g.globalAlpha = 1; }
    const my = yOf(1) - h * 0.16;   // the moon, sitting where the climb ends
    if (my > -h * 0.6) {
      const R = Math.min(w, h) * 0.44;
      g.fillStyle = '#aaa28c'; g.beginPath(); g.arc(w / 2, my - R * 0.55, R, 0, 7); g.fill();
      g.fillStyle = 'rgba(120,112,94,.35)'; for (const [cx, cy, r] of [[-0.45, 0.2, 0.16], [0.35, 0.35, 0.2], [0.05, 0.62, 0.1], [0.55, -0.1, 0.12]]) { g.beginPath(); g.ellipse(w / 2 + cx * R, my - R * 0.55 + cy * R, r * R, r * R * 0.8, 0, 0, 7); g.fill(); }
    }
    g.fillStyle = 'rgba(239,232,214,.55)';
    for (const [cx, up, s] of CLOUDS) { const y = yOf(up); if (y < -60 || y > h + 60) continue; g.beginPath(); for (const [dx, dy, r] of [[-26, 4, 15], [0, -4, 21], [25, 3, 16], [8, 8, 17]]) { g.moveTo(cx * w + (dx + r) * s, y + dy * s); g.ellipse(cx * w + dx * s, y + dy * s, r * s, r * s * 0.62, 0, 0, 7); } g.fill(); }
    const gy = yOf(0) + 34;   // the fifty yard line
    if (gy < h + 160) {
      g.fillStyle = '#26352f'; g.beginPath(); g.moveTo(0, gy - 62); g.quadraticCurveTo(w / 2, gy - 22, w, gy - 62); g.lineTo(w, h + 40); g.lineTo(0, h + 40); g.fill();   // the stands
      g.fillStyle = 'rgba(239,232,214,.28)'; for (let i = 0; i < 90; i++) { const px = (i * 37 % 101) / 101, e = Math.abs(px - 0.5) * 2; g.fillRect(px * w, gy - 22 - e * e * 34 + (i * 13 % 5) * 5, 2, 2); }
      g.fillStyle = '#1c5a40'; g.fillRect(0, gy, w, h + 60 - gy);
      g.strokeStyle = 'rgba(239,232,214,.6)'; g.lineWidth = 2; for (let i = -3; i <= 3; i++) { g.beginPath(); g.moveTo(w / 2 + i * w * 0.17, gy); g.lineTo(w / 2 + i * w * 0.24, gy + 70); g.stroke(); }
      g.strokeStyle = '#b8b2a2'; g.lineWidth = 3; for (const s of [-1, 1]) { const x = w / 2 + s * w * 0.36; g.beginPath(); g.moveTo(x, gy + 3); g.lineTo(x, gy - 30); g.moveTo(x - 13, gy - 58); g.lineTo(x - 13, gy - 30); g.lineTo(x + 13, gy - 30); g.lineTo(x + 13, gy - 58); g.stroke(); }
      g.fillStyle = '#3a403c'; g.fillRect(w / 2 - 34, gy - 6, 68, 9);
    }
    // the rocket. gone: it blew up (Picky floats down); out: he jumped (it flies on)
    const wob = still || scene.on !== 'fly' ? 0 : Math.sin(t / 90) * 1.4 * (0.5 + k), rx = w / 2 + wob, ry = yOf(k) - (scene.lift || 0), S = Math.min(1.15, h / 330);
    if (scene.on !== 'gone' && ry > -140) ship(g, rx, ry, S, scene.on === 'fly' || (scene.on === 'out' && scene.lift < h * 1.4), t, scene.on !== 'out', scene.x, still);
    if (scene.chute) { const c = scene.chute; chute(g, c.x, c.y, S, still ? 0 : Math.sin(t / 420) * 0.13, c.happy); }
  }
  function ship(g, x, y, S, burning, t, aboard, at, still) {
    g.save(); g.translate(x, y); g.scale(S, S);
    if (burning) {
      const l = still ? 30 : 26 + 9 * Math.sin(t / 37) + 5 * Math.sin(t / 19);
      for (const [c, k] of [['#c9592b', 1], ['#e9a23b', 0.66], ['#fbe9b4', 0.34]]) { g.fillStyle = c; g.beginPath(); g.moveTo(-9 * (0.5 + k / 2), 27); g.quadraticCurveTo(0, 27 + l * 2 * k, 9 * (0.5 + k / 2), 27); g.fill(); }
    }
    g.fillStyle = INK.red; g.strokeStyle = '#3b0f0f'; g.lineWidth = 1.5;
    for (const s of [-1, 1]) { g.beginPath(); g.moveTo(s * 14, 6); g.lineTo(s * 27, 30); g.lineTo(s * 12, 25); g.closePath(); g.fill(); g.stroke(); }
    const b = g.createLinearGradient(-17, 0, 17, 0); b.addColorStop(0, '#8d8776'); b.addColorStop(0.35, '#f5efe4'); b.addColorStop(1, '#9a937f');
    g.fillStyle = b; g.strokeStyle = '#4b463a'; g.beginPath(); g.moveTo(0, -46); g.bezierCurveTo(20, -26, 19, 8, 12, 27); g.lineTo(-12, 27); g.bezierCurveTo(-19, 8, -20, -26, 0, -46); g.fill(); g.stroke();
    g.fillStyle = INK.brass; g.beginPath(); g.moveTo(0, -46); g.bezierCurveTo(8, -38, 11, -32, 13, -26); g.lineTo(-13, -26); g.bezierCurveTo(-11, -32, -8, -38, 0, -46); g.fill();
    g.fillRect(-11, 23, 22, 6);
    g.fillStyle = '#1a2430'; g.strokeStyle = INK.brassLo; g.lineWidth = 3; g.beginPath(); g.arc(0, -7, 12.5, 0, 7); g.fill(); g.stroke();
    if (aboard) { g.save(); g.beginPath(); g.arc(0, -7, 11.5, 0, 7); g.clip(); drawPicky(g, 0, -5, 15, { look: [0, -0.6], mood: !burning ? 'grin' : at > 500 ? 'ooh' : at > 220 ? 'worry' : 'grin' }); g.restore(); }
    g.restore();
  }
  function chute(g, x, y, S, tilt, happy) {
    g.save(); g.translate(x, y); g.rotate(tilt); g.scale(S, S);
    g.strokeStyle = 'rgba(239,232,214,.8)'; g.lineWidth = 1; for (const dx of [-26, -9, 9, 26]) { g.beginPath(); g.moveTo(dx, -34); g.lineTo(0, -6); g.stroke(); }
    for (let i = 0; i < 4; i++) { g.fillStyle = i % 2 ? INK.ivory : INK.red; g.beginPath(); g.moveTo(0, -60); g.quadraticCurveTo(-30 + i * 15, -58, -28 + i * 14, -34); g.lineTo(-14 + i * 14, -34); g.quadraticCurveTo(-15 + i * 15, -58, 0, -60); g.fill(); }
    drawPicky(g, 0, 4, 17, { look: [0, happy ? 0.4 : -0.8], mood: happy ? 'grin' : 'worry' });
    g.restore();
  }

  // --- words
  const setX = (x, cls = '', small = '') => { xEl.className = `lr-x ${cls}`; xEl.innerHTML = `${xText(x)}${small ? `<small>${small}</small>` : ''}`; };
  function chanceLine() {
    const a = parseAuto(autoIn.value);
    $('[data-testid="rocket-chance"]').textContent = a ? `Gets there ${(reach(a) * 100).toFixed(a >= 1000 ? 2 : 1)}% of the time` : 'From 1.01 to 100';
  }
  function idle() {
    go.disabled = busy; go.classList.remove('is-out');
    go.textContent = `Launch for ${fmt(bet.value || 0)}`;
    bet.disable(false); autoIn.disabled = autoBox.disabled = false;
  }
  function flying() {
    bet.disable(true); autoIn.disabled = autoBox.disabled = true;
    go.classList.add('is-out');
  }
  const keep = () => { try { localStorage.setItem(KEY, JSON.stringify({ auto, on: autoBox.checked })); } catch { /* private mode */ } };
  autoIn.addEventListener('input', chanceLine);
  autoIn.addEventListener('change', () => { const a = parseAuto(autoIn.value); if (a) auto = a; else casino.toast('Pick a height from 1.01 to 100.'); autoIn.value = (auto / 100).toFixed(2); chanceLine(); keep(); });
  autoBox.addEventListener('change', keep);
  for (const e of ['click', 'input', 'change']) $('.lg-bet').addEventListener(e, () => setTimeout(() => { if (!f) idle(); }));
  document.addEventListener('casino:balance', () => setTimeout(() => { if (!f && !busy) idle(); }));

  // --- flying
  let lastText = 0;
  function fly(v, held) {   // v: the server's view of an open flight
    f = { round: v.round, bet: Number(v.bet), auto: v.auto, t0: now() + v.lift_ms, held, cashing: false, over: false };
    const mine = f;
    winStop(); fx?.clear(); scene = { x: 100, on: 'pad' };
    flying(); msg.className = 'lg-msg'; msg.textContent = v.auto ? `Gets out by itself at ${xText(v.auto)}` : 'Get out before it blows up';
    go.disabled = true; go.textContent = 'Lifting off'; setX(height(secs()));
    if (v.lift_ms > 0 && !reduced()) for (let i = 0; i < 3; i++) scheduleClick(Math.max(0, v.lift_ms / 1000 - 0.9 + i * 0.3), 0.7, 0.5);
    st.frame((dt, t) => {
      if (f !== mine || f.over) return false;
      const s = secs();
      if (s >= 0) {
        if (scene.on === 'pad') { scene.on = 'fly'; if (!engineOff) engineOff = engine(s); }
        scene.x = height(s);
        if (!f.cashing) {
          if (t - lastText > (reduced() ? 180 : 33)) {
            lastText = t; setX(scene.x);
            go.disabled = scene.x <= 100; go.textContent = `Get out with ${fmt(payout(f.bet, scene.x))}`;
          }
        }
      }
      if (!reduced() || t - (scene.drawn || 0) > 250) { scene.drawn = t; draw(t); }
      return true;
    });
    watch(mine);
  }
  // One question at a time, answered when something happens.
  async function watch(mine) {
    let misses = 0;
    while (f === mine && !mine.over) {
      let v = null;
      try { v = await casino.rpc('casino_rocket_state', { p_round: mine.round, p_wait: true }); misses = 0; } catch { misses++; }
      if (f !== mine || mine.over) return;
      if (mine.cashing) { await sleep(300); continue; }   // the tap's own answer decides
      if (v && !v.flying) return over(mine, v);
      if (!v) { msg.textContent = 'Lost the signal. The rocket flies on, and "Get out at" still works.'; await sleep(Math.min(8000, 700 * 2 ** misses)); } else if (v.again_ms) await sleep(v.again_ms);
    }
  }
  async function cash() {
    const mine = f;
    if (!mine || mine.cashing || mine.over || secs() <= 0) return;
    mine.cashing = true; go.disabled = true; go.textContent = 'Getting out';
    const said = height(secs()); setX(said);
    for (let i = 0; i < 5; i++) {
      try {
        const v = await casino.rpc('casino_rocket_cash', { p_round: mine.round });
        if (v.flying) break;   // a tap before liftoff: nothing happened
        return over(mine, v);
      } catch (e) {
        if (/^[0-9A-Z]{5}$/.test(e.code || '')) { casino.toast(e.message); break; }
        msg.textContent = 'No answer yet. Trying again.';   // the rocket doesn't wait: what counts is when a tap gets there
        await sleep(400 * (i + 1));
      }
    }
    mine.cashing = false;
  }
  async function over(mine, v) {
    if (mine.over) return;
    mine.over = true;
    mine.held.land(v.balance);
    engineOff?.(); engineOff = null;
    const paid = Number(v.payout) || 0, won = v.how !== 'bust', at = won ? Number(v.at) : Number(v.crash), rung = ladder(paid, mine.bet);
    const h = view.clientHeight, w = view.clientWidth;
    scene.x = at;
    msg.className = `lg-msg ${rung.win ? 'w' : ''}`; msg.textContent = sayFlight(v);
    setX(at, won ? (rung.win ? 'w' : '') : 'l', won ? (v.how === 'moon' ? 'The moon' : `It went to ${xText(v.crash)}`) : 'Gone');
    const k = climbed(at), sy = h * 0.86 - (k * WORLD * h - Math.max(0, k * WORLD * h - h * 0.24));
    if (reduced()) { scene.on = won ? 'out' : 'gone'; if (v.how === 'moon') scene.on = 'pad'; else scene.chute = { x: w / 2 + 50, y: sy + 10, happy: won }; scene.lift = won && v.how !== 'moon' ? 9999 : 0; draw(); } else if (v.how === 'moon') { scene.on = 'pad'; draw(); scheduleStop(0, 0.8); } else {
      scene.on = won ? 'out' : 'gone'; scene.lift = 0; scene.chute = { x: w / 2 + (won ? 60 : 0), y: sy + (won ? 6 : 24), happy: won };
      if (!won) { boom(); shake(view, { px: 6, ms: 420, rot: 0.5 }); fx?.burst('spark', w / 2, sy, 46, { speed: 620, spread: Math.PI * 2 }); fx?.burst('ring', w / 2, sy, 1, { r1: h * 0.4, width: 6 }); } else scheduleStop(0, 1.4);
      let vy = won ? -40 : -60, vx = won ? 34 : 10, up = 60;
      st.frame(dt => {
        if (scene.on === 'pad' || scene.on === 'fly') return false;
        const s = dt / 1000; vy += (34 - vy) * Math.min(1, s * 1.8); vx *= 1 - s * 0.5; up += 900 * s;
        if (won) scene.lift += up * s;
        scene.chute.x += vx * s; scene.chute.y += vy * s; draw();
        return scene.chute.y < h + 90;
      });
    }
    f = null; busy = true; idle(); go.disabled = true; go.textContent = won ? 'Out' : 'Gone';
    if (rung.takeover) { if (v.how === 'moon') casino.say('The moon. The actual moon. I want that rocket inspected.'); bigWin(view, { amount: paid, tier: rung, sub: xText(at), y: h * 0.48 }); } else if (rung.win) { ring(rung); smallWin(fx, w / 2, sy, paid / mine.bet); }
    await balanceAfterResult(mine.held);
    hist.refresh(true, v.history);
    casino.roundOver();
    busy = false; idle();
  }
  async function launch() {
    if (busy || f || bet.held) return;
    const stake = bet.value, a = autoBox.checked ? parseAuto(autoIn.value) : null;
    if (autoBox.checked && !a) { casino.toast('Pick a height from 1.01 to 100.'); return; }
    if (stake < 1) return;
    busy = true; go.disabled = true; go.textContent = 'Fueling up'; unlock();
    const held = casino.hold(stake);
    try {
      const v = await casino.rpc('casino_rocket_bet', { p_bet: stake, p_auto: a });
      held.land(v.balance); bet.placed(stake); busy = false;
      fly(v, held);
    } catch (e) {
      held.release(); busy = false; casino.toast(e.message);
      await sleep(/^[0-9A-Z]{5}$/.test(e.code || '') ? 0 : 500);
      if (!await find()) { idle(); if (!/^[0-9A-Z]{5}$/.test(e.code || '')) hist.lost('launch'); }
    }
  }
  // A flight that's already up: a reload, another tab, or a launch whose answer got lost.
  async function find() {
    if (f) return true;
    try {
      const v = await casino.rpc('casino_rocket_state', {});
      if (!v?.round || !v.flying || f) return !!f;
      casino.setBalance(v.balance);
      const held = casino.hold(0); held.land(v.balance);
      fly(v, held);
      return true;
    } catch { return false; }
  }
  go.addEventListener('click', () => (f ? cash() : launch()));

  setX(100); chanceLine(); idle(); sizeView(); find();
  addEventListener('resize', sizeView);
  document.fonts?.ready?.then(sizeView);
}
