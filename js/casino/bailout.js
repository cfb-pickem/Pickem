// js/casino/bailout.js: TOO BIG TO FAIL (Charlie, 2026-12-26). Had a hundred million or more on this run, broke, and the margin hand is
// gone (margin.js has when): one pick out of five, every one of them exactly 20 in 100, for exactly 1,000,000. Then the refills as usual.
// Postgres rolls it (casino_bailout_deal); the scene only shows how it went, and a tap skips to the end. Everybody in here is made up.
// Off: tools/casino/friends.sh off bailout.
import { till } from './hold.js';
import { refillLine } from './margin.js';

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = n => Number(n || 0).toLocaleString('en-US');

// ---------- the players: footballs with jobs
const BALL = '<ellipse cx="60" cy="40" rx="52" ry="28" fill="#8B4A1C" stroke="#4a2810" stroke-width="2.500"/><ellipse cx="42" cy="28" rx="18" ry="6" fill="#a7622a" opacity=".55"/><path d="M10 40Q18 28 18 40Q18 52 10 40M110 40Q102 28 102 40Q102 52 110 40" fill="#f5efe4" opacity=".9"/><rect x="56" y="35" width="8" height="11" rx="1.500" fill="#f5efe4"/><path d="M52 38.500h16M52 42.500h16" stroke="#f5efe4" stroke-width="1.800" stroke-linecap="round"/>';
const EYES = '<circle cx="48" cy="26" r="6.500" fill="#fff"/><circle cx="73" cy="26" r="6.500" fill="#fff"/><circle cx="49" cy="27" r="2.700" fill="#111"/><circle cx="74" cy="27" r="2.700" fill="#111"/>';
const UP = '<path d="M50 53Q61 61 72 53" fill="none" stroke="#2a1708" stroke-width="2.600" stroke-linecap="round"/>', DOWN = '<path d="M50 57Q61 48 72 57" fill="none" stroke="#2a1708" stroke-width="2.600" stroke-linecap="round"/>';
const suit = (c, tie = '#a92f22') => `<path d="M34 64Q60 78 86 64L98 124H22z" fill="${c}" stroke="#14100c" stroke-width="2.500" stroke-linejoin="round"/><path d="M50 67l10 14 10-14z" fill="#f5f2ea"/><path d="M57 76h6l3 22-6 8-6-8z" fill="${tie}"/>`;
const man = (x, y, s, coat, face, extra = '', tie) => `<g transform="translate(${x} ${y}) scale(${s})">${suit(coat, tie)}${BALL}${EYES}${face}${extra}</g>`;
const GLASSES = '<g fill="none" stroke="#14100c" stroke-width="2.600"><circle cx="48" cy="27" r="10"/><circle cx="73" cy="27" r="10"/><path d="M58 26h5"/></g>';
const CAP = '<path d="M36 12q24-22 50 0l-3 6H39z" fill="#f5f2ea" stroke="#14100c" stroke-width="2"/><path d="M38 14h46l6 7H34z" fill="#1d2b4a" stroke="#14100c" stroke-width="2" stroke-linejoin="round"/><circle cx="61" cy="8" r="4" fill="#c9a24a"/>';
const bag = (x, y, s = 1) => `<g transform="translate(${x} ${y}) scale(${s})"><path d="M-30 32q-12-34 16-42l-6-9h40l-6 9q28 8 16 42z" fill="#c9a24a" stroke="#6f5520" stroke-width="3" stroke-linejoin="round"/><text y="20" text-anchor="middle" font-family="Oswald,sans-serif" font-size="21" font-weight="700" fill="#17130a">1M</text></g>`;
const sign = (x, y, w, t, fill = '#f5f2ea', ink = '#17130a', size = 18) => `<path d="M${x} ${y}h${w}v${size * 1.7}H${x}z" fill="${fill}" stroke="#14100c" stroke-width="2.500"/><text x="${x + w / 2}" y="${y + size * 1.200}" text-anchor="middle" font-family="Oswald,sans-serif" font-size="${size}" font-weight="700" fill="${ink}">${t}</text>`;
const UPARROW = '<path d="M0 60l26-20 18 12L84 10" fill="none" stroke="#3f9a58" stroke-width="8" stroke-linejoin="round" stroke-linecap="round"/><path d="M64 6l26-4-4 26z" fill="#3f9a58"/>';
const floor = (wall, ground) => `<path d="M0 0h360v220H0z" fill="${wall}"/><path d="M0 172h360v48H0z" fill="${ground}"/>`;
const a = (cls, inner) => `<g class="cbo-${cls}">${inner}</g>`;   // b2 / b3: when it shows up; the rest is how it moves

