// js/casino/ladder.js: a little harder with every club, like a good game (Charlie, 2026-12-26). docs/casino.md, "The ladder".
// The rules themselves are Postgres's (casino_ladder_rules, casino_take_bet, casino_tax_cfg). The edges are tools/casino/ladder_odds.py's,
// which checks this file. It's the room, never the player: the same for everybody who sits down in there.
export const LADDER = {
  main: { edge: 0.34, rule: '' },
  tenm: { edge: 0.54, rule: 'Dealer hits soft 17' },
  club100: { edge: 0.63, rule: 'Dealer hits soft 17. No surrender' },
};
/** Pure: which of the three a blackjack table is playing, from the rules the server sent for this hand (or the next one). */
export const tableLevel = r => (!r || r.s17 !== false ? 'main' : r.surrender === false ? 'club100' : 'tenm');
/** Pure: the line on the felt, before anybody bets. Empty on the main floor's rules. */
export const feltLine = r => { const l = tableLevel(r); return l === 'main' ? '' : `Club rules: ${LADDER[l].rule.toLowerCase().replace('. no', ', no')}. House edge ${LADDER[l].edge}% (main floor ${LADDER.main.edge}%)`; };
