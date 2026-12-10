// js/casino/holdemLogic.js: pure Texas Hold'em logic (no DOM, no Supabase).
//
// Mirrors supabase/migrations/20261210150500_casino_holdem.sql:
//   rank7(cards)      == casino_holdem_rank7(int[])   (same number for the same cards)
//   handName(score)   == casino_holdem_hand_name(bigint)
//   handDesc(score)   == casino_holdem_hand_desc(bigint)   (20261210170700_casino_holdem_nl.sql)
//   buildPots(...)    == casino_holdem_pots / the layers in casino_holdem_finish
//   legalActions(...) == casino_holdem_can(stack, bet, cur_bet, min_raise)
// The server decides every hand; the page uses this to label your hand and to
// build the action bar.
//
// Cards are 0..51: rank = card % 13 (0 = A .. 12 = K), suit = card / 13 (S H D C).

export const SB = 10;
export const BB = 20;
export const BUYIN_MIN = 400;
export const BUYIN_MAX = 10000;
export const BUYIN_DEFAULT = 2000;
export const TURN_SECONDS = 25;

const B4 = 759375, B3 = 50625, B2 = 3375, B1 = 225, B0 = 15;

export const CATEGORY = ['High Card', 'Pair', 'Two Pair', 'Three of a Kind', 'Straight', 'Flush',
  'Full House', 'Four of a Kind', 'Straight Flush'];

/** rank value 2..14 (ace high) */
export const rankValue = c => (c % 13 === 0 ? 14 : (c % 13) + 1);
export const suitOf = c => Math.floor(c / 13);

const RANK_TEXT = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const SUIT_TEXT = ['♠', '♥', '♦', '♣'];
export const rankText = c => RANK_TEXT[c % 13];
export const suitText = c => SUIT_TEXT[suitOf(c)];
export const isRed = c => suitOf(c) === 1 || suitOf(c) === 2;
export const cardText = c => rankText(c) + suitText(c);

/** 'AS' / '10H' / 'TD' / 'KC' -> 0..51 */
export function parseCard(t) {
  const s = String(t).trim().toUpperCase();
  const r = s.slice(0, -1), su = 'SHDC'.indexOf(s.slice(-1));
  const ri = { A: 0, J: 10, Q: 11, K: 12, T: 9 }[r] ?? (Number(r) - 1);
  if (su < 0 || !(ri >= 0 && ri <= 12)) throw new Error(`bad card ${t}`);
  return ri + 13 * su;
}
export const parseCards = s => String(s).trim().split(/\s+/).filter(Boolean).map(parseCard);

function straightHi(vals) {
  const a = [...new Set(vals)].sort((x, y) => y - x);
  if (!a.length) return 0;
  if (a.includes(14)) a.push(1);
  let prev = -1, run = 0;
  for (const x of a) {
    run = x === prev - 1 ? run + 1 : 1;
    if (run >= 5) return x + 4;
    prev = x;
  }
  return 0;
}

