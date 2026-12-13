// js/casino/blackjackLogic.js: Picky's Losers Casino blackjack, pure logic.
//
// Mirrors the SQL table engine (supabase/migrations/20261210150100_casino_blackjack.sql
// as upgraded by 20261212160500_casino_bj_rules.sql). The server deals and settles
// every real hand; this file labels cards and totals for the felt, runs fake
// tables for tests, and drives the Monte Carlo RTP (js/casino/bjRules.js). The
// shared vectors in tools/casino/sql/blackjack.test.sql and bj_vectors.test.sql
// are checked against BOTH this file and the SQL, so the two can't drift.
//
// House rules (RULES, the server reads the same numbers from casino_bj_rules()):
//   6-deck shoe, cut card 60 to 80 cards from the end, one burn card, a new shoe
//   when the cut card has come out (shoe values 0..311, card = v % 52).
//   Dealer stands on soft 17 (s17; false = hits soft 17), peeks under an ace
//   (after insurance) or a ten. Blackjack pays 3:2 (bet + floor(bet * 3 / 2)).
//   Insurance (floor(bet / 2), pays 2:1) or even money on a blackjack when the
//   dealer shows an ace. Late surrender on an unsplit first two cards (half back,
//   rounded down). Double on any first two cards, also after a split.
//   Split a true pair (same RANK), re-split to 4 hands; split aces get one card
//   each, can't be re-split or doubled; 21 on a split hand is 21, not blackjack.
//   Side bets on the deal: Perfect Pairs and 21+3 (each at most the main bet).
//
// Deal order: card 1 to every seat that bet (seat order), dealer up, card 2 to
// every seat, dealer hole. A split draws the second card for the first hand and
// then for the new hand (placed right after it) straight away. The dealer only
// draws when some hand at the table is still live.

export const RULES = Object.freeze({
  decks: 6, s17: true, das: true, maxHands: 4, resplitAces: false,
  surrender: true, insurance: true, bjNum: 3, bjDen: 2, cutMin: 60, cutSpread: 20,
});
export const PP_PAYS = Object.freeze({ mixed: 6, colored: 12, perfect: 25 });
export const T3_PAYS = Object.freeze({ flush: 5, straight: 10, trips: 30, straight_flush: 40, suited_trips: 100 });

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

// Live = the dealer has to play against it: not bust, not a blackjack, not
// surrendered, not paid even money.
export function handLive(h) {
  return handTotal(h.cards) <= 21 && !h.surrendered && !h.evenMoney && !(!h.split && isNatural(h.cards));
}

// --- side bets -----------------------------------------------------------------

/** Perfect Pairs on the first two cards: null | 'mixed' | 'colored' | 'perfect'. */
export function perfectPairs(a, b) {
  if (cardRank(a) !== cardRank(b)) return null;
  if (cardSuit(a) === cardSuit(b)) return 'perfect';
  if (isRed(a) === isRed(b)) return 'colored';
  return 'mixed';
}

/** 21+3 on the player's two cards and the dealer's up card (A-2-3 and Q-K-A both run). */
export function twentyOnePlus3(a, b, up) {
  const cs = [a, b, up];
  const r = cs.map(cardRank).sort((x, y) => x - y);
  const flush = new Set(cs.map(cardSuit)).size === 1;
  const trips = r[0] === r[2];
  const straight = new Set(r).size === 3 && (r[2] - r[0] === 2 || (r[0] === 0 && r[1] === 11 && r[2] === 12));
  if (trips && flush) return 'suited_trips';
  if (straight && flush) return 'straight_flush';
  if (trips) return 'trips';
  if (straight) return 'straight';
  if (flush) return 'flush';
  return null;
}

export const sidePay = (amt, key, table) => (key ? amt * (table[key] + 1) : 0);

// Can this hand split now: a true pair, room for another hand, not split aces.
export function canSplitHand(h, nHands, rules = RULES) {
  return canSplitCards(h.cards) && nHands < rules.maxHands && !(h.splitAces && !rules.resplitAces);
}

export function dealerShouldHit(cards, rules = RULES) {
  const t = handTotal(cards);
  return t < 17 || (t === 17 && !rules.s17 && isSoft(cards));
}

// --- one hand at a table: same steps as the SQL table engine -----------------
//
// table = { deck, pos, dealer, rules, phase: 'insurance'|'playing'|'done', seats: [{
//   seat, bet, side: {pp, t3}, sideRes, ins (null = not answered yet), insPayout,
//   hands: [{cards, bet, done, doubled, split, splitAces, surrendered, evenMoney, result, payout}],
//   payout }] }. The wallet lives outside: actSeat returns `cost` (chips to take
// now); each seat's payout (chips to give back: hands + insurance + side bets)
// is set once phase is 'done'.

