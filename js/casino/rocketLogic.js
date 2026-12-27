// js/casino/rocketLogic.js: Moonshot's numbers. Pure: no DOM (tools/casino/lounge.test.mjs).
//
// Mirrors casino_rocket_height / casino_rocket_secs in Postgres. Heights are hundredths: 235 = 2.35x. The page's clock starts when
// the launch is answered, so what it shows is a touch behind the server's, never ahead: a cash out pays the server's height when
// the tap arrives.
export const MOON = 10000, CLIMB = 0.11, LIFT_MS = 1200;
export const secsTo = x => Math.log(x / 100) / CLIMB;
export const height = secs => Math.min(MOON, Math.floor(100 * Math.exp(CLIMB * Math.min(60, Math.max(0, secs))) + 1e-7));
/** The chance a rocket gets to x, given what it's worth: 96 in x. */
export const reach = x => (x <= 100 ? 1 : 96 / x);
export const RTP = 0.96;
export const xText = x => `${(x / 100).toFixed(2)}x`;
/** What a cash out at x puts in the wallet: whole chips. */
export const payout = (bet, x) => Math.floor(bet * x / 100);
/** 0 on the pad, 1 on the moon: even steps of time. */
export const climbed = x => Math.min(1, Math.max(0, secsTo(Math.max(100, x)) / secsTo(MOON)));
/** "2.5" -> 250; null when it isn't a height a rocket can be told to leave at. */
export function parseAuto(text) {
  const n = Math.round(Number(String(text).replace(/x$/i, '').trim()) * 100);
  return Number.isFinite(n) && n >= 101 && n <= MOON ? n : null;
}
/** What became of a flight, in one line. */
export function sayFlight(v) {
  const net = Number(v.payout) - Number(v.bet), fmt = n => Math.abs(n).toLocaleString('en-US');
  if (v.how === 'bust') return Number(v.crash) <= 100 ? 'Blew up on the pad.' : `Blew up at ${xText(v.crash)}.`;
  const paid = `Paid ${fmt(v.payout)} on ${fmt(v.bet)} (${net < 0 ? '-' : '+'}${fmt(net)}).`;
  return v.how === 'moon' ? `On the moon. 100x. ${paid}` : `Out at ${xText(v.at)}. ${paid}`;
}