/** Score of the best 5 of up to 7 cards. Higher wins; equal is a split. */
export function rank7(cards) {
  if (!cards || !cards.length) return 0;
  const r = [], s = [], cnt = new Array(15).fill(0);
  for (const c of cards) {
    if (!Number.isInteger(c) || c < 0 || c > 51) throw new Error(`bad card ${c}`);
    const v = rankValue(c);
    r.push(v); s.push(suitOf(c)); cnt[v]++;
  }
  const suitCount = [0, 0, 0, 0];
  s.forEach(x => suitCount[x]++);
  const fs = suitCount.findIndex(n => n >= 5);
  let fr = null;
  if (fs >= 0) {
    fr = r.filter((_, i) => s[i] === fs).sort((a, b) => b - a);
    const hi = straightHi(fr);
    if (hi > 0) return 8 * B4 + hi * B3;
  }
  const quads = [], trips = [], pairs = [], singles = [];
  for (let v = 14; v >= 2; v--) {
    if (cnt[v] === 4) quads.push(v); else if (cnt[v] === 3) trips.push(v);
    else if (cnt[v] === 2) pairs.push(v); else if (cnt[v] === 1) singles.push(v);
  }
  const z = x => x || 0;
  if (quads.length) {
    const k = Math.max(0, ...r.filter(x => x !== quads[0]));
    return 7 * B4 + quads[0] * B3 + k * B2;
  }
  if (trips.length && (trips.length > 1 || pairs.length)) {
    return 6 * B4 + trips[0] * B3 + Math.max(z(trips[1]), z(pairs[0])) * B2;
  }
  if (fr) return 5 * B4 + fr[0] * B3 + fr[1] * B2 + fr[2] * B1 + fr[3] * B0 + fr[4];
  const hi = straightHi(r);
  if (hi > 0) return 4 * B4 + hi * B3;
  if (trips.length) return 3 * B4 + trips[0] * B3 + z(singles[0]) * B2 + z(singles[1]) * B1;
  if (pairs.length >= 2) return 2 * B4 + pairs[0] * B3 + pairs[1] * B2 + Math.max(z(pairs[2]), z(singles[0])) * B1;
  if (pairs.length === 1) return B4 + pairs[0] * B3 + z(singles[0]) * B2 + z(singles[1]) * B1 + z(singles[2]) * B0;
  return z(singles[0]) * B3 + z(singles[1]) * B2 + z(singles[2]) * B1 + z(singles[3]) * B0 + z(singles[4]);
}

export const category = score => Math.floor(score / B4);

export function handName(score) {
  const c = category(score);
  if (c === 8) return Math.floor((score % B4) / B3) === 14 ? 'Royal Flush' : 'Straight Flush';
  return CATEGORY[c];
}

