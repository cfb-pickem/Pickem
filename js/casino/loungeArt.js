// js/casino/loungeArt.js: what both lounge games draw with. Original art, drawn in code: no image files.
export const reduced = () => !!(globalThis.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
export const INK = { leather: '#8b4a1c', leatherHi: '#a9652c', edge: '#4a2810', chalk: '#f5efe4', brass: '#c9a24a', brassHi: '#dfbd6e', brassLo: '#7a5c22', ivory: '#efe8d6', red: '#8e2626', night: '#0c0f0d' };

/** Picky, a football with opinions. r: half his length. look: -1..1 each way. mood: 'grin' | 'worry' | 'ooh'. */
export function drawPicky(g, x, y, r, { turn = 0, look = [0, 0], mood = 'grin' } = {}) {
  g.save(); g.translate(x, y); g.rotate(turn); g.scale(r / 52, r / 52);
  g.fillStyle = INK.leather; g.strokeStyle = INK.edge; g.lineWidth = 3;
  g.beginPath(); g.moveTo(-52, 0); g.bezierCurveTo(-34, -38, 34, -38, 52, 0); g.bezierCurveTo(34, 38, -34, 38, -52, 0); g.fill(); g.stroke();
  g.fillStyle = INK.leatherHi; g.globalAlpha = 0.6; g.beginPath(); g.ellipse(-12, -13, 21, 6, -0.1, 0, 7); g.fill(); g.globalAlpha = 1;
  g.strokeStyle = INK.chalk; g.lineWidth = 5;
  for (const s of [-1, 1]) { g.beginPath(); g.moveTo(s * 36, -17); g.quadraticCurveTo(s * 43, 0, s * 36, 17); g.stroke(); }
  g.fillStyle = '#fff'; for (const s of [-1, 1]) { g.beginPath(); g.arc(s * 12, -10, 8.5, 0, 7); g.fill(); }
  g.fillStyle = '#111'; for (const s of [-1, 1]) { g.beginPath(); g.arc(s * 12 + look[0] * 4, -10 + look[1] * 4, 3.9, 0, 7); g.fill(); }
  g.strokeStyle = '#2a1708'; g.lineWidth = 3.4; g.lineCap = 'round';
  const w = mood === 'worry' ? -5 : mood === 'ooh' ? -2 : 4;
  for (const s of [-1, 1]) { g.beginPath(); g.moveTo(s * 22, -23 + (mood === 'worry' ? 4 : -2)); g.lineTo(s * 6, -23 + w); g.stroke(); }
  g.beginPath();
  if (mood === 'ooh') { g.fillStyle = '#2a1708'; g.ellipse(0, 13, 5, 6, 0, 0, 7); g.fill(); } else if (mood === 'worry') { g.moveTo(-10, 16); g.quadraticCurveTo(0, 8, 10, 16); g.stroke(); } else { g.moveTo(-12, 9); g.quadraticCurveTo(2, 20, 13, 7); g.stroke(); }
  g.restore();
}
/** A plain little football: the ball that drops. */
export function drawBall(g, x, y, r, turn) {
  g.save(); g.translate(x, y); g.rotate(turn);
  g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(1, r * 0.35, r * 1.1, r * 0.72, 0, 0, 7); g.fill();
  g.fillStyle = INK.leatherHi; g.strokeStyle = '#3a1d0a'; g.lineWidth = 1;
  g.beginPath(); g.moveTo(-r * 1.3, 0); g.bezierCurveTo(-r * 0.8, -r * 1.05, r * 0.8, -r * 1.05, r * 1.3, 0); g.bezierCurveTo(r * 0.8, r * 1.05, -r * 0.8, r * 1.05, -r * 1.3, 0); g.fill(); g.stroke();
  g.strokeStyle = INK.chalk; g.lineWidth = Math.max(1, r * 0.17);
  g.beginPath(); g.moveTo(-r * 0.45, -r * 0.15); g.lineTo(r * 0.45, -r * 0.15);
  for (const k of [-0.28, 0, 0.28]) { g.moveTo(r * k, -r * 0.36); g.lineTo(r * k, r * 0.06); }
  g.stroke(); g.restore();
}
/** A canvas that follows its box, sharp up to 2x. draw() runs on every size change (call size() once to begin); frame(fn) runs fn(ms since the last frame) until it says false. */
export function stage(host, draw) {
  const c = document.createElement('canvas'), g = c.getContext('2d');
  c.setAttribute('aria-hidden', 'true'); c.style.cssText = 'display:block;width:100%;height:100%';
  host.appendChild(c);
  const s = { c, g, w: 0, h: 0, raf: 0 };
  s.size = () => {
    const w = host.clientWidth, h = host.clientHeight, d = Math.min(2, globalThis.devicePixelRatio || 1);
    if (!w || !h || (w === s.w && h === s.h && s.d === d)) return;
    s.w = w; s.h = h; s.d = d; c.width = Math.round(w * d); c.height = Math.round(h * d); g.setTransform(d, 0, 0, d, 0, 0);
    draw(true);
  };
  s.frame = fn => {
    cancelAnimationFrame(s.raf);
    let was = performance.now();
    const go = now => { const more = fn(Math.min(100, now - was), now); was = now; s.raf = more ? requestAnimationFrame(go) : 0; };
    s.raf = requestAnimationFrame(go);
  };
  if (globalThis.ResizeObserver) new ResizeObserver(s.size).observe(host);
  return s;
}
/** The height for the picture, so everything down to the button is on one screen: what the window has, less what's above and below it. */
export function fitView(view, button, lo, hi) {
  const box = n => n.getBoundingClientRect(), panel = view.closest('.cz-panel'), tabs = document.querySelector('.cz-tabs'), hero = document.querySelector('.cz-hero');
  if (!panel || !tabs || !hero || !view.offsetParent) return;
  const rest = hero.offsetHeight + tabs.offsetHeight + 14 + (box(view).top - box(panel).top) + (box(button).bottom - box(view).bottom);
  view.style.height = `${Math.round(Math.min(hi, Math.max(lo, innerHeight - rest)))}px`;
}
export function css(id, text) {
  if (document.getElementById(id)) return;
  const s = document.createElement('style'); s.id = id; s.textContent = text; document.head.appendChild(s);
}
/** The styles both games share. */
export const GAME_CSS = `
.lg{max-width:30rem;margin:0 auto}
.lg-view{position:relative;overflow:hidden;border-radius:var(--cz-r,10px);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:#0b1a14}
.lg-msg{min-height:1.5rem;margin:.3rem 0;text-align:center;font:500 1rem/1.5 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6);font-variant-numeric:tabular-nums;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.lg-msg.w{color:var(--cz-win,#7cc48a)}
.lg-row{display:flex;gap:.35rem;align-items:stretch;margin:0 0 .35rem}
.lg-seg{display:flex;flex:1 1 0;border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));border-radius:var(--cz-r-sm,6px);overflow:hidden}
.lg-seg button{flex:1 1 0;min-width:0;min-height:40px;padding:0 .15rem;border:0;background:transparent;cursor:pointer;color:var(--cz-ivory,#efe8d6);font:500 .85rem 'Oswald',sans-serif;letter-spacing:.02em}
.lg-seg button[aria-pressed="true"]{background:var(--cz-ivory,#efe8d6);color:#17130a}
.lg .cz-btn{margin-top:.4rem;font-variant-numeric:tabular-nums}
.lg-note{margin:.5rem 0 0;text-align:center;font-size:.8rem;line-height:1.4;color:var(--cz-muted,#a29d8e)}
.lg-note b{color:var(--cz-ivory,#efe8d6);font-weight:500}
.lg-odds{margin-top:.6rem;border:1px solid var(--cz-line,rgba(233,222,193,.14));border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);padding:.2rem .75rem}
.lg-odds summary{min-height:44px;display:flex;align-items:center;cursor:pointer;font:500 .85rem 'Oswald',sans-serif;letter-spacing:.05em;color:var(--cz-ivory,#efe8d6)}
.lg-odds table{width:100%;border-collapse:collapse;font-size:.82rem;font-variant-numeric:tabular-nums;color:var(--cz-ivory,#efe8d6)}
.lg-odds :is(td,th){padding:.3rem .2rem;border-top:1px solid var(--cz-line,rgba(233,222,193,.14));text-align:right;font-weight:400}
.lg-odds :is(td,th):first-child{text-align:left;color:var(--cz-muted,#a29d8e)}
.lg-odds p{margin:.5rem 0;font-size:.82rem;line-height:1.45;color:var(--cz-muted,#a29d8e)}
@media (max-width:480px){.lg-msg{margin:.1rem 0}.lg-row{margin-bottom:.25rem}.lg .cz-btn{margin-top:.25rem;min-height:48px}}
`;
