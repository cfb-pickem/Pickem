// js/casino/drop.js: The Drop, in the Members' Lounge (docs/casino.md, "The Members' Lounge").
//
// Little footballs fall through twelve rows of brass pegs into thirteen slots. Postgres picks every left and right before a ball
// leaves the chute (casino_plinko_bet); this plays those paths, peg by peg, and pays when the last one is in. What every slot pays
// is printed on it. One ball's slot is just a slot: the sounds and the coins wait for what the whole drop paid.
import { fmt } from './ui.js';
import { ROWS, SLOTS, RISKS, MAX_BALLS, BALL_MS, GAP_MS, ballAt, pays, chance, rtp, rights, xText, oneIn } from './dropLogic.js';
import { drawPicky, drawBall, stage, fitView, reduced, css, GAME_CSS, INK } from './loungeArt.js';
import { balanceAfterResult } from './pace.js';
import { historyPanel } from './history.js';
import { ladder, ring, bigWin, smallWin, injectReelCss } from './reelfx.js';
import { FX } from './fx.js';
import { unlock, scheduleClick, scheduleStop, winStop } from '../slotsound.js';
import { freshShell } from './fresh.js';

const IN_FLIGHT = 30;   // balls on the board at once
const BALLS = [1, 3, 5, MAX_BALLS];
const KEY = 'cz-drop';

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  css('casino-lounge-games-css', GAME_CSS);
  injectReelCss();
  let risk = 'medium', balls = 1;
  try { const s = JSON.parse(localStorage.getItem(KEY) || '{}'); if (RISKS.some(r => r[0] === s.risk)) risk = s.risk; if (BALLS.includes(s.balls)) balls = s.balls; } catch { /* private mode */ }
  el.innerHTML = `<div class="lg" data-testid="drop">
    <div class="lg-view" data-testid="drop-board" role="img" aria-label="Twelve rows of pegs over thirteen slots"></div>
    <div class="lg-msg" data-testid="drop-msg" role="status">Pick a risk and drop one</div>
    <div class="lg-row">
      <div class="lg-seg" role="group" aria-label="Risk" style="flex-grow:3.4">${RISKS.map(([k, n]) => `<button type="button" data-risk="${k}" data-testid="drop-risk-${k}">${n}</button>`).join('')}</div>
      <div class="lg-seg" role="group" aria-label="Balls" style="flex-grow:3">${BALLS.map(n => `<button type="button" data-balls="${n}" data-testid="drop-balls-${n}" aria-label="${n} ball${n > 1 ? 's' : ''}">${n}</button>`).join('')}</div>
    </div>
    <div class="lg-bet"></div>
    <button type="button" class="cz-btn" data-testid="drop-go">Drop</button>
    <p class="lg-note" data-testid="drop-note"></p>
    <details class="lg-odds" data-testid="drop-odds"><summary>What every slot pays, and how often</summary><div></div></details>
    <div class="lg-hist"></div></div>`;
  const $ = s => el.querySelector(s);
  const view = $('.lg-view'), msg = $('.lg-msg'), go = $('.cz-btn');
  const bet = casino.betInput($('.lg-bet'), { initial: 100, testid: 'drop-bet', step: () => balls });
  const hist = historyPanel($('.lg-hist'), casino, 'plinko', { testid: 'drop-history' });

  // --- the board
  let geo = null, back = null, fx = null;
  const live = [], lit = new Map(), pegs = new Map();   // balls falling; slot -> {n, t}; peg -> when it was hit
  const sizeView = () => fitView(view, go, 236, Math.round(Math.min(view.clientWidth || 340, 480) * 0.98));
  const X = o => geo.cx + o * geo.hx, Y = r => geo.top + r * geo.gy;
  const tint = p => (p >= 1000 ? [INK.red, INK.ivory] : p > 200 ? [INK.brass, '#17130a'] : p > 100 ? ['#6b5422', INK.ivory] : ['#1a201c', '#a29d8e']);
  view.style.height = '300px';
  const st = stage(view, () => {
    const { w, h } = s2();
    geo = { w, h, cx: w / 2, hx: (w - 6) / 26, slot: 24, top: Math.max(46, h * 0.17) };
    geo.gy = (h - geo.top - geo.slot - 12) / (ROWS - 0.1);
    geo.r = Math.max(4, Math.min(7.5, geo.hx * 0.46));
    back = document.createElement('canvas'); back.width = w * 2; back.height = h * 2;
    const g = back.getContext('2d'); g.scale(2, 2);
    const f = g.createRadialGradient(w / 2, h * 0.3, 10, w / 2, h * 0.4, h * 0.9); f.addColorStop(0, '#17503a'); f.addColorStop(1, '#0a2419');
    g.fillStyle = f; g.fillRect(0, 0, w, h);
    g.strokeStyle = 'rgba(239,232,214,.07)'; g.lineWidth = 1;   // yard lines
    for (let r = 0; r < ROWS; r += 2) { g.beginPath(); g.moveTo(0, Y(r)); g.lineTo(w, Y(r)); g.stroke(); }
    for (let r = 0; r < ROWS; r++) for (let o = -r - 2; o <= r + 2; o += 2) {
      const x = X(o), y = Y(r), p = Math.max(2, geo.hx * 0.19);
      g.fillStyle = 'rgba(0,0,0,.4)'; g.beginPath(); g.arc(x + 1, y + 2, p, 0, 7); g.fill();
      const b = g.createRadialGradient(x - p / 3, y - p / 3, 0, x, y, p); b.addColorStop(0, '#f7e3ab'); b.addColorStop(1, INK.brassLo);
      g.fillStyle = b; g.beginPath(); g.arc(x, y, p, 0, 7); g.fill();
    }
    paint();
    if (!fx) fx = new FX(view, { z: 6, max: 160, size: { width: w, height: h } });
  });
  st.size();
  function s2() { return { w: view.clientWidth, h: view.clientHeight }; }

  function paint(now = performance.now()) {
    if (!geo || !back) return;
    const { g } = st, { w, h } = geo;
    g.drawImage(back, 0, 0, w, h);
    for (const [k, t] of pegs) {   // the peg a ball just hit
      const a = 1 - (now - t) / 260;
      if (a <= 0) { pegs.delete(k); continue; }
      const [r, o] = k.split(',').map(Number);
      g.globalAlpha = a; g.fillStyle = '#fff3cf'; g.beginPath(); g.arc(X(o), Y(r), Math.max(2.6, geo.hx * 0.27), 0, 7); g.fill(); g.globalAlpha = 1;
    }
    for (const b of live) {
      const p = b.p; if (!p || p.done || now < b.t0) continue;
      drawBall(g, X(p.x), Y(p.y) - geo.r * 0.9, geo.r, p.x * 0.9 + p.y * 0.35);
    }
    const sy = h - geo.slot - 4;
    for (let k = 0; k < SLOTS; k++) {
      const x = X(2 * k - 12), sw = geo.hx * 2 - 2, l = lit.get(k), hit = l ? Math.max(0, 1 - (now - l.t) / 240) : 0, dy = hit * 4;
      const [bg, ink] = tint(pays(risk, k));
      g.fillStyle = bg; g.beginPath(); if (g.roundRect) g.roundRect(x - sw / 2, sy + dy, sw, geo.slot, 4); else g.rect(x - sw / 2, sy + dy, sw, geo.slot); g.fill();
      if (l) { g.strokeStyle = INK.ivory; g.lineWidth = 2; g.stroke(); }
      g.fillStyle = l && pays(risk, k) <= 100 ? INK.ivory : ink; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = `600 ${Math.min(13, geo.hx * 0.82)}px Oswald, sans-serif`;
      g.fillText(xText(pays(risk, k)), x, sy + dy + geo.slot / 2 + 1);
      if (l && l.n > 1) { g.fillStyle = INK.ivory; g.font = "600 11px Oswald, sans-serif"; g.fillText(`${l.n}`, x, sy - 7); }
    }
    const low = live.filter(b => b.p && !b.p.done && now >= b.t0).sort((a, b) => b.p.y - a.p.y)[0];
    drawPicky(g, geo.cx, geo.top - 2 * geo.gy - 4 > 20 ? geo.top - 2 * geo.gy - 4 : 20, Math.min(30, geo.top * 0.42), { look: low ? [Math.max(-1, Math.min(1, low.p.x / 6)), 1] : [0, 0.3], mood: low && low.p.y > 8 ? 'ooh' : 'grin' });
  }

  let lastTick = 0;
  function run() {
    st.frame((dt, now) => {
      for (const b of [...live]) {
        if (now < b.t0) continue;
        const was = b.p?.row ?? -1; b.p = ballAt(b.path, now - b.t0);
        if (b.p.row > was && b.p.row >= 1 && b.p.row <= ROWS && was < ROWS) {
          const r = b.p.row - 1;
          pegs.set(`${r},${2 * rights(b.path, r) - r}`, now);
          if (now - lastTick > 30) { lastTick = now; scheduleClick(0, 0.3, 0.05, 1.25 + r * 0.03); }
        }
        if (b.p.done) { live.splice(live.indexOf(b), 1); land(b, now); }
      }
      paint(now);
      return live.length > 0 || pegs.size > 0 || [...lit.values()].some(l => now - l.t < 260);
    });
  }
  function land(b, now) {
    const l = lit.get(b.slot) || { n: 0 };
    lit.set(b.slot, { n: l.n + 1, t: now });
    scheduleStop(0, 1.1);
    b.batch.left--;
    if (!b.batch.left) finish(b.batch);
  }

  // --- a drop
  let waiting = false, queueEnd = 0;
  const words = () => {
    const t = bet.value || 0;
    go.textContent = waiting ? 'Dropping' : balls > 1 ? `Drop ${balls} for ${fmt(t)}` : `Drop for ${fmt(t)}`;
    $('.lg-note').innerHTML = `${balls > 1 && t ? `<b>${fmt(Math.floor(t / balls))}</b> on each ball. ` : ''}<b>${(rtp(risk) * 100).toFixed(1)}%</b> comes back over time, on every risk. Diamond and room bonuses don't count in here.`;
  };
  function picks() {
    el.querySelectorAll('[data-risk]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.risk === risk)));
    el.querySelectorAll('[data-balls]').forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.balls) === balls)));
    $('.lg-odds div').innerHTML = `<table><thead><tr><th scope="col">Slot</th><th scope="col">Pays</th><th scope="col">A ball lands there</th></tr></thead><tbody>${[6, 5, 4, 3, 2, 1, 0].map(k => `<tr><td>${k === 6 ? 'Middle' : k === 0 ? 'The two ends' : `${6 - k} from the middle`}</td><td>${xText(pays(risk, k))}</td><td>${oneIn(chance(k) * (k === 6 ? 1 : 2))}</td></tr>`).join('')}</tbody></table>
      <p>Each peg is a fair coin flip, made by the casino's server before the ball drops. "Pays" is times the bet on that ball, and the bet is in it: 1.1x on 100 pays 110. A part of a chip left over on a drop stays with the house.</p>`;
    try { localStorage.setItem(KEY, JSON.stringify({ risk, balls })); } catch { /* private mode */ }
    words(); paint();
  }
  el.querySelectorAll('[data-risk]').forEach(b => b.addEventListener('click', () => {
    if (live.length || waiting) { casino.toast('Let these land first.'); return; }   // the slots' numbers belong to the balls in the air
    risk = b.dataset.risk; lit.clear(); picks();
  }));
  el.querySelectorAll('[data-balls]').forEach(b => b.addEventListener('click', () => { balls = Number(b.dataset.balls); bet.refit(); picks(); }));
  $('.lg-bet').addEventListener('click', () => setTimeout(words)); $('.lg-bet').addEventListener('input', words); $('.lg-bet').addEventListener('change', words);
  document.addEventListener('casino:balance', () => setTimeout(words));

  go.addEventListener('click', async () => {
    if (waiting || bet.held) return;
    if (live.length + balls > IN_FLIGHT) { casino.toast('Let a few land first.'); return; }
    const n = balls, each = Math.floor(bet.value / n), total = each * n;
    if (each < 1) { casino.toast(`${n} balls need at least ${n} Picky Bucks.`); return; }
    waiting = true; go.disabled = true; words(); unlock();
    if (!live.length) { lit.clear(); msg.className = 'lg-msg'; msg.textContent = 'Here it comes'; winStop(); paint(); }
    const held = casino.hold(total);
    let res;
    try { res = await casino.rpc('casino_plinko_bet', { p_bet: each, p_balls: n, p_risk: risk }); } catch (e) {
      held.release(); casino.toast(e.message);
      if (!live.length) msg.textContent = 'No drop';
      if (!/^[0-9A-Z]{5}$/.test(e.code || '')) hist.lost('drop');   // no answer: it may have gone in, and the panel finds out
      return;
    } finally { waiting = false; go.disabled = false; words(); }
    held.land(res.balance); bet.placed(total); words();
    const batch = { res, held, left: res.balls.length, total };
    if (reduced()) { const t = performance.now() - 1000; for (const b of res.balls) lit.set(b.slot, { n: (lit.get(b.slot)?.n || 0) + 1, t }); paint(); finish(batch); return; }
    let t = Math.max(performance.now() + 60, queueEnd);
    for (const b of res.balls) { live.push({ path: b.path, slot: b.slot, t0: t, batch }); t += GAP_MS; }
    queueEnd = t;
    // a hidden page draws no frames; the drop still ends on time
    setTimeout(() => { if (document.hidden) for (const b of live.filter(x => x.batch === batch)) { live.splice(live.indexOf(b), 1); land(b, performance.now()); } }, t - performance.now() + BALL_MS + 400);
    run();
  });

  async function finish({ res, held, total }) {
    const paid = Number(res.payout), rung = ladder(paid, total), one = res.balls.length === 1;
    const best = res.balls.reduce((a, b) => (b.x > a.x ? b : a));
    msg.className = `lg-msg ${rung.win ? 'w' : ''}`;
    msg.textContent = one ? `${xText(best.x)}. Paid ${fmt(paid)} on ${fmt(total)}.` : `Paid ${fmt(paid)} on ${fmt(total)}. Best ball ${xText(best.x)}.`;
    if (rung.takeover) {
      if (best.x >= 10000) casino.say('All the way to the end. Twelve for twelve. Somebody check that ball.');
      bigWin(view, { amount: paid, tier: rung, sub: `${xText(best.x)}${one ? '' : ' best ball'}`, y: geo.h * 0.46 });
    } else if (rung.win) { ring(rung); smallWin(fx, X(2 * best.slot - 12), geo.h - 30, paid / total); }
    await balanceAfterResult(held);
    hist.refresh(true, res.history);
    casino.roundOver();
  }

  picks(); sizeView();
  addEventListener('resize', sizeView);
  document.fonts?.ready?.then(() => { sizeView(); paint(); });
}
