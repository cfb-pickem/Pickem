// js/casino/escape.js: the daily escape spin. A player caught with a bot only gets Evil Picky's (arrest.js); once a
// Chicago day he calls red or black, and if it lands he's a normal guest again. No chips on it.
//
// casino_escape_spin draws the pocket, writes the day's row and lets him out in one transaction; asked again (a double
// tap, a second tab, a lost answer) it returns the same result. This file only shows it, on the roulette table's own
// wheel. casino_escape_state is null for everybody else, and then nothing here is ever drawn.
import { WHEELS, color, label } from './rouletteLogic.js';
import { fmt } from './ui.js';
import { freshShell } from './fresh.js';
import { reducedMotion } from './pace.js';
import { soundEnabled, unlock, sfx } from '../slotsound.js';

const CSS = `
.cze{margin:.75rem 0;padding:.875rem 1rem;background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:var(--cz-r,8px)}
.cze h2{font:500 1.05rem 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6);margin:0}
.cze p{margin:.25rem 0 0;font-size:.88rem;line-height:1.4;color:var(--cz-muted,#a29d8e)}
.cze-picks{display:grid;grid-template-columns:1fr 1fr;gap:.5rem;margin-top:.75rem}
.cze-picks button{min-height:50px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));color:var(--cz-ivory,#efe8d6);
  font:500 1rem 'Oswald',sans-serif;letter-spacing:.02em;cursor:pointer}
.cze-picks .red{background:#8e2626}.cze-picks .black{background:#111}
.cze-picks button:disabled{opacity:.5;cursor:default}
.cze-wheel{position:relative;margin:.5rem auto 0;overflow:hidden}
.cze p.cze-out{font-size:.95rem;color:var(--cz-ivory,#efe8d6)}
.cze.is-free{border-color:var(--cz-win,#7cc48a)}
.cze.is-free .cze-out{font:500 1.15rem/1.35 'Oswald',sans-serif;color:var(--cz-win,#7cc48a)}
`;

const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** Pure: the day's spin in words. */
export function resultText(r, free) {
  const at = r.pocket === 0 ? '0, green' : `${label(r.pocket)}, ${r.color}`;
  if (r.hit && free) return `${cap(at)}. You called ${r.pick}. You're out of Evil Picky's.`;
  return `${cap(at)}. You called ${r.pick}.${r.hit ? '' : ' Not today.'}`;
}

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  const st = { data: null, busy: false, timer: 0, jump: new URLSearchParams(location.search).has('escape') };   // ?escape: Picky's text

  async function load() {
    if (st.busy) return;
    let d;
    try { d = await casino.rpc('casino_escape_state'); } catch { clearTimeout(st.timer); st.timer = setTimeout(load, 10000); return; }
    if (st.busy) return;
    st.data = d;
    draw();
  }

  function draw() {
    const d = st.data;
    clearTimeout(st.timer);
    el.hidden = !d;
    if (!d) { el.innerHTML = ''; return; }
    if (!document.getElementById('casino-escape-css')) {
      const s = document.createElement('style');
      s.id = 'casino-escape-css'; s.textContent = CSS;
      document.head.appendChild(s);
    }
    st.timer = setTimeout(load, Math.max(1000, new Date(d.next_at) - Date.now() + 1000));   // a new day, a new spin
    const r = d.result;
    el.innerHTML = `<section class="cze${d.free ? ' is-free' : ''}" data-testid="escape-card" aria-labelledby="cze-h">
      <h2 id="cze-h">${d.free ? "You're out" : 'Escape spin'}</h2>
      ${d.free ? '' : `<p>Call red or black. Get it right and you're out of Evil Picky's for good. 18 in 37, green loses.</p>
      <p>One spin a day, no chips on it. Any free ${fmt(75000)} spin in your offers is separate.</p>`}
      ${r ? `<p class="cze-out" role="status" data-testid="escape-result">${resultText(r, d.free)}</p>
        ${d.free ? "<p>Las Vegas will take your calls again. Your balance doesn't change.</p>"
    : `<p data-testid="escape-next">Today's spin is used. The next one opens at midnight Central.</p>`}`
    : `<div class="cze-picks" role="group" aria-label="Call a color">
        <button type="button" class="red" data-pick="red" data-testid="escape-red">Spin on red</button>
        <button type="button" class="black" data-pick="black" data-testid="escape-black">Spin on black</button></div>`}
    </section>`;
    el.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => spin(b.dataset.pick)));
    if (st.jump) { st.jump = false; el.scrollIntoView({ block: 'center' }); }
  }

  async function spin(pick) {
    if (st.busy) return;
    st.busy = true;
    el.querySelectorAll('button').forEach(b => { b.disabled = true; });
    unlock();
    const held = casino.hold(0);   // nothing else on the page may tell before the ball lands (hold.js)
    try {
      const res = await casino.rpc('casino_escape_spin', { p_day: st.data.day, p_pick: pick });
      try { await show(res.result); } catch { /* the wheel is only a picture: the result below is the answer */ }
      st.data = res.escape;
      draw();
      casino.say(res.result.hit ? 'He called it. Cut him loose. I was never told about this.'
        : 'Back downstairs. The wheel opens again at midnight.');
    } catch (e) {
      casino.toast(e.message);
    } finally {
      held.release();
      st.busy = false;
    }
    casino.roundOver();
    load();   // a lost answer may still have been the spin; also a card whose day ran out
  }

  async function show(r) {
    const { WheelView, spinSound } = await import('./rouletteWheel.js');
    const W = WHEELS.european, box = document.createElement('div');
    box.className = 'cze-wheel'; box.setAttribute('data-testid', 'escape-wheel');
    el.querySelector('.cze-picks').replaceWith(box);
    const reduced = reducedMotion();
    const view = new WheelView(box, { order: W.order, colorOf: color, labelOf: label, reduced });
    view.resize(Math.min(box.clientWidth || 320, 420));
    box.scrollIntoView({ block: 'center', behavior: reduced ? 'auto' : 'smooth' });
    view.push();
    const plan = view.launch(W.order.indexOf(r.pocket));
    if (!reduced) {
      spinSound(soundEnabled() ? sfx : null, plan, view.now());
      await view.until(plan.tEnd + 0.9);
    }
    view.done();
    if (!reduced) await new Promise(ok => setTimeout(ok, 900));   // a look at the ball
  }

  load();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
}