function draw(t) {
  if (t.pos >= t.deck.length) throw new Error('casino: shoe ran out');
  return t.deck[t.pos++] % 52;
}

const newHand = (cards, bet) => ({
  cards, bet, done: false, doubled: false, split: false, splitAces: false,
  surrendered: false, evenMoney: false, result: null, payout: null,
});

export function seatActive(seat) {
  const i = seat.hands.findIndex(h => !h.done);
  return i < 0 ? null : i;
}

// One hand against the final dealer hand (after surrender / even money).
export function settleFinal(h, dealer) {
  if (h.evenMoney) return { result: 'even_money', payout: 2 * h.bet };
  if (h.surrendered) return { result: 'surrender', payout: Math.floor(h.bet / 2) };
  return settleHand(h, dealer);
}

export function finishTable(t) {
  if (!['playing', 'insurance'].includes(t.phase)) return t;
  if (t.phase === 'playing' && t.seats.some(s => seatActive(s) !== null)) return t;
  const dbj = isNatural(t.dealer);
  if (!dbj && t.seats.some(s => s.hands.some(handLive))) {
    while (dealerShouldHit(t.dealer, t.rules)) t.dealer.push(draw(t));
  }
  for (const s of t.seats) {
    s.payout = 0;
    for (const h of s.hands) {
      const r = settleFinal(h, t.dealer);
      h.result = r.result; h.payout = r.payout; h.done = true;
      s.payout += r.payout;
    }
    s.insPayout = s.ins > 0 && dbj ? s.ins * 3 : 0;
    s.payout += s.insPayout + s.sideRes.pp.payout + s.sideRes.t3.payout;
  }
  t.phase = 'done';
  return t;
}

// Everyone answered insurance: peek. A blackjack ends the hand; else play on.
function afterInsurance(t) {
  if (t.phase !== 'insurance' || t.seats.some(s => s.ins === null)) return t;
  if (isNatural(t.dealer)) return finishTable(t);
  t.phase = 'playing';
  return finishTable(t);
}

// bets: [{seat, bet, pp, t3}] for every seat that bet, in seat order.
export function dealTable(deck, bets, rules = RULES) {
  if (!bets.length) throw new Error('casino: no bets on the table');
  const t = { deck: [...deck], pos: 0, dealer: [], phase: 'playing', seats: [], rules };
  const c1 = bets.map(() => draw(t));
  const up = draw(t);
  const c2 = bets.map(() => draw(t));
  const hole = draw(t);
  t.dealer = [up, hole];
  const dbj = isNatural(t.dealer);
  const aceUp = rules.insurance && cardRank(up) === 0;
  t.seats = bets.map((b, i) => {
    const pp = b.pp || 0, t3 = b.t3 || 0;
    const ppKey = pp ? perfectPairs(c1[i], c2[i]) : null;
    const t3Key = t3 ? twentyOnePlus3(c1[i], c2[i], up) : null;
    const h = newHand([c1[i], c2[i]], b.bet);
    h.done = (dbj && !aceUp) || handTotal(h.cards) >= 21;
    return {
      seat: b.seat, bet: b.bet, side: { pp, t3 }, payout: null,
      sideRes: { pp: { amount: pp, key: ppKey, payout: sidePay(pp, ppKey, PP_PAYS) },
                 t3: { amount: t3, key: t3Key, payout: sidePay(t3, t3Key, T3_PAYS) } },
      ins: aceUp ? null : 0, insPayout: null, hands: [h],
    };
  });
  t.phase = aceUp ? 'insurance' : 'playing';
  return aceUp ? t : finishTable(t);
}

export function seatOf(t, seatNo) { return t.seats.find(s => s.seat === seatNo) || null; }
// Seats act in turn, lowest seat first (20261213020000_casino_live_tables.sql).
export function turnSeat(t) {
  if (t.phase !== 'playing') return null;
  const s = t.seats.filter(x => seatActive(x) !== null).sort((a, b) => a.seat - b.seat)[0];
  return s ? s.seat : null;
}

const NONE = Object.freeze({ hit: false, stand: false, double: false, split: false, surrender: false,
  insurance: false, no_insurance: false, even_money: false });

