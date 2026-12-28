// js/casino/presence.js: who's here now, and join a friend's table.
//
// WHO'S HERE (Charlie, 2026-12-13: "make it much more obvious when someone else is
// in the casino"): one Supabase Realtime presence channel for the whole floor
// (casino-floor). Each page tracks a tiny payload {name, game, table, solo, seats,
// max}: what tab it has open and, at a table game, which table. Presence lives in
// the Realtime server's memory, not in Postgres, so it costs the database nothing.
// It draws the header cluster (avatars with a live dot, tap for the list), the
// lobby strip, a count on each game tab and a "Brian just walked in" line.
//
// JOIN: one tap. A friend at a SHARED table: sit right down at it (casino_sit with
// the table id; anyone can sit at a shared table) and the screen goes there. A
// friend at their own solo table: it's theirs, so they're asked (the banner: Let in
// / No thanks, casino_join_table / casino_join_answer); the screen goes to the
// game at once and you sit down the moment they let you in. A 'join' broadcast on
// the same channel wakes the other side right away.
// Every table on screen has either its button or a short reason (2026-12-26): the
// button goes by the table everybody can see, not by the server's last answer, which
// can be a minute old. The server has the last word when it's tapped.
//
// Test players ("zz ...") and real players don't see each other (casino_is_test).
//
// PLAYING NOW (Charlie, 2026-12-23: "make it easier to play games together no matter
// what room"): blackjack, hold'em and the races each show who is at that game right
// now, at which table and from which room, with a Join. Everybody keeps their own
// room: nobody moves to sit down. At a shared table with a free seat, the people who
// are somewhere else get an Invite: a broadcast on this channel, a line with a Join
// on their screen, nothing stored and nothing sent outside the casino.
//
// casino_here (the server's check-in: join requests, seat hand-offs, Picky's view
// of who's around) now runs once a minute instead of every 4 s, every 3 s only while a
// request of mine is open, and back at 4 s if Realtime can't connect.
import { supabase } from '../supabaseClient.js';
import { every, BACKGROUND_MS } from './pulse.js';
import { face, injectLiveCss } from './live.js';
import { plate, tierOf, TIERS } from './rank.js';
import { prizeCalled } from './prizes.js';

const GAME = { blackjack: 'Blackjack', race: 'the races', holdem: "Hold'em", slots: 'the slots', poker: 'video poker' };
const TABLE = { blackjack: 'Blackjack table', race: 'race table', holdem: "Hold'em table" };
const TAB = { blackjack: 'blackjack', race: 'racing', holdem: 'poker/holdem', slots: 'slots', poker: 'poker/vp' };
const SLOW_MS = BACKGROUND_MS;   // check-in while Realtime is up, on the page's one clock
const FAST_MS = 4000;    // check-in without Realtime (the old cadence)
const ASK_MS = 3000;     // while my join request is open
const PANEL = { blackjack: 'blackjack', race: 'racing', holdem: 'holdem' };   // game -> its data-cz-game (shell.js)
const ROOM = { high: 'High Roller Room', vegas: 'Vegas', evil: "Evil Picky's", tenm: '$10M Club', club100: '$100M Club' };
const INVITE_MS = 60000;   // one invite per person a minute, both ways
const TAB_OF = { blackjack: 'blackjack', race: 'racing', holdem: 'poker', poker: 'poker', slots: 'slots', tables: 'tables' };

// casino_room_shut's reasons, short enough for a row (the rest is said when it's tapped)
const WHY = [[/10 Million/, 'Needs 10,000,000'], [/100 Million/, 'Needs 100,000,000'], [/Vegas/, 'Vegas guests only'], [/High Roller/, 'Black Diamond only'], [/Evil/, 'No guests'], [/members only/, 'Members only']];
export const isTest = name => /^zz /i.test(name || '');