// ---------- the five of them. scene(won): one picture; b2 and b3 arrive with the second and third caption.
const PICKS = [
  { key: 'president', name: 'Call the president', sub: "You have the number",
    icon: '<path d="M8 13c0-9 24-9 24 0l-2 5h-6l-1-5h-6l-1 5h-6z" fill="#b3283c"/><path d="M11 32l3-13h12l3 13z" fill="#b3283c"/><circle cx="20" cy="25" r="4" fill="#f5f2ea"/>',
    win: ['It rings. It rings again.', 'A voice says: "How much, and who else knows?"', 'A truck is on its way. This call never happened.'],
    lose: ['It rings. It rings again.', '"New phone. Who\'s this?"', "You're saved as Spam Risk."],
    scene: won => `${floor('#33425e', '#5a3a22')}<path d="M196 16h132v96H196z" fill="#8fb4d6" stroke="#f5f2ea" stroke-width="5"/><path d="M240 16v96M284 16v96" stroke="#f5f2ea" stroke-width="4"/><path d="M186 8h22v116h-22zM316 8h22v116h-22z" fill="#a98a3c"/>
      ${a(won ? 'spin' : 'x', '<path d="M226 176V84q36-34 72 0v92z" fill="#4a1d1d" stroke="#14100c" stroke-width="3"/><path d="M262 78v90M238 90v80M286 90v80" stroke="#6e2d2d" stroke-width="3"/><path d="M250 71q12-9 24 0" stroke="#8B4A1C" stroke-width="12" fill="none" stroke-linecap="round"/>')}
      <path d="M176 160h176v44H176z" fill="#7a5230" stroke="#14100c" stroke-width="3"/>${a('ring', '<path d="M192 148c0-12 32-12 32 0l-2 6h-8l-1-6h-10l-1 6h-8z" fill="#b3283c" stroke="#14100c" stroke-width="2"/><path d="M194 160l4-10h20l4 10z" fill="#b3283c" stroke="#14100c" stroke-width="2"/>')}
      ${man(14, 78, 1, '#23222b', won ? UP : DOWN, '<path d="M100 44q12-14 4-26" stroke="#14100c" stroke-width="9" fill="none" stroke-linecap="round"/>')}
      ${won ? a('b3 cbo-fromr', `<path d="M112 140h104v56H112z" fill="#3f6b45" stroke="#14100c" stroke-width="3"/><path d="M112 156H86l-14 20v20h40z" fill="#548a5b" stroke="#14100c" stroke-width="3" stroke-linejoin="round"/><path d="M90 160h16v14H80z" fill="#bcd9ea"/><g fill="#14100c"><circle cx="94" cy="198" r="12"/><circle cx="190" cy="198" r="12"/></g>${bag(140, 118, .75)}${bag(188, 118, .75)}`)
    : a('b3 cbo-pop', `<rect x="126" y="30" width="108" height="176" rx="14" fill="#14100c" stroke="#f5f2ea" stroke-width="3"/><rect x="134" y="46" width="92" height="142" rx="5" fill="#25364d"/><circle cx="180" cy="84" r="20" fill="#a29d8e"/><text x="180" y="92" text-anchor="middle" font-family="Oswald,sans-serif" font-size="24" font-weight="700" fill="#25364d">?</text><text x="180" y="134" text-anchor="middle" font-family="Oswald,sans-serif" font-size="19" font-weight="700" fill="#fff">SPAM RISK</text><circle cx="158" cy="164" r="11" fill="#b3283c"/><circle cx="202" cy="164" r="11" fill="#3f9a58"/>`)}` },
  { key: 'cfo', name: 'Pin it on your CFO', sub: 'Gary signs anything',
    icon: '<circle cx="20" cy="12" r="8" fill="#8B4A1C"/><path d="M7 36q0-14 13-14t13 14z" fill="#8d879c"/><path d="M13 11h5v4h-5zM22 11h5v4h-5zM18 12h4" fill="none" stroke="#f5f2ea" stroke-width="1.600"/><path d="M18 23h4l1 8-3 4-3-4z" fill="#c9a24a"/>',
    win: ['"Gary, got a second? Bring a pen."', 'Gary signs it. Gary waves at the cameras.', 'The board buys the whole story. So does Gary.'],
    lose: ['"Gary, got a second? Bring a pen."', 'Gary kept every email. In a binder. With tabs.', "Gary's the boss now. He'd like your badge back."],
    scene: won => `${floor('#c9c3b4', '#7d7565')}<path d="M206 34h70v24h-70z" fill="#23222b"/><text x="241" y="53" text-anchor="middle" font-family="Oswald,sans-serif" font-size="17" font-weight="700" fill="#f5f2ea">CFO</text><path d="M36 26h92v60H36z" fill="#e9e4d6" stroke="#8d8674" stroke-width="3"/><path d="M46 76V60h12v16M66 76V46h12v30M86 76V54h12v22M106 76V38h12v38" fill="#8d879c"/>
      ${man(190, 70, 1, '#8d879c', won ? UP : '<path d="M50 54h22" stroke="#2a1708" stroke-width="2.600" stroke-linecap="round"/>', GLASSES + (won ? a('b2 cbo-wave', '<path d="M94 88q26-8 22-40" stroke="#8d879c" stroke-width="12" fill="none" stroke-linecap="round"/><circle cx="116" cy="44" r="8" fill="#f5efe4"/>') : a('b3 cbo-pop', '<path d="M34 12l4-26 13 14 10-20 10 20 13-14 4 26z" fill="#c9a24a" stroke="#6f5520" stroke-width="2.500" stroke-linejoin="round"/>')), '#c9a24a')}
      <path d="M160 168h180v40H160z" fill="#7a5230" stroke="#14100c" stroke-width="3"/>${a('b1 cbo-froml', '<path d="M206 156l44-4 4 14-44 4z" fill="#fff" stroke="#14100c" stroke-width="2"/><path d="M214 160l28-2M215 165l20-2" stroke="#8d879c" stroke-width="2"/>')}
      ${man(16, 84, .95, '#23222b', won ? UP : DOWN)}
      ${won ? a('b2 cbo-flash', '<g fill="#fff"><circle cx="150" cy="40" r="22"/><circle cx="330" cy="30" r="18"/><circle cx="304" cy="120" r="14"/></g>') + a('b3 cbo-drop', bag(138, 172, 1.100))
    : a('b2 cbo-drop', '<path d="M236 118h92v52h-92z" fill="#1d2b4a" stroke="#14100c" stroke-width="3"/><path d="M328 122h8v44h-8z" fill="#fff" stroke="#14100c" stroke-width="2"/><path d="M336 124h7v8h-7z" fill="#b3283c"/><path d="M336 136h7v8h-7z" fill="#c9a24a"/><path d="M336 148h7v8h-7z" fill="#3f9a58"/><text x="282" y="151" text-anchor="middle" font-family="Oswald,sans-serif" font-size="20" font-weight="700" fill="#fff">EMAILS</text>') + a('b3 cbo-froml', '<path d="M92 158h66v46H92z" fill="#b98a52" stroke="#14100c" stroke-width="3"/><path d="M116 158q-4-26-16-28 18-2 20 14 2-20 18-20-14 8-14 34z" fill="#3f9a58" stroke="#14100c" stroke-width="2"/><path d="M138 158v-16h12v16z" fill="#f5f2ea" stroke="#14100c" stroke-width="2"/>')}` },
  { key: 'merger', name: 'Announce a merger', sub: 'With who? Unclear',
    icon: '<path d="M3 14h15v18H3zM22 14h15v18H22z" fill="#b98a52" stroke="#23222b" stroke-width="1.500"/><path d="M3 20h15M22 20h15" stroke="#23222b" stroke-width="1.500"/><path d="M14 8h12M22 4l4 4-4 4" fill="none" stroke="#f5f2ea" stroke-width="2.200" stroke-linecap="round"/>',
    win: ["Here's one empty box. Here's another empty box.", 'Together: one much bigger empty box.', 'The market loves the box.'],
    lose: ["You announce you're merging with a hot dog stand.", 'The hot dog stand has never met you.', "The hot dog stand's stock is way up."],
    scene: won => `${floor('#3d3560', '#241f3b')}${sign(96, 14, 168, 'BIG NEWS', '#f5f2ea', '#3d3560', 24)}<path d="M20 172h320v10H20z" fill="#5b5287"/>
      ${won ? `${a('joinl', '<path d="M52 104h84v68H52z" fill="#b98a52" stroke="#14100c" stroke-width="3"/><path d="M52 122h84M94 104v18" stroke="#14100c" stroke-width="2.500"/>')}${a('joinr', '<path d="M224 104h84v68h-84z" fill="#c99a60" stroke="#14100c" stroke-width="3"/><path d="M224 122h84M266 104v18" stroke="#14100c" stroke-width="2.500"/>')}
        ${a('b2 cbo-pop', '<path d="M92 66h176v106H92z" fill="#b98a52" stroke="#14100c" stroke-width="4"/><path d="M92 94h176" stroke="#14100c" stroke-width="3"/><path d="M168 66h24v106h-24z" fill="#b3283c"/><path d="M180 66q-34-26-36-4 0 10 36 4 36 6 36-4-2-22-36 4z" fill="#b3283c" stroke="#14100c" stroke-width="2.500"/>')}${a('b3 cbo-rise', `<g transform="translate(262 60)">${UPARROW}</g>${bag(60, 146, .95)}`)}`
    : `${man(18, 62, 1, '#23222b', DOWN)}<g transform="translate(196 60)"><path d="M56 10v44" stroke="#8d879c" stroke-width="5"/><path d="M-4 24Q56-34 116 24z" fill="#b3283c" stroke="#14100c" stroke-width="3" stroke-linejoin="round"/><path d="M26 24Q36-8 56-6 76-8 86 24z" fill="#f5f2ea"/><path d="M4 66h104v44H4z" fill="#c9a24a" stroke="#14100c" stroke-width="3"/><path d="M26 92q30 10 60 0" stroke="#e8b878" stroke-width="16" stroke-linecap="round"/><path d="M22 88q34 10 68 0" stroke="#a5381f" stroke-width="8" stroke-linecap="round" fill="none"/><path d="M28 86q6 5 12 0t12 0 12 0 12 0" stroke="#f2d24a" stroke-width="2.500" fill="none"/></g>
        ${a('b2 cbo-no', `<g transform="translate(222 70) scale(.52)">${BALL}${EYES}<path d="M50 54h22" stroke="#2a1708" stroke-width="3"/><path d="M36 12h50l-4-22H40z" fill="#fff" stroke="#14100c" stroke-width="3"/></g>`)}${a('b3 cbo-rise', `<g transform="translate(140 50)">${UPARROW}</g>`)}`}` },
  { key: 'yacht', name: 'Sell the superyacht', sub: 'Smells like shrimp',
    icon: '<path d="M3 24h34l-6 9H8z" fill="#f5f2ea" stroke="#23222b" stroke-width="1.500"/><path d="M10 24v-6h18l4 6zM14 18v-5h10l2 5z" fill="#d9d6e3" stroke="#23222b" stroke-width="1.500"/><path d="M1 36q5-4 10 0t10 0 10 0 8-1" stroke="#7fc3ea" stroke-width="2" fill="none"/>',
    win: ["Somebody's actually looking at it.", '"Does it come with the shrimp?"', 'It comes with the shrimp. Sold, as is.'],
    lose: ['The buyer would like a test drive.', "That's the sound a superyacht makes on a sandbar.", "It's a reef now. The fish are thrilled."],
    scene: won => `<path d="M0 0h360v220H0z" fill="#a9d3e8"/><circle cx="306" cy="42" r="20" fill="#fff3c4"/><path d="M0 128h360v92H0z" fill="#2f7fa8"/>${won ? '' : '<path d="M236 160q50-26 110 0z" fill="#e2c98a"/>'}
      ${a(won ? 'bob' : 'crash', '<path d="M30 122h210l-34 40H52z" fill="#f5f2ea" stroke="#14100c" stroke-width="3" stroke-linejoin="round"/><path d="M34 132h200" stroke="#1d2b4a" stroke-width="5"/><path d="M64 122V98h124l22 24zM84 98V78h78l16 20z" fill="#fff" stroke="#14100c" stroke-width="3" stroke-linejoin="round"/><path d="M74 108h98M92 88h62" stroke="#1d2b4a" stroke-width="6" stroke-dasharray="14 7"/><path d="M118 78V52" stroke="#14100c" stroke-width="3"/>' + sign(82, 28, 84, 'FOR SALE', '#f2d24a', '#17130a', 17))}
      ${won ? `<path d="M0 176h360v44H0z" fill="#8a6238"/><path d="M0 190h360M60 176v44M150 176v44M240 176v44M320 176v44" stroke="#5e4022" stroke-width="2.500"/>${man(238, 92, .92, '#1d2b4a', UP, CAP)}${a('b2 cbo-pop', '<path d="M202 118q-22-22 4-30 26-4 26 18-6-12-18-8-12 6-2 16z" fill="#f08a62" stroke="#8a3d22" stroke-width="2.500"/><path d="M206 88q-14-8-18-2M208 86q-8-14-16-12" stroke="#8a3d22" stroke-width="2" fill="none"/>')}${a('b3 cbo-stamp', `<g transform="rotate(-12 120 110)">${sign(56, 82, 128, 'SOLD', '#b3283c', '#fff', 34)}</g>`)}`
    : `<path d="M0 168q22-10 45 0t45 0 45 0 45 0 45 0 45 0 45 0 45 0v52H0z" fill="#276d92"/>${a('b3 cbo-rise', [[70, 186], [150, 196], [238, 188]].map(([x, y], i) => `<g transform="translate(${x} ${y})"><path d="M-22 0Q0-18 22 0 0 18-22 0zM20 0l16-10v20z" fill="${['#f2a32c', '#e07b6e', '#7bc47f'][i]}" stroke="#14100c" stroke-width="2"/><circle cx="-10" cy="-2" r="2.500" fill="#111"/><path d="M-10-12l6-16 8 14z" fill="#7b4bb3" stroke="#14100c" stroke-width="1.500"/></g>`).join(''))}`}` },
  { key: 'tv', name: 'Cry on television', sub: 'One single tear',
    icon: '<rect x="4" y="10" width="32" height="23" rx="3" fill="#23222b" stroke="#d9d6e3" stroke-width="2"/><path d="M12 3l8 7 8-7" fill="none" stroke="#d9d6e3" stroke-width="2"/><ellipse cx="20" cy="21" rx="10" ry="6" fill="#8B4A1C"/><path d="M25 22q4 5 0 7-4-2 0-7z" fill="#7fc3ea"/>',
    win: ['Three, two, one. Quiver the lip.', 'The whole country is sobbing. The phones light up.', 'Made possible by viewers like you.'],
    lose: ['Three, two, one. Quiver the lip.', 'You cried into the wrong camera.', 'Somebody already made it a ringtone.'],
    scene: won => `${floor('#1c2430', '#10151d')}<path d="M130 6l50 30 50-30" fill="none" stroke="#8d879c" stroke-width="5"/><rect x="62" y="30" width="236" height="150" rx="12" fill="#3a2f28" stroke="#14100c" stroke-width="4"/><rect x="76" y="42" width="208" height="126" rx="8" fill="#54718c"/><path d="M76 138h208v30H76z" fill="#b3283c"/><text x="180" y="159" text-anchor="middle" font-family="Oswald,sans-serif" font-size="17" font-weight="700" fill="#fff">A BILLIONAIRE WEEPS</text>
      ${a('quiver', `<g transform="translate(120 52)">${BALL}${won ? EYES + DOWN + '<path d="M39 17l14 4M83 17l-14 4" stroke="#2a1708" stroke-width="3" stroke-linecap="round"/>' : a('go', EYES + DOWN)}</g>`)}${won ? a('tear', '<path d="M196 84q9 13 0 18-9-5 0-18z" fill="#bfe6ff" stroke="#3f86b8" stroke-width="1.500"/>') : a('b2 cbo-fromr', '<g transform="translate(286 96)"><path d="M0 0h56v38H0zM0 10l-16-8v34l16-8z" fill="#23222b" stroke="#8d879c" stroke-width="2.500"/><circle cx="14" cy="-9" r="10" fill="#23222b" stroke="#8d879c" stroke-width="2.500"/><circle cx="40" cy="-9" r="10" fill="#23222b" stroke="#8d879c" stroke-width="2.500"/><path d="M28 38v54M28 50l-18 42M28 50l18 42" stroke="#8d879c" stroke-width="4"/><circle cx="48" cy="8" r="4" fill="#e0523f"/></g>')}
      ${won ? a('b2 cbo-rise', [40, 180, 320].map(x => a('ring', `<path d="M${x - 24} 196c0-14 48-14 48 0l-3 8h-11l-2-8h-16l-2 8h-11z" fill="#c9a24a" stroke="#14100c" stroke-width="2.500"/><path d="M${x - 20} 214l5-12h30l5 12z" fill="#c9a24a" stroke="#14100c" stroke-width="2.500"/>`)).join('')) + a('b3 cbo-drop', bag(110, 176, 1) + bag(252, 176, 1))
    : a('b3 cbo-pop', '<rect x="22" y="92" width="66" height="114" rx="10" fill="#14100c" stroke="#f5f2ea" stroke-width="3"/><rect x="28" y="104" width="54" height="88" rx="3" fill="#7b4bb3"/><path d="M48 164v-34l22-6v32" fill="none" stroke="#fff" stroke-width="5"/><circle cx="42" cy="165" r="7" fill="#fff"/><circle cx="64" cy="157" r="7" fill="#fff"/><path d="M98 116q14 14 0 34M110 106q22 24 0 54" fill="none" stroke="#f5f2ea" stroke-width="4" stroke-linecap="round"/>')}` },
];

