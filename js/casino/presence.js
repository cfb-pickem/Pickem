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
// / No thanks, casino_join_request / casino_join_answer); the screen goes to the
// game at once and you sit down the moment they let you in. A 'join' broadcast on
// the same channel wakes the other side right away.
//
// casino_here (the server's check-in: join requests, seat hand-offs, Picky's view
// of who's around) now runs every 20 s instead of 4 s, every 3 s only while a
// request of mine is open, and back at 4 s if Realtime can't connect.
import { supabase } from '../supabaseClient.js';
import { face, injectLiveCss } from './live.js';

const GAME = { blackjack: 'Blackjack', race: 'the races', holdem: "Hold'em", slots: 'the slots', poker: 'video poker' };
const TABLE = { blackjack: 'Blackjack table', race: 'race table', holdem: "Hold'em table" };
const TAB = { blackjack: 'blackjack', race: 'racing', holdem: 'poker/holdem', slots: 'slots', poker: 'poker/vp' };
const SLOW_MS = 20000;   // check-in while Realtime is up
const FAST_MS = 4000;    // check-in without Realtime (the old cadence)
const ASK_MS = 3000;     // while my join request is open
const TAB_OF = { blackjack: 'blackjack', race: 'racing', holdem: 'poker', poker: 'poker', slots: 'slots', tables: 'tables' };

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
.cz-tabn{position:absolute;top:3px;right:4px;min-width:16px;height:16px;padding:0 4px;border-radius:999px;box-sizing:border-box;
  border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));background:var(--cz-panel-2,#1a201c);color:var(--cz-brass-hi,#dfbd6e);
  font:500 .62rem/14px 'Oswald',sans-serif;letter-spacing:0;text-align:center;font-variant-numeric:tabular-nums}