const CSS = `
.czj-strip{margin:.5rem 0 .25rem;display:flex;align-items:center;gap:.5rem;overflow-x:auto;scrollbar-width:none;padding-bottom:.25rem}
.czj-strip::-webkit-scrollbar{display:none}
.czj-label{flex:none;font:500 .62rem/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.czj-dot{display:inline-block;width:.5rem;height:.5rem;border-radius:50%;background:var(--cz-win,#7cc48a);margin-right:.35rem}
.czj-who{flex:none;display:flex;align-items:center;gap:.5rem;padding:.25rem .25rem .25rem .35rem;border-radius:var(--cz-r-sm,6px);
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));color:var(--cz-ivory,#efe8d6);font-size:.82rem;white-space:nowrap}
.czj-who b{color:var(--cz-ivory,#efe8d6);font-weight:500}
.czj-who.is-high{border-color:var(--cz-line-strong,rgba(201,162,74,.6))}
.czj-join{min-height:36px;min-width:52px;padding:0 .75rem;border-radius:var(--cz-r-sm,6px);border:0;cursor:pointer;
  background:var(--cz-brass,#c9a24a);color:#17130a;font:600 .75rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.czj-join:active{background:var(--cz-brass-lo,#a8863a)}
.czj-join[disabled]{opacity:.5;cursor:default}
.czj-none{color:var(--cz-muted,#a29d8e);font-size:.8rem;white-space:nowrap}
.czj-who .lv-face{width:24px;height:24px;font-size:.58rem;position:relative;flex:none}
.czj-live{position:absolute;right:-2px;bottom:-2px;width:9px;height:9px;border-radius:50%;background:var(--cz-win,#7cc48a);border:2px solid var(--cz-panel,#131815)}
.czj-where{color:var(--cz-muted,#a29d8e)}
.cz-here{display:none;align-items:center;gap:.25rem;border:0;background:none;padding:0;cursor:pointer;color:var(--cz-ivory,#efe8d6);
  font:500 .62rem/1 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;min-height:16px}
.cz-hero.has-here .cz-here{display:inline-flex}
.cz-here .czh-avs{display:inline-flex}
.cz-here .lv-face{width:18px;height:18px;font-size:.5rem;border:1.5px solid var(--cz-panel,#131815);position:relative}
.cz-here .lv-face+.lv-face{margin-left:-6px}
.cz-here .czh-dot{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--cz-win,#7cc48a)}
.czh-pop{position:fixed;z-index:400;left:.5rem;right:.5rem;top:70px;max-width:26rem;margin:0 auto;padding:.5rem;border-radius:var(--cz-r,10px);
  background:var(--cz-panel,#131815);border:1px solid var(--cz-line,rgba(233,222,193,.14));box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));display:flex;flex-direction:column;gap:.35rem}
.czh-pop[hidden]{display:none}
.czh-pop h4{margin:0 0 .1rem;font:500 .62rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.czh-pop .czj-who{white-space:normal;justify-content:space-between}
.cz-tab{position:relative}
/* a count in the tab's top corner, clear of the label */
.cz-tabn{position:absolute;top:1px;right:1px;min-width:13px;height:13px;padding:0 3px;border-radius:999px;box-sizing:border-box;
  border:0;background:var(--cz-brass,#c9a24a);color:#17130a;
  font:600 .55rem/13px 'Oswald',sans-serif;letter-spacing:0;text-align:center;font-variant-numeric:tabular-nums}
@media (max-width:480px){
  .cz-hero.has-here .cz-title i{display:none}
  .cz-hero.has-here .cz-title{align-self:start;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  /* under the room's name or the bowl score, one short line each: the row is 26 to 28 px tall, too short for faces */
  .cz-hero .cz-here{grid-area:title;align-self:end;justify-self:start;min-width:max-content;min-height:0;line-height:12px}
  .cz-hero .czh-avs{display:none}
  body[data-cz-tab] .cz-hero.has-here .cz-title{font-size:.78rem;padding-top:1px}
}
/* the tables playing now, inside a game's own screen */
.czj-tables{display:flex;flex-direction:column;gap:.35rem;margin:0 0 .75rem}
.czj-tables.is-seated{margin:.75rem 0 0}
.czj-tables[hidden]{display:none}
.czj-tables h4{margin:.1rem 0;font:500 .7rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e);text-align:left}
.czj-tables .czj-who{white-space:normal;padding:.35rem .35rem .35rem .6rem;gap:.6rem;text-align:left;line-height:1.3}
.czj-tables .czj-what{flex:1 1 auto;min-width:0;overflow-wrap:anywhere}
.czj-tables .czj-where{display:block;font-size:.76rem}
.czj-tables .czj-avs{display:inline-flex;flex:none}
.czj-tables .lv-face+.lv-face{margin-left:-7px}
.czj-tables .czj-join,.czj-tables .czj-inv{flex:none;min-height:44px;min-width:64px}
.czj-inv{padding:0 .75rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;background:transparent;color:var(--cz-ivory,#efe8d6);
  border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));font:600 .75rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.czj-inv[disabled]{opacity:.5;cursor:default}
.czj-full{flex:none;padding:0 .6rem;font:500 .75rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-muted,#a29d8e)}
.czj-banner{position:fixed;left:50%;top:max(.5rem,env(safe-area-inset-top));transform:translateX(-50%);z-index:9000;
  width:min(30rem,calc(100vw - 1rem));padding:.75rem 1rem;border-radius:var(--cz-r,10px);background:var(--cz-panel,#131815);
  border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4));color:var(--cz-ivory,#efe8d6);
  display:flex;flex-wrap:wrap;align-items:center;gap:.5rem .75rem;animation:czj-in .25s ease-out}
@keyframes czj-in{from{transform:translate(-50%,-120%)}to{transform:translate(-50%,0)}}
@media (prefers-reduced-motion:reduce){.czj-banner{animation:none}}
.czj-banner p{flex:1 1 12rem;margin:0;font-size:.95rem;line-height:1.3}
.czj-banner p b{color:var(--cz-brass-hi,#dfbd6e);font-weight:500}
.czj-banner .czj-left{font:500 .7rem 'Oswald',sans-serif;color:var(--cz-muted,#a29d8e);letter-spacing:.08em;font-variant-numeric:tabular-nums}
.czj-banner button{min-height:44px;padding:0 1rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;font:600 .85rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.czj-yes{background:var(--cz-brass,#c9a24a);color:#17130a;border:0}
.czj-yes:active{background:var(--cz-brass-lo,#a8863a)}
.czj-no{background:transparent;color:var(--cz-ivory,#efe8d6);border:1px solid var(--cz-line,rgba(233,222,193,.14))}
`;