const HEAD = `<svg viewBox="0 0 360 120" aria-hidden="true"><path d="M0 0h360v120H0z" fill="#1b1730"/><g fill="#2f2850"><path d="M10 120V48h36v72zM52 120V26h30v94zM88 120V60h34v60zM238 120V54h36v66zM280 120V20h28v100zM314 120V50h36v70z"/></g><g fill="#f2d98a"><path d="M60 38h5v6h-5zM70 52h5v6h-5zM18 62h5v6h-5zM288 34h5v6h-5zM297 58h5v6h-5zM322 66h5v6h-5zM248 70h5v6h-5z"/></g>
  <path d="M296 20q8-16 0-24" stroke="#8d879c" stroke-width="3" fill="none"/><g transform="translate(118 14)"><path d="M34 64Q60 78 86 64L98 124H22z" fill="#4b2a78" stroke="#14100c" stroke-width="2.500"/>${BALL}${EYES}<path d="M38 15L55 22M84 15L66 22" stroke="#2a1708" stroke-width="3.400" stroke-linecap="round"/><ellipse cx="61" cy="55" rx="8" ry="6" fill="#3b0d0d" stroke="#2a1708" stroke-width="1.800"/><path d="M8 78q-16-26 4-50M112 78q16-26-4-50" stroke="#4b2a78" stroke-width="11" fill="none" stroke-linecap="round"/></g></svg>`;

