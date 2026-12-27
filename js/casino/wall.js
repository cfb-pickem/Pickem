// js/casino/wall.js: the lobby's two reasons to look in: today's Ten (ten.js plays it) and the House Records.
//
// Both come from one call, casino_wall(): when the lobby opens, after a hand of the Ten that ends the run, when a round of
// mine beats a mark on the wall, and every five minutes while the lobby is up. Nothing here sends a message to anybody.
// Each half can be switched off on its own (tools/casino/fun.sh); off = not drawn.
import { fmt } from './ui.js';
import { every } from './pulse.js';
import { afterReveal } from './hold.js';

const CSS = `
.cw-ten{display:flex;align-items:center;gap:.75rem;margin:0 0 .75rem;padding:.6rem .75rem;border-radius:var(--cz-r,10px);
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.cw-ten[hidden],.cw-rec[hidden]{display:none}
.cw-ten>div{flex:1 1 auto;min-width:0}
.cw-ten h2,.cw-rec h2{margin:0;font:600 1rem/1.15 'Oswald',sans-serif;letter-spacing:.05em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.cw-ten p{margin:.2rem 0 0;font-size:.82rem;line-height:1.35;color:var(--cz-ivory,#efe8d6)}
.cw-ten p.cw-last{color:var(--cz-muted,#a29d8e)}
.cw-ten button{flex:0 0 auto;min-width:5rem;min-height:44px;padding:0 1rem;border:0;border-radius:var(--cz-r-sm,6px);cursor:pointer;
  font:600 .85rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:#17130a;background:var(--cz-brass,#c9a24a)}
.cw-ten.is-done{border-color:var(--cz-line,rgba(233,222,193,.14))}
.cw-ten.is-done button{background:transparent;color:var(--cz-ivory,#efe8d6);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6))}
.cw-rec{margin:0 0 .75rem;padding:.6rem .75rem;border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.cw-rec p{margin:.4rem 0 0;font-size:.75rem;color:var(--cz-muted,#a29d8e)}
.cw-rec table{width:100%;margin-top:.35rem;border-collapse:collapse;table-layout:fixed}
.cw-rec th{padding:.15rem .25rem;text-align:left;font:500 .68rem/1.2 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.cw-rec thead th:first-child{width:36%}
.cw-rec tbody th{padding-left:0;font:400 .8rem/1.25 'Roboto',sans-serif;letter-spacing:0;text-transform:none;color:var(--cz-ivory,#efe8d6)}
.cw-rec td{padding:.35rem .25rem;vertical-align:top;font-size:.75rem;line-height:1.25;color:var(--cz-muted,#a29d8e);overflow-wrap:anywhere}
.cw-rec tbody tr{border-top:1px solid var(--cz-line,rgba(233,222,193,.14))}
.cw-rec td b{display:block;font:600 1rem/1.15 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-ivory,#efe8d6)}
.cw-rec td.is-me b,.cw-rec td.is-me{color:var(--cz-brass-hi,#dfbd6e)}
`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const ordinal = n => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
const list = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

const st = { data: null, casino: null, open: null, busy: null };
export const wall = () => st.data;

/** Read the wall again and draw it. Two asks at once share one request. */
export function loadWall() {
  st.busy = st.busy || st.casino.rpc('casino_wall').then(d => { st.data = d; draw(); return d; }).finally(() => { st.busy = null; });
  return st.busy;
}
/** The Ten's own answers carry its view (ten.js). */
export function setTen(ten) { if (st.data) { st.data.ten = ten; draw(); } }

/** Pure: the lobby row, in words: [line, button]. */
export function tenLine(t) {
  const n = t.finished, played = n ? ` ${n === 1 ? 'One player has' : `${n} players have`} finished today.` : '';
  if (!t.me || (!t.me.hand_no && !t.me.done)) return [`Ten hands of blackjack, the same cards for everybody. Most points takes the day.${played}`, 'Play'];
  if (!t.me.done) return [`${fmt(t.me.stack)} points with ${t.rules.hands - t.me.log.length} to play.${played}`, 'Finish'];
  const mine = (t.board || []).find(b => b.me);
  return [mine && t.finished > 1 ? `You're ${ordinal(mine.place)} of ${t.finished} today with ${fmt(t.me.stack)} points.`
    : `You finished with ${fmt(t.me.stack)} points. First one in today.`, 'Board'];
}
/** Pure: who won the last one. */
export const lastLine = l => (!l ? '' : `${l.yesterday ? "Yesterday's" : 'The last'} winner${l.winners.length > 1 ? 's' : ''}: ${list(l.winners)}, ${fmt(l.score)}.`);

const LABELS = { ten: "Picky's Ten, best score", bj_streak: 'Blackjack wins in a row', slot_x: 'Biggest slot hit', big_win: 'Biggest single win', bj_cards: 'Most cards in a winning hand' };
// machines.js has the full machines; it only loads with the Slots tab
const MACHINES = { classic: "Picky's Classic", tailgate: 'Tailgate Inferno', goldrush: "Prospector's Gold", neon: 'Neon 7s' };
const GAMES = { blackjack: 'blackjack', slots: 'slots', roulette: 'roulette', craps: 'craps', poker: 'video poker', hunt: 'Fourth and Long Island', caper: 'Creative Accounting' };
/** Pure: a mark's number and what it was on. */
export function markText(m) {
  const v = Number(m.value);
  if (m.key === 'slot_x') return [`${v >= 100 ? fmt(Math.round(v)) : v}x the bet`, MACHINES[m.detail?.machine] || ''];
  if (m.key === 'big_win') return [fmt(v), GAMES[m.detail?.game] || ''];
  if (m.key === 'bj_cards') return [`${v} cards`, ''];
  return [fmt(v), ''];
}

