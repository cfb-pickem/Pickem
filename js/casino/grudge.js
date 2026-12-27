// js/casino/grudge.js: Grudge Match (docs/casino.md, "Grudge Match"). You against one friend, ten rounds each, whenever each of you plays.
//
// Rounds count in bets, not chips: a won hand is +1, a lost one -1, a slot that pays 5x is +4. So 1,000 chips plays 5 million even.
// Postgres keeps the card (casino_grudge_*, a trigger on the rounds people play anyway): no bet, odds or balance changes here.
// The other card stays face down past your own round. This file loads only while it's on (shell.js, the stamp in casino_status)
// and asks for the rest only when the stamp moves, after a round of a match, or when the other player's page says so.
// Off: tools/casino/friends.sh off grudge.
import { afterReveal } from './hold.js';
import { face } from './live.js';
import { reducedMotion, sleep } from './pace.js';
import { scheduleClick, fanfare } from '../slotsound.js';   // silent unless casino sound is on

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Pure: +2, -1.5, 0. */
export const pts = n => { const x = Math.round(Number(n || 0) * 10) / 10; return (x > 0 ? '+' : '') + x.toLocaleString('en-US'); };
export const GAMES = { any: 'Any game', blackjack: 'Blackjack', slots: 'Slots', roulette: 'Roulette', race: 'Horses' };
const TAB = { blackjack: 'blackjack', slots: 'slots', roulette: 'tables/roulette', race: 'racing' };
const UNIT = { any: 'rounds', blackjack: 'hands', slots: 'spins', roulette: 'spins', race: 'races' };
// What goes with it. The number is stored, the words live here: add at the end.
export const LINES = ['Ten rounds. Bring a chair.', "I've seen your picks. This will be quick.", 'Loser explains it to the group.', "I'll spot you nothing.",
  'Somebody has to teach you this game.', "I'm playing this one left-handed.", "Clear ten minutes. You won't need all of them.", 'Picky already has you losing.'];
/** Pure: "ten hands of blackjack", "five races", "ten rounds of anything". */
export const what = g => (g.game === 'race' ? 'five races' : `ten ${UNIT[g.game]}${g.game === 'any' ? ', any game' : g.game === 'slots' ? ' on the slots' : ` of ${GAMES[g.game].toLowerCase()}`}`);
const cls = n => (n > 0 ? 'w' : n < 0 ? 'l' : '');
const until = at => new Date(at).toLocaleString([], { weekday: 'short', hour: 'numeric' });

/** Pure: the lobby row for a view: {line, sub, button, act}. The most pressing thing only. */
export function lobbyRow(v) {
  const p = v.playing, inc = v.incoming[0], w = v.waiting[0], r = v.recent[0];
  if (p) {
    const left = p.need - p.me.n, them = p.them;
    return { line: p.me.n ? `You're at ${pts(p.me.pts)} with ${left} to play.` : `${p.opp ? `You and ${p.opp}` : "It's up"}: ${what(p)}. Your first one starts it.`,
      sub: !p.opp ? 'Nobody took it yet. Play your card, it waits for them.' : !them ? `${p.opp} hasn't answered yet. Play your card, it waits for them.`
        : them.n ? `${p.opp} was at ${pts(them.pts)} after ${them.n}.` : them.done ? `${p.opp}'s card is in, face down.` : `${p.opp} is in.`, button: 'Card', act: 'card' };
  }
  if (inc) return { line: `${inc.opp} wants ${inc.named ? 'you' : 'somebody'}: ${what(inc)}.`, sub: `"${LINES[inc.line] || LINES[0]}"`, button: 'Take it', act: 'take', id: inc.id, no: true };
  if (w) return { line: `Your card's in at ${pts(w.me.pts)}.`, sub: w.opp ? `${w.opp} has until ${until(w.ends_at)}.` : `Up for anybody until ${until(w.ends_at)}.`, button: 'Another', act: 'new' };
  if (r) return { line: r.won === 'tie' ? `You and ${r.opp} tied at ${pts(r.me.pts)}.` : `${r.won === 'me' ? 'You beat' : 'You lost to'} ${r.opp}, ${pts(r.me.pts)} to ${pts(r.them.pts)}.`, sub: series(v, r), button: 'Rematch', act: 'new', team: r.team, game: r.game };
  return { line: 'You against one friend, ten rounds each.', sub: 'It counts bets, not chips. 1,000 plays 5 million even.', button: 'Start', act: 'new' };
}
/** Pure: "All time: Ackbar 3, Chuck P 2." for the two in this match. */
export function series(v, g) {
  const r = v.rivals.find(x => x.mine && (x.a === g.opp || x.b === g.opp));
  if (!r) return '';
  const [mine, theirs] = r.a === g.opp ? [r.bw, r.aw] : [r.aw, r.bw];
  return `All time: you ${mine}, ${g.opp} ${theirs}${r.ties ? `, ${r.ties} tied` : ''}.`;
}

