// js/bowlmania/themes.js: one row per bowl. Data only; js/bowlmania/art.js draws it.
//
// A bowl is matched on ESPN's name (sponsors come and go, so match the stable word:
// "Mayo", "Potato", "Gator"). Anything unmatched gets DEFAULT, so a new bowl is never
// plain. Fields:
//   short   the name on the card (no sponsor)
//   bg      [from, to] card header gradient;  ink: header text color
//   costume Picky's outfit (art.js: hat / wear / prop / back / skin)
//   gag     what happens on tap and when the game goes final:
//             kind: rain | dunk | flyby | steam | tears | pop | chomp | spray | spin | fireworks
//             item: an ITEMS key (what rains / flies), color: optional tint
//   win     line for the side that won;  lose: line for the side that lost
//   tag     one line under the bowl name
// Parody only: no sponsor logos, no trademarked art.

import { SKINS } from './art.js';

export const DEFAULT = {
  key: 'default', short: null, bg: ['#1b2a4a', '#0d1526'], ink: '#f5efe4',
  costume: { hat: ['party'] }, gag: { kind: 'rain', item: 'confetti' },
  tag: 'A bowl game. Somebody gets a trophy and a gift bag.',
  win: 'Bowl champs. Gift bag secured.', lose: 'Should have stayed home for the holidays.',
};

