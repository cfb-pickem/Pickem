// js/casino/shell.js: the frame around Picky's Losers Casino.
//
// Decides who gets in (casino_status, worked out in Postgres: any league member
// with a team, plus the commissioner), runs the one-time welcome gift (casino_enter), keeps the balance on
// screen, lazy-loads each game the first time its tab opens, and runs the broke
// flow. It never decides money: every number shown came back from an RPC.

import { supabase } from '../supabaseClient.js';
import { trail } from '../bugTrail.js';
import { betInput, fmt, ridingHtml } from './ui.js';
import { diamondUpdate, watchTables, wireBrokeTap, isDiamond, isBlack, setPhrase } from './diamond.js';
import { roomUpdate } from './highroller.js';
import { vipUpdate, vipHolding, lockScene } from './vegas.js';
import { tenmUpdate, showTenmTease } from './tenm.js';
import { showCoronation, setLordFlair } from './coronation.js';
import { startPresence, isTest } from './presence.js';
import { startOffers } from './offers.js';
import { startDaily } from './daily.js';
import { startBowls } from './bowls.js';
import { startWall } from './wall.js';
import { startTower } from './tower.js';
import startStories from './storyDoor.js';
import { punishUpdate } from './punish.js';
import { marginUpdate, marginDue, refill, refillLine, BAILED } from './margin.js';
import { notify } from './notice.js';
import { startJackpots, jackpotBoard } from './jackpot.js';
import { loadStanding, quip } from './standing.js';
import { till, afterReveal } from './hold.js';
import { humanCheck } from './human.js';
import { playArrest } from './arrest.js';
import { arriving, arrive, arrivalLine } from './travel.js';
import { together, every, BACKGROUND_MS } from './pulse.js';

export const BLOCKED_TEXT = "Picky's casino is for league members. Claim a team and come lose some Picky Bucks.";
export const WELCOME_TEXT = "Welcome to Picky's loser casino! Your lord and leader has gifted you $10,000 picky bucks to play!";
export const LORD_RULE_TEXT = 'Hit 1,000,000 Picky Bucks to take the crown.';
export const welcomeText = lord => (lord && lord.name
  ? `Welcome to Picky's loser casino! Your lord and leader, ${lord.name}, has gifted you $10,000 picky bucks to play!`
  : WELCOME_TEXT);

export const PICKY_SVG = `
<svg viewBox="0 0 120 80" width="100%" height="100%" aria-hidden="true">
  <ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/>
  <ellipse cx="46" cy="30" rx="18" ry="6" fill="#a7622a" opacity="0.55"/>
  <path d="M10 40 Q18 28 18 40 Q18 52 10 40" fill="#f5efe4" opacity="0.9"/>
  <path d="M110 40 Q102 28 102 40 Q102 52 110 40" fill="#f5efe4" opacity="0.9"/>
  <rect x="56" y="34" width="8" height="12" rx="1.5" fill="#f5efe4"/>
  <line x1="52" y1="38" x2="68" y2="38" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
  <line x1="52" y1="42" x2="68" y2="42" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
  <circle cx="48" cy="26" r="6" fill="#fff"/><circle cx="72" cy="26" r="6" fill="#fff"/>
  <circle cx="49" cy="27" r="2.5" fill="#111"/><circle cx="73" cy="27" r="2.5" fill="#111"/>
  <path d="M30 14 L44 19" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M90 14 L76 19" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
  <path d="M50 53 Q62 59 70 50" fill="none" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
</svg>`;

const GAMES = {
  blackjack: () => import('./blackjack.js'),
  slots: () => import('./slots.js'),
  classic: () => import('./slots.js'),
  video: () => import('./videoslots.js'),
  roulette: () => import('./roulette.js'),
  craps: () => import('./craps.js'),
  vp: () => import('./poker.js'),
  holdem: () => import('./holdem.js'),
  racing: () => import('./racing.js'),
  sportsbook: () => import('./sportsbook.js'),
  leaderboard: () => import('./leaderboard.js'),
  ten: () => import('./ten.js'),
  drop: () => import('./drop.js'),
  rocket: () => import('./rocket.js'),
};

export const IDLE_LINES = {
  any: ['Welcome back. The house always wins, and today the house is me.',
    'Playoff team or not, in here everybody loses. Feels like home, right?'],
  out: ['Every chip you lose here is one less excuse you can make next season.',
    'Picky Bucks are worth exactly what your picks were worth: nothing.'],
  in: ['A playoff team in the Losers Casino. Save some of that luck for the playoffs.',
    'Shouldn\'t you be studying lines? {rival} is.'],
};
export const WELCOME_OK = {
  any: ['Go on. Pick a game. Try not to embarrass yourself.'],
  out: ['Go on. Pick a game. Try not to embarrass yourself like you did in the pool.'],
  in: ['Go on. Pick a game. Made the playoffs, so try not to embarrass yourself in here.'],
};
export const RELOAD_TAIL = {
  any: ['Try to make them last.'],
  out: ['Try to make them last longer than your playoff hopes.'],
  in: ['Try to make them last longer than {rival} lasts in the playoffs.'],
};

const $ = (id) => document.getElementById(id);

const state = { balance: 0, riding: 0, room: 'main', mounted: new Set(), brokeOpen: false, brokeChecking: false, statusDue: false, afterRound: false, rideGames: new Set(), lord: null, closed: [],
  phrase: 'Chuck P is the smartest CFB Genius I have ever met' };