const CSS = `
.cg{display:flex;align-items:center;gap:.75rem;margin:0 0 .75rem;padding:.6rem .75rem;border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.cg[hidden]{display:none}.cg.is-up{border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
.cg>div{flex:1 1 auto;min-width:0}
.cg h2{margin:0;font:600 1rem/1.15 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.cg p{margin:.2rem 0 0;font-size:.82rem;line-height:1.35;color:var(--cz-ivory,#efe8d6);overflow-wrap:anywhere}.cg p+p{color:var(--cz-muted,#a29d8e)}
.cg>.cg-b{flex:0 0 auto;display:flex;flex-direction:column;gap:.35rem}
.cg-b button{min-width:5rem;min-height:44px;padding:0 .7rem;white-space:nowrap;border-radius:var(--cz-r-sm,6px);cursor:pointer;font:600 .85rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase;
  background:transparent;color:var(--cz-ivory,#efe8d6);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.cg.is-up .cg-b button:first-child{border:0;color:#17130a;background:var(--cz-brass,#c9a24a)}
.cg-pill{font-variant-numeric:tabular-nums}   /* the chest tag's place and look (daily.js) */
.cg-card{text-align:left}
.cg-card h2{text-align:center}
.cg-card label,.cg-card h3{display:block;margin:.8rem 0 .3rem;font:500 .75rem/1.2 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.cg-pick{display:flex;flex-wrap:wrap;gap:.35rem}
.cg-pick button{min-height:44px;padding:0 .75rem;border-radius:var(--cz-r-sm,6px);border:1px solid var(--cz-line,rgba(233,222,193,.14));background:var(--cz-panel-2,#1a201c);color:var(--cz-ivory,#efe8d6);font:500 .9rem 'Oswald',sans-serif;cursor:pointer}
.cg-pick button[aria-pressed="true"]{background:var(--cz-ivory,#efe8d6);color:#17130a;border-color:var(--cz-ivory,#efe8d6)}
.cg-line{display:flex;align-items:center;gap:.6rem;width:100%;min-height:48px;padding:.4rem .75rem;text-align:left;border-radius:var(--cz-r-sm,6px);border:1px dashed var(--cz-line-strong,rgba(201,162,74,.6));background:none;color:var(--cz-ivory,#efe8d6);font:400 .95rem/1.3 'Roboto',sans-serif;cursor:pointer}
.cg-line span:first-child{flex:1}.cg-line span:last-child{flex:none;font:500 .7rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.cg-card p.cg-how{margin:.8rem 0 0;font-size:.82rem;line-height:1.45;color:var(--cz-muted,#a29d8e)}
.cg-card .cz-err{min-height:0;text-align:center}
.cg-x{display:block;width:100%;min-height:44px;margin-top:.35rem;border:0;background:none;color:var(--cz-muted,#a29d8e);font-size:.9rem;text-decoration:underline;cursor:pointer}
.cg-vs{display:grid;grid-template-columns:1fr auto 1fr;align-items:start;gap:.5rem;margin:.6rem 0 .2rem;text-align:center;font:600 1rem/1.15 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6)}
.cg-vs i{font:600 .8rem/52px 'Oswald',sans-serif;font-style:normal;letter-spacing:.1em;color:var(--cz-muted,#a29d8e)}
.cg-face{display:flex!important;width:52px;height:52px;margin:0 auto .3rem;font-size:1.1rem}
.cg-vs b{display:block;font:600 2.3rem/1.1 'Oswald',sans-serif;font-variant-numeric:tabular-nums}
.cg-vs .w,.cg-cells .w{color:var(--cz-win,#7cc48a)}.cg-vs .l,.cg-cells .l{color:var(--cz-loss,#e07b6e)}
.cg-row{margin:.5rem 0 0;font:500 .7rem/1.2 'Oswald',sans-serif;letter-spacing:.06em;color:var(--cz-muted,#a29d8e)}
.cg-cells{display:grid;grid-template-columns:repeat(var(--n),1fr);gap:.2rem;margin:.2rem 0 0}
.cg-cells span{min-width:0;padding:.35rem 0;border-radius:4px;text-align:center;font:500 .72rem/1.1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-ivory,#efe8d6);background:var(--cz-panel-2,#1a201c);overflow:hidden}
.cg-cells .down{background:repeating-linear-gradient(45deg,#7a1f24 0 4px,#8e2626 4px 8px);color:transparent}
.cg-cells .in{animation:cgIn .28s ease-out both}
@keyframes cgIn{from{transform:rotateY(90deg)}}
.cg-end{min-height:4.6rem;margin-top:.7rem;text-align:center}
.cg-end strong{display:block;font:700 1.9rem/1.1 'Oswald',sans-serif;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.cg-end.in strong{animation:cgEnd .45s cubic-bezier(.2,1.5,.4,1) both}
@keyframes cgEnd{from{opacity:0;transform:scale(1.7)}}
.cg-end p{margin:.3rem 0 0;font-size:.9rem;color:var(--cz-muted,#a29d8e)}
.cg-riv{width:100%;border-collapse:collapse;font:500 .92rem/1.2 'Oswald',sans-serif;color:var(--cz-ivory,#efe8d6)}
.cg-riv td{padding:.4rem .2rem;border-top:1px solid var(--cz-line,rgba(233,222,193,.14))}.cg-riv td:nth-child(2){text-align:center;font-variant-numeric:tabular-nums;white-space:nowrap}.cg-riv td:last-child{text-align:right}
.cg-riv .is-me td{color:var(--cz-brass-hi,#dfbd6e)}
@media (prefers-reduced-motion:reduce){.cg-cells .in,.cg-end.in strong{animation:none}}
`;

