// js/casino/pace.js: how fast a round reveals itself, in one place (Charlie,
// 2026-12-12: "it goes too fast when you bet, you don't get to see the result").
// Cards come one at a time, the result goes up once the last card, reel, ball or
// die has landed, and the header balance moves only after that. Results stay on
// the felt until the next bet. Animation work builds on these numbers; it must
// never make a reveal faster or clear a result early.

export const PACE = {
  CARD_MS: 450,            // between cards dealt or flipped, one at a time (blackjack, video poker)
  CARD_LAND_MS: 450,       // one card's deal / flip animation
  DOUBLE_DOWN_MS: 500,     // a double's card lies face down, then turns (blackjack, solo only: a shared table's clocks don't allow for it)
  DICE_MS: 1200,           // the dice tumble before they land (craps)
  RESULT_BEAT_MS: 250,     // the last card lands, then the result goes up
  BALANCE_AFTER_MS: 450,   // the result is up, then the header balance moves
};

export const reducedMotion = () => !!(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches);
export const sleep = ms => new Promise(r => setTimeout(r, ms));

// The header balance catches up only after the result is on screen: the round's hold
// (hold.js) is released a beat after it.
export async function balanceAfterResult(hold) {
  if (!reducedMotion()) await sleep(PACE.BALANCE_AFTER_MS);
  hold?.release();
}