function injectOnce() {
  if (document.getElementById('casino-join-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-join-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The game the open tab is showing, for casino_here.
function hereGame() {
  const h = location.hash.slice(1);
  if (h.startsWith('poker/vp')) return 'poker';
  if (h.startsWith('poker')) return 'holdem';
  return { blackjack: 'blackjack', racing: 'race', slots: 'slots', leaderboard: 'leaderboard' }[h] || 'lobby';
}

const roomTag = p => (ROOM[p.room] ? ` (${ROOM[p.room]})` : '');
function whatLine(p) {
  if (p.table && p.solo) return `is playing ${GAME[p.game] || p.game} solo${roomTag(p)}`;
  if (p.table) {
    const seats = p.seats ? `, ${p.seats} of ${p.max || 6} seats` : '';
    return `is at ${TABLE[p.game] || p.game} ${p.table}${seats}${roomTag(p)}`;
  }
  if (p.game === 'race') return `is at the races${roomTag(p)}`;
  if (p.game === 'slots') return `is at the slots${roomTag(p)}`;
  if (p.game === 'tables') return `is at roulette and craps${roomTag(p)}`;
  if (p.game === 'lobby' || p.game === 'leaderboard') return `is in the lobby${roomTag(p)}`;
  return `is playing ${GAME[p.game] || p.game}${roomTag(p)}`;
}
// the tab the page is showing, for the presence payload (finer than casino_here's)
function floorGame() {
  const h = location.hash.slice(1);
  if (h.startsWith('tables')) return 'tables';
  return hereGame();
}

export function startPresence(casino, { openTab }) {
  injectOnce();
  injectLiveCss();   // the round name faces
  const strip = document.getElementById('cz-playing');
  let banner = null;
  let shownBanner = null;
  let bannerT = 0, bannerEnds = 0;
  let busy = false;
  let last = null;            // the last casino_here answer
  let me = { uid: null, name: null };
  const mySide = name => isTest(name) === casino.test();
  const invited = new Map();  // name -> when I last invited them (or they me: 'from:' + name)
  const tables = {};          // game -> { table, solo, seats, max } that my game screens reported
  let rt = new Map();         // presence key -> payload (everyone on the floor, me included)
  let calm = false;   // Realtime is up and nobody's asking: the slow check-in will do
  every(SLOW_MS, () => { if (calm) tick(); });
  let rtOk = false, synced = false, ch = null, pollT = 0, trackT = 0;
  const seenKey = 'czj-seen';
  const seen = () => { try { return sessionStorage.getItem(seenKey) || ''; } catch (_) { return ''; } };
  const markSeen = k => { try { sessionStorage.setItem(seenKey, k); } catch (_) { /* private mode */ } };
  const walkKey = 'czh-walked';
  const walked = new Set((() => { try { return JSON.parse(sessionStorage.getItem(walkKey) || '[]'); } catch (_) { return []; } })());

  // ---------- the header cluster + its list ----------
  const hero = document.querySelector('#cz-casino .cz-hero');
  const titles = hero && hero.querySelector('.cz-titles');
  const here = document.createElement('button');
  here.type = 'button';
  here.className = 'cz-here';
  here.dataset.testid = 'casino-here';
  here.setAttribute('aria-label', "Who's here now");
  if (titles) titles.insertBefore(here, titles.querySelector('.cz-says'));
  const pop = document.createElement('div');
  pop.className = 'czh-pop';
  pop.hidden = true;
  pop.dataset.testid = 'casino-here-list';
  document.body.appendChild(pop);
  // the list opens right under the button, above everything (banners, the notice line)
  here.addEventListener('click', e => {
    e.stopPropagation();
    if (pop.hidden) {
      const r = here.getBoundingClientRect();
      pop.style.top = `${Math.max(8, Math.min(r.bottom + 6, innerHeight - 160))}px`;
    }
    pop.hidden = !pop.hidden;
  });
  addEventListener('scroll', () => { if (!pop.hidden) pop.hidden = true; }, { passive: true });
  document.addEventListener('click', e => { if (!pop.hidden && !pop.contains(e.target) && e.target !== here) pop.hidden = true; });

  // Everyone else on the floor: Realtime first (live, knows the table), the
  // server's list for why somebody can't be joined, and when
  // Realtime is down.
  function people() {
    const by = new Map();
    for (const p of (last && last.playing) || []) {
      if (p.me || !mySide(p.name)) continue;
      by.set(p.name, { ...p, srv: p });
    }
    if (rtOk) {
      const live = new Map();
      for (const [k, p] of rt) {
        if (k === me.uid || !p || !p.name || !mySide(p.name)) continue;
        const srv = by.get(p.name);
        // a solo table opens up once and stays open: his own page can be a minute behind on that
        const opened = p.solo && srv && srv.table === p.table && !srv.solo;
        live.set(p.name, { ...(srv || {}), ...p, ...(opened ? { solo: false, seats: srv.seats, max: srv.max } : {}), srv });
      }
      // a server row the socket hasn't caught up with (they're on a phone that dropped it)
      for (const [n, p] of by) if (!live.has(n)) live.set(n, p);
      return [...live.values()].sort((a, b) => a.name.localeCompare(b.name));
    }
    return [...by.values()];
  }
  // Can't sit with them now: why, in a few words. '' = they can be joined, null = nothing to join.
  function whyNot(p) {
    if (!p.table || !TABLE[p.game]) return null;
    const mine = tables[p.game];
    if (mine && mine.table === p.table) return null;
    if (p.solo && p.game === 'holdem') return 'Bots only';
    if (!p.solo && (p.seats || 0) >= (p.max || 6)) return 'Full';
    const said = p.srv && p.srv.table === p.table && p.srv.why_not;   // the server's reason, if it's about this table
    const w = said && WHY.find(([re]) => re.test(said));
    return w ? w[1] : '';
  }
  const canJoin = p => whyNot(p) === '';

  function row(p, out) {
    const btn = askBtn(p, out, 'casino-join');
    return `<span class="czj-who${p.room === 'high' ? ' is-high' : ''}" data-testid="casino-playing-row" data-name="${esc(p.name)}"`
      + `>${face(p.name, { inner: '<i class="czj-live" aria-hidden="true"></i>' })}`
      + `<span><b>${plate(p.name)}</b> <span class="czj-where">${esc(whatLine(p))}</span></span>${btn}</span>`;
  }

  // ---------- the tables playing now, in the game's own screen ----------
  // At a shared table: everybody there and the room each one is in. At a solo table: ask.
  function askBtn(p, out, testid = 'casino-table-join') {
    if (out && out.host === p.name) {
      return out.status === 'pending'
        ? '<button type="button" class="czj-join" data-cancel="1" data-testid="casino-join-cancel" aria-label="Take back the request">Asked ✕</button>'
        : '<button type="button" class="czj-join" disabled>Next hand</button>';
    }
    const why = whyNot(p);
    if (why) return `<span class="czj-full" data-testid="casino-table-why">${why}</span>`;
    return why === '' ? `<button type="button" class="czj-join" data-join="${esc(p.name)}" data-testid="${testid}" aria-label="${p.solo ? 'Ask to join' : 'Join'} ${esc(p.name)}">${p.solo ? 'Ask to join' : 'Join'}</button>` : '';
  }
  function tablesHtml(game, ps, out) {
    const mine = tables[game], at = new Map(), solo = [], away = [];
    for (const p of ps) {
      if (p.game !== game || !p.table) { away.push(p); continue; }
      if (p.solo) { solo.push(p); continue; }
      if (mine && mine.table === p.table) continue;
      if (!at.has(p.table)) at.set(p.table, []);
      at.get(p.table).push(p);
    }
    const seatsOf = w => Math.max(w.length, ...w.map(p => p.seats || 0));
    let h = [...at.values()].sort((a, b) => seatsOf(b) - seatsOf(a)).map(w => {
      const n = seatsOf(w), max = w[0].max || 6, open = w.find(canJoin);
      return `<div class="czj-who" data-testid="casino-table-row" data-table="${esc(w[0].table)}">`
        + `<span class="czj-avs">${w.slice(0, 3).map(p => face(p.name)).join('')}</span>`
        + `<span class="czj-what"><b>Table ${esc(w[0].table)}</b>, ${n} of ${max} seats<span class="czj-where">${w.map(p => esc(p.name + roomTag(p))).join(', ')}</span></span>`
        + askBtn(open || w[0], out) + '</div>';
    }).join('');
    h += solo.map(p => `<div class="czj-who" data-testid="casino-table-row" data-table="${esc(p.table)}">${face(p.name)}`
      + `<span class="czj-what"><b>${esc(p.name)}</b><span class="czj-where">${game === 'holdem' ? "Playing Picky's bots" : 'Solo table'}${esc(roomTag(p))}</span></span>${askBtn(p, out)}</div>`).join('');
    if (h) h = `<h4>${mine ? 'Other tables' : 'Playing now'}</h4>${h}`;
    if (rtOk && mine && !mine.solo && (mine.seats || 0) < (mine.max || 6) && away.length) {
      h += `<h4>Invite to your table</h4>${away.map(p => {
        const sent = Date.now() - (invited.get(p.name) || 0) < INVITE_MS;
        return `<div class="czj-who" data-testid="casino-invite-row" data-name="${esc(p.name)}">${face(p.name)}`
          + `<span class="czj-what"><b>${esc(p.name)}</b><span class="czj-where">${esc(whatLine(p))}</span></span>`
          + `<button type="button" class="czj-inv" data-invite="${esc(p.name)}" data-testid="casino-invite"${sent ? ' disabled' : ''}>${sent ? 'Invited' : 'Invite'}</button></div>`;
      }).join('')}`;
    }
    return h;
  }
  function drawTables(ps, out) {
    for (const [game, key] of Object.entries(PANEL)) {
      const panel = document.querySelector(`[data-cz-game="${key}"]`);
      if (!panel) continue;
      let box = panel.querySelector(':scope > .czj-tables');
      if (!box) {
        box = document.createElement('div');
        box.className = 'czj-tables';
        box.dataset.testid = `casino-tables-${game}`;
        box.addEventListener('click', onTap);
      }
      // over the game's lobby; under the felt once I'm sitting
      const seated = !!tables[game];
      if (!box.parentNode || box.classList.contains('is-seated') !== seated) {
        box.classList.toggle('is-seated', seated);
        if (seated) panel.append(box); else panel.prepend(box);
      }
      const h = tablesHtml(game, ps, out);
      box.hidden = !h;
      put(box, h);
    }
  }

  // rewrite a list only when it changed: a Join button is never swapped out under a tap
  const put = (el, html) => { if (el._czHtml !== html) { el._czHtml = html; el.innerHTML = html; } };
  let draw = function () {
    const ps = people();
    const v = last || {};
    const out = v.outgoing && (v.outgoing.status === 'pending' || v.outgoing.status === 'accepted') ? v.outgoing : null;
    if (strip) {
      put(strip, `<span class="czj-label"><span class="czj-dot" aria-hidden="true"></span>Here now</span>` + (ps.length
        ? ps.map(p => row(p, out)).join('')
        : '<span class="czj-none">Nobody else in the casino right now.</span>'));
    }
    if (hero) hero.classList.toggle('has-here', ps.length > 0);
    document.dispatchEvent(new CustomEvent('casino:floor', { detail: ps.map(p => p.name) }));   // tower.js: who's lit up
    here.dataset.live = rtOk ? '1' : '0';   // Realtime presence up (tests, debugging)
    put(here, ps.length
      ? `<span class="czh-dot" aria-hidden="true"></span><span class="czh-avs">${ps.slice(0, 4).map(p => face(p.name)).join('')}</span>`
        + `<span data-testid="casino-here-count">${ps.length} here</span>`
      : '');
    drawTables(ps, out);
    put(pop, `<h4>Here now</h4>${ps.length ? ps.map(p => row(p, out)).join('') : '<span class="czj-none">Just you.</span>'}`);
    // a count on each game tab: friends at that game right now
    const n = {};
    for (const p of ps) { const t = TAB_OF[p.game]; if (t) n[t] = (n[t] || 0) + 1; }
    document.querySelectorAll('.cz-tab[data-tab]').forEach(b => {
      let badge = b.querySelector('.cz-tabn');
      const k = n[b.dataset.tab] || 0;
      if (!k) { if (badge) badge.remove(); return; }
      if (!badge) { badge = document.createElement('span'); badge.className = 'cz-tabn'; badge.dataset.testid = `casino-tab-count-${b.dataset.tab}`; b.appendChild(badge); }
      badge.textContent = String(k);
      badge.title = `${k} here now`;
    });
  };

  function drawBanner(v) {
    const req = (v.incoming || [])[0];
    if (!req) { if (banner) { banner.remove(); banner = null; shownBanner = null; } return; }
    bannerEnds = Date.now() + req.expires_in * 1000;
    if (shownBanner === req.id && banner) return countDown();
    if (banner) banner.remove();
    shownBanner = req.id;
    banner = document.createElement('div');
    banner.className = 'czj-banner';
    banner.setAttribute('role', 'alertdialog');
    banner.setAttribute('aria-label', 'Join request');
    banner.dataset.testid = 'casino-join-banner';
    banner.innerHTML = `<p data-testid="casino-join-banner-text"><b>${esc(req.name)}</b> wants to join your ${esc(TABLE[req.game] || req.game)}</p>`
      + `<span class="czj-left" aria-hidden="true">${req.expires_in}s</span>`
      + `<button type="button" class="czj-yes" data-testid="casino-join-accept">Let in</button>`
      + `<button type="button" class="czj-no" data-testid="casino-join-decline">No thanks</button>`;
    const answer = async yes => {
      banner?.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        const r = await casino.rpc('casino_join_answer', { p_id: req.id, p_accept: yes });
        const st = r?.answered?.status;
        if (yes) casino.toast(st === 'seated' ? `${req.name} sat down at your table.` : `${req.name} sits down after this hand.`);
        nudge(req.name);
        if (st === 'seated') seatedAt(req.game);   // my solo table just opened up: show it
        apply(r);
      } catch (e) { casino.toast(e.message); }
      if (banner) { banner.remove(); banner = null; }
    };
    banner.querySelector('.czj-yes').addEventListener('click', () => answer(true));
    banner.querySelector('.czj-no').addEventListener('click', () => answer(false));
    document.body.appendChild(banner);
    clearInterval(bannerT);
    bannerT = setInterval(countDown, 1000);
  }

  // The answers come up to 20 s apart: the seconds run here, and at 0 the question goes.
  function countDown() {
    if (!banner) { clearInterval(bannerT); return; }
    const left = Math.ceil((bannerEnds - Date.now()) / 1000);
    if (left > 0) banner.querySelector('.czj-left').textContent = `${left}s`;
    else { banner.remove(); banner = null; clearInterval(bannerT); }
  }

  // A game screen that was already open (its lobby up) doesn't poll: tell it to look again.
  function seatedAt(game) {
    document.dispatchEvent(new CustomEvent('casino:seated', { detail: { game } }));
  }
  function goTo(game) {
    openTab(TAB[game] || 'leaderboard', { scroll: true });
    seatedAt(game);
  }

  function noteOutgoing(o) {
    if (!o) return;
    const key = `${o.id}:${o.status}`;
    if (seen() === key) return;
    markSeen(key);
    if (o.status === 'pending') return;
    if (o.status === 'accepted') { casino.toast(`${o.host} let you in. You'll sit down after this hand.`); return; }
    if (o.status === 'seated') {
      nudge(o.host, o.game);
      casino.toast(`${o.host} let you in. Pull up a chair.`);
      casino.say(`Look at you, making friends. ${o.host} will take your Picky Bucks personally.`);
      goTo(o.game);
      return;
    }
    if (o.status === 'declined' || (o.status === 'expired' && o.note === 'timeout')) {
      casino.toast(`${o.host} passed. Maybe next hand.`);
      return;
    }
    if (o.status === 'expired') casino.toast(`Couldn't seat you with ${o.host}: ${o.note || 'the table moved on'}.`);
  }

  function apply(v) {
    if (!v) return;
    last = v;
    const mine = (v.playing || []).find(p => p.me);
    if (mine && mine.name && mine.name !== me.name) { me.name = mine.name; track(); }
    draw();
    drawBanner(v);
    noteOutgoing(v.outgoing);
    schedule();
  }

  let again = false;   // asked for while the last one was out (a tab opened, a nudge): one more, with what's true now
  async function tick() {
    if (document.hidden) return;
    if (busy) { again = true; return; }
    busy = true;
    try { apply(await casino.rpc('casino_here', { p_game: hereGame() })); } catch (_) { schedule(); }
    busy = false;
    if (again) { again = false; tick(); }
  }
  function schedule() {
    clearTimeout(pollT);
    const o = last && last.outgoing;
    const asking = o && (o.status === 'pending' || o.status === 'accepted');
    calm = rtOk && !asking;
    if (!calm) pollT = setTimeout(tick, asking ? ASK_MS : FAST_MS);
  }

  // ---------- Realtime: presence + the join nudge ----------
  function payload() {
    const g = floorGame();
    const t = tables[g] && tables[g].table ? tables[g] : null;
    return { name: me.name, game: g, table: t ? t.table : null, solo: t ? !!t.solo : false,
      seats: t ? t.seats || 0 : 0, max: t ? t.max || 6 : 0, room: document.body.classList.contains('cz-evil-lock') ? 'main' : casino.room ? casino.room() : null };   // locked in Evil Picky's: nobody else's business
  }
  function track() {
    clearTimeout(trackT);
    trackT = setTimeout(() => {
      if (!ch || !rtOk || !me.name) return;
      try { if (document.hidden) ch.untrack(); else ch.track(payload()); } catch (_) { /* the poll still covers it */ }
    }, 250);
  }
  // wake someone's page (a request for them, an answer for them): they check in now
  // seated: I just sat down at their table in this game, so their screen looks again too
  function nudge(name, seated = null) {
    try { if (ch && rtOk) ch.send({ type: 'broadcast', event: 'join', payload: { to: name, seated } }); } catch (_) { /* their poll catches up */ }
  }
  // Grudge Match (grudge.js): something changed in a match with them, so their page looks
  casino.nudge = name => { try { if (ch && rtOk) ch.send({ type: 'broadcast', event: 'grudge', payload: { to: name } }); } catch (_) { /* their next minute catches up */ } };
  // "come sit with me": only a name goes out. The other side finds my table by itself.
  function invite(name) {
    invited.set(name, Date.now());
    setTimeout(() => draw(), INVITE_MS + 100);
    try { ch.send({ type: 'broadcast', event: 'invite', payload: { to: name, from: me.name } }); casino.toast(`Invited ${name}.`); } catch (_) { /* shows as sent; they can still see the table */ }
    draw();
  }
  function invitedBy(name) {
    const k = `from:${name}`, p = people().find(x => x.name === name);
    if (!p || !p.table || p.solo || !canJoin(p) || Date.now() - (invited.get(k) || 0) < INVITE_MS) return;
    invited.set(k, Date.now());
    casino.notify({ key: k, text: `${name} saved you a seat: ${TABLE[p.game]} ${p.table}`, kind: 'offer', ttl: 20000, testid: 'casino-invite-notice',
      action: { label: 'Join', testid: 'casino-invite-join', run: () => { const q = people().find(x => x.name === name); if (q && canJoin(q)) return join(q, null); casino.toast(`${name} left that table.`); } } });
  }
  // someone new on the floor, or at another table: one check-in soon, so a reason
  // they can't be joined shows in a second or two, not up to a minute
  let soonT = 0;
  const soon = () => { if (!soonT) soonT = setTimeout(() => { soonT = 0; tick(); }, 1200); };
  function walkIn(p) {
    if (!p || !mySide(p.name)) return;
    if (p.table && p.solo && p.name !== me.name && ((people().find(x => x.name === p.name) || {}).srv || {}).table !== p.table) soon();
    if (!synced || !p.name || p.name === me.name || walked.has(p.name)) return;
    walked.add(p.name);
    try { sessionStorage.setItem(walkKey, JSON.stringify([...walked])); } catch (_) { /* private mode */ }
    const t = tierOf(p.name);   // the big money gets announced (rank.js)
    casino.notify(t && t !== 'vegas' ? { key: `walkin:${p.name}`, text: `${t === 'club100' ? '$100M' : '$10M'} Club: ${p.name} just walked in`, tier: t, ttl: 4500 }
      : { key: `walkin:${p.name}`, text: `${p.name} just walked in`, ttl: 2600 });
  }
  async function connect() {
    try {
      const { data } = await supabase.auth.getSession();
      me.uid = data && data.session && data.session.user && data.session.user.id;
      if (!me.uid) return;
      ch = supabase.channel('casino-floor', { config: { presence: { key: me.uid }, broadcast: { self: false, ack: false } } });
      ch.on('presence', { event: 'sync' }, () => {
        const st = ch.presenceState();
        rt = new Map(Object.entries(st).map(([k, v]) => [k, v && v[v.length - 1]]));
        if (!synced) { synced = true; for (const [k, p] of rt) if (k !== me.uid && p && p.name) walked.add(p.name); }
        draw();
      });
      ch.on('presence', { event: 'join' }, ({ key, newPresences }) => { if (key !== me.uid) walkIn(newPresences && newPresences[0]); });
      ch.on('broadcast', { event: 'prize' }, () => prizeCalled(casino));
      ch.on('broadcast', { event: 'join' }, ({ payload: p }) => { if (p && p.to && p.to === me.name) { if (PANEL[p.seated]) seatedAt(p.seated); tick(); } });
      ch.on('broadcast', { event: 'grudge' }, ({ payload: p }) => { if (p && p.to && p.to === me.name) document.dispatchEvent(new CustomEvent('casino:grudge')); });
      ch.on('broadcast', { event: 'invite' }, ({ payload: p }) => { if (p && p.to && p.to === me.name && p.from) invitedBy(String(p.from)); });
      ch.subscribe(status => {
        if (status === 'SUBSCRIBED') { rtOk = true; track(); schedule(); }
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') { rtOk = false; rt = new Map(); draw(); schedule(); }
      });
    } catch (_) { rtOk = false; }
  }

  // ---------- one-tap join ----------
  async function join(p, btn) {
    if (btn) btn.disabled = true;
    pop.hidden = true;
    try {
      if (p.table && !p.solo && await sitWith(p)) return;
      // their own solo table (or the direct seat didn't work): ask them
      const v = await casino.rpc('casino_join_table', { p_table: Number(p.table) });
      casino.toast(`Asked ${p.name} to let you in.`);
      casino.say(`Waiting on ${p.name} to let you sit down. Stay right here.`);
      openTab(TAB[p.game] || 'leaderboard', { scroll: true });
      nudge(p.name);
      apply(v);
    } catch (err) {
      casino.toast(err.message);
      if (btn) btn.disabled = false;
    }
  }
  // a shared table: anyone can sit, whatever room they're in, so sit right down.
  // Throws what to tell the player; false = couldn't, fall back to asking.
  async function sitWith(p) {
    const sit = () => casino.rpc('casino_sit', { p_game: p.game, p_solo: false, p_table: Number(p.table) });
    try {
      try { await sit(); } catch (e) {
        if (!/leave your table first/.test(e.message)) throw e;
        await casino.rpc('casino_leave', { p_game: p.game });
        await sit();
      }
    } catch (e) {
      if (/finish your hand/.test(e.message)) throw new Error(p.game === 'holdem' ? 'Stand up from your table first, then tap Join.' : 'Finish your hand first, then tap Join.');
      if (/table full/.test(e.message)) { tick(); throw new Error('That table just filled up.'); }
      return false;
    }
    casino.toast(`Sat down with ${p.name}.`);
    goTo(p.game);
    nudge(p.name);
    return true;
  }

  async function onTap(e) {
    const j = e.target.closest('[data-join]');
    const c = e.target.closest('[data-cancel]');
    const i = e.target.closest('[data-invite]');
    if (i) { invite(i.dataset.invite); return; }
    if (!j && !c) return;
    if (j) { const p = people().find(x => x.name === j.dataset.join); if (p) join(p, j); return; }
    c.disabled = true;
    try { const host = last && last.outgoing && last.outgoing.host; apply(await casino.rpc('casino_join_cancel')); if (host) nudge(host); }
    catch (err) { casino.toast(err.message); c.disabled = false; }
  }
  strip?.addEventListener('click', onTap);
  pop.addEventListener('click', onTap);

  // what table my game screens are at (blackjack.js, holdem.js, racing.js call casino.here)
  casino.here = (game, info) => {
    const was = JSON.stringify(tables[game] || null);
    tables[game] = info && info.table ? info : null;
    if (JSON.stringify(tables[game]) !== was) { track(); draw(); }
  };

  // a link straight to a friend (casino.html?join=Brian, e.g. from Picky): join them
  // as soon as they show up on the floor list (give up after 20 s)
  let wantJoin = new URLSearchParams(location.search).get('join');
  const joinBy = Date.now() + 20000;
  if (wantJoin) {
    const u = new URL(location.href); u.searchParams.delete('join');
    history.replaceState(history.state, '', u.pathname + u.search + u.hash);
  }
  const drawn = draw;
  draw = () => {
    drawn();
    if (!wantJoin) return;
    if (Date.now() > joinBy) { wantJoin = null; return; }
    const p = people().find(x => x.name.toLowerCase() === wantJoin.toLowerCase());
    if (p && canJoin(p)) { wantJoin = null; join(p, null); }
  };

  document.addEventListener('casino:mounted', () => draw());
  // casino_here only names somebody who has a game open; the tower knows my name in the lobby too, so walking in shows
  document.addEventListener('casino:ranks', e => { const p = !me.name && e.detail?.people?.find(x => x.me); if (p) { me.name = p.name; track(); } draw(); });
  tick();
  connect();
  addEventListener('hashchange', () => { track(); tick(); });
  document.addEventListener('visibilitychange', () => { track(); if (!document.hidden) tick(); });
}