let calling = null, casino = null, v = null, stamp = null, asking = null, again = false, modal = null, pill = null;
const KEY = 'cz-grudge-told';
const told = id => { try { return JSON.parse(localStorage.getItem(KEY) || '[]').includes(id); } catch (e) { return false; } };
const tell = id => { try { const a = JSON.parse(localStorage.getItem(KEY) || '[]'); if (!a.includes(id)) localStorage.setItem(KEY, JSON.stringify([...a, id].slice(-60))); } catch (e) { /* private mode: it may say it twice */ } };

/** Every diamond view (shell.js): the stamp moved, so there's something new. */
export function grudgeUpdate(d, api) {
  if (!casino) start(api);
  if (d.grudge == null) { v = null; draw(); return; }
  if (d.grudge !== stamp) load();
}
function start(api) {
  casino = api;
  const s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s);
  // a round of mine ended: it may be on the card
  document.addEventListener('casino:history', e => { if (e.detail.round && v?.playing && ['any', e.detail.game].includes(v.playing.game)) load(); });
  let t = 0;
  document.addEventListener('casino:grudge', () => { clearTimeout(t); t = setTimeout(load, 400); });   // the other one's page (presence.js)
}
// Two asks at once share one; what it says waits for the round on screen (it would give the hand away).
function load() {
  if (asking) { again = true; return asking; }
  asking = casino.rpc('casino_grudge_state').then(n => afterReveal('grudge', () => take(n), { hand: true }), () => { /* the next stamp asks again */ })
    .finally(() => { asking = null; if (again) { again = false; load(); } });
  return asking;
}
const nudge = name => { if (name) casino.nudge?.(name); };

