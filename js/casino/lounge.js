// js/casino/lounge.js: the Members' Lounge (docs/casino.md, "The Members' Lounge"). shell.js loads this only when the server says
// there's a lounge for this player: hidden, nobody's page asks for it. With a pass: the door and the two games. Without one, once
// it's open: the door, what's behind it, and a place to type an order number.
import { css, INK } from './loungeArt.js';
import { soundEnabled, setSoundEnabled, unlock } from '../slotsound.js';
import { freshShell } from './fresh.js';

const CSS = `
#cz-casino>#cz-lounge-door{order:7}
body[data-cz-tab]:not([data-cz-tab="leaderboard"]) #cz-lounge-door{display:none!important}
.lo-door{border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.lo-door h2{font:600 1rem/1.1 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.lo-door p{color:var(--cz-ivory,#efe8d6)}
.lo-door .cz-plate svg{display:block;width:100%;height:100%;border-radius:inherit}
.lo-btn{min-height:44px;padding:0 1rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;white-space:nowrap;font:600 .82rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#17130a;border:0;background:var(--cz-brass,#c9a24a)}
.cz-sub .lo-snd{flex:0 0 auto;min-width:5.6rem;color:var(--cz-muted,#a29d8e)}
.lo-prev{margin:0 0 .3rem;text-align:center;font-size:.8rem;color:var(--cz-muted,#a29d8e)}
.lo{max-width:34rem;margin:0 auto;padding:1rem;border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.lo-art{border-radius:var(--cz-r-sm,6px);overflow:hidden;aspect-ratio:16/7}.lo-art svg{display:block;width:100%;height:100%}
.lo h2{margin:.9rem 0 .2rem;font:600 1.5rem/1.1 'Oswald',sans-serif;color:var(--cz-brass-hi,#dfbd6e)}
.lo h3{margin:1.1rem 0 .2rem;font:600 1rem/1.2 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6)}
.lo p{margin:.3rem 0 0;line-height:1.45;color:var(--cz-ivory,#efe8d6)}.lo p.q{color:var(--cz-muted,#a29d8e);font-size:.88rem}
.lo a.cz-btn{display:flex;align-items:center;justify-content:center;text-decoration:none}
.lo form{display:grid;gap:.5rem;margin-top:.5rem}
.lo label{display:grid;gap:.25rem;font-size:.85rem;color:var(--cz-muted,#a29d8e)}
.lo input{min-height:46px;padding:0 .7rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-input,#0a0c0b);color:var(--cz-ivory,#efe8d6);font-size:16px}
.lo form button{min-height:46px;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:transparent;color:var(--cz-ivory,#efe8d6);font:600 .95rem 'Oswald',sans-serif;cursor:pointer}
.lo form p{min-height:1.4em}
`;
// a ball on its way down the pegs, and the rocket that got away
const ART = wide => `<svg viewBox="0 0 ${wide ? 320 : 144} ${wide ? 140 : 104}" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="320" height="140" fill="#0d2030"/>
  <circle cx="${wide ? 262 : 112}" cy="26" r="${wide ? 26 : 17}" fill="#cfc8b4"/>${[[20, 14], [58, 9], [92, 22], [140, 12], [188, 26], [216, 10], [300, 66], [126, 40]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="1.2" fill="${INK.ivory}"/>`).join('')}
  <path d="M0 ${wide ? 100 : 84} Q160 ${wide ? 66 : 62} 320 ${wide ? 100 : 84} V140 H0Z" fill="#14432f"/>
  ${[0, 1, 2, 3].map(r => Array.from({ length: r + 2 }, (_, i) => `<circle cx="${(wide ? 74 : 42) + (i - (r + 1) / 2) * 18}" cy="${(wide ? 52 : 40) + r * 16}" r="2.6" fill="${INK.brassHi}"/>`).join('')).join('')}
  <ellipse cx="${wide ? 83 : 51}" cy="${wide ? 58 : 46}" rx="9" ry="6" fill="${INK.leatherHi}" stroke="${INK.edge}" transform="rotate(24 ${wide ? 83 : 51} ${wide ? 58 : 46})"/>
  <g transform="translate(${wide ? 196 : 98} ${wide ? 74 : 64}) rotate(28) scale(${wide ? 0.95 : 0.7})"><path d="M-8 26 Q0 62 8 26Z" fill="#e9a23b"/><path d="M-14 6 L-26 30 L-11 25Z M14 6 L26 30 L11 25Z" fill="${INK.red}"/><path d="M0 -46C20 -26 19 8 12 27H-12C-19 8 -20 -26 0 -46Z" fill="${INK.chalk}"/><path d="M0 -46C8 -38 11 -32 13 -26H-13C-11 -32 -8 -38 0 -46Z" fill="${INK.brass}"/><circle cy="-7" r="11" fill="#1a2430" stroke="${INK.brassLo}" stroke-width="3"/><ellipse cy="-6" rx="9" ry="6" fill="${INK.leather}"/><circle cx="-3" cy="-8" r="1.8" fill="#fff"/><circle cx="3" cy="-8" r="1.8" fill="#fff"/></g></svg>`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export default function mount(el, casino) {
  if (!freshShell(casino)) return;   // an old cached shell: reload once (fresh.js)
  const v = casino.lounge();
  if (!v || document.getElementById('cz-lounge-door')) return;
  css('casino-lounge-css', CSS);
  const panel = document.createElement('section');
  panel.className = 'cz-panel'; panel.dataset.panel = 'lounge'; panel.hidden = true;
  panel.setAttribute('role', 'region'); panel.setAttribute('aria-label', "The Members' Lounge");
  const door = document.createElement('div');
  door.id = 'cz-lounge-door';
  door.innerHTML = `<div class="lo-door is-door ${v.in ? '' : 'is-locked'}" data-testid="lounge-door"><i class="cz-plate" aria-hidden="true">${ART(false)}</i>
    <div><h2>The Members' Lounge</h2><p>${v.in ? 'The Drop and Moonshot. No shirt, no service.' : 'Two games for people wearing the merch.'}</p></div>
    <button type="button" class="lo-btn" data-testid="lounge-go">${v.in ? 'Go in' : 'Look'}</button></div>`;
  door.querySelector('button').addEventListener('click', () => casino.openTab('lounge'));
  el.append(panel, door);
  if (v.in) inside(panel, v); else outside(panel, v, casino);
}

function inside(panel, v) {
  const games = [['drop', 'The Drop', v.plinko], ['rocket', 'Moonshot', v.rocket]].filter(g => g[2]);
  panel.innerHTML = `<div class="cz-sub" role="group" aria-label="Lounge games">${games.map(([k, n], i) => `<button type="button" data-sub="${k}" aria-pressed="${!i}" data-testid="lounge-mode-${k}">${n}</button>`).join('')}
      <button type="button" class="lo-snd" data-testid="lounge-sound"></button></div>
    ${v.preview ? '<p class="lo-prev" data-testid="lounge-preview">A preview: nobody else can see this room yet.</p>' : ''}
    ${games.map(([k], i) => `<div data-sub-panel="${k}"${i ? ' hidden' : ''}></div>`).join('') || '<div class="cz-loading">The lounge is closed for now.</div>'}`;
  const snd = panel.querySelector('.lo-snd');
  const paint = () => { snd.textContent = soundEnabled() ? 'Sound on' : 'Sound off'; snd.setAttribute('aria-pressed', String(soundEnabled())); };
  snd.addEventListener('click', () => { setSoundEnabled(!soundEnabled()); if (soundEnabled()) unlock(); paint(); });
  paint();
}

function outside(panel, v, casino) {
  panel.innerHTML = `<section class="lo" data-testid="lounge-locked"><div class="lo-art">${ART(true)}</div>
    <h2>The Members' Lounge</h2>
    <p>Buy a piece of Picky merch and you're in. There are two games back here: <b>The Drop</b>, footballs through a wall of pegs, and <b>Moonshot</b>, a rocket you get off before it blows up.</p>
    <p class="q">They pay back 96%, a little under the free tables. The pass comes with no Picky Bucks and doesn't change anybody's odds, and every free game stays free.</p>
    ${v.shop ? `<a class="cz-btn" href="${esc(v.shop)}" target="_blank" rel="noopener noreferrer" data-testid="lounge-shop">See the merch</a>${v.price ? `<p class="q" style="text-align:center">${esc(v.price)}</p>` : ''}` : ''}
    <h3>Already ordered?</h3>
    <p class="q">If you ordered with the email you sign in with here, the door opens by itself once your order goes to print. Any other email:</p>
    <form data-testid="lounge-claim"><label>Order number<input name="code" autocomplete="off" autocapitalize="characters" required maxlength="80"></label>
      <label>Email you ordered with<input name="email" type="email" autocomplete="email" required maxlength="200"></label>
      <button type="submit">Open the door</button><p class="q" role="status" data-testid="lounge-claim-say"></p></form></section>`;
  const form = panel.querySelector('form'), say = form.querySelector('p'), btn = form.querySelector('button');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (btn.disabled) return;
    btn.disabled = true; say.textContent = 'Checking';
    try {
      const r = await casino.rpc('casino_lounge_claim', { p_code: form.code.value, p_email: form.email.value });
      if (r.ok) { say.textContent = "You're in."; location.hash = 'lounge'; location.reload(); return; }
      say.textContent = r.why;
    } catch (err) { say.textContent = err.message; }
    btn.disabled = false;
  });
}