export const THEMES = [
  { key: 'veterans', match: /veterans/i, short: 'Salute to Veterans Bowl', bg: ['#3c3b6e', '#b22234'], ink: '#fff',
    costume: { hat: ['army'], prop: ['flag'] }, gag: { kind: 'fireworks', item: 'firework' },
    tag: 'Montgomery. Picky salutes. Then picks the wrong team.',
    win: 'Mission accomplished.', lose: 'Drop and give me twenty.' },
  { key: 'frisco-classic', match: /frisco football classic/i, short: 'Frisco Football Classic', bg: ['#6d4c41', '#2d1a12'], ink: '#ffe0b2',
    costume: { hat: ['cowboy', '#a0522d'], prop: ['steer'] }, gag: { kind: 'rain', item: 'star', color: '#ffd60a' },
    tag: 'A whole bowl, invented because Frisco had a free Tuesday.', win: 'Yeehaw, technically.', lose: 'Back to the strip mall.' },
  { key: 'san-juan', match: /san juan/i, short: 'San Juan Bowl', bg: ['#00b4d8', '#0077b6'], ink: '#fff',
    costume: { hat: ['bucket', '#ffd166'], wear: ['shades'], prop: ['maracas'] }, gag: { kind: 'rain', item: 'flower' },
    tag: 'Football in Puerto Rico in December. Picky packed sunscreen.', win: 'Beach day, earned.', lose: 'Sunburned and sad.' },
  { key: 'boca', match: /boca raton/i, short: 'Boca Raton Bowl', bg: ['#ff8fab', '#00b4d8'], ink: '#fff',
    costume: { hat: ['bucket', '#fff'], wear: ['shades'], prop: ['surfboard'] }, gag: { kind: 'rain', item: 'sun' },
    tag: 'The early-bird special of bowl games.', win: 'Dinner at 4:15, champ.', lose: 'Retired early.' },
  { key: 'gasparilla', match: /gasparilla/i, short: 'Gasparilla Bowl', bg: ['#1b1b1b', '#7a0000'], ink: '#ffd166',
    costume: { hat: ['pirate'], wear: ['patch'], prop: ['cutlass'] }, gag: { kind: 'rain', item: 'coin' },
    tag: 'Tampa\'s pirate party. Picky is already looting your gift bag.', win: 'The treasure is yours, matey.', lose: 'Walk the plank.' },
  { key: 'myrtle', match: /myrtle beach/i, short: 'Myrtle Beach Bowl', bg: ['#f4d58d', '#00b4d8'], ink: '#1b1b1b',
    costume: { hat: ['bucket', '#e76f51'], wear: ['shades'], prop: ['pail'] }, gag: { kind: 'rain', item: 'sun' },
    tag: 'Senior week, but in December and colder.', win: 'Built the best sandcastle.', lose: 'The tide took it.' },
  { key: 'potato', match: /potato/i, short: 'Famous Idaho Potato Bowl', bg: ['#4361ee', '#1e2a78'], ink: '#fff',
    costume: { skin: SKINS.potato, wear: ['spots'], hat: ['bucket', '#fffbe6'], prop: ['potato'] }, gag: { kind: 'rain', item: 'potato' },
    tag: 'Blue turf. Picky is a potato. Nobody asked questions.', win: 'Loaded. Sour cream, chives, the works.', lose: 'Mashed.' },
  { key: 'puerto-rico', match: /puerto rico/i, short: 'Puerto Rico Bowl', bg: ['#ef476f', '#118ab2'], ink: '#fff',
    costume: { hat: ['bucket', '#06d6a0'], wear: ['shades'], prop: ['maracas'] }, gag: { kind: 'spin', item: 'note' },
    tag: 'Second Puerto Rico bowl of the week. Picky stayed for both.', win: 'Dance party.', lose: 'Missed the flight home too.' },
  { key: 'cure', match: /\bcure bowl/i, short: 'Cure Bowl', bg: ['#e0f2f1', '#80cbc4'], ink: '#004d40',
    costume: { wear: ['mirror', 'stethoscope'] }, gag: { kind: 'rain', item: 'star', color: '#ff4d6d' },
    tag: 'Dr. Picky is in. The diagnosis: you picked wrong.', win: 'Clean bill of health.', lose: 'Flatlined.' },
  { key: 'independence', match: /independence/i, short: 'Independence Bowl', bg: ['#14213d', '#b22234'], ink: '#fff',
    costume: { hat: ['tricorn'], prop: ['flag'] }, gag: { kind: 'fireworks', item: 'firework' },
    tag: 'Shreveport, where freedom rings and the turf is crunchy.', win: 'Free at last.', lose: 'Taxed without representation.' },
  { key: 'new-orleans', match: /new orleans/i, short: 'New Orleans Bowl', bg: ['#6a1b9a', '#2e7d32'], ink: '#ffd400',
    costume: { hat: ['jester'], wear: ['beads'] }, gag: { kind: 'rain', item: 'bead' },
    tag: 'Beads first, football second.', win: 'Throw me something, mister!', lose: 'No beads for you.' },
  { key: 'armed-forces', match: /armed forces/i, short: 'Armed Forces Bowl', bg: ['#5c677d', '#1b263b'], ink: '#fff',
    costume: { hat: ['pilot'], prop: ['plane'] }, gag: { kind: 'flyby', item: 'plane' },
    tag: 'Flyover at kickoff. Picky ducked anyway.', win: 'Top of the class, pilot.', lose: 'Grounded.' },
  { key: 'poinsettia', match: /poinsettia/i, short: 'Poinsettia Bowl', bg: ['#2d6a4f', '#9d0208'], ink: '#fff',
    costume: { hat: ['flowers', '#d00000'] }, gag: { kind: 'rain', item: 'flower' },
    tag: 'It\'s back. Picky wore the flowers. Do not water him.', win: 'In full bloom.', lose: 'Wilted by halftime.' },
  { key: 'frisco', match: /\bfrisco bowl/i, short: 'Frisco Bowl', bg: ['#8d6e63', '#3e2723'], ink: '#ffe0b2',
    costume: { hat: ['cowboy', '#3e2723'], wear: ['chain'] }, gag: { kind: 'rain', item: 'coin' },
    tag: 'The other Frisco bowl. Same stadium. Different Tuesday.', win: 'Big hat, big win.', lose: 'All hat, no cattle.' },
  { key: 'new-mexico', match: /new mexico bowl/i, short: 'New Mexico Bowl', bg: ['#ffbe0b', '#e85d04'], ink: '#3a1500',
    costume: { back: ['balloon'], prop: ['chile'] }, gag: { kind: 'rain', item: 'pepper' },
    tag: 'Albuquerque. Red or green? Picky says both.', win: 'Christmas style, both chiles.', lose: 'Too spicy. Tapped out.' },
  { key: 'hawaii', match: /hawai/i, short: 'Hawai\'i Bowl', bg: ['#06d6a0', '#118ab2'], ink: '#fff',
    costume: { hat: ['flowers', '#ff4d6d'], wear: ['lei', 'shades'], prop: ['surfboard'] }, gag: { kind: 'rain', item: 'flower' },
    tag: 'Christmas Eve in Honolulu. Picky is not coming back.', win: 'Aloha means hello.', lose: 'Aloha means goodbye.' },
  { key: 'pinstripe', match: /pinstripe/i, short: 'Pinstripe Bowl', bg: ['#0c2340', '#1d2b53'], ink: '#fff',
    costume: { skin: SKINS.navy, wear: ['pinstripes'], prop: ['mower'] }, gag: { kind: 'flyby', item: 'mower' },
    tag: 'Yankee Stadium in December. Picky mows the outfield between drives.', win: 'Freshly mowed.', lose: 'Got mowed over.' },
  { key: 'fenway', match: /fenway/i, short: 'Fenway Bowl', bg: ['#2e7d32', '#0d3b12'], ink: '#fff',
    costume: { skin: SKINS.wasabi, wear: ['blush'], back: ['wall'], prop: ['wasabi'] }, gag: { kind: 'steam', item: 'water' },
    tag: 'Fenway plus wasabi. Picky ate the whole blob. Big mistake.', win: 'Cleared the Green Monster.', lose: 'Nose is on fire.' },
  { key: 'mayo', match: /mayo/i, short: "Duke's Mayo Bowl", bg: ['#0b3d91', '#f2c200'], ink: '#fff',
    costume: { hat: ['mayo'] }, gag: { kind: 'dunk', item: 'drop', color: '#fffbe6' },
    tag: 'The winning coach gets a mayo bath. Picky is sorry for everyone involved.', win: 'Mayo bath! Congrats?', lose: 'Spared the mayo. Lost the game.' },
  { key: '68-ventures', match: /68 ventures/i, short: '68 Ventures Bowl', bg: ['#2a9d8f', '#264653'], ink: '#fff',
    costume: { hat: ['bucket', '#264653'], prop: ['briefcase'] }, gag: { kind: 'rain', item: 'coin' },
    tag: 'Picky pitched his startup at halftime. It\'s an app for picking bowl games.', win: 'Series A, baby.', lose: 'Ran out of runway.' },
  { key: 'cactus', match: /cactus/i, short: 'Cactus Bowl', bg: ['#f4a261', '#e76f51'], ink: '#2a1708',
    costume: { hat: ['cowboy', '#bc6c25'], prop: ['cactus'] }, gag: { kind: 'rain', item: 'sun' },
    tag: 'Picky hugged the cactus. Do not hug the cactus.', win: 'Sharp.', lose: 'Ouch. Ouch. Ouch.' },
  { key: 'military', match: /military/i, short: 'Military Bowl', bg: ['#0a2a6b', '#1d3557'], ink: '#fff',
    costume: { hat: ['sailor'], prop: ['flag'] }, gag: { kind: 'fireworks', item: 'firework' },
    tag: 'Annapolis. Picky reports for duty at 0800 and is late.', win: 'Medal of picking.', lose: 'Latrine duty.' },
  { key: 'holiday', match: /holiday/i, short: 'Holiday Bowl', bg: ['#c9a0dc', '#4a1c5c'], ink: '#fff',
    costume: { skin: SKINS.onion, hat: ['onion'], wear: ['tears'] }, gag: { kind: 'tears', item: 'onion' },
    tag: 'San Diego, sponsored by satire. Picky is an onion and keeps crying.', win: 'Tears of joy (onions).', lose: 'Just tears (onions).' },
  { key: 'birmingham', match: /birmingham/i, short: 'Birmingham Bowl', bg: ['#495057', '#212529'], ink: '#ffb703',
    costume: { hat: ['hardhat', '#ffb703'], prop: ['anvil'] }, gag: { kind: 'fireworks', item: 'star' },
    tag: 'The Magic City. Picky forged his picks on an anvil.', win: 'Forged in fire.', lose: 'Melted down.' },
  { key: 'pop-tarts', match: /pop-?tarts/i, short: 'Pop-Tarts Bowl', bg: ['#ff8fc7', '#9d4edd'], ink: '#fff',
    costume: { back: ['frosting'], hat: ['party', '#ff8fc7', '#ffd400'] }, gag: { kind: 'pop', item: 'sprinkle' },
    tag: 'Picky dressed as a frosted toaster pastry. The edible mascot rule applies.', win: 'Popped up golden.', lose: 'Burnt. Into the toaster.' },
  { key: 'alamo', match: /alamo/i, short: 'Alamo Bowl', bg: ['#d4a373', '#7f5539'], ink: '#fff',
    costume: { hat: ['coonskin'] }, gag: { kind: 'rain', item: 'star', color: '#fefae0' },
    tag: 'Remember the Alamo. Picky forgot his picks.', win: 'Remembered.', lose: 'Forgotten.' },
  { key: 'gator', match: /gator/i, short: 'Gator Bowl', bg: ['#3a7d2b', '#1d3f14'], ink: '#ffd400',
    costume: { hat: ['gator'] }, gag: { kind: 'chomp', item: 'leaf' },
    tag: 'Jacksonville. Picky wore the gator. The gator wore Picky.', win: 'Chomp chomp.', lose: 'Gator bait.' },
  { key: 'music-city', match: /music city/i, short: 'Music City Bowl', bg: ['#003049', '#d62828'], ink: '#fcbf49',
    costume: { hat: ['cowboy', '#fcbf49'], prop: ['guitar'] }, gag: { kind: 'rain', item: 'note' },
    tag: 'Nashville. Picky wrote a sad country song about your picks.', win: 'Number one hit.', lose: 'Truck, dog and the game: gone.' },
  { key: 'reliaquest', match: /reliaquest/i, short: 'ReliaQuest Bowl', bg: ['#0b0b0b', '#003b00'], ink: '#39ff14',
    costume: { wear: ['hoodie', 'shades'], prop: ['code'] }, gag: { kind: 'rain', item: 'zero' },
    tag: 'Cyber security bowl. Picky hacked the scoreboard. (He did not.)', win: 'Access granted.', lose: 'Access denied.' },
  { key: 'sun', match: /\bsun bowl/i, short: 'Sun Bowl', bg: ['#ffb703', '#fb8500'], ink: '#3a1500',
    costume: { hat: ['taco'], wear: ['shades'] }, gag: { kind: 'rain', item: 'taco' },
    tag: 'El Paso, New Year\'s Eve. Picky wears a taco shell as a hat.', win: 'Taco party.', lose: 'Shell shattered.' },
  { key: 'las-vegas', match: /las vegas/i, short: 'Las Vegas Bowl', bg: ['#240046', '#ff006e'], ink: '#ffd60a',
    costume: { hat: ['elvis'], wear: ['shades', 'chain'], prop: ['mic'] }, gag: { kind: 'rain', item: 'coin' },
    tag: 'Picky-Elvis has left the building. With your money.', win: 'Thank you. Thank you very much.', lose: 'House wins. Always.' },
  { key: 'texas', match: /texas bowl/i, short: 'Texas Bowl', bg: ['#7f1d1d', '#3b0a0a'], ink: '#fff',
    costume: { hat: ['chef'], back: ['steer'], prop: ['bbq'] }, gag: { kind: 'steam', item: 'star', color: '#ff9f1c' },
    tag: 'Houston. Picky is on brisket duty. Twelve hours. No breaks.', win: 'Perfect bark.', lose: 'Dry brisket.' },
  { key: 'citrus', match: /citrus/i, short: 'Citrus Bowl', bg: ['#ff8c00', '#ffb703'], ink: '#3a1500',
    costume: { hat: ['orangeSlice'], wear: ['shades'] }, gag: { kind: 'spray', item: 'orange' },
    tag: 'Orlando. Picky in an orange slice hat. He smells great.', win: 'Fresh squeezed.', lose: 'Pulp.' },
  { key: 'first-responder', match: /first responder/i, short: 'First Responder Bowl', bg: ['#c1121f', '#5a0000'], ink: '#fff',
    costume: { hat: ['firefighter'], prop: ['hose'] }, gag: { kind: 'spray', item: 'water' },
    tag: 'Dallas. Picky brought the hose for your hot takes.', win: 'Saved the day.', lose: 'Hosed.' },
  { key: 'arizona', match: /arizona bowl/i, short: 'Arizona Bowl', bg: ['#3a0ca3', '#f72585'], ink: '#fff',
    costume: { hat: ['bucket', '#111'], wear: ['shades', 'chain'], prop: ['mic'] }, gag: { kind: 'rain', item: 'note' },
    tag: 'Tucson, celebrity sponsor. Picky dropped a mixtape. It\'s bad.', win: 'Drop it like it\'s hot.', lose: 'Mic dropped. On foot.' },
  { key: 'liberty', match: /liberty bowl/i, short: 'Liberty Bowl', bg: ['#5fa88c', '#2f5e4c'], ink: '#fff',
    costume: { hat: ['torch'], prop: ['wrench'] }, gag: { kind: 'fireworks', item: 'star' },
    tag: 'Memphis. Picky as Lady Liberty, holding a torch and a wrench.', win: 'Give me liberty.', lose: 'Give me a refund.' },
];