// The reload statement: Chuck P's until a new Lord is crowned, then the Lord's (the server says which).
function applyPhrase(p) {
  if (!p) return;
  state.phrase = p;
  const box = $('cz-broke-phrase');
  if (box) box.textContent = p;
  setPhrase(p);
}
const lordName = () => (state.lord && state.lord.name) || 'Chuck P';

// Which games moved money since the felt was last empty, so "riding" can say
// where to go finish ("+500 riding at Blackjack"). Learned from the moves this
// page made; after a reload it falls back to "riding".
const RIDE_GAMES = [[/^casino_bj_/, 'Blackjack'], [/^casino_vpx?_/, 'Video Poker'], [/^casino_craps_/, 'Craps'], [/^casino_holdem_/, "Hold'em"], [/^casino_race_/, 'Racing'], [/^casino_story_/, 'a story'], [/^casino_rocket_/, 'Moonshot']];

export const NETWORK_TEXT = 'Lost the connection. Check your signal and try again.';

export function cleanError(err) {
  const m = (err && (err.message || err.error_description || err.details)) || String(err || 'Something broke');
  // supabase-js hands back the raw fetch failure ("TypeError: Failed to fetch",
  // Safari's "Load failed"): nobody should see that.
  if (/failed to fetch|load failed|networkerror|network request failed|fetch failed/i.test(m)) return NETWORK_TEXT;
  return m.replace(/^casino:\s*/i, '').replace(/^./, c => c.toUpperCase());
}

// After any failed move, ask the server what the balance really is: a request
// whose response was lost (signal drop mid-bet) may still have moved money, and
// the header must never show a balance the server doesn't have. State polls and
// the feed are left out (they fail every tick while offline).
// The read itself can fail too (still no signal): it goes again, slower each time, for about two minutes.
let resyncTimer = null;
function resyncSoon(ms = 0) {
  if (!ms) state.statusFails = 0;   // a new failed move: start over
  clearTimeout(resyncTimer);
  resyncTimer = setTimeout(roundOver, ms || 400);
}

const send = together((fn, args) => supabase.rpc(fn, args));   // background reads of the same moment share a request
async function rpc(fn, args, again = false) {
  let res;
  try {
    res = await send(fn, args || {});
    // Two tabs in each other's way (deadlock): the server undid this move completely, so it goes in once more.
    if (res.error && res.error.code === '40P01') res = await send(fn, args || {});
  } catch (e) {
    res = { error: e };
  }
  const { data, error } = res;
  // The door (human.js): this login has to show it's a person first; then the same move goes in.
  if (error && error.hint === 'human_check' && !again) {
    const pass = await humanCheck(error.details, token => rpc('casino_human_verify', { p_token: token }, true),
      fn === 'casino_arrest' ? "Prove you're a person and come on in." : undefined);
    if (pass) return rpc(fn, args, true);
    throw new Error("No ID, no chips. Play again when you're ready to prove you're a person.");
  }
  // Caught with a bot (arrest.js): he watches his own scene before any chips; then the same move goes in.
  if (error && error.hint === 'arrest' && again !== 'scene') {
    await backRoom();
    return rpc(fn, args, 'scene');
  }
  // Sitting one out (backroom.js): the scene or the rest of the clock; when time's up the same move goes in.
  if (error && error.hint === 'backroom' && again !== 'scene') {
    const go = await security().catch(() => false);
    if (go === true) return rpc(fn, args, 'scene');
    if (go) error.message = go;   // he has seen it now: what became of this bet, not that Picky wants a word
  }
  // Armed for Evil Picky's (vegas.js lockScene): the server starts the clock, then security comes. That bet never went in.
  if (error && error.hint === 'evil_lock_scene') { await toEvil(); throw new Error('Security has you. No chips were taken.'); }
  if (error) {
    trail(`${fn}: ${error.message || error}`);   // goes with a bug report
    if (!/^casino_(status|feed|enter|leaderboard)$|_state$/.test(fn)) resyncSoon();
    throw Object.assign(new Error(cleanError(error)), { code: error.code, raw: String(error.message || '') });
  }
  if (Array.isArray(data?.closed)) {
    if (state.inside && data.closed.includes('house') && !state.closed.includes('house')) location.reload();   // closed while they were in here
    state.closed = data.closed;
  }
  if (fn === 'casino_sports_state') state.tickets = (data.open || []).reduce((n, t) => n + Number(t.stake), 0);
  if (state.bouncers?.watching() && /(_bet2?|_spin|_roll|_deal|_solo)$/.test(fn)) {   // a bigger bet than the last: worth asking what they made of it
    const n = Number(args?.p_bet ?? NaN); state.raised = state.raised || !(n <= state.lastBet); state.lastBet = n || 0;
  }
  if (!/_state$/.test(fn)) for (const [re, name] of RIDE_GAMES) if (re.test(fn)) state.rideGames.add(name);
  return data;
}

// The scene, once, however many moves are waiting on it.
let inBackRoom = null;
function backRoom() {
  inBackRoom = inBackRoom || rpc('casino_arrest').then(a => playArrest(a, casinoApi)).finally(() => { inBackRoom = null; });
  return inBackRoom;
}

let going = null;
function toEvil() {
  going = going || rpc('casino_evil_caught').then(async r => {
    if (r?.scene) await lockScene(r.diamond, casinoApi).catch(() => location.reload());   // no scene, then: the card
    else resyncSoon();
  }).finally(() => { going = null; });
  return going;
}