function take(n, { quiet = false } = {}) {
  const was = v; v = n.on ? n : null; stamp = n.on ? n.stamp : null;
  draw();
  if (calling && (!v || v.playing)) { calling.close(); calling = null; }   // answered some other way
  if (!v) return;
  const p = was?.playing, now = p && (v.playing?.id === p.id ? v.playing : [...v.waiting, ...v.recent].find(g => g.id === p.id));
  if (modal?.dataset.kind === 'card' && v.playing) openCard();
  // a round just went on my card
  if (now && now.me && now.me.n > p.me.n) {
    if (now.state === 'done') { nudge(now.opp); showResult(now); return; }
    if (now.state === 'waiting') { nudge(now.opp); casino.notify({ key: 'grudge', text: `Your card's in: ${pts(now.me.pts)}`, detail: now.opp ? `${now.opp} has until ${until(now.ends_at)}.` : 'Now somebody has to take it.', testid: 'grudge-notice' }); return; }
    const x = now.me.log[now.me.n - 1];
    casino.notify({ key: 'grudge', ttl: 2600, text: `Round ${now.me.n}: ${pts(x.p)}. You ${pts(now.me.pts)}${now.them?.n === now.me.n ? `, ${now.opp} ${pts(now.them.pts)}` : ''}`, testid: 'grudge-notice' });
    return;
  }
  if (quiet) return;
  // news, once each: a result I haven't seen, or somebody calling me out by name
  const r = v.recent.find(g => !told(`r${g.id}`) && Date.now() - new Date(g.at) < 2 * 864e5);
  if (r) { tell(`r${r.id}`); casino.notify({ key: `grudge-r${r.id}`, text: `You and ${r.opp}: the cards are in`, ttl: 15000, testid: 'grudge-notice', action: { label: 'See it', testid: 'grudge-see', run: () => { showResult(r); } } }); return; }
  const i = v.playing ? null : v.incoming.find(g => g.named && !told(`i${g.id}`));
  if (i) { tell(`i${i.id}`); calling = casino.notify({ key: `grudge-i${i.id}`, text: `${i.opp} wants a grudge match`, detail: `${what(i).replace(/^./, c => c.toUpperCase())}. "${LINES[i.line] || LINES[0]}"`, ttl: 15000, testid: 'grudge-notice', action: { label: 'Take it', testid: 'grudge-take-now', run: () => move('casino_grudge_take', { p_id: i.id }, i.opp) } }); }
}

async function move(fn, args, name) {
  try {
    take(await casino.rpc(fn, args), { quiet: true });
    nudge(name);
    if (fn === 'casino_grudge_take' || fn === 'casino_grudge_start') openCard();
    return true;
  } catch (e) { casino.toast(e.message); load(); return false; }
}

function draw() {
  const el = document.getElementById('cz-grudge');
  if (!el) return;
  el.hidden = !v;
  const p = v?.playing;
  if (!p) { pill?.remove(); pill = null; } else {
    if (!pill) { pill = document.createElement('button'); pill.type = 'button'; pill.className = 'czs-flame is-ready cg-pill'; pill.dataset.testid = 'grudge-pill'; pill.addEventListener('click', openCard); document.querySelector('.cz-bal')?.appendChild(pill); }
    pill.innerHTML = `<span class="czs-long">Match </span>${p.me.n}/${p.need} ${pts(p.me.pts)}`;
    pill.setAttribute('aria-label', `Grudge Match: ${p.me.n} of ${p.need} played, you're at ${pts(p.me.pts)}`);
  }
  if (!v) return;
  const r = lobbyRow(v);
  el.className = `cg${v.playing || v.incoming.length ? ' is-up' : ''}`;
  el.innerHTML = `<div><h2>Grudge Match</h2><p data-testid="grudge-line">${esc(r.line)}</p>${r.sub ? `<p data-testid="grudge-sub">${esc(r.sub)}</p>` : ''}</div>
    <div class="cg-b"><button type="button" data-testid="grudge-go">${r.button}</button>${r.no ? '<button type="button" data-testid="grudge-pass">No thanks</button>' : ''}</div>`;
  el.querySelector('[data-testid="grudge-go"]').addEventListener('click', ev => {
    if (r.act === 'card') openCard(); else if (r.act === 'new') openNew(r); else { ev.target.disabled = true; move('casino_grudge_take', { p_id: r.id }, v.incoming[0].opp).then(() => draw()); }
  });
  el.querySelector('[data-testid="grudge-pass"]')?.addEventListener('click', ev => { ev.target.disabled = true; move('casino_grudge_pass', { p_id: r.id }); });
}

