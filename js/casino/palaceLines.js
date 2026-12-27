// js/casino/palaceLines.js: what Picky says around the $100 Million Club. TEASE is for the $10 Million Club, who hold ten million and get
// treated like it's lunch money. Friendly, short, never about a bet somebody just lost, never "bet more" (palace.js decides when).
export const TEASE = [
  'Ten million. Adorable.',
  'Careful with that diamond. Upstairs they use those as gravel.',
  'I brought you a coupon. Two for one on water.',
  'This is the kids\' table. The crayons are behind the bar.',
  'You can look past the rope. Looking is free. It\'s about all you can afford.',
  'Upstairs somebody just tipped the valet a superyacht.',
  'I told the 100 million people about you. They\'re starting a charity.',
  'Your gold bars are lovely. Up there they\'re doorstops.',
  'Would you like the senior discount, or just the regular broke one?',
  'We can validate your parking. We know money\'s tight.',
  'The caviar in here is grape jelly. Nobody\'s ever noticed.',
  'Somebody upstairs bought the moon today. You bought a watch. Nice watch.',
  'Eight figures. My lawn guy has eight figures.',
  'That chandelier? Hand-me-down from the 100 million club.',
  'I put you down as "comfortable" on the guest list. I was being kind.',
  'They asked if the 10 million club has running water. I said mostly.',
  'Smile. You\'re the richest poor person I know.',
  'You brought a superyacht. They park space programs up there.',
  'The free mints are one per member. We\'re on a budget down here.',
  'I like it in here. It keeps me humble.',
  'Your table is right by the kitchen. You\'re welcome.',
  'The people behind the rope waved. I told them not to feed you.',
  'It\'s casual dress in here. Obviously.',
  'I saw your balance and got you a punch card. Tenth soda\'s free.',
  'Ten million used to be a lot of money. Then I met some people.',
  'You\'re what the 100 million club calls "up and coming". For about a decade now.',
  'Do you need a minute with the menu? The prices are on the left. Sorry.',
  'We watered down the champagne. You were never going to say anything.',
];
export const ROYAL = [
  'Your Excellency. The chair has been warmed. By a professional.',
  'I had the carpet vacuumed in your honor. Both directions.',
  'Shall I have the ten million people keep it down?',
  'Your castle is parked out front. The moat didn\'t fit in the garage.',
  'I\'ve never bowed this low. I may need help getting up.',
  'The moon is ready whenever you are. We had it dusted.',
  'If the cards displease you, I\'ll speak to them firmly. They won\'t listen.',
  'Anything you need, Your Excellency. Except better odds. Those are for nobody.',
  'I\'ve named a sandwich after you. It\'s mostly gold leaf. Don\'t eat it.',
  'The 10 million club sent a card. They all signed it. It was very sad.',
  'A smaller country called. They\'d like to borrow a stadium.',
  'May I say your balance looks especially long tonight.',
  'I practiced the trumpet for this. The neighbors have moved.',
  'Nobody in here has ever asked what anything costs. Lovely.',
];
/** The next line from a shuffled bag, kept on the phone: all of them before any repeats, and never the same one twice in a row. */
export function draw(lines, key, store = globalThis.localStorage) {
  let bag = [], last = -1;
  try { const s = JSON.parse(store.getItem(key) || '{}'); bag = (s.bag || []).filter(i => i < lines.length); last = s.last ?? -1; } catch (e) { /* private mode: a fresh bag */ }
  if (!bag.length) {
    bag = lines.map((_, i) => i);
    for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
    if (bag.at(-1) === last) [bag[0], bag[bag.length - 1]] = [bag.at(-1), bag[0]];
  }
  const i = bag.pop();
  try { store.setItem(key, JSON.stringify({ bag, last: i })); } catch (e) { /* private mode */ }
  return lines[i];
}