const CSS = `
.cbo{position:fixed;inset:0;z-index:394;display:flex;flex-direction:column;align-items:center;overflow:hidden auto;overscroll-behavior:contain;background:#120f1f;color:#f1eff6;text-align:center;padding:env(safe-area-inset-top) 0 calc(env(safe-area-inset-bottom) + .8rem)}
.cbo-in{flex:1 0 auto;width:min(100%,27rem);display:flex;flex-direction:column;justify-content:center;gap:.5rem;padding:.5rem 1rem 0}
.cbo-in>svg{display:block;width:100%;max-height:13vh;border-radius:10px}
.cbo h2{margin:0;font:700 clamp(1.700rem,8.500vw,2.300rem)/1.05 'Oswald',sans-serif;letter-spacing:.03em;text-transform:uppercase;color:#f4f2f7}
.cbo p{margin:0;font:400 .98rem/1.4 'Roboto',sans-serif}.cbo p.cbo-fine{font-size:.82rem;color:#b5afc6}
.cbo button{min-height:52px;border:1px solid #8d879c;border-radius:6px;background:transparent;color:#f1eff6;font:600 1rem/1.15 'Oswald',sans-serif;letter-spacing:.04em;cursor:pointer}
.cbo button:disabled{opacity:.5}.cbo button:focus-visible{outline:3px solid #fff;outline-offset:2px}
.cbo .cbo-pick{display:grid;grid-template-columns:40px 1fr auto;align-items:center;gap:.7rem;width:100%;padding:.2rem .7rem;background:#211b38;text-align:left}
.cbo-pick svg{width:40px;height:40px}.cbo-pick small{display:block;margin-top:.15rem;font:400 .82rem/1.2 'Roboto',sans-serif;letter-spacing:0;color:#cbc6da}.cbo-pick b{font:700 1.200rem/1 'Oswald',sans-serif;color:#e6e4ec}
.cbo button.is-main{border:0;background:#e6e4ec;color:#1b1430}
.cbo-stage{width:100%;border-radius:12px;overflow:hidden;border:2px solid #d9d6e3}.cbo-stage svg{display:block;width:100%}
.cbo-cap{min-height:3.200em;display:grid;place-content:center;font:600 1.200rem/1.35 'Oswald',sans-serif!important}
.cbo-sum{font:700 clamp(2.200rem,12vw,3rem)/1 'Oswald',sans-serif;font-variant-numeric:tabular-nums;color:var(--cz-win,#7cc48a)}
.cbo-play .cbo-b2{animation:cboFade .3s ease-out 1.900s both}.cbo-play .cbo-b3{animation:cboFade .3s ease-out 3.800s both}
.cbo-play .cbo-b1.cbo-froml{animation:cboL .7s ease-out .6s both}
.cbo-play .cbo-b2.cbo-drop{animation:cboDrop .5s cubic-bezier(.3,1.300,.5,1) 1.900s both}.cbo-play .cbo-b3.cbo-drop{animation:cboDrop .5s cubic-bezier(.3,1.300,.5,1) 3.800s both}
.cbo-play .cbo-b2.cbo-fromr{animation:cboR .7s ease-out 1.900s both}.cbo-play .cbo-b3.cbo-fromr{animation:cboR .8s ease-out 3.800s both}.cbo-play .cbo-b3.cbo-froml{animation:cboL .7s ease-out 3.800s both}
.cbo-play .cbo-b2.cbo-pop{animation:cboPop .4s cubic-bezier(.2,1.400,.4,1) 1.900s both}.cbo-play .cbo-b3.cbo-pop{animation:cboPop .4s cubic-bezier(.2,1.400,.4,1) 3.800s both}
.cbo-play .cbo-b2.cbo-rise{animation:cboRise .6s ease-out 1.900s both}.cbo-play .cbo-b3.cbo-rise{animation:cboRise .6s ease-out 3.800s both}
.cbo-play .cbo-b3.cbo-stamp{animation:cboStamp .28s ease-in 3.800s both}.cbo-pop,.cbo-stamp,.cbo-ring,.cbo-no,.cbo-wave,.cbo-quiver{transform-box:fill-box;transform-origin:50% 50%}
.cbo-play .cbo-ring{animation:cboRing .12s linear 10 alternate}.cbo-play .cbo-b2 .cbo-ring{animation:cboRing .12s linear 1.900s 30 alternate}.cbo-play .cbo-quiver{animation:cboRing .09s linear 50 alternate}
.cbo-play .cbo-b2.cbo-no{animation:cboFade .2s 1.900s both,cboNo .3s ease-in-out 2.100s 5 alternate}.cbo-wave{transform-origin:0% 100%}.cbo-play .cbo-b2.cbo-wave{animation:cboFade .2s 1.900s both,cboNo .25s ease-in-out 1.900s 8 alternate}
.cbo-flash{opacity:0}.cbo-play .cbo-flash{animation:cboFlash .5s steps(1) 1.900s 4 both}.cbo-play .cbo-go{animation:cboOut .25s 1.900s both}.cbo:not(.cbo-play) .cbo-go{opacity:0}
.cbo-play .cbo-tear{animation:cboTear 1.300s ease-in 1.900s both}.cbo-play .cbo-bob{animation:cboBob 1.600s ease-in-out infinite alternate}
.cbo-crash{transform:translate(84px,8px) rotate(-9deg);transform-box:fill-box;transform-origin:70% 100%}.cbo-play .cbo-crash{animation:cboCrash 1.900s cubic-bezier(.6,0,.9,.6) both}
.cbo-joinl{transform:translateX(44px)}.cbo-joinr{transform:translateX(-44px)}.cbo-play .cbo-joinl{animation:cboJl 1.700s ease-in-out .2s both}.cbo-play .cbo-joinr{animation:cboJr 1.700s ease-in-out .2s both}
@keyframes cboFade{from{opacity:0}}@keyframes cboOut{to{opacity:0}}@keyframes cboL{from{transform:translateX(-300px)}}@keyframes cboR{from{transform:translateX(360px)}}@keyframes cboDrop{from{transform:translateY(-240px)}}@keyframes cboPop{from{opacity:0;transform:scale(.3)}}
@keyframes cboRise{from{opacity:0;transform:translateY(60px)}}@keyframes cboStamp{from{opacity:0;transform:scale(2.600)}}@keyframes cboRing{from{transform:rotate(-3deg)}to{transform:rotate(3deg)}}@keyframes cboNo{from{transform:rotate(-9deg)}to{transform:rotate(9deg)}}
@keyframes cboFlash{0%{opacity:.9}40%{opacity:0}100%{opacity:0}}@keyframes cboTear{to{transform:translateY(46px);opacity:0}}@keyframes cboBob{to{transform:translateY(5px)}}@keyframes cboCrash{from{transform:translate(-20px,0) rotate(0)}85%{transform:translate(80px,0) rotate(0)}}@keyframes cboJl{from{transform:none}}@keyframes cboJr{from{transform:none}}
@media (max-height:600px){.cbo-in{gap:.35rem}.cbo-in>svg{display:none}.cbo button{min-height:46px}.cbo p{font-size:.88rem}.cbo-pick svg{width:32px;height:32px}}
@media (orientation:landscape) and (max-height:480px){.cbo-in>svg{display:none}.cbo-stage{max-width:300px;margin:0 auto}}
@media (prefers-reduced-motion:reduce){.cbo *{animation:none!important}}`;