@media (max-width:480px){
  .cz-hero.has-here .cz-title{align-self:start;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .cz-hero .cz-here{grid-area:title;align-self:end;justify-self:start;min-width:0}
  body[data-cz-tab] .cz-hero.has-here .cz-title{font-size:.78rem;padding-top:1px}
}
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

function whatLine(p) {
  const room = p.room === 'high' ? 'High Roller Room ' : '';
  if (p.table && p.solo) return `is playing ${room}${GAME[p.game] || p.game} solo`;
  if (p.table) {
    const seats = p.seats ? `, ${p.seats} of ${p.max || 6} seats` : '';
    return `is at ${room}${TABLE[p.game] || p.game} ${p.table}${seats}`;
  }
  if (p.game === 'race') return `is at the ${room}races`;
  if (p.game === 'slots') return `is at the ${room}slots`;
  if (p.game === 'tables') return 'is at roulette and craps';
  if (p.game === 'lobby' || p.game === 'leaderboard') return 'is in the lobby';
  return `is playing ${room}${GAME[p.game] || p.game}`;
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
  let busy = false;
  let last = null;            // the last casino_here answer
  let me = { uid: null, name: null };
  const tables = {};          // game -> { table, solo, seats, max } that my game screens reported
  let rt = new Map();         // presence key -> payload (everyone on the floor, me included)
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
  // server's list for the join plumbing (presence id, who's joinable) and when
  // Realtime is down.
  function people() {
    const by = new Map();
    for (const p of (last && last.playing) || []) {
      if (p.me) continue;
      by.set(p.name, { ...p, srv: p });
    }
    if (rtOk) {
      const live = new Map();
      for (const [k, p] of rt) {
        if (k === me.uid || !p || !p.name) continue;
        const srv = by.get(p.name);
        live.set(p.name, { ...(srv || {}), ...p, id: srv && srv.id, srv, joinable: srv ? srv.joinable : false });
      }
      // a server row the socket hasn't caught up with (they're on a phone that dropped it)
      for (const [n, p] of by) if (!live.has(n)) live.set(n, p);
      return [...live.values()].sort((a, b) => a.name.localeCompare(b.name));
    }
    return [...by.values()];
  }
  function canJoin(p) {
    if (!['blackjack', 'race', 'holdem'].includes(p.game)) return false;
    if (p.table && !p.solo) {
      const mine = tables[p.game];
      return !(mine && mine.table === p.table) && (p.seats || 0) < (p.max || 6);
    }
    return !!p.joinable;
  }

  function row(p, out) {
    const asked = out && out.host === p.name;
    const btn = asked
      ? (out.status === 'pending'
        ? '<button type="button" class="czj-join" data-cancel="1" data-testid="casino-join-cancel" aria-label="Take back the request">Asked ✕</button>'
        : '<button type="button" class="czj-join" disabled>Next hand</button>')
      : canJoin(p)
        ? `<button type="button" class="czj-join" data-join="${esc(p.name)}" data-testid="casino-join" aria-label="Join ${esc(p.name)}">Join</button>`
        : '';
    return `<span class="czj-who${p.room === 'high' ? ' is-high' : ''}" data-testid="casino-playing-row" data-name="${esc(p.name)}"`
      + `${p.why_not && !canJoin(p) ? ` title="${esc(p.why_not)}"` : ''}>${face(p.name, { inner: '<i class="czj-live" aria-hidden="true"></i>' })}`
      + `<span><b>${esc(p.name)}</b> <span class="czj-where">${esc(whatLine(p))}</span></span>${btn}</span>`;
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
    here.dataset.live = rtOk ? '1' : '0';   // Realtime presence up (tests, debugging)
    put(here, ps.length
      ? `<span class="czh-dot" aria-hidden="true"></span><span class="czh-avs">${ps.slice(0, 4).map(p => face(p.name)).join('')}</span>`
        + `<span data-testid="casino-here-count">${ps.length} here</span>`
      : '');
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
    if (shownBanner === req.id && banner) {
      banner.querySelector('.czj-left').textContent = `${req.expires_in}s`;
      return;
    }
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

  async function tick() {
    if (busy || document.hidden) return;
    busy = true;
    try { apply(await casino.rpc('casino_here', { p_game: hereGame() })); } catch (_) { schedule(); }
    busy = false;
  }
  function schedule() {
    clearTimeout(pollT);
    const o = last && last.outgoing;
    const asking = o && (o.status === 'pending' || o.status === 'accepted');
    pollT = setTimeout(tick, asking ? ASK_MS : rtOk ? SLOW_MS : FAST_MS);
  }

  // ---------- Realtime: presence + the join nudge ----------
  function payload() {
    const g = floorGame();
    const t = tables[g] && tables[g].table ? tables[g] : null;
    return { name: me.name, game: g, table: t ? t.table : null, solo: t ? !!t.solo : false,
      seats: t ? t.seats || 0 : 0, max: t ? t.max || 6 : 0, room: casino.room ? casino.room() : null };
  }
  function track() {
    clearTimeout(trackT);
    trackT = setTimeout(() => {
      if (!ch || !rtOk || !me.name) return;
      try { if (document.hidden) ch.untrack(); else ch.track(payload()); } catch (_) { /* the poll still covers it */ }
    }, 250);
  }
  // wake someone's page (a request for them, an answer for them): they check in now
  function nudge(name) {
    try { if (ch && rtOk) ch.send({ type: 'broadcast', event: 'join', payload: { to: name } }); } catch (_) { /* their poll catches up */ }
  }
  // someone new on the floor: one check-in soon, so their Join (which needs the
  // server's say-so for a solo table) shows in a second or two, not up to 20 s
  let soonT = 0;
  const soon = () => { if (!soonT) soonT = setTimeout(() => { soonT = 0; tick(); }, 1200); };
  function walkIn(p) {
    if (p && p.table && p.name !== me.name && !(people().find(x => x.name === p.name) || {}).srv) soon();
    if (!synced || !p || !p.name || p.name === me.name || walked.has(p.name)) return;
    walked.add(p.name);
    try { sessionStorage.setItem(walkKey, JSON.stringify([...walked])); } catch (_) { /* private mode */ }
    casino.notify({ key: `walkin:${p.name}`, text: `${p.name} just walked in`, ttl: 2600 });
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
      ch.on('broadcast', { event: 'join' }, ({ payload: p }) => { if (p && p.to && p.to === me.name) tick(); });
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
      let id = p.id;
      if (!id) { await tick(); id = (people().find(x => x.name === p.name) || {}).id; }
      if (!id) throw new Error(`${p.name} just left`);
      const v = await casino.rpc('casino_join_request', { p_presence: Number(id) });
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
  // a shared table: anyone can sit, so sit right down. false = couldn't (another
  // room, a hand riding at my own table): fall back to asking.
  async function sitWith(p) {
    const sit = () => casino.rpc('casino_sit', { p_game: p.game, p_solo: false, p_table: Number(p.table) });
    try {
      try { await sit(); } catch (e) {
        if (!/leave your table first/.test(e.message)) throw e;
        await casino.rpc('casino_leave', { p_game: p.game });
        await sit();
      }
    } catch (_) { return false; }
    casino.toast(`Sat down with ${p.name}.`);
    goTo(p.game);
    nudge(p.name);
    return true;
  }

  async function onTap(e) {
    const j = e.target.closest('[data-join]');
    const c = e.target.closest('[data-cancel]');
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

  tick();
  connect();
  addEventListener('hashchange', () => { track(); tick(); });
  document.addEventListener('visibilitychange', () => { track(); if (!document.hidden) tick(); });
}