// ---------- the sheet ----------
function close() { if (!modal) return; const back = modal.back; modal.remove(); modal = null; removeEventListener('keydown', onKey); back?.focus?.({ preventScroll: true }); }
const onKey = e => { if (e.key === 'Escape') close(); };
function sheet(kind, html) {
  const back = modal ? modal.back : document.activeElement;
  if (modal) { modal.remove(); modal = null; } else addEventListener('keydown', onKey);
  const m = modal = document.createElement('div');
  m.back = back; m.className = 'cz-modal'; m.dataset.kind = kind; m.dataset.testid = `grudge-${kind}`;
  m.innerHTML = `<div class="cz-card cg-card" role="dialog" aria-modal="true" aria-label="Grudge Match" tabindex="-1">${html}</div>`;
  m.addEventListener('click', e => { if (e.target === m || e.target.closest('[data-close]')) close(); });
  document.body.appendChild(m);
  m.firstElementChild.focus({ preventScroll: true });
  return m;
}
const rivals = () => (v.rivals.length ? `<h3>The record</h3><table class="cg-riv" data-testid="grudge-rivals"><tbody>${v.rivals.map(r => `<tr class="${r.mine ? 'is-me' : ''}"><td>${esc(r.a)}</td><td>${r.aw} to ${r.bw}</td><td>${esc(r.b)}</td></tr>`).join('')}</tbody></table>` : '');

export function openNew({ team = null, game = 'any' } = {}) {
  let t = team, g = GAMES[game] ? game : 'any', l = Math.floor(Math.random() * LINES.length);
  const m = sheet('new', `<h2>Grudge Match</h2>
    <h3>Who</h3><div class="cg-pick" data-k="team">${[{ team: '', name: 'Anybody' }, ...v.players].map(p => `<button type="button" data-v="${p.team}" aria-pressed="${String(p.team) === String(t ?? '')}">${esc(p.name)}</button>`).join('')}</div>
    <h3>At what</h3><div class="cg-pick" data-k="game">${Object.entries(GAMES).filter(([k]) => !TAB[k] || !casino.closed(TAB[k].split('/')[0])).map(([k, n]) => `<button type="button" data-v="${k}" aria-pressed="${k === g}">${n}</button>`).join('')}</div>
    <h3>Say something</h3><button type="button" class="cg-line" data-testid="grudge-line-pick"><span>${LINES[l]}</span><span>Another</span></button>
    <p class="cg-how">Ten rounds each (five at the horses). It counts bets, not chips: win a hand and it's +1, lose it and it's -1, a slot that pays 5x is +4. Best total wins. Bets of 100 and up count, your chips win and lose like always, and there's no prize but the record.</p>
    <div class="cz-err" role="alert"></div>
    <button type="button" class="cz-btn" data-testid="grudge-send">Start it</button><button type="button" class="cg-x" data-close>Not now</button>${rivals()}`);
  m.querySelectorAll('.cg-pick button').forEach(b => b.addEventListener('click', () => {
    const box = b.closest('.cg-pick'); box.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    if (box.dataset.k === 'team') t = b.dataset.v || null; else g = b.dataset.v;
  }));
  m.querySelector('.cg-line').addEventListener('click', e => { l = (l + 1) % LINES.length; e.currentTarget.firstElementChild.textContent = LINES[l]; });
  m.querySelector('[data-testid="grudge-send"]').addEventListener('click', async e => {
    const b = e.currentTarget; b.disabled = true;
    try {
      const n = await casino.rpc('casino_grudge_start', { p_team: t ? Number(t) : null, p_game: g, p_line: l });
      take(n, { quiet: true }); nudge(n.playing?.opp); openCard();
    } catch (err) { b.disabled = false; m.querySelector('.cz-err').textContent = err.message; }
  });
}

const cells = (g, name, log, hidden = 0) => `<div class="cg-row">${esc(name || 'Anybody')}</div><div class="cg-cells" style="--n:${g.need}">${Array.from({ length: g.need }, (_, i) => (log[i] ? `<span class="${cls(log[i].p)}">${pts(log[i].p)}</span>` : i < hidden ? '<span class="down" aria-label="face down">?</span>' : '<span>&nbsp;</span>')).join('')}</div>`;
const corner = (name, p, tid) => `<div>${face(name || '?', { cls: 'cg-face' })}${esc(name || 'Anybody')}<b class="${cls(p)}" data-testid="${tid}">${p === null ? '&nbsp;' : pts(p)}</b></div>`;