// Picky's security desk (backroom.js): what the server has to say to me, if anything, and who wears the small tag today.
async function security(quiet = false) {
  const asked = Date.now(), r = await rpc('casino_backroom'), heard = Date.now();
  if (r?.watch || state.bouncers) {   // Tiny and Moose at my table (bouncers.js)
    try { state.bouncers = state.bouncers || await import('./bouncers.js'); state.bouncers.watch(r?.watch || null, [asked, heard], casinoApi, () => security(true)); } catch (e) { console.warn('bouncers:', e); }
  }
  if (!r?.on && !document.getElementById('casino-watched-css')) return true;
  if (r?.on && !r.case && !r.watched?.length && !document.getElementById('casino-watched-css')) return true;
  const m = await import('./backroom.js');
  m.paintWatched(r?.on ? r.watched : []);
  // by itself only once, and never over a hand or another scene; a bet he tries during the time brings it back
  if (!r?.case || (quiet && (r.case.seen || till.busy() || till.revealing() || document.querySelector('.cv-cine')))) return !r?.case;
  return m.playBackroom(r, casinoApi);
}

// Every message is the one thin banner at the bottom (js/casino/notice.js).
function toast(text) { return notify(text); }

function say(text) {
  const el = $('cz-says');
  if (el) { el.textContent = text; el.title = text; }
  const head = $('cz-picky-head');
  if (head) { head.classList.remove('is-talking'); void head.offsetWidth; head.classList.add('is-talking'); }
}

// Every balance the server sends comes through here. While a round is still playing
// out on screen it waits in the till (hold.js) until the result is up.
// bg: a background read; with a hand in play it's dropped and read again after.
function setBalance(n, { gain, bg = false } = {}) {
  if (n === null || n === undefined || !Number.isFinite(Number(n))) return;
  if (bg && till.busy()) { state.statusDue = true; return; }
  till.set(Number(n), { gain: Number(gain) || 0 });
}

function showBalance(n) {
  const el = $('cz-balance');
  if (el && n !== state.balance) {
    el.classList.remove('up', 'down');
    void el.offsetWidth;
    el.classList.add(n > state.balance ? 'up' : 'down');
    setTimeout(() => el.classList.remove('up', 'down'), 900);
  }
  const was = state.balance;
  state.balance = n;
  if (el) { el.textContent = fmt(n); el.classList.toggle('is-long', n >= 1e8); rollBalance(el, state.balShown ? was : n, n); state.balShown = true; }
  const mini = $('cz-tabbal');
  if (mini) mini.textContent = fmt(n);
  lordText();
  // Down to zero mid-hand: show what is still on the felt ("+50 on the felt")
  // so a 0 in the header doesn't read as broke while a bet is riding.
  if (n === 0 && was !== 0) refreshRidingSoon();
  document.dispatchEvent(new CustomEvent('casino:balance', { detail: n }));
}

// The header balance rolls to the new number (drawn in ::after from data-roll; the
// element's own text is already the real balance, which is what tests and screen
// readers read).
let balRoll = 0;
function rollBalance(el, from, to) {
  cancelAnimationFrame(balRoll);
  const shown = el.dataset.roll ? Number(el.dataset.roll.replace(/[^0-9-]/g, '')) : from;
  const start = Number.isFinite(shown) && el.classList.contains('is-rolling') ? shown : from;
  if (!Number.isFinite(start) || start === to || matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) {
    el.classList.remove('is-rolling'); delete el.dataset.roll; return;
  }
  const ms = Math.min(1000, 450 + Math.log10(Math.abs(to - start) + 1) * 110), t0 = performance.now();
  el.classList.add('is-rolling');
  const step = () => {
    const t = Math.min(1, (performance.now() - t0) / ms);
    el.dataset.roll = fmt(Math.round(start + (to - start) * (1 - Math.pow(1 - t, 3))));
    if (t < 1) balRoll = requestAnimationFrame(step);
    else { el.classList.remove('is-rolling'); delete el.dataset.roll; }
  };
  step();
}

// Desktop: when the room bar scrolls off, the balance shows at the end of the sticky tabs.
function watchHeroBalance() {
  const hero = document.querySelector('#cz-casino .cz-hero'), tabs = document.querySelector('.cz-tabs'), mini = $('cz-tabbal');
  if (!hero || !tabs || !mini || !window.IntersectionObserver) return;
  new IntersectionObserver(([e]) => {
    const show = !e.isIntersecting && innerWidth > 480;
    mini.hidden = !show;
    tabs.classList.toggle('has-bal', show);
  }).observe(hero);
}

let ridingTimer = null;
function refreshRidingSoon() {
  clearTimeout(ridingTimer);
  ridingTimer = setTimeout(async () => {
    try { const r = (await rpc('casino_status')).riding; afterReveal('riding', () => showRiding(r)); } catch (e) { /* header decoration */ }
  }, 500);
}

function showRiding(r) {
  state.riding = Number(r || 0);
  const el = $('cz-riding');
  if (!el) return;
  if (!state.riding) state.rideGames.clear();
  el.hidden = !state.riding;
  const where = [...state.rideGames];
  // An open sports ticket rides for days, long after the tables are done.
  const bets = state.riding > 0 && state.tickets >= state.riding;
  el.classList.toggle('is-short', bets || !where.length);
  if (bets) { state.rideGames.clear(); el.textContent = `+${fmt(state.riding)} in bets`; return; }
  if (state.riding && where.length) el.innerHTML = ridingHtml(state.riding, where);
  else el.textContent = state.riding ? `+${fmt(state.riding)} riding` : '';
}

