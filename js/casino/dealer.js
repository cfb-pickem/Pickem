// js/casino/dealer.js: the blackjack dealer (Charlie, 2026-12-13: "add a dealer,
// like those online live dealers, so it looks like someone's actually dealing the
// cards. Dealer changes, shift changes, all that stuff").
//
// A small roster of original characters, hand-drawn SVG (no photos, no real
// casino's people or marks). Who's dealing comes from the table id and the
// SERVER clock (the state poll's server_now), so every phone at a table sees the
// same dealer, and the shift changes for everyone at once, every SHIFT_MS, always
// between hands. The lines are picked from the table id + hand number, so the
// whole table hears the same line too. Nothing here asks the server anything:
// it's drawn from the state the table already polls.
//
// dealerAt(tableId, serverMs) -> roster index
// dealerStage(host, sayEl) -> { set(i, {handoff}), say(text), deal(delaysMs), react(kind), id }
// line(i, event, seed, vars) -> one of that dealer's lines for the event

export const SHIFT_MS = 20 * 60 * 1000;
const shiftMs = () => Number(globalThis.CZ_DEALER_SHIFT_MS) || SHIFT_MS;   // e2e shortens it

const reduced = () => !!(globalThis.matchMedia && globalThis.matchMedia('(prefers-reduced-motion: reduce)').matches);
const esc = s => String(s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

// ---------- art ----------
// viewBox 0 0 100 100: head about y 20-60, shoulders at the bottom, the dealing
// arm (.dl-arm) on the right, toward the shoe.
const eyes = (y = 41, pupil = '#1b1b1f') => `<ellipse cx="43" cy="${y}" rx="3.1" ry="3" fill="#fff"/><ellipse cx="57" cy="${y}" rx="3.1" ry="3" fill="#fff"/>
  <circle class="dl-pupil" cx="43.4" cy="${y + 0.4}" r="1.7" fill="${pupil}"/><circle class="dl-pupil" cx="57.4" cy="${y + 0.4}" r="1.7" fill="${pupil}"/>`;
const lids = (skin, y = 41) => `<g class="dl-lids"><ellipse cx="43" cy="${y}" rx="3.6" ry="3.4" fill="${skin}"/><ellipse cx="57" cy="${y}" rx="3.6" ry="3.4" fill="${skin}"/></g>`;
const mouth = (y = 54, lip = '#7a2e1f') => `<path class="dl-m0" d="M45 ${y} Q50 ${y + 3} 55 ${y}" fill="none" stroke="${lip}" stroke-width="1.6" stroke-linecap="round"/>
  <g class="dl-m1"><ellipse cx="50" cy="${y + 0.8}" rx="3.6" ry="2.6" fill="#4a0f0f"/><rect x="47.4" y="${y - 1.4}" width="5.2" height="1.3" rx=".5" fill="#fff"/></g>`;
const head = (skin, ear = skin) => `<rect x="45" y="55" width="10" height="11" rx="3" fill="${skin}"/>
  <ellipse cx="34" cy="43" rx="3" ry="4.6" fill="${ear}"/><ellipse cx="66" cy="43" rx="3" ry="4.6" fill="${ear}"/>
  <ellipse cx="50" cy="42" rx="16" ry="18" fill="${skin}"/>
  <path d="M50 44 Q48.6 48 50.4 48.6" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="1.2" stroke-linecap="round"/>`;
// shoulders + shirt V + bow tie; jacket is the vest / jacket color
const torso = (jacket, { shirt = '#f8fafc', tie = '#111', trim = '' } = {}) => `<path d="M10 100 Q12 73 36 67 L50 71 L64 67 Q88 73 90 100 Z" fill="${jacket}"/>
  ${trim ? `<path d="M36 67 L44 100 M64 67 L56 100" stroke="${trim}" stroke-width="1.4" opacity=".8"/>` : ''}
  <path d="M39 67.5 L50 86 L61 67.5 L50 71.5 Z" fill="${shirt}"/>
  ${tie ? `<path d="M43 68 L50 71.4 L43 75 Z M57 68 L50 71.4 L57 75 Z" fill="${tie}"/><circle cx="50" cy="71.4" r="1.7" fill="${tie}"/>` : ''}`;
// the dealing arm: sleeve from the right shoulder, a hand holding the next card
const arm = (sleeve, skin, cuff = '#f8fafc') => `<g class="dl-arm"><path d="M78 76 Q90 84 84 98" fill="none" stroke="${sleeve}" stroke-width="10" stroke-linecap="round"/>
  <path d="M84.6 95 L82 99.5" stroke="${cuff}" stroke-width="3.4" stroke-linecap="round"/>
  <g class="dl-card"><rect x="70" y="88" width="9" height="12.5" rx="1.4" fill="#fff" stroke="#9f1239" stroke-width=".9" transform="rotate(-18 74 94)"/></g>
  <ellipse cx="78.5" cy="97" rx="4.6" ry="3.6" fill="${skin}"/></g>`;
const tag = (name, color = '#F0C75E') => `<rect x="20" y="82" width="15" height="5" rx="1" fill="${color}"/><text x="27.5" y="85.9" text-anchor="middle" font-size="3.6" font-weight="700" fill="#1a1205" font-family="Oswald,sans-serif">${esc(name.toUpperCase().slice(0, 6))}</text>`;

const ART = {
  vinnie: () => {
    const skin = '#e0ab84';
    return `${torso('#7f1d1d', { trim: '#fca5a5' })}${tag('Vinnie')}
    <circle cx="84" cy="95" r="1" fill="#F0C75E"/>
    <g class="dl-head">${head(skin)}
      <path d="M33 40 Q31 21 50 20 Q69 21 67 40 Q66 30 60 28 Q50 25 40 28 Q34 31 33 40 Z" fill="#1c1c22"/>
      <path d="M40 27 Q50 22 61 27" fill="none" stroke="#3f3f46" stroke-width="1.2"/>
      <path d="M33.5 38 Q34 32 37 30 M66.5 38 Q66 32 63 30" fill="none" stroke="#a1a1aa" stroke-width="2.2" stroke-linecap="round"/>
      ${eyes()}${lids(skin)}
      <path d="M38.5 36 Q43 33.4 47 35.4 M53 35.4 Q57 33.4 61.5 36" fill="none" stroke="#1c1c22" stroke-width="2.2" stroke-linecap="round"/>
      ${mouth(55)}
      <path d="M42 51.6 Q46 48.6 50 50.4 Q54 48.6 58 51.6 Q54 53.6 50 52.6 Q46 53.6 42 51.6 Z" fill="#1c1c22"/>
    </g>${arm('#7f1d1d', skin)}`;
  },
  lola: () => {
    const skin = '#f3caa8';
    return `<path d="M29 46 Q27 18 50 17 Q73 18 71 46 L72 60 Q66 64 61 58 L61 42 Q50 36 39 42 L39 58 Q34 64 28 60 Z" fill="#b4361a"/>
    ${torso('#4c1d95', { trim: '#c4b5fd' })}
    <g class="dl-sparkle"><circle cx="24" cy="88" r=".9" fill="#fff"/><circle cx="30" cy="80" r=".7" fill="#fff"/><circle cx="72" cy="86" r=".9" fill="#fff"/><circle cx="66" cy="94" r=".7" fill="#fff"/><circle cx="20" cy="95" r=".7" fill="#fff"/></g>
    ${tag('Lola')}
    <g class="dl-head">${head(skin)}
      <path d="M34 36 Q38 23 52 23 Q65 24 67 37 Q60 30 52 31.5 Q45 29 40 33 Q37 33 34 36 Z" fill="#c2410c"/>
      ${eyes(41, '#14532d')}${lids(skin)}
      <path d="M39 38.4 L37.6 37 M61 38.4 L62.4 37" stroke="#111" stroke-width="1" stroke-linecap="round"/>
      <path d="M39.5 35.6 Q43 34 46.5 35.2 M53.5 35.2 Q57 34 60.5 35.6" fill="none" stroke="#7c2d12" stroke-width="1.4" stroke-linecap="round"/>
      ${mouth(54, '#be123c')}<path d="M46 54 Q50 52.6 54 54" fill="none" stroke="#e11d48" stroke-width="1.2"/>
      <circle cx="34" cy="50.5" r="2.4" fill="none" stroke="#F0C75E" stroke-width="1.1"/><circle cx="66" cy="50.5" r="2.4" fill="none" stroke="#F0C75E" stroke-width="1.1"/>
    </g>${arm('#4c1d95', skin)}`;
  },
  gus: () => {
    const skin = '#8a5a3c';
    return `<path d="M10 100 Q12 73 36 67 L50 72 L64 67 Q88 73 90 100 Z" fill="#a16207"/>
    <path d="M38 67 L50 77 L62 67 L58 66 L50 72 L42 66 Z" fill="#1e3a5f"/>
    <path d="M44 70 L52 86 M56 70 L52 86" stroke="#e5e7eb" stroke-width=".9"/><rect x="49.5" y="85" width="6" height="3.4" rx="1.5" fill="#cbd5e1" stroke="#64748b" stroke-width=".6"/>
    ${tag('Gus', '#e5e7eb')}
    <g class="dl-head">${head(skin)}
      <path d="M34.5 37 Q34 24 50 23.5 Q66 24 65.5 37 Q60 30.5 50 30.5 Q40 30.5 34.5 37 Z" fill="#d4d4d8"/>
      <path d="M29 32.5 Q50 21 71 32.5 L75 35 Q50 27.6 25 35 Z" fill="#1e3a5f"/><path d="M33 30 Q50 22.6 67 30" fill="none" stroke="#F0C75E" stroke-width="1.2"/>
      ${eyes()}${lids(skin)}
      <path d="M38.5 36.6 Q43 35 47 36.4 M53 36.4 Q57 35 61.5 36.6" fill="none" stroke="#e5e7eb" stroke-width="1.8" stroke-linecap="round"/>
      ${mouth(54, '#3b1b0f')}
      <path d="M43 56 Q50 63.5 57 56 Q55.6 61 50 61.6 Q44.4 61 43 56 Z" fill="#d4d4d8"/>
      <path d="M32.6 46 Q33 55 42 56.4" fill="none" stroke="#111" stroke-width="1.4"/><circle cx="42.6" cy="56.4" r="1.5" fill="#111"/>
    </g>${arm('#a16207', skin, '#1e3a5f')}`;
  },
  dot: () => {
    const skin = '#f6d7c3';
    return `${torso('#0f766e', { shirt: '#fdf2f8', tie: '' })}
    <g>${[40, 43.5, 47, 50.5, 54, 57.5, 61].map((x, i) => `<circle cx="${x - 0.5}" cy="${69.6 + Math.abs(i - 3) * -0.6 + 1.8}" r="1.5" fill="#fff" stroke="#e7e5e4" stroke-width=".4"/>`).join('')}</g>
    <circle cx="30" cy="80" r="1.1" fill="#99f6e4"/><circle cx="30" cy="87" r="1.1" fill="#99f6e4"/><circle cx="70" cy="80" r="1.1" fill="#99f6e4"/>
    ${tag('Dot', '#f9a8d4')}
    <g class="dl-head"><circle cx="50" cy="19" r="7.5" fill="#e7e5e4"/><path d="M45 17 Q50 13 55 17" fill="none" stroke="#a8a29e" stroke-width=".9"/>
      ${head(skin)}
      <path d="M33 41 Q30 23 50 23 Q70 23 67 41 Q66 31 58 29.5 Q54 32 50 30 Q46 32 42 29.5 Q34 31 33 41 Z" fill="#e7e5e4"/>
      <circle cx="41" cy="48" r="2.8" fill="#f9a8d4" opacity=".55"/><circle cx="59" cy="48" r="2.8" fill="#f9a8d4" opacity=".55"/>
      ${eyes()}${lids(skin)}
      <path d="M37.4 39 Q38 36.4 43 36.4 Q47.6 36.6 47.4 40.6 Q47 44.6 42.6 44.6 Q38 44.4 37.4 39 L35.6 36.2 Z M62.6 39 Q62 36.4 57 36.4 Q52.4 36.6 52.6 40.6 Q53 44.6 57.4 44.6 Q62 44.4 62.6 39 L64.4 36.2 Z M47.4 40 Q50 38.6 52.6 40"
        fill="rgba(255,255,255,.18)" stroke="#be185d" stroke-width="1.3" stroke-linejoin="round"/>
      ${mouth(54, '#9f1239')}
    </g>${arm('#0f766e', skin, '#fdf2f8')}`;
  },
  picky: () => `<path d="M24 100 Q26 79 50 75 Q74 79 76 100 Z" fill="#111"/><path d="M42 76 L50 90 L58 76 L50 79 Z" fill="#f8fafc"/>
    <path d="M43.6 77 L50 79.6 L43.6 82.6 Z M56.4 77 L50 79.6 L56.4 82.6 Z" fill="#dc2626"/><circle cx="50" cy="79.6" r="1.5" fill="#dc2626"/>
    <g class="dl-head">
      <g transform="translate(8 17) scale(.7)">
        <ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.5"/>
        <ellipse cx="46" cy="30" rx="18" ry="6" fill="#a7622a" opacity="0.55"/>
        <path d="M10 40 Q18 28 18 40 Q18 52 10 40" fill="#f5efe4" opacity="0.9"/><path d="M110 40 Q102 28 102 40 Q102 52 110 40" fill="#f5efe4" opacity="0.9"/>
        <rect x="56" y="34" width="8" height="12" rx="1.5" fill="#f5efe4"/>
        <line x1="52" y1="38" x2="68" y2="38" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/><line x1="52" y1="42" x2="68" y2="42" stroke="#f5efe4" stroke-width="1.8" stroke-linecap="round"/>
        <circle cx="48" cy="26" r="6" fill="#fff"/><circle cx="72" cy="26" r="6" fill="#fff"/>
        <circle class="dl-pupil" cx="49" cy="27" r="2.5" fill="#111"/><circle class="dl-pupil" cx="73" cy="27" r="2.5" fill="#111"/>
        <g class="dl-lids"><ellipse cx="48" cy="26" rx="6.6" ry="6.6" fill="#8B4A1C"/><ellipse cx="72" cy="26" rx="6.6" ry="6.6" fill="#8B4A1C"/></g>
        <path d="M30 14 L44 19" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/><path d="M90 14 L76 19" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
        <path class="dl-m0" d="M50 53 Q62 59 70 50" fill="none" stroke="#2a1708" stroke-width="2.5" stroke-linecap="round"/>
        <g class="dl-m1"><ellipse cx="60" cy="54" rx="8" ry="5" fill="#3b0d0d"/><rect x="55" y="50" width="10" height="2.2" rx=".8" fill="#fff"/></g>
      </g>
      <path d="M22 25 Q50 6 78 25 L83 30 Q50 18 17 30 Z" fill="#15803d" stroke="#052e16" stroke-width="1"/><path d="M26 22 Q50 9 74 22" fill="none" stroke="#F0C75E" stroke-width="1.2"/>
    </g>
    <g class="dl-arm"><path d="M70 82 Q84 86 82 97" fill="none" stroke="#2a1708" stroke-width="5" stroke-linecap="round"/>
      <g class="dl-card"><rect x="69" y="88" width="9" height="12.5" rx="1.4" fill="#fff" stroke="#9f1239" stroke-width=".9" transform="rotate(-18 73 94)"/></g>
      <circle cx="79" cy="96" r="4.6" fill="#f5efe4" stroke="#2a1708" stroke-width="1.6"/></g>`,
  // the $100 Million Club: powdered wig, purple coat, no visor
  royal: () => ART.picky().replace(/<path d="M22 25 Q50 6[^]*?<\/g>/, `<g transform="translate(8 17) scale(.7)" fill="#f4f2f7" stroke="#8d879c" stroke-width="1.6"><path d="M22 26Q24-10 60-11Q96-10 98 26Q80 6 60 6Q40 6 22 26z"/>
    ${[[8, 22], [6, 32], [8, 42], [93, 22], [95, 32], [94, 42]].map(([x, y]) => `<rect x="${x}" y="${y}" width="18" height="9" rx="4.5"/>`).join('')}</g></g>`).replace('fill="#111"/><path d="M42 76', 'fill="#4b2a78"/><path d="M42 76'),
};

// ---------- the roster ----------
// {n} = a total, {N} = a bust total in words, {run} / {Run} = hands won in a row, {you} = the player's name. Short: they sit in one line on a phone.
export const DEALERS = [
  { id: 'vinnie', name: 'Vinnie', blurb: 'thirty years on the felt',
    lines: {
      hello: ['Vinnie. Thirty years on the felt. Chips in the circle.', "Alright, alright. Vinnie's dealin'."],
      bets: ['Bets in, folks.', "Let's go, chips in the circle.", 'Place your bets, pal.'],
      turn: ['{you}, your action.', "{you}, what're we doin'?"],
      insurance: ['Ace up. Insurance, anybody?'],
      total: ["Dealer's got {n}.", '{n} for the house, pal.'],
      bust: ['Dealer busts. Payin\' the table.', '{N}. Happens to the best of us.'],
      run: ['{Run} in a row, pal. Not bad.', '{Run} straight. I seen worse nights.'],
      dealer_bj: ['Blackjack. Sorry, pal.'],
      player_bj: ["Blackjack! That's how ya do it."],
      shoe: ["Shufflin' up. Fresh shoe."],
      peek: ['Checkin\' for blackjack.'],
      clear: ['Nothin\' there. Play on.'],
      cut: ['There\'s the cut card. Last hand, then I shuffle.'],
    } },
  { id: 'lola', name: 'Lola', blurb: 'deals fast, keep up',
    lines: {
      hello: ["Lola. I deal fast, darling, keep up.", "Hi, I'm Lola. Bets in."],
      bets: ['Bets in, darlings.', 'Chips down. Clock is running.', 'Place your bets.'],
      turn: ['{you}, your move, darling.', '{you}? Hit or stand.'],
      insurance: ['Ace showing. Insurance?'],
      total: ['Dealer has {n}.', '{n}. Next.'],
      bust: ['I bust. Lucky you.', 'Over. Paying the table.'],
      run: ['{Run} straight, darling. I noticed.', 'That makes {run} in a row. Cute.'],
      dealer_bj: ["Blackjack. Don't take it personal."],
      player_bj: ['Blackjack! Look at you.'],
      shoe: ["Fresh shoe. Cut card's in."],
      peek: ['Checking for blackjack.'],
      clear: ['No blackjack. Play on, darlings.'],
      cut: ['Cut card. Last hand of the shoe.'],
    } },
  { id: 'gus', name: 'Coach Gus', blurb: 'retired ball coach',
    lines: {
      hello: ["Coach Gus. Let's run it.", 'Huddle up. Bets in the circle.'],
      bets: ['Bets in. Two-minute drill.', "Let's go, chips down.", 'Place your bets, team.'],
      turn: ["{you}, you're up.", '{you}, call the play.'],
      insurance: ['Ace up. You want insurance? Your call.'],
      total: ["Dealer has {n}. That's the call.", "{n}. We'll take the points."],
      bust: ['Dealer busts. Fumble!', '{N}. Flag on the house.'],
      run: ["{Run} in a row. That's a drive.", '{Run} straight. Game ball.'],
      dealer_bj: ['Blackjack. Touchdown, house.'],
      player_bj: ['Blackjack. Pick six!'],
      shoe: ['New shoe. Second half.'],
      peek: ['Checking the hole card. Review booth.'],
      clear: ['Play stands. No blackjack.'],
      cut: ['Cut card. Two-minute warning on this shoe.'],
    } },
  { id: 'dot', name: 'Dot', blurb: 'everybody\'s grandma',
    lines: {
      hello: ["Hi sweetie, I'm Dot. Bets in, please.", "Dot's here. Sit, sit."],
      bets: ['Bets in, sweetie.', 'Chips down, hon.', 'Place your bets, dears.'],
      turn: ['{you}, your turn, hon.', 'Take your time, {you}. Not too long.'],
      insurance: ['Ace up, dear. Insurance?'],
      total: ['Dealer has {n}, hon.', '{n} for me, sweetie.'],
      bust: ['Oh no, I went over. Paying everybody.', "{N}. My eyes aren't what they were."],
      run: ['{Run} in a row, hon! Good for you.', '{Run} straight. I should write that down.'],
      dealer_bj: ["Blackjack, sweetie. I'm sorry."],
      player_bj: ['Blackjack! Good for you, hon.'],
      shoe: ['New shoe. Let me shuffle these.'],
      peek: ['Let me just peek, hon.'],
      clear: ['Nothing there, sweetie. Go ahead.'],
      cut: ['Oh, there is the cut card. Last hand, dears.'],
    } },
  { id: 'picky', name: 'Picky', blurb: 'the house himself',
    lines: {
      hello: ["Picky's dealing. Lucky you.", 'The house deals itself in. Bets, losers.'],
      bets: ['Bets in, losers.', 'Feed the circle.', 'Place your bets. I already won.'],
      turn: ['{you}, your move. Make it a bad one.', '{you}, hit or stand. Choose wrong.'],
      insurance: ["Insurance? I'd take it. I'm not you."],
      total: ['Dealer has {n}. Read it and weep.', '{n}. The house thanks you.'],
      bust: ["I bust. Don't get used to it.", '{N}. Even I have bad days.'],
      run: ["{Run} straight. I'm having you checked.", '{Run} in a row. Fine. I can count too.'],
      dealer_bj: ['Blackjack. The house always wins.'],
      player_bj: ['Blackjack. Fine. Pays three to two.'],
      shoe: ['New shoe. Same result.'],
      peek: ['Peeking. Pray.'],
      clear: ['No blackjack. You live. For now.'],
      cut: ['Cut card. One more hand of you losing, then a new shoe.'],
    } },
  // not on a shift: he deals every hand in the $100 Million Club (same cards, better manners)
  { id: 'royal', name: 'Sir Picky', blurb: 'at your service, for once',
    lines: {
      hello: ['Your Excellency. I deal, you sit there and be rich.', 'Sir Picky, at your service. Please don\'t tell the others.'],
      bets: ['A castle, perhaps? Two?', 'Whenever it pleases you.', 'Your bet, Your Excellency.'],
      turn: ['{you}, if it isn\'t too much trouble.', '{you}, your wish.'],
      insurance: ['An ace. Would Your Excellency care for insurance?'],
      total: ['The house has {n}. I\'m mortified.', '{n}. I shall write an apology.'],
      bust: ['The house busts. As it should.', '{N}. I have disgraced the wig.'],
      run: ['{Run} in a row. I\'ll have it engraved.', '{Run} straight. The trumpets are on their way.'],
      dealer_bj: ['Blackjack. I am so terribly sorry.'],
      player_bj: ['Blackjack. Magnificent. Naturally.'],
      shoe: ['A fresh shoe. Only used by royalty.'],
      peek: ['Forgive me. I must peek.'],
      clear: ['No blackjack. Do carry on.'],
      cut: ['The cut card. One more hand, then I shuffle in private.'],
    } },
];
const HOST = DEALERS.length - 1;

export function dealerAt(tableId, serverMs, room = '') {
  if (room === 'club100') return HOST;
  const n = HOST;   // the five on shifts
  const slot = Math.floor(Number(serverMs) / shiftMs());
  return (((slot * 2 + Number(tableId || 0)) % n) + n) % n;   // 2 and 5 are coprime: every shift is someone new
}

// Any dealer, to a $10 Million Club member (rank.js): they know the name. Everybody at the table hears it.
export const CLUB_LINES = {
  hello: ['Good evening, {you}. Your chair is warm.', '{you}. We kept your seat for you.', 'Sit up straight, everybody. {you} is here.'],
  turn: ['Whenever you like, {you}.', 'No rush, {you}. We can wait.', 'Your move, {you}. Take your time.'],
  player_bj: ['Blackjack, {you}. Naturally.', 'Blackjack. Of course it is, {you}.'],
};
export function clubLine(ev, seed, you) {
  const ls = CLUB_LINES[ev];
  let h = 0;
  for (const c of `${seed}:${ev}`) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return ls[h % ls.length].replace('{you}', you);
}
export function line(i, ev, seed, vars = {}) {
  const ls = (DEALERS[i] && DEALERS[i].lines[ev]) || [];
  if (!ls.length) return '';
  let h = 0;
  for (const c of `${seed}:${ev}`) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return ls[h % ls.length].replace(/\{(\w+)\}/g, (_, k) => (vars[k] !== undefined ? vars[k] : ''));
}

export const handoffText = (from, to) => `Dealer change. ${DEALERS[from].name}'s on break, ${DEALERS[to].name} is in.`;

// ---------- the stage ----------
const CSS = `
.dl-stage{position:relative;flex:none;width:72px;display:flex;flex-direction:column;align-items:center}
.dl-frame{position:relative;width:72px;height:68px;overflow:hidden;border-radius:12px 12px 4px 4px;
  background:radial-gradient(ellipse at 50% 30%,rgba(255,236,179,.22),rgba(0,0,0,0) 70%)}
.dl-fig{position:absolute;inset:0;width:100%;height:100%;overflow:visible}
.dl-fig .dl-lids{transform:scaleY(0);transform-box:fill-box;transform-origin:center;animation:dl-blink 4.6s infinite}
.dl-fig .dl-m1{opacity:0}
.dl-fig .dl-head{transform-box:view-box;transform-origin:50px 62px}
.dl-fig .dl-arm{transform-box:view-box;transform-origin:80px 76px}
.dl-stage.is-talking .dl-m1{animation:dl-talk .26s steps(1) infinite}
.dl-stage.is-talking .dl-head{animation:dl-nod 1.3s ease-in-out infinite}
.dl-stage.is-oops .dl-head{animation:dl-oops .7s ease-in-out}
.dl-stage.is-smug .dl-head{animation:dl-smug .8s ease-in-out}
.dl-name{margin-top:-2px;padding:.05rem .35rem;border-radius:4px;background:rgba(0,0,0,.55);border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));
  font:500 .58rem/1.3 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e);white-space:nowrap;max-width:76px;overflow:hidden;text-overflow:ellipsis}
.dl-in{animation:dl-in .9s cubic-bezier(.2,.8,.3,1) both}
.dl-out{animation:dl-out .8s ease-in both}
.dl-brb{position:absolute;left:50%;top:6px;transform:translateX(-50%);padding:.05rem .3rem;border-radius:3px;background:#fef3c7;color:#7c2d12;
  font:600 .5rem/1.2 'Oswald',sans-serif;letter-spacing:.08em;white-space:nowrap;z-index:2}
@keyframes dl-blink{0%,93%,100%{transform:scaleY(0)}96%{transform:scaleY(1)}}
@keyframes dl-talk{0%{opacity:1}50%{opacity:0}}
@keyframes dl-nod{0%,100%{transform:none}50%{transform:rotate(-2deg) translateY(-.6px)}}
@keyframes dl-oops{0%,100%{transform:none}25%{transform:rotate(-6deg)}50%{transform:rotate(5deg)}75%{transform:rotate(-3deg)}}
@keyframes dl-smug{0%,100%{transform:none}40%{transform:rotate(4deg) translateY(-1px)}}
@keyframes dl-in{0%{transform:translateX(70%);opacity:0}60%{opacity:1}100%{transform:none;opacity:1}}
@keyframes dl-out{0%{transform:none;opacity:1}100%{transform:translateX(-80%);opacity:0}}
@media (max-width:480px){.dl-stage{width:62px}.dl-frame{width:62px;height:58px}.dl-name{font-size:.52rem;max-width:66px}}
@media (prefers-reduced-motion:reduce){.dl-fig .dl-lids,.dl-stage.is-talking .dl-head,.dl-stage.is-oops .dl-head,.dl-stage.is-smug .dl-head{animation:none}
  .dl-stage.is-talking .dl-m1{animation:none;opacity:1}.dl-in,.dl-out{animation-duration:.01s}}
`;
function injectCss() {
  if (document.getElementById('casino-dealer-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-dealer-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

export const figure = i => `<svg class="dl-fig" viewBox="6 10 88 90" aria-hidden="true" data-dealer="${DEALERS[i].id}">${ART[DEALERS[i].id]()}</svg>`;

export function dealerStage(host, sayEl) {
  injectCss();
  host.classList.add('dl-stage');
  host.innerHTML = '<div class="dl-frame"></div><div class="dl-name" data-testid="bj-dealer-name"></div>';
  const frame = host.querySelector('.dl-frame'), nameEl = host.querySelector('.dl-name');
  let cur = -1, talkT = 0, reactT = 0, dimT = 0;
  const timers = new Set();
  const later = (fn, ms) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); };

  function set(i, { handoff = false } = {}) {
    if (i === cur || !DEALERS[i]) return;
    const was = cur;
    cur = i;
    host.dataset.dealer = DEALERS[i].id;
    nameEl.textContent = DEALERS[i].name;
    nameEl.title = `${DEALERS[i].name}, ${DEALERS[i].blurb}`;
    if (!handoff || was < 0 || reduced()) { frame.innerHTML = figure(i); return; }
    const old = frame.querySelector('.dl-fig');
    if (old) {
      old.classList.add('dl-out');
      const brb = document.createElement('span');
      brb.className = 'dl-brb'; brb.textContent = 'ON BREAK';
      frame.appendChild(brb);
      later(() => { old.remove(); brb.remove(); }, 820);
    }
    frame.insertAdjacentHTML('beforeend', figure(i));
    const nu = frame.lastElementChild;
    nu.classList.add('dl-in');
    nu.style.animationDelay = '.35s';
    later(() => nu.classList.remove('dl-in'), 1300);
  }

  // A line in the speech slot; the mouth moves about as long as it takes to say it.
  function say(text, { quiet = false } = {}) {
    if (!sayEl || !text) return;
    sayEl.textContent = text;
    sayEl.title = text;
    sayEl.classList.toggle('is-long', text.length > 40);   // two smaller lines, same height
    sayEl.classList.remove('is-old');
    clearTimeout(dimT);
    dimT = setTimeout(() => sayEl.classList.add('is-old'), 5000);
    if (quiet) return;
    clearTimeout(talkT);
    host.classList.add('is-talking');
    talkT = setTimeout(() => host.classList.remove('is-talking'), Math.max(700, Math.min(2200, text.length * 48)));
  }

  // One flick of the arm per card, in time with the cards leaving the shoe.
  // Purely for show: the cards' own animation and PACE decide the timing.
  function deal(delays) {
    if (!delays.length || reduced()) return;
    const armEl = frame.querySelector('.dl-fig:last-child .dl-arm');
    if (!armEl || !armEl.animate) return;
    const card = armEl.querySelector('.dl-card');
    for (const d of [...new Set(delays.map(x => Math.round(x)))].slice(0, 12)) {
      armEl.animate([{ transform: 'none' }, { transform: 'rotate(-34deg) translate(-3px,2px)', offset: 0.45 }, { transform: 'none' }],
        { duration: 380, delay: d, easing: 'cubic-bezier(.3,.7,.4,1)' });
      if (card) card.animate([{ opacity: 1 }, { opacity: 0, offset: 0.4 }, { opacity: 0, offset: 0.7 }, { opacity: 1 }], { duration: 380, delay: d });
    }
  }

  function react(kind) {
    if (reduced()) return;
    host.classList.remove('is-oops', 'is-smug');
    void host.offsetWidth;
    host.classList.add(`is-${kind}`);
    clearTimeout(reactT);
    reactT = setTimeout(() => host.classList.remove(`is-${kind}`), 900);
  }

  return {
    set, say, deal, react,
    get id() { return cur; },
    close() { timers.forEach(clearTimeout); clearTimeout(talkT); clearTimeout(reactT); clearTimeout(dimT); },
  };
}