/** The match I'm in: both cards, theirs as far as mine. */
function openCard() {
  const g = v?.playing; if (!g) return;
  const t = g.them, note = !g.opp ? 'Nobody took it yet. Play yours, it waits for them.' : !t ? `${g.opp} hasn't answered yet. Play yours, it waits for them.` : t.done ? `${g.opp}'s card is in. It turns over as you play.` : `You see ${g.opp}'s rounds as you play yours.`;
  const m = sheet('card', `<h2>${GAMES[g.game]}, ${g.need} ${UNIT[g.game]}</h2>
    <div class="cg-vs">${corner('You', g.me.pts, 'grudge-me')}<i>VS</i>${corner(g.opp, t ? t.pts : null, 'grudge-them')}</div>
    ${cells(g, 'You', g.me.log)}${cells(g, g.opp, t?.log || [], t?.done ? g.need : 0)}
    <p class="cg-how" data-testid="grudge-note">${esc(note)} Until ${until(g.ends_at)}. Bets of 100 and up count.</p>
    <button type="button" class="cz-btn" data-testid="grudge-play">${g.game === 'any' ? 'Go play' : `To the ${g.game === 'race' ? 'horses' : g.game === 'slots' ? 'slots' : `${GAMES[g.game].toLowerCase()} table`}`}</button>
    <button type="button" class="cg-x" data-testid="grudge-quit">${g.me.n && t ? `Walk away (${esc(g.opp)} wins)` : 'Call it off'}</button>`);
  m.querySelector('[data-testid="grudge-play"]').addEventListener('click', () => { close(); if (TAB[g.game]) casino.openTab(TAB[g.game]); });
  const q = m.querySelector('[data-testid="grudge-quit"]');
  q.addEventListener('click', () => { q.disabled = true; close(); move('casino_grudge_quit', { p_id: g.id }, g.opp).then(ok => { if (ok) { const r = v?.recent.find(x => x.id === g.id); if (r) tell(`r${r.id}`); casino.toast(r ? `${g.opp} takes that one.` : 'Called off.'); } }); });
}

/** Both cards, round by round, then who took it. */
async function showResult(g) {
  tell(`r${g.id}`);
  const me = g.me.log, them = g.them.log, n = Math.max(me.length, them.length);
  const m = sheet('result', `<h2>${GAMES[g.game]}</h2>
    <div class="cg-vs">${corner('You', 0, 'grudge-me')}<i>VS</i>${corner(g.opp, 0, 'grudge-them')}</div>
    <div data-r="me">${cells(g, 'You', [], me.length)}</div><div data-r="them">${cells(g, g.opp, [], them.length)}</div>
    <div class="cg-end" role="status" data-testid="grudge-end"></div>
    <button type="button" class="cz-btn" data-testid="grudge-rematch">Rematch</button><button type="button" class="cg-x" data-close>Done</button>`);
  m.querySelector('[data-testid="grudge-rematch"]').addEventListener('click', () => openNew({ team: g.team, game: g.game }));
  let skip = reducedMotion(); const sum = [0, 0];
  m.firstElementChild.addEventListener('click', () => { skip = true; });
  const flip = (row, log, i, k, tid) => {
    if (!log[i]) return;
    const c = m.querySelector(`[data-r="${row}"] .cg-cells`).children[i], b = m.querySelector(`[data-testid="${tid}"]`);
    c.className = `${cls(log[i].p)} in`; c.removeAttribute('aria-label'); c.textContent = pts(log[i].p);
    sum[k] += Number(log[i].p); b.textContent = pts(sum[k]); b.className = cls(sum[k]); scheduleClick(0, 0.5, 0.4);
  };
  if (!skip) await sleep(500);
  for (let i = 0; i < n && modal === m; i++) { flip('me', me, i, 0, 'grudge-me'); if (!skip) await sleep(170); flip('them', them, i, 1, 'grudge-them'); if (!skip) await sleep(330); }
  if (modal !== m) return;
  const end = m.querySelector('.cg-end');
  const how = g.how === 'walked' ? `${g.won === 'me' ? g.opp : 'You'} walked away.` : g.how === 'time' ? `${g.won === 'me' ? g.opp : 'You'} ran out of time.` : g.won === 'tie' ? 'Nobody gets to talk.' : g.won === 'me' ? 'Picky saw it. It counts.' : 'Picky saw it. Sorry.';
  end.innerHTML = `<strong>${g.won === 'tie' ? 'A tie' : g.won === 'me' ? 'You win' : `${esc(g.opp)} wins`}</strong><p>${esc([how, series(v || { rivals: [] }, g)].filter(Boolean).join(' '))}</p>`;
  end.classList.add('in'); if (g.won === 'me') fanfare();
}