// THE BROKE CHECK. Only at exactly zero with nothing riding on a table or an
// open hand; the server re-checks both before it pays.
// afterRound: a game just finished a round on screen (casinoApi.roundOver), so a
// Vegas throw-out or invite waits for the hand to play out (vegas.js).
// A read that lands while a round is still on screen would give it away, and one
// taken before a round started is out of date after it: both are asked again once
// the last hold is released (hold.js).
// A finished round asks nothing of its own: the game's answer carried the balance, and the page's next minute asks for the
// rest (Lord, Diamond, what's riding). At once only when it can't wait: no chips left, or a total that changes rooms or crowns.
const LINES = [100000, 1000000, 10000000, 100000000];
const lineOf = n => LINES.filter(x => n >= x).length;
const canWait = () => state.line !== undefined && till.balance() > 0 && lineOf(till.balance() + state.riding) === state.line;
async function roundOver(afterRound, now = false) {
  if (state.brokeOpen) return;
  const mine = afterRound === true;
  if (mine && state.raised) { state.raised = false; security(true).catch(() => { /* the minute's look has it too */ }); }
  if (mine) state.afterRound = true;
  if (state.brokeChecking || (mine ? till.revealing() : till.busy())) { state.statusDue = true; return; }
  if (mine && !now && canWait()) { state.owed = true; state.afterRound = state.statusDue = false; return; }
  state.brokeChecking = true;
  state.statusDue = state.owed = false;
  afterRound = state.afterRound;
  state.afterRound = false;
  const epoch = till.epoch();
  try {
    const st = await rpc('casino_status');
    state.statusFails = 0;
    if (epoch !== till.epoch()) { state.statusDue = true; state.afterRound = state.afterRound || afterRound; return; }
    setBalance(st.balance);
    showRiding(st.riding);
    state.line = lineOf(Number(st.balance) + Number(st.riding));
    showLord(st.lord);
    applyPhrase(st.phrase);
    tierUpdate(st.diamond, { settled: true, afterRound, riding: st.riding });
    if (Number(st.balance) === 0 && Number(st.riding) === 0 && !marginDue()) openBroke();
  } catch (e) {
    console.warn('casino status failed:', e);
    state.statusFails = (state.statusFails || 0) + 1;
    if (state.statusFails <= 6) resyncSoon(1000 * 2 ** state.statusFails);
  } finally {
    state.brokeChecking = false;
    if (state.statusDue && !(state.afterRound ? till.revealing() : till.busy())) roundOver(state.afterRound);
  }
}
// The last hold is gone. A beat later, so a game's own roundOver goes first.
till.wire({ show: showBalance, onClear: () => { if (state.statusDue) setTimeout(() => { if (state.statusDue) roundOver(); }, 0); } });

// THE LORD. The latest wallet to cross 1,000,000 takes the crown (Postgres:
// casino_lord, one row per current reign; casino_lord_reigns keeps them all).
// The page only shows it: the banner names the Lord for everyone, the Lord gets
// the crown flair, and everybody gets the coronation once per reign
// (lord.seen from the server; closing it calls casino_lord_seen).
// The banner: the rule until somebody wears the crown, then the Lord, their
// balance and what it takes to pass them (wallet + felt, like the server's; never
// under 1,000,000: a broke Lord keeps the crown until somebody has a million).
function lordText() {
  const el = $('cz-lord-text');
  if (!el) return;
  const lo = state.lord;
  const gap = lo ? Math.max(Number(lo.balance) + 1, 1000000) - (state.balance + state.riding) : 0;
  el.textContent = !lo ? LORD_RULE_TEXT
    : lo.is_me ? `You are the Lord with ${fmt(lo.balance)} Picky Bucks. The crown is yours until somebody richer has 1,000,000.`
    : `${lo.name} is the Lord with ${fmt(lo.balance)} Picky Bucks.` + (Number.isFinite(gap) && gap > 0 ? ` ${fmt(gap)} more takes the crown.` : ' Take the crown.');
}

function showLord(lord, fromPoll = false) {
  if (lord === undefined) return;
  state.lord = lord || null;
  setLordFlair(!!(state.lord && lord.is_me));
  const banner = $('cz-lord');
  if (!banner) return;
  banner.classList.toggle('is-crowned', !!state.lord);
  // No Lord yet: the rule already heads the leaderboard, so the lobby doesn't say it twice.
  banner.hidden = !state.lord;
  lordText();
  if (!state.lord || lord.seen !== false) return;
  // The new Lord's own coronation waits for their round to settle (roundOver), so
  // the background poll never spoils a win before the reels stop.
  if (fromPoll && lord.is_me) return;
  // After the first coronation the crown goes to whoever passes the Lord with
  // 1,000,000 or more, live; a hand-over gets a smaller moment than the first.
  const back = lord.name === 'Chuck P';   // the old king is the Lord again: no "fallen" lines, he's back
  if (lord.moved) {
    toast(lord.is_me ? `The crown has changed hands. It's yours ${back ? 'again' : 'now'}, Lord ${lord.name}. Try to keep it.`
      : `The crown has changed hands. ${lord.name} is ${back ? 'back on the throne' : 'the Lord now'}. Update your groveling.`);
    say(lord.is_me ? `Lord ${lord.name}. The richest loser in the building. I'd bow, but I have no knees.`
      : `${back ? 'The king is back' : 'New Lord, same Picky'}. ${lord.name} has the most Picky Bucks, so ${lord.name} gets the crown and the statement.`);
    rpc('casino_lord_seen', { p_reign: lord.reign }).catch(() => { /* shows again next visit */ });
    return;
  }
  showCoronation(lord, async () => {
    showTenmTease(casinoApi);
    say(lord.is_me ? `All hail Lord ${lord.name}. ${back ? 'I never doubted you for a second.' : 'Chuck P who? Never heard of him.'}`
      : `All hail Lord ${lord.name}. ${back ? 'The king is back, and I serve him again.' : 'Chuck P is a fallen king. I serve a new master now.'}`);
    try { await rpc('casino_lord_seen', { p_reign: lord.reign }); } catch (e) { /* shows again next visit */ }
  });
}

