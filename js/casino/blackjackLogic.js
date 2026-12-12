// js/casino/blackjackLogic.js: Picky's Losers Casino blackjack, pure logic.
//
// Mirrors supabase/migrations/20261210150100_casino_blackjack.sql. The server
// deals and settles every real hand; this file exists so the felt can label
// cards and totals, and so the scratch harness can run a fake table. The shared
// vectors in tools/casino/sql/blackjack.test.sql are checked against BOTH this
// file (tools/casino/blackjack.test.mjs) and the SQL, so the two can't drift.
//
// House rules: 6-deck shoe shuffled fresh each hand (shoe values 0..311, card
// = v % 52), dealer stands on all 17s, dealer peeks (a dealer blackjack ends the
// hand at once), blackjack pays 3:2 (bet + floor(bet * 3 / 2)), double on any
// first two cards (also after a split, not split aces), split once on equal
// blackjack value, split aces get one card each, no insurance, no surrender.
//
// Deal order: card 1 to every seat that bet (seat order), dealer up, card 2 to
// every seat, dealer hole. A split draws the second card for hand 1 and then for
// hand 2 straight away. The dealer only draws when some hand at the table is
// still live (not bust, not a blackjack).

export const RANKS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
export const SUITS = ['♠', '♥', '♦', '♣'];

export function cardRank(card) { return card % 13; }
export function cardSuit(card) { return Math.floor(card / 13) % 4; }
export function isRed(card) { const s = cardSuit(card); return s === 1 || s === 2; }
export function cardLabel(card) { return RANKS[cardRank(card)] + SUITS[cardSuit(card)]; }

export function cardValue(card) {
  const r = cardRank(card);
  if (r === 0) return 11;
  if (r >= 9) return 10;
  return r + 1;
}

// Aces at eleven, demoted one at a time while the hand is over 21. Same loop as
// casino_bj_count() in SQL.
function count(cards) {
  let total = 0, aces = 0;
  for (const c of cards) { const v = cardValue(c); total += v; if (v === 11) aces++; }
  while (total > 21 && aces > 0) { total -= 10; aces--; }
  return { total, aces };
}

export function handTotal(cards) { return count(cards).total; }
export function isSoft(cards) { return count(cards).aces > 0; }
export function isNatural(cards) { return cards.length === 2 && handTotal(cards) === 21; }
// Split only a true pair: the same RANK (K-K, 10-10), not just the same value (K-J is no pair).
export function canSplitCards(cards) { return cards.length === 2 && cards[0] % 13 === cards[1] % 13; }

// Stand on all 17s. `next` is the rest of the shoe in order (already % 52).
export function dealerPlay(dealer, next) {
  const hand = [...dealer];
  let i = 0;
  while (handTotal(hand) < 17) {
    if (i >= next.length) throw new Error('casino: shoe ran out');
    hand.push(next[i++]);
  }
  return hand;
}

// One hand against the final dealer hand. `bet` is the hand's whole stake
// (already doubled if it was doubled). Returns what comes back to the wallet.
export function settleHand({ cards, bet, split = false }, dealer) {
  const p = handTotal(cards), d = handTotal(dealer);
  const pbj = !split && isNatural(cards), dbj = isNatural(dealer);
  if (p > 21) return { result: 'bust', payout: 0 };
  if (pbj && dbj) return { result: 'push', payout: bet };
  if (dbj) return { result: 'lose', payout: 0 };
  if (pbj) return { result: 'blackjack', payout: bet + Math.floor(bet * 3 / 2) };
  if (d > 21 || p > d) return { result: 'win', payout: bet * 2 };
  if (p === d) return { result: 'push', payout: bet };
  return { result: 'lose', payout: 0 };
}

export function handLive(h) { return handTotal(h.cards) <= 21 && !(!h.split && isNatural(h.cards)); }

// --- one hand at a table: same steps as the SQL table engine -----------------
//
// table = { deck, pos, dealer, phase: 'playing'|'done', seats: [{ seat, bet,
//   hands: [{cards, bet, done, doubled, split, splitAces, result, payout}],
//   payout }] }. The wallet lives outside: actSeat returns `cost` (chips to take
// now); each seat's payout (chips to give back) is set once phase is 'done'.

function draw(t) {
  if (t.pos >= t.deck.length) throw new Error('casino: shoe ran out');
  return t.deck[t.pos++] % 52;
}

export function seatActive(seat) {
  const i = seat.hands.findIndex(h => !h.done);
  return i < 0 ? null : i;
}