function draw() {
  const { ten, records } = st.data || {};
  const tenEl = document.getElementById('cz-ten'), recEl = document.getElementById('cz-records');
  if (tenEl) {
    tenEl.hidden = !ten?.on;
    if (ten?.on) {
      const [line, label] = tenLine(ten), last = lastLine(ten.last);
      tenEl.className = `cw-ten${ten.me?.done ? ' is-done' : ''}`;
      tenEl.innerHTML = `<div><h2>Picky's Ten</h2><p data-testid="ten-line">${line}</p>${last ? `<p class="cw-last" data-testid="ten-last">${esc(last)}</p>` : ''}</div>
        <button type="button" data-testid="ten-open">${label}</button>`;
      tenEl.querySelector('button').addEventListener('click', () => st.open('ten', { scroll: true }));
    }
  }
  if (recEl) {
    recEl.hidden = !records?.on;
    if (records?.on) {
      const by = (p, k) => records.marks.find(m => m.period === p && m.key === k);
      const cell = m => {
        if (!m) return '<td>Nobody yet</td>';
        const [n, on] = markText(m);
        return `<td class="${m.me ? 'is-me' : ''}"><b>${n}</b>${esc(m.me ? 'You' : m.name)}${on ? `, ${esc(on)}` : ''}</td>`;
      };
      const keys = Object.keys(LABELS).filter(k => k !== 'ten' || ten?.on);
      recEl.innerHTML = `<h2>House records</h2><table><thead><tr><th scope="col"><span class="sr-only">Record</span></th><th scope="col">This week</th><th scope="col">All time</th></tr></thead><tbody>
        ${keys.map(k => `<tr data-testid="record-${k}"><th scope="row">${LABELS[k]}</th>${cell(by('week', k))}${cell(by('all', k))}</tr>`).join('')}</tbody></table><p>Bets of 100 and up. The week starts over on Monday.</p>`;
    }
  }
}

// ---------- a record of mine ----------
/** Pure: what my newest rounds could have set (the server's casino_record_marks decides; this only says when to ask). */
export function couldBe(game, rows) {
  const r = rows[0], out = {};
  if (!r || Number(r.bet) < 100) return out;
  const net = Number(r.payout) - Number(r.bet);
  if (net >= 1000) out.big_win = net;
  if (game === 'slots') out.slot_x = Number(r.payout) / Number(r.bet);
  if (game === 'blackjack' && net > 0) {
    let n = 0;
    for (const x of rows) { const d = Number(x.payout) - Number(x.bet); if (Number(x.bet) < 100) continue; if (d < 0) break; if (d > 0) n++; }
    if (n >= 2) out.bj_streak = n;
    out.bj_cards = Math.max(0, ...(r.summary?.hands || []).filter(h => h.result === 'win').map(h => h.cards?.length || 0));
  }
  return out;
}
const SAY = { bj_streak: v => `${v} blackjack wins in a row`, slot_x: (v, t) => t[0], big_win: (v, t) => `${t[0]} in one ${t[1] ? `win at ${t[1]}` : 'win'}`, bj_cards: v => `a winning hand with ${v} cards` };
async function check({ detail: { game, rows, round } }) {
  const rec = st.data?.records;
  if (!round || !rec?.on || !rows?.length) return;
  const at = (marks, k, p) => marks.find(m => m.key === k && m.period === p);
  const beat = Object.entries(couldBe(game, rows)).filter(([k, v]) => v > Number(at(rec.marks, k, 'week')?.value || 0));
  if (!beat.length) return;
  const was = rec.marks;
  const now = await loadWall().catch(() => null);
  if (!now?.records?.on) return;
  const got = now.records.marks.filter(m => m.me && !(at(was, m.key, m.period)?.me && Number(at(was, m.key, m.period).value) >= Number(m.value)) && SAY[m.key]);
  // Said once: when it's an all-time one, or when I take a week's mark off somebody. My own week getting better by one stays quiet.
  const best = got.find(m => m.period === 'all') || got.find(m => at(was, m.key, 'week') && !at(was, m.key, 'week').me);
  if (!best) return;
  const text = SAY[best.key](Number(best.value), markText(best));
  afterReveal('record', () => st.casino.notify({ key: 'record', text: `${best.period === 'all' ? 'All-time record' : 'Record this week'}: ${text}` }), { hand: true });
}

export function startWall(casino, { openTab }) {
  st.casino = casino; st.open = openTab;
  const s = document.createElement('style');
  s.textContent = CSS;
  document.head.appendChild(s);
  const inLobby = () => document.body.dataset.czTab === 'leaderboard';
  const look = () => loadWall().catch(() => { /* the lobby works without it */ });
  look();
  every(300000, () => { if (inLobby()) look(); });
  let at = Date.now();
  document.querySelector('[data-tab="leaderboard"]')?.addEventListener('click', () => { if (Date.now() - at > 15000) { at = Date.now(); look(); } });
  document.addEventListener('casino:history', check);
}