function openBroke() {
  state.brokeOpen = true;
  const m = $('cz-broke');
  m.hidden = false;
  $('cz-broke-err').textContent = '';
  $('cz-broke-how').textContent = isDiamond()
    ? `Zero Picky Bucks. Impressive, even for a Diamond. ${refillLine(refill())}, no typing: tap the statement to certify it.`
    : `Zero Picky Bucks. Impressive, even for you. ${refillLine(refill())} if you type this, word for word:`;
  $('cz-broke-go').textContent = `Beg for ${fmt(refill())}`;
  const input = $('cz-broke-input');
  input.value = '';
  if (!isDiamond()) setTimeout(() => input.focus(), 50);
  say(isDiamond() ? 'Broke again, Diamond? One tap and you can grovel. You know the drill.' : 'Look who is broke. Shocking. Truly.');
}

function closeBroke() { $('cz-broke').hidden = true; state.brokeOpen = false; }

// One answer handler for the typed statement and the Diamond's one tap.
function brokeAnswer(r, err) {
  if (err) { $('cz-broke-err').textContent = cleanError(err); return; }
  applyPhrase(r.phrase);
  if (r.ok) {
    setBalance(r.balance);
    closeBroke();
    if (r.diamond && r.diamond.unlocked && !r.diamond.seen) {
      tierUpdate(r.diamond);   // the 225th: the Diamond reveal is the confetti
    } else {
      say(Number(r.balance) > 1000 ? `${BAILED}: ${fmt(r.balance)}. ${lordName()} is still a genius.` : `Correct. ${lordName()} is a genius. Here is 1,000 Picky Bucks. ${quip(RELOAD_TAIL)}`);
    }
  } else if (r.reason === 'phrase') {
    $('cz-broke-err').textContent = state.lord
      ? `Wrong king. ${state.lord.name} is the Lord now. Certify the new statement.`
      : 'Not even close. Type it exactly, word for word.';
  } else if (r.reason === 'open_hand') {
    $('cz-broke-err').textContent = 'You still have money riding. Finish that hand, or wait for your sports bets to settle.';
    setTimeout(closeBroke, 1600);
  } else {
    setBalance(r.balance);
    closeBroke();
    toast("You're not broke. Picky doesn't do charity for the solvent.");
  }
}

function wireBroke() {
  const go = $('cz-broke-go');
  const input = $('cz-broke-input');
  let busy = false;
  const submit = async () => {
    // Enter and the button share this; a second press while the first is in
    // flight would come back "not broke" and close the modal over the win.
    if (busy) return;
    busy = true;
    go.disabled = true;
    $('cz-broke-err').textContent = '';
    try {
      brokeAnswer(await rpc('casino_broke', { p_phrase: input.value }), null);
    } catch (e) {
      brokeAnswer(null, e);
    } finally {
      busy = false;
      go.disabled = false;
    }
  };
  go.addEventListener('click', submit);
  wireBrokeTap($('cz-broke-tap'), casinoApi, (r, e) => { $('cz-broke-err').textContent = ''; brokeAnswer(r, e); });
  input.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } });
}

// Every diamond view from the server: the tier show, the room, and the bet cap.
// settled: after a round (or on entry), so Vegas's invite and throw-out never
// play over a hand that's still animating; the background poll passes nothing.
// afterRound: a game's round, not the entry/resync check (vegas.js holds for it).
// The header says which room you're in (the compact phone header shows only this).
// <i> is the part that goes when there's one short line for it (a phone with somebody else here).
const ROOM_TITLES = { main: "<i>Picky's </i>Losers Casino", high: 'High Roller Room', vegas: "<i>Picky's Casino </i><span>Las Vegas</span>",
  evil: "Evil Picky's<i> Casino</i>", tenm: '<i>The </i>$10 Million Club', club100: '<i>The </i>$100 Million Club' };