// College Football Playoff games (not in Bowl Mania: the page's "Meanwhile in the Playoff"
// strip and the main pick'em cards). Matched on the bowl in ESPN's name.
export const CFP_THEMES = [
  { key: 'peach', match: /peach/i, short: 'Peach Bowl', bg: ['#ffb38a', '#e76f51'], ink: '#3a1500',
    costume: { skin: SKINS.peach, wear: ['peach'], hat: ['leaf'] }, gag: { kind: 'rain', item: 'peach' },
    tag: 'Picky is a peach. A very fuzzy, very worried peach.' },
  { key: 'orange', match: /orange bowl/i, short: 'Orange Bowl', bg: ['#ff8c00', '#2e7d32'], ink: '#fff',
    costume: { prop: ['oranges'], wear: ['shades'] }, gag: { kind: 'rain', item: 'orange' },
    tag: 'Picky juggles oranges. He has dropped all of them.' },
  { key: 'rose', match: /rose bowl/i, short: 'Rose Bowl', bg: ['#9d0208', '#370617'], ink: '#ffd6e0',
    costume: { wear: ['rose', 'blush'] }, gag: { kind: 'rain', item: 'rose' },
    tag: 'The Granddaddy. Picky has a rose in his teeth and means it.' },
  { key: 'sugar', match: /sugar/i, short: 'Sugar Bowl', bg: ['#e0e1dd', '#778da9'], ink: '#0d1b2a',
    costume: { hat: ['sugar'], wear: ['blush'] }, gag: { kind: 'rain', item: 'sugar' },
    tag: 'Sugar rush. Picky has had eleven sugar cubes.' },
  { key: 'cotton', match: /cotton/i, short: 'Cotton Bowl', bg: ['#bde0fe', '#ffc8dd'], ink: '#1d3557',
    costume: { hat: ['cotton'] }, gag: { kind: 'rain', item: 'cotton' },
    tag: 'Picky\'s hair is cotton candy now. It is sticky.' },
  { key: 'fiesta', match: /fiesta/i, short: 'Fiesta Bowl', bg: ['#ff006e', '#3a86ff'], ink: '#fff',
    costume: { hat: ['pinata'] }, gag: { kind: 'fireworks', item: 'confetti' },
    tag: 'Picky wore the piñata hat. Somebody has a stick.' },
  { key: 'title', match: /national championship/i, short: 'National Championship', bg: ['#1b1b1b', '#6b4f0a'], ink: '#ffd60a',
    costume: { hat: ['crown'], prop: ['trophy'] }, gag: { kind: 'rain', item: 'confetti', color: '#DAA520' },
    tag: 'One game left. Picky has already engraved the wrong name.' },
  { key: 'first-round', match: /first round/i, short: 'CFP First Round', bg: ['#14213d', '#fca311'], ink: '#fff',
    costume: { hat: ['beanie'], prop: ['foam'] }, gag: { kind: 'rain', item: 'flake' },
    tag: 'Campus playoff game in December. Picky is frozen solid.' },
  { key: 'cfp', match: /college football playoff/i, short: 'College Football Playoff', bg: ['#1b1b1b', '#3a3a3a'], ink: '#ffd60a',
    costume: { hat: ['crown', '#c0c0c0'], prop: ['trophy'] }, gag: { kind: 'rain', item: 'confetti' },
    tag: 'The playoff. Picky is not in it. Neither are you.' },
];

/** Theme for a bowl name (ESPN's), DEFAULT when nothing matches. */
export function themeFor(name, { cfp = false } = {}) {
  const n = String(name || '');
  const list = cfp ? CFP_THEMES : THEMES;
  const t = list.find(x => x.match.test(n));
  return { ...DEFAULT, ...(t || {}), short: t?.short || shortName(n) };
}

/** ESPN name minus the sponsor words in front: "Acme Widgets Tostitos Bowl" -> "Tostitos Bowl". */
const TWO_WORD = /^(New|Las|San|Los|El|St\.?|Music|Armed|First|Famous|Gator|Red|Blue|Rose|Sun|Lone)$/;
export function shortName(n) {
  const s = String(n || '').trim();
  const m = s.match(/(?:^|\s)([A-Z][\w'ʻ.-]*)\s+([A-Z][\w'ʻ.-]*)\s+Bowl\b/) || s.match(/(?:^|\s)()([A-Z][\w'ʻ.-]*)\s+Bowl\b/);
  if (!m) return s;
  return (m[1] && TWO_WORD.test(m[1]) ? m[1] + ' ' : '') + m[2] + ' Bowl';
}