const RANK_WORD = ['', '', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
const RANK_WORDS = ['', '', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];

/** "Pair of Aces", "Full House, Kings full of Fours"... == casino_holdem_hand_desc(bigint) */
export function handDesc(score) {
  const c = category(score);
  const r1 = Math.floor((score % B4) / B3), r2 = Math.floor((score % B3) / B2);
  switch (c) {
    case 8: return r1 === 14 ? 'Royal Flush' : `Straight Flush, ${RANK_WORD[r1]} high`;
    case 7: return `Four of a Kind, ${RANK_WORDS[r1]}`;
    case 6: return `Full House, ${RANK_WORDS[r1]} full of ${RANK_WORDS[r2]}`;
    case 5: return `Flush, ${RANK_WORD[r1]} high`;
    case 4: return `Straight, ${RANK_WORD[r1]} high`;
    case 3: return `Three of a Kind, ${RANK_WORDS[r1]}`;
    case 2: return `Two Pair, ${RANK_WORDS[r1]} and ${RANK_WORDS[r2]}`;
    case 1: return `Pair of ${RANK_WORDS[r1]}`;
    default: return `High Card, ${RANK_WORD[r1]}`;
  }
}

/** >0 if a beats b, <0 if b wins, 0 split. */
export const compareHands = (a, b) => Math.sign(rank7(a) - rank7(b));

/** Label for your own hand so far (2 cards preflop: "Pair" or "High Card"). */
export function describe(cards) {
  if (!cards || cards.length < 2) return '';
  return handName(rank7(cards));
}

/** Full label for your own hand so far ("Pair of Aces"). */
export function describeFull(cards) {
  if (!cards || cards.length < 2) return '';
  return handDesc(rank7(cards));
}

/** Seats ordered clockwise starting left of the button. */
export function fromButton(seats, button) {
  return [...seats].sort((a, b) => ((a <= button) - (b <= button)) || a - b);
}

/**
 * Pots from what each player put in this hand.
 * players: [{seat, total, folded}] (every player dealt in, folded or not).
 * One layer per distinct total among live players; folded chips count toward the
 * layers they reach; anything above the top live layer joins the last pot.
 * -> [{amount, eligible: [seat]}]
 */
export function buildPots(players) {
  const live = players.filter(p => !p.folded && p.total > 0);
  const levels = [...new Set(live.map(p => p.total))].sort((a, b) => a - b);
  const pots = [];
  let prev = 0;
  for (const lv of levels) {
    const amount = players.reduce((s, p) => s + Math.min(p.total, lv) - Math.min(p.total, prev), 0);
    const eligible = live.filter(p => p.total >= lv).map(p => p.seat).sort((a, b) => a - b);
    if (amount > 0) pots.push({ amount, eligible });
    prev = lv;
  }
  const rest = players.reduce((s, p) => s + Math.max(p.total - prev, 0), 0);
  if (rest > 0 && pots.length) pots[pots.length - 1].amount += rest;
  return pots;
}

/** Hand back the uncalled part of a lone biggest bet. Returns new totals (copy). */
export function returnUncalled(players) {
  const out = players.map(p => ({ ...p }));
  const mx = Math.max(0, ...out.map(p => p.total));
  const top = out.filter(p => p.total === mx);
  if (top.length === 1 && !top[0].folded) {
    top[0].total = Math.max(0, ...out.filter(p => p.total < mx).map(p => p.total));
  }
  return out;
}

/** Split amount among winners (already in order left of the button); odd chips to the first. */
export function splitPot(amount, winners) {
  const share = Math.floor(amount / winners.length);
  const rem = amount - share * winners.length;
  return winners.map((seat, i) => ({ seat, amount: share + (i === 0 ? rem : 0) }));
}

/**
 * Award a finished hand. players: [{seat, total, folded, cards: [2 hole cards]}],
 * board: 5 cards, button: seat. Returns {won: {seat: amount}, pots: [{amount, eligible, winners}]}.
 */
export function awardPots(players, board, button) {
  const ps = returnUncalled(players);
  const live = ps.filter(p => !p.folded);
  const won = Object.fromEntries(ps.map(p => [p.seat, 0]));
  if (live.length === 1) {
    const amount = ps.reduce((s, p) => s + p.total, 0);
    won[live[0].seat] = amount;
    return { won, pots: [{ amount, eligible: [live[0].seat], winners: [live[0].seat]}], totals: ps };
  }
  const score = Object.fromEntries(live.map(p => [p.seat, rank7([...p.cards, ...board])]));
  // folded chips above the top live layer ride with the last pot, all to its first winner (as in SQL)
  const top = Math.max(...live.map(p => p.total));
  const rest = ps.reduce((s, p) => s + Math.max(p.total - top, 0), 0);
  const built = buildPots(ps);
  const pots = built.map((pot, i) => {
    const best = Math.max(...pot.eligible.map(s => score[s]));
    const winners = fromButton(pot.eligible.filter(s => score[s] === best), button);
    const extra = i === built.length - 1 ? rest : 0;
    for (const { seat, amount } of splitPot(pot.amount - extra, winners)) won[seat] += amount;
    won[winners[0]] += extra;
    return { ...pot, winners };
  });
  return { won, pots, totals: ps };
}

/**
 * What a player may do on their turn. Amounts for bet/raise are "raise to"
 * totals for this street. stack = chips behind, bet = put in this street,
 * curBet = bet to match, minRaise = size of the last full raise (BB at a street start).
 * locked = already acted and only a short all-in came since: call or fold, no
 * raise unless what you face adds up to a full raise (casino_holdem_can 5-arg).
 */
export function legalActions({ stack, bet, curBet, minRaise, locked = false }) {
  const toCall = Math.max(curBet - bet, 0);
  return {
    fold: true,
    check: curBet - bet <= 0,
    call: curBet - bet > 0 && stack > 0,
    call_amount: Math.min(toCall, stack),
    bet: curBet === 0 && stack > 0,
    raise: curBet > 0 && stack > curBet - bet && (!locked || curBet - bet >= minRaise),
    min: Math.min(curBet + minRaise, bet + stack),
    max: bet + stack,
  };
}

/** Clamp a raise-to target into [min, max] (the server refuses anything else). */
export function clampRaise(x, can) {
  return Math.max(can.min, Math.min(can.max, Math.floor(Number(x) || 0)));
}

/** Quick raise-to sizes: half pot, pot, all in (pot = everything in the middle, bets included). */
export function quickSizes({ potTotal, curBet, bet, can }) {
  const toCall = Math.max(curBet - bet, 0);
  const potAfterCall = potTotal + toCall;
  return {
    half: clampRaise(curBet + Math.round(potAfterCall / 2), can),
    pot: clampRaise(curBet + potAfterCall, can),
    allin: can.max,
  };
}