/** The offer (or a pick made on another phone, or before a reload), the scene, how it went. Ends when it's been watched. */
export async function bailout(v, casino) {
  if (!document.getElementById('cbo-css')) document.head.appendChild(Object.assign(document.createElement('style'), { id: 'cbo-css', textContent: CSS }));
  const el = document.createElement('div'), h = till.hold(0);
  el.className = 'cbo'; el.dataset.testid = 'casino-bailout';
  for (const [k, x] of [['role', 'dialog'], ['aria-modal', 'true'], ['aria-labelledby', 'cbo-h']]) el.setAttribute(k, x);
  el.innerHTML = '<div class="cbo-in"></div>';
  document.body.appendChild(el);
  el.addEventListener('keydown', e => {   // Tab stays in here
    if (e.key !== 'Tab') return;
    const b = [...el.querySelectorAll('button:not(:disabled)')], i = b.indexOf(document.activeElement);
    e.preventDefault(); b[(i + (e.shiftKey ? b.length - 1 : 1)) % b.length]?.focus();
  });
  const box = el.firstElementChild;
  const draw = html => { box.innerHTML = html; el.scrollTop = 0; box.querySelector('button')?.focus({ preventScroll: true }); };
  const tapped = () => new Promise(res => box.querySelectorAll('button').forEach(b => { b.onclick = () => { box.querySelectorAll('button').forEach(x => { x.disabled = true; }); res(b.dataset.do); }; }));
  try {
    while (v?.offer) {
      draw(`${HEAD}<h2 id="cbo-h">Too big to fail</h2>
        <p>You had a hundred million. People like you don't go broke, they make a call.</p>
        ${PICKS.map(p => `<button type="button" class="cbo-pick" data-do="${p.key}" data-testid="casino-bailout-${p.key}"><svg viewBox="0 0 40 40" aria-hidden="true">${p.icon}</svg><span>${p.name}<small>${p.sub}</small></span><b>${Number(v.pct)}%</b></button>`).join('')}
        <p class="cbo-fine" data-testid="casino-bailout-odds">All five work ${Number(v.pct)} times in 100, so pick the one you like. If it works: exactly ${fmt(v.amount)}. If not: zero, and your next refill is ${fmt(v.refill)}. One try per climb. Play money.</p>
        <button type="button" data-do="passed" data-testid="casino-bailout-pass">No thanks, I'll fail</button>`);
      const pick = await tapped();
      try { v = await casino.rpc('casino_bailout_deal', { p_pick: pick }); if (pick === 'passed') return; } catch (e) { casino.toast(e.message); }   // no signal: ask again
    }
    const p = v && PICKS.find(x => x.key === v.pick);
    if (!p) return;
    const says = v.won ? p.win : p.lose, art = `<div class="cbo-stage"><svg viewBox="0 0 360 220" role="img" aria-label="${p.name}">${p.scene(v.won)}</svg></div>`;
    if (!still()) {
      el.classList.add('cbo-play');
      draw(`<h2 id="cbo-h">${p.name}</h2>${art}<p class="cbo-cap" aria-live="polite" data-testid="casino-bailout-scene">${says[0]}</p><button type="button" data-do="skip">Skip</button>`);
      const cap = box.querySelector('.cbo-cap'), ts = [1, 2].map(i => setTimeout(() => { cap.textContent = says[i]; }, 1900 * i));
      await Promise.race([tapped(), new Promise(r => { ts.push(setTimeout(r, 6300)); })]);
      ts.forEach(clearTimeout); el.classList.remove('cbo-play');
    }
    casino.rpc('casino_bailout_seen').catch(() => { /* shows once more */ });
    draw(v.won
      ? `${art}<h2 id="cbo-h">Too big to fail</h2><div class="cbo-sum" data-testid="casino-bailout-sum">${fmt(v.amount)}</div><p>${says[2]} Nobody learned a thing.</p><button type="button" class="is-main" data-do="ok" data-testid="casino-bailout-ok">Back to business</button>`
      : `${art}<h2 id="cbo-h">Just small enough to fail</h2><p>${says.slice(1).join(' ')}</p><p data-testid="casino-bailout-lost">You're at zero, nothing owed. ${refillLine(Number(v.refill))} whenever you go broke.</p><button type="button" class="is-main" data-do="ok" data-testid="casino-bailout-ok">Fair enough</button>`);
    casino.say(v.won ? 'Bailed out. I love this country, whichever one it is.' : 'It was a good plan. It was a terrible plan.');
    await tapped();
  } finally { h.release(); el.remove(); }
}