export function finishTable(t) {
  if (t.phase !== 'playing' || t.seats.some(s => seatActive(s) !== null)) return t;
  if (t.seats.some(s => s.hands.some(handLive))) {
    const final = dealerPlay(t.dealer, t.deck.slice(t.pos).map(v => v % 52));
    t.pos += final.length - t.dealer.length;
    t.dealer = final;
  }
  for (const s of t.seats) {
    s.payout = 0;
    for (const h of s.hands) {
      const r = settleHand(h, t.dealer);
      h.result = r.result; h.payout = r.payout; h.done = true;
      s.payout += r.payout;
    }
  }
  t.phase = 'done';
  return t;
}

// bets: [{seat, bet}] for every seat that bet, in seat order.
export function dealTable(deck, bets) {
  if (!bets.length) throw new Error('casino: no bets on the table');
  const t = { deck: [...deck], pos: 0, dealer: [], phase: 'playing', seats: [] };
  const c1 = bets.map(() => draw(t));
  const up = draw(t);
  const c2 = bets.map(() => draw(t));
  const hole = draw(t);
  t.dealer = [up, hole];
  const dbj = isNatural(t.dealer);   // the peek
  t.seats = bets.map((b, i) => ({
    seat: b.seat, bet: b.bet, payout: null,
    hands: [{
      cards: [c1[i], c2[i]], bet: b.bet, done: dbj || handTotal([c1[i], c2[i]]) >= 21,
      doubled: false, split: false, splitAces: false, result: null, payout: null,
    }],
  }));
  return finishTable(t);
}

export function seatOf(t, seatNo) { return t.seats.find(s => s.seat === seatNo) || null; }

export function allowedFor(t, seatNo, balance) {
  const s = t.phase === 'playing' ? seatOf(t, seatNo) : null;
  const i = s ? seatActive(s) : null;
  if (i === null) return { hit: false, stand: false, double: false, split: false };
  const h = s.hands[i];
  return {
    hit: true,
    stand: true,
    double: h.cards.length === 2 && !h.splitAces && balance >= h.bet,
    split: s.hands.length === 1 && canSplitCards(h.cards) && balance >= h.bet,
  };
}

// Throws Error('casino: ...') with the SQL's messages. `balance` is the wallet
// before this step; a double/split it can't cover throws the core's message.
export function actSeat(t, seatNo, action, balance) {
  const s = t.phase === 'playing' ? seatOf(t, seatNo) : null;
  const i = s ? seatActive(s) : null;
  if (i === null) throw new Error('casino: no hand in play');
  const h = s.hands[i];
  let cost = 0;
  if (action === 'hit') {
    h.cards.push(draw(t));
    if (handTotal(h.cards) >= 21) h.done = true;
  } else if (action === 'stand') {
    h.done = true;
  } else if (action === 'double') {
    if (h.cards.length !== 2 || h.splitAces) throw new Error("casino: can't double now");
    if (balance < h.bet) throw new Error('casino: not enough Picky Bucks');
    cost = h.bet;
    h.bet *= 2; h.doubled = true;
    h.cards.push(draw(t));
    h.done = true;
  } else if (action === 'split') {
    if (s.hands.length !== 1 || !canSplitCards(h.cards)) throw new Error("casino: can't split now");
    if (balance < h.bet) throw new Error('casino: not enough Picky Bucks');
    cost = h.bet;
    const aces = cardRank(h.cards[0]) === 0;
    const [a, b] = h.cards;
    const h2 = { ...h, cards: [b] };
    h.cards = [a, draw(t)];
    h2.cards.push(draw(t));
    for (const x of [h, h2]) {
      x.split = true; x.splitAces = aces;
      x.done = aces || handTotal(x.cards) >= 21;
    }
    s.hands.push(h2);
  } else {
    throw new Error(`casino: can't ${/^[a-z]{1,12}$/.test(action) ? action : 'do that'} now`);
  }
  finishTable(t);
  return { cost };
}

// The act clock ran out: stand every unfinished hand of that seat.
export function standSeat(t, seatNo) {
  const s = seatOf(t, seatNo);
  if (s) for (const h of s.hands) h.done = true;
  return finishTable(t);
}

// The JSON pieces the RPC view uses.
export function handView(h) {
  return {
    cards: [...h.cards], bet: h.bet, total: handTotal(h.cards), soft: isSoft(h.cards),
    done: h.done, doubled: h.doubled, result: h.result, payout: h.payout,
  };
}

export function dealerView(t) {
  if (!t || !t.dealer.length) return { cards: [], total: 0 };
  if (t.phase === 'playing') return { cards: [t.dealer[0], null], total: handTotal([t.dealer[0]]) };
  return { cards: [...t.dealer], total: handTotal(t.dealer) };
}