let grudge = null;   // grudge.js: loads only while Grudge Match is on
let palace = null;   // palace.js: loads for ten million or more, nobody else
function tierUpdate(d, opts) {
  if (!d) return;
  const title = document.querySelector('.cz-title');
  if (title && ROOM_TITLES[d.room || 'main']) title.innerHTML = ROOM_TITLES[d.room || 'main'];
  state.maxBet = d.max_bet == null ? Infinity : Number(d.max_bet);
  state.minBet = Number(d.min_bet || 1);   // 5,000 in Vegas / Evil, a diamond in the $10M Club
  const roomWas = state.room;
  state.room = d.room || 'main';
  if (state.room !== roomWas) document.dispatchEvent(new CustomEvent('casino:room'));   // ui.js: the room's chips
  diamondUpdate(d, casinoApi);
  roomUpdate(d, casinoApi);
  vipUpdate(d, casinoApi, opts);
  tenmUpdate(d, casinoApi, opts);
  if (d.club100 || d.room === 'club100' || palace) (palace ||= import('./palace.js')).then(m => m.palaceUpdate(d, casinoApi, opts)).catch(() => { palace = null; });
  if (d.grudge != null || grudge) (grudge ||= import('./grudge.js')).then(m => m.grudgeUpdate(d, casinoApi)).catch(() => { grudge = null; });
  punishUpdate(d, casinoApi);
  marginUpdate(d, casinoApi);
}

const casinoApi = {
  fresh: true,   // the games check this: no flag = an old cached shell (fresh.js)
  rpc, setBalance, say, toast, notify,
  roundOver: () => roundOver(true),
  sync: () => roundOver(),   // not after a round: read it all again
  intoView: node => gameIntoView(node),   // phones: a table that needs the whole screen, right under the tabs
  held: () => vipHolding(),   // a Vegas throw-out is waiting on the hand: tables keep the last view up
  balance: () => till.balance(),
  hold: (stake, opts) => till.hold(stake, opts),   // hold.js: a round is playing out on screen
  afterReveal,
  room: () => state.room,
  test: () => !!state.test,   // I'm a test player (presence.js isTest)
  closed: key => isClosed(key),
  maxBet: () => state.maxBet ?? 50000,
  minBet: () => state.minBet ?? 1,
  betInput: (el, opts) => betInput(el, casinoApi, opts),
  lounge: () => state.lounge,   // the Members' Lounge as the server tells it (lounge.js); undefined while it's hidden
  openTab: tab => openTab(tab, { scroll: true }),
};

// Switched off for now (casino_closed() in Postgres; tools/casino/games.sh): a line instead of the game, and nothing asks for it.
const CLOSED = { holdem: "Texas Hold'em is closed for now.", racing: 'The races are closed for now.', blackjack: 'Blackjack is closed for now.',
  sportsbook: 'The sportsbook is closed for now.' };
const isClosed = key => state.closed.includes(key === 'racing' ? 'race' : key);

async function mountGame(key, el) {
  if (state.mounted.has(key)) return;
  if (isClosed(key)) { el.innerHTML = `<div class="cz-loading" data-testid="casino-closed">${CLOSED[key] || 'This game is closed for now.'}</div>`; return; }
  state.mounted.add(key);
  el.innerHTML = '<div class="cz-loading">Dealing you in...</div>';
  try {
    const mod = await GAMES[key]();
    el.innerHTML = '';
    mod.default(el, casinoApi);
    el.dataset.czGame = key;   // presence.js puts the tables playing now in here
    document.dispatchEvent(new CustomEvent('casino:mounted'));
  } catch (e) {
    console.error(`casino: ${key} failed to load`, e);
    state.mounted.delete(key);
    el.innerHTML = '<div class="cz-loading">This table is closed for repairs. Try another game.</div>';
  }
}

function setHash(h) {
  if (location.hash.slice(1) !== h) history.replaceState(null, '', '#' + h);
}