export function allowedFor(t, seatNo, balance) {
  const s = ['playing', 'insurance'].includes(t.phase) ? seatOf(t, seatNo) : null;
  if (!s) return { ...NONE };
  const rules = t.rules || RULES;
  if (t.phase === 'insurance') {
    if (s.ins !== null) return { ...NONE };
    const h = s.hands[0]; const nat = isNatural(h.cards); const ins = Math.floor(h.bet / 2);
    return { ...NONE, no_insurance: true, insurance: !nat && ins >= 1 && balance >= ins, even_money: nat };
  }
  const i = seatActive(s);
  if (i === null || turnSeat(t) !== seatNo) return { ...NONE };
  const h = s.hands[i];
  const first = h.cards.length === 2;
  return {
    ...NONE,
    hit: true,
    stand: true,
    double: first && !h.splitAces && (!h.split || rules.das) && balance >= h.bet,
    split: canSplitHand(h, s.hands.length, rules) && balance >= h.bet,
    surrender: rules.surrender && first && s.hands.length === 1 && !h.split,
  };
}

const enough = (balance, amt) => { if (balance < amt) throw new Error('casino: not enough Picky Bucks'); };

// Throws Error('casino: ...') with the SQL's messages. `balance` is the wallet
// before this step; a stake it can't cover throws the core's message.
export function actSeat(t, seatNo, action, balance) {
  const s = ['playing', 'insurance'].includes(t.phase) ? seatOf(t, seatNo) : null;
  if (!s) throw new Error('casino: no hand in play');
  const rules = t.rules || RULES;
  let cost = 0;
  if (t.phase === 'insurance') {
    if (s.ins !== null) throw new Error('casino: you already answered');
    const h = s.hands[0]; const nat = isNatural(h.cards);
    if (action === 'insurance') {
      const ins = Math.floor(h.bet / 2);
      if (ins < 1) throw new Error('casino: bet at least 2 to insure');
      if (nat) throw new Error('casino: take even money instead');
      enough(balance, ins);
      cost = ins; s.ins = ins;
    } else if (action === 'no_insurance') {
      s.ins = 0;
    } else if (action === 'even_money') {
      if (!nat) throw new Error('casino: even money is for a blackjack');
      s.ins = 0; h.evenMoney = true; h.done = true;
    } else {
      throw new Error('casino: insurance first: take it or not');
    }
    afterInsurance(t);
    return { cost };
  }
  const i = seatActive(s);
  if (i === null) throw new Error('casino: no hand in play');
  if (turnSeat(t) !== seatNo) throw new Error('casino: wait for your turn');
  const h = s.hands[i];
  const first = h.cards.length === 2;
  if (action === 'hit') {
    h.cards.push(draw(t));
    if (handTotal(h.cards) >= 21) h.done = true;
  } else if (action === 'stand') {
    h.done = true;
  } else if (action === 'double') {
    if (!first || h.splitAces || (h.split && !rules.das)) throw new Error("casino: can't double now");
    enough(balance, h.bet);
    cost = h.bet;
    h.bet *= 2; h.doubled = true;
    h.cards.push(draw(t));
    h.done = true;
  } else if (action === 'surrender') {
    if (!rules.surrender || !first || s.hands.length !== 1 || h.split) throw new Error("casino: can't surrender now");
    h.surrendered = true; h.done = true;
  } else if (action === 'split') {
    if (!canSplitHand(h, s.hands.length, rules)) throw new Error("casino: can't split now");
    enough(balance, h.bet);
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
    s.hands.splice(i + 1, 0, h2);
  } else {
    throw new Error(`casino: can't ${/^[a-z_]{1,14}$/.test(action) ? action.replace(/_/g, ' ') : 'do that'} now`);
  }
  finishTable(t);
  return { cost };
}

// A clock ran out: decline insurance, or stand every unfinished hand of that seat.
export function standSeat(t, seatNo) {
  const s = seatOf(t, seatNo);
  if (s && t.phase === 'insurance') { if (s.ins === null) s.ins = 0; return afterInsurance(t); }
  if (s) for (const h of s.hands) h.done = true;
  return finishTable(t);
}

// The JSON pieces the RPC view uses.
export function handView(h) {
  return {
    cards: [...h.cards], bet: h.bet, total: handTotal(h.cards), soft: isSoft(h.cards),
    done: h.done, doubled: h.doubled, split: h.split, surrendered: h.surrendered, even_money: h.evenMoney,
    result: h.result, payout: h.payout,
  };
}

export function dealerView(t) {
  if (!t || !t.dealer.length) return { cards: [], total: 0 };
  if (t.phase === 'playing' || t.phase === 'insurance') return { cards: [t.dealer[0], null], total: handTotal([t.dealer[0]]) };
  return { cards: [...t.dealer], total: handTotal(t.dealer) };
}