// Poker, Slots and Tables each have games behind one tab; the hash keeps which
// one (#poker/vp, #slots/video, #tables/craps) so a reload mid-hand lands back
// on the open hand.
const SUBS = { poker: ['holdem', 'vp'], slots: ['classic', 'video'], tables: ['roulette', 'craps'], lounge: ['drop', 'rocket'] };
function setSubMode(tab, mode) {
  const wanted = mode;
  const panel = document.querySelector(`[data-panel="${tab}"]`);
  if (!SUBS[tab].includes(mode)) mode = panel.querySelector('[data-sub][aria-pressed="true"]')?.dataset.sub || SUBS[tab][0];
  if (wanted === undefined && isClosed(mode)) mode = SUBS[tab].find(k => !isClosed(k)) || mode;
  panel.querySelectorAll('[data-sub]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.sub === mode)));
  panel.querySelectorAll('[data-sub-panel]').forEach(p => { p.hidden = p.dataset.subPanel !== mode; });
  setHash(tab + '/' + mode);
  mountGame(mode, panel.querySelector(`[data-sub-panel="${mode}"]`));
}

// On a phone a game tab is the whole screen: one compact header (room, balance,
// Picky's line), the tabs, the game. The lobby (Leaderboard) keeps the banners.
const phone = () => matchMedia('(max-width: 480px)').matches;
let viewNo = 0;
function gameIntoView(node) {   // node: this part of the game right under the tabs, instead of the whole tab
  if (!phone()) return;
  const hero = document.querySelector('.cz-hero'), tabs = document.querySelector('.cz-tabs');
  if (!hero) return;
  const no = ++viewNo;   // the latest one wins
  // the game mounts a moment later (the page may not be tall enough yet): try a few times
  let tries = 0;
  const go = () => {
    if (no !== viewNo || (node && !node.isConnected)) return;
    let y;
    if (node) y = Math.round(node.getBoundingClientRect().top + scrollY - parseFloat(getComputedStyle(tabs).top) - tabs.offsetHeight);
    else {
      const was = hero.style.position;
      hero.style.position = 'static';   // its place in the page, not where it's stuck
      y = hero.getBoundingClientRect().top + scrollY;
      hero.style.position = was;
    }
    if (Math.abs(scrollY - y) > 2) scrollTo({ top: y, behavior: 'instant' });   // the site's smooth scroll gets dropped by Safari while a table draws
    if (Math.abs(scrollY - y) > 2 && ++tries < 8) setTimeout(go, 150 * tries);
  };
  requestAnimationFrame(go);
}

// The store's row in the lobby: only while it's open to me (docs/casino.md, "The store page").
function showStore(on) { const el = $('cz-store'); if (el) el.hidden = on !== true; }

function openTab(want, { scroll = false } = {}) {
  let [tab, sub] = String(want || '').split('/');
  if (!document.querySelector(`[data-panel="${tab}"]`)) tab = 'leaderboard';
  document.body.dataset.czTab = tab;
  if (scroll && tab !== 'leaderboard') gameIntoView();
  document.querySelectorAll('.cz-tab').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  document.querySelectorAll('.cz-panel').forEach(p => { p.hidden = p.dataset.panel !== tab; });
  if (SUBS[tab] && document.querySelector(`[data-panel="${tab}"] [data-sub]`)) {
    setSubMode(tab, sub);
  } else {
    setHash(tab);
    if (GAMES[tab]) mountGame(tab, document.querySelector(`[data-panel="${tab}"]`));
  }
}

function wireTabs() {
  document.querySelectorAll('.cz-tab').forEach(b => b.addEventListener('click', () => openTab(b.dataset.tab, { scroll: true })));
  document.querySelectorAll('[data-sub]').forEach(b => b.addEventListener('click', () => { setSubMode(b.closest('[data-panel]').dataset.panel, b.dataset.sub); gameIntoView(); }));
}

function relTime(at) {
  const s = Math.max(0, (Date.now() - new Date(at).getTime()) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}

const GAME_NAMES = { blackjack: 'blackjack', slots: 'the slots', poker: 'video poker', holdem: "hold'em", race: 'the races',
  roulette: 'roulette', craps: 'the craps table', sportsbook: 'the sportsbook', plinko: 'The Drop', rocket: 'Moonshot', hunt: 'Fourth and Long Island', caper: 'Creative Accounting' };
function feedLine(r) {
  const who = `<b>${escapeHtml(r.name)}</b>`;
  if (r.game === 'welcome') return `${who} walked in and took Picky's 10,000. Welcome, loser.`;
  if (r.game === 'jackpot') return `${who} hit a progressive jackpot for ${fmt(r.delta)}!`;
  if (r.game === 'broke') return `${who} went broke and certified the statement. ${escapeHtml(lordName())} thanks you.`;
  if (r.kind === 'nye') return `${who} popped the bubbly at midnight in Aruba: ${fmt(r.delta)}. Happy New Year, loser.`;
  if (r.game === 'promo') return `${who} cashed one of Picky's offers: ${fmt(r.delta)}. Picky wants it back.`;
  if (r.game === 'margin') return `${who} won a margin call. One hand, back to ${fmt(r.delta)}.`;
  if (r.game === 'bailout') return `${who} turned out to be too big to fail: ${fmt(r.delta)}.`;
  if (r.game === 'daily') return `${who} opened Picky's daily chest: ${fmt(r.delta)}. Same time tomorrow.`;
  if (r.game === 'bowl') return `${who} cashed a Bowl Night bonus: ${fmt(r.delta)}.`;
  return `${who} ${r.net ? `won ${fmt(r.net)}` : `cashed ${fmt(r.delta)}`} at ${GAME_NAMES[r.game] || r.game}.`;   // net: without the stake that came back
}
function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function refreshFeed() {
  if (document.hidden) return;
  try {
    const rows = await rpc('casino_feed');
    afterReveal('feed', () => {   // my own win is in it
      $('cz-feed').innerHTML = (rows || []).filter(r => state.test || !isTest(r.name)).slice(0, 8).map(r =>
        `<li>${feedLine(r)} <span class="cz-ago">${relTime(r.at)}</span></li>`).join('')
        || '<li>Quiet in here. Go lose something.</li>';
    }, { hand: true });
  } catch (e) { /* the feed is decoration */ }
}

function paintPicky() {
  document.querySelectorAll('[data-picky]').forEach(el => { el.innerHTML = PICKY_SVG; });
}

function gate(text) {
  arrive({ now: true });
  $('cz-loading').hidden = true;
  $('cz-gate-text').textContent = text;
  $('cz-gate').hidden = false;
}

const SIGNIN = './signin.html?next=casino.html';
// A dead or mangled token in storage: PostgREST answers 401 / PGRST30x / "JWT ...".
const isAuthError = e => /^PGRST30\d$/.test(e?.code || '') || /jwt|jws|invalid claim|unauthori[sz]ed|token/i.test(e?.raw || '');

export async function startCasino() {
  paintPicky();
  const { data: { session } } = await supabase.auth.getSession();
  if (!session) { location.replace(SIGNIN); return; }

  let entered;
  const enter = rpc('casino_enter');
  const arrest = rpc('casino_arrest').catch(() => null);   // somebody got caught (arrest.js)
  const standing = loadStanding(supabase, enter.then(r => r && r.standing, () => null));   // Picky's playoff jokes need it
  try {
    entered = await enter;
  } catch (e) {
    if (isAuthError(e)) {
      try { await supabase.auth.signOut({ scope: 'local' }); } catch (_) { /* leaving anyway */ }
      location.replace(SIGNIN);
      return;
    }
    console.error('casino_enter failed', e);
    gate('The casino is having technical difficulties. Picky blames the refs.');
    return;
  }
  if (!entered.allowed) {
    if (entered.standing === 'signed_out') { location.replace(SIGNIN); return; }
    gate(BLOCKED_TEXT);
    return;
  }

  // The whole casino is closed for now: one line, and nothing here asks for anything again.
  if (isClosed('house')) { gate(`The casino is closed for now. Your ${fmt(entered.balance)} Picky Bucks are safe and will be here when it opens again.`); return; }

  await standing;
  state.inside = true;
  $('cz-loading').hidden = true;
  $('cz-casino').hidden = false;
  watchHeroBalance();
  setBalance(entered.balance);
  state.test = isTest(entered.name);
  const trip = arriving();   // the other end of a room change (travel.js): its scene is still up
  const caught = entered.first_visit ? null : await arrest;
  if (caught && !caught.seen) arrive({ now: true });
  await playArrest(caught, casinoApi);   // once; the crown and the bail form wait behind it
  if (entered.lounge) { state.lounge = entered.lounge; try { (await import('./lounge.js')).default($('cz-casino'), casinoApi); } catch (e) { console.error('casino: no lounge', e); } }
  showStore(entered.store);
  wireTabs();
  wireBroke();
  showLord(entered.lord);
  applyPhrase(entered.phrase);
  tierUpdate(entered.diamond);

  if (entered.first_visit) {
    $('cz-welcome-text').textContent = welcomeText(entered.lord);
    $('cz-welcome').hidden = false;
    $('cz-welcome-ok').addEventListener('click', () => {
      $('cz-welcome').hidden = true;
      say(quip(WELCOME_OK));
    }, { once: true });
  } else if (trip && (entered.diamond?.room || 'main') === trip.to) {
    say(arrivalLine(trip) || quip(IDLE_LINES));
  } else if (isBlack()) {
    say('A Black Diamond walks in. The velvet rope lifts itself. Still a loser, just an expensive one.');
  } else if (isDiamond()) {
    say('A Diamond member walks in. Somebody get this loser a velvet rope.');
  } else {
    say(quip(IDLE_LINES));
  }

  openTab(location.hash.slice(1) || 'leaderboard', { scroll: true });
  arrive();
  if (!isClosed('floor')) startPresence(casinoApi, { openTab });   // its live connection keeps the database busy the whole time a page is open
  startOffers(casinoApi, $('cz-offers'));
  import('./escape.js').then(m => m.default($('cz-escape'), casinoApi)).catch(() => {});   // one player's card: never breaks the floor
  startDaily(casinoApi);
  startBowls(casinoApi);
  startTower(casinoApi);
  startWall(casinoApi, { openTab });
  startStories(casinoApi, $('cz-stories'));
  jackpotBoard($('cz-jackpots'), { testid: 'casino-jackpots', bet: () => state.minBet || 1 });   // the pair the room's smallest bet plays for
  startJackpots(casinoApi);
  refreshFeed();
  every(BACKGROUND_MS, refreshFeed);
  if (!isClosed('floor')) watchTables(casinoApi, 20000);
  // A coronation or a Diamond unlock shows up for everyone in here within a minute.
  // Lord, Diamond and statement only: the balance stays with the games (a poll
  // must never show a win before the reels stop).
  const look = async () => {
    if (document.hidden || state.brokeChecking || till.revealing()) return;
    if (state.owed && !till.busy()) { roundOver(true, true); return; }   // the rounds since the last minute, all at once
    security(true).catch(() => { /* decoration */ });
    try {
      const epoch = till.epoch();
      const st = await rpc('casino_status');
      if (epoch !== till.epoch() || till.revealing()) return;   // a round started meanwhile: it would show its bonus early
      // with a hand in play, anything about me waits for roundOver: the table may have just settled it
      if (!till.busy() || !st.lord?.is_me) showLord(st.lord, true);
      applyPhrase(st.phrase);
      showStore(st.store);
      if (!till.busy()) tierUpdate(st.diamond);
    } catch (e) { /* decoration */ }
  };
  every(BACKGROUND_MS, look);
  setTimeout(look, 8000);   // what happened while they were walking in (a club reload)
  if (!entered.first_visit) roundOver();
  // a try-out of Picky's bouncers with pretend bets: casino.html?bouncers
  if (new URLSearchParams(location.search).has('bouncers')) Promise.all([import('./bouncers.js'), import('./backroom.js')]).then(([m, k]) => { state.bouncers = m; m.preview(casinoApi, k); }).catch(() => {});
  let waiting = false;   // a bug report of mine without an answer yet (js/bugReport.js)
  try { waiting = !!localStorage.getItem('cfb_bug_news'); } catch (e) { /* private mode */ }
  if (waiting) setTimeout(() => import('../bugReport.js').then(m => m.bugNews(casinoApi)).catch(() => {}), 4000);
  // Back online, or back to this tab (maybe after playing in another one): the
  // header re-reads the balance from the server.
  addEventListener('online', roundOver);
  document.addEventListener('casino:resync', () => roundOver());   // js/newyear.js after its bonus
  document.addEventListener('visibilitychange', () => { if (!document.hidden) roundOver(); });
}
