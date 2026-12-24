// tools/casino/markets/logic.mjs: the big board's decisions, pure (no network, no clock). Tests: tools/casino/markets.test.mjs
// Questions, prices and results are Polymarket's public data (reads only). What may be bet, the margin, the wait and
// the money are the database's (casino_mkt_* in *_casino_markets.sql).

const list = x => { try { return Array.isArray(x) ? x : JSON.parse(x); } catch { return []; } };
const text = s => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[’‘]/g, "'").replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- what this league doesn't bet on
// Charlie, 2026-12-23: no deaths, assassinations, war casualties, terror, disasters, sexual content, crimes or private
// lives. The rule is "hide when unsure": a category has to be recognized, and one word or tag here is enough to hide.
// A good question lost costs nothing; a bad one shown does.
const BAD_TAGS = new Set(['geopolitics', 'military', 'military-strikes', 'war', 'wars', 'israel', 'gaza', 'palestine', 'hamas', 'hezbollah',
  'ukraine', 'ukraine-map', 'russia', 'putin', 'zelensky', 'zelenskyy', 'iran', 'trump-iran', 'us-iran', 'israel-x-iran', 'middle-east', 'yemen', 'houthis', 'syria', 'lebanon', 'cuba',
  'north-korea', 'taiwan', 'sudan', 'nato', 'nuclear', 'diplomacy-ceasefire', 'peace-deal', 'ukraine-peace-deal', 'blockade', 'foreign-policy', 'epstein', 'courts', 'court-cases', 'crime', 'trial', 'trials',
  'legal', 'lawsuits', 'arrests', 'pardons', 'mangione', 'diddy', 'sbf', 'pandemics', 'health', 'disease', 'bird-flu', 'measles', 'earthquakes', 'earthquake', 'hurricanes', 'hurricane',
  'natural-disasters', 'disasters', 'tornado', 'tornadoes', 'wildfire', 'wildfires', 'volcano', 'volcanoes', 'floods', 'terrorism', 'shootings', 'death', 'deaths', 'assassination', 'celebrity-relationships',
  'relationships', 'dating', 'marriage', 'pregnancy', 'sex', 'onlyfans', 'adult', 'deportations', 'immigration', 'abortion', 'religion', 'pope']);
const w = s => new RegExp(`\\b(?:${s})\\b`);
const BAD = [
  ['death', w("die|dies|died|dying|deaths?|dead|deadly|deceased|kill(?:s|ed|er|ing|ings)?|murder\\w*|suicid\\w*|assassin\\w*|funeral|obituar\\w*|casualt\\w*|fatal\\w*|alive|executed|execution|euthan\\w*|life support|passes away|passed away|homicid\\w*|manslaughter|massacre|genocide")],
  ['war', w("wars?|warfare|wartime|invade[sd]?|invasion|invading|military|militar\\w*|militia|missiles?|airstrikes?|air strikes?|drones?|troops?|soldiers?|ceasefires?|truce|hostages?|captur\\w*|occup(?:y|ies|ied|ation)|blockades?|bomb\\w*|nukes?|nuclear|warheads?|combat|battle(?:field|front)|offensive operation|boots on the ground|clash(?:es)?|coup|regime|de facto|rebels?|insurgen\\w*|mobiliz\\w*|martial law|insurrection act|hamas|hezbollah|houthis?|isis|taliban|idf|kidnap\\w*|abduct\\w*|gaza|west bank|kyiv|kharkiv|donbas|crimea|hormuz|enrich(?:ment|ed)?")],
  ['war', /\bstrikes? (?:on|against|in|iran|israel|by|another|\d+)\b|\b(?:us|u\.s\.|israel\w*|iran\w*|russia\w*|military) (?:x \w+ )?(?:strikes?|attacks?)\b/],
  ['terror', w("terror\\w*|shooters?|mass shooting|shootings|gunman|gunmen|attack(?:s|ed|er)?|explosions?|hijack\\w*|stabb\\w*|sabotag\\w*")],
  ['disaster', w("earthquakes?|quakes?|magnitude|hurricanes?|cyclones?|typhoons?|tornado\\w*|wildfires?|floods?|flooding|tsunamis?|volcan\\w*|erupt\\w*|pandemics?|epidemics?|outbreaks?|measles|covid\\w*|bird flu|h5n1|virus\\w*|ebola|mpox|disease|infections?|plane crash|crash(?:es|ed)?|derail\\w*|disasters?|famine|sinks?|sank|landslides?|landfall|named storms?|blackouts?|meltdown|asteroid|national emergency|state of emergency")],
  ['sexual', w("sex|sexual\\w*|sexiest|porn\\w*|nudes?|nudity|naked|onlyfans|affairs?|mistress|escorts?|rap(?:e|ed|ist)|molest\\w*|pedo\\w*|epstein|maxwell|diddy|orgy|penis|vagina|boobs?|gay|lesbian|bisexual|transgender|trans")],
  ['crime', w("arrest\\w*|charged|charges|indict\\w*|convict\\w*|guilty|plead\\w*|sentenc\\w*|prison\\w*|jail\\w*|custody|detained|detention|on trial|trial|trials|verdict|jury|bail|pardon\\w*|clemency|commut\\w*|extradit\\w*|felon\\w*|fraud\\w*|crimes?|criminal\\w*|investigat\\w*|subpoena\\w*|contempt|lawsuits?|sued?|suing|impeach\\w*|deport\\w*|denaturaliz\\w*|smuggl\\w*|cartels?|gangs?|scandal\\w*|embezzl\\w*|launder\\w*|bribe\\w*|corrupt\\w*|robber\\w*|heist|stolen|thief|leaked|doxx\\w*|unmask\\w*|hack(?:s|ed|er|ers)?|exploit(?:s|ed)?|missing|manhunt|serial")],
  ['private life', w("pregnan\\w*|bab(?:y|ies)|gives? birth|birth|divorc\\w*|marr(?:y|ies|ied|iage)|weddings?|engag(?:ed|ement)|dating|break ?ups?|broke up|split up|girlfriend|boyfriend|relationship|romance|couple|kiss\\w*|custody battle|rehab|sober|drugs?|drug test|overdose|hospital\\w*|surgery|cancer|diagnos\\w*|illness|sick|health|medical|dementia|cognitive|coma|lose weight|ozempic|plastic surgery|circumcis\\w*|bald|height|personal life|kids|children|daughter|son|wife|husband|mother|father|minors?|underage|teen(?:ager)?s?")],
  ['slurs', w("n-?word|slurs?|f-?word|c-?word|r-?word|nigg\\w*|fag\\w*|retard\\w*|nazi\\w*|hitler|holocaust|jew(?:s|ish)?|muslims?|antisemit\\w*|racis\\w*|white supremac\\w*|abortion|fuck\\w*|shit\\w*|bitch\\w*|cunt|god|jesus|christ|antichrist|messiah|satan\\w*|pope|allah|muhammad|second coming")],
];
// A rule that spells out what happens if someone dies is a question somebody could win on a death.
const BAD_RULE = /\b(?:die|dies|died|death|deceased|killed|assassinat\w*|incapacitat\w*|casualt\w*|passes away|sexual\w*|rape|murder\w*|terroris\w*|arrest\w*|indict\w*|convict\w*)\b/;
// Films, shows, songs and teams are named after all sorts of things ("The Death of Robin Hood", "Kill Bill"): still hidden. Simple beats clever.

// Teams are called Hurricanes, Cyclones, Rebels and Raptors: in sports the war and weather words are only names.
const NAMES = new Set(['war', 'disaster']), SPORT = new Set(['football', 'sports']);
// Someone leaving office "by" a date can also be a death. Teams, parties and films don't hold office.
const LEAVES = /\bout (?:as|by|before|in|this)\b|\b25th amendment\b|\bresign(?!ed with\b)\w*|\bremov(?:ed|al)\b|\boust\w*|\b(?:leaves?|leaving|departs?|exits?|steps? down|cease\w*)\b.*\b(?:administration|office|cabinet|president|minister|leader|ceo|before|by)\b/;

/** Why this question isn't for us, or null. */
export function unfit(m) {
  for (const t of m.tags) if (BAD_TAGS.has(t)) return `tag ${t}`;
  const said = text(`${m.title} | ${m.question} | ${m.label}`).replace(/\bforeign affairs\b/g, 'foreign ministry');
  for (const [why, re] of BAD) { if (SPORT.has(m.cat) && NAMES.has(why)) continue; const hit = re.exec(said); if (hit) return `${why}: ${hit[0]}`; }
  if (LEAVES.test(said)) return 'could turn on a death';
  const hit = BAD_RULE.exec(text(m.rule));
  return hit ? `rule: ${hit[0]}` : null;
}

// ---------------------------------------------------------------- which shelf
export const CATS = [
  ['football', 'Football', ['nfl', 'cfb', 'college-football', 'ncaa-football', 'cfp', 'super-bowl', 'nfl-draft', 'heisman']],
  ['sports', 'Sports', ['sports', 'nba', 'nhl', 'mlb', 'soccer', 'tennis', 'golf', 'pga', 'ufc', 'mma', 'boxing', 'f1', 'formula-1', 'formula1', 'nascar', 'ncaa-basketball', 'cbb', 'wnba', 'cricket', 'rugby', 'darts', 'olympics', 'chess', 'hockey', 'baseball', 'basketball', 'racing']],
  ['gaming', 'Gaming', ['esports', 'games', 'gaming', 'video-games', 'gta', 'gta-vi', 'league-of-legends', 'counter-strike-2', 'dota-2', 'valorant', 'steam']],
  ['screen', 'Movies, TV and music', ['movies', 'box-office', 'oscars', 'awards', 'tv', 'netflix', 'music', 'grammys', 'emmys', 'golden-globes', 'spotify', 'streaming', 'billboard', 'reality-tv', 'survivor', 'the-bachelor', 'big-brother', 'eurovision', 'youtube', 'mrbeast', 'taylor-swift', 'albums', 'rotten-tomatoes']],
  ['weather', 'Weather', ['weather', 'daily-temperature', 'climate', 'climate-science', 'snow', 'global-temp']],
  ['crypto', 'Crypto', ['crypto', 'bitcoin', 'ethereum', 'solana', 'xrp', 'crypto-prices', 'dogecoin', 'token-launch', 'memecoins', 'airdrops', 'nft']],
  ['tech', 'Tech and AI', ['ai', 'tech', 'openai', 'big-tech', 'spacex', 'space', 'science', 'apple', 'google', 'nvidia', 'compute', 'elon-musk']],
  ['money', 'Money and business', ['economy', 'finance', 'business', 'stocks', 'fed', 'fed-rates', 'inflation', 'cpi', 'gdp', 'ipo', 'ipos', 'earnings', 'commodities', 'oil', 'gold', 'housing', 'global-rates', 'macro-indicators']],
  ['politics', 'Politics', ['politics', 'elections', 'us-politics', 'world-elections', 'global-elections', 'congress', 'senate', 'trump', 'primaries', 'midterms', 'us-presidential-election']],
  ['culture', 'Pop culture', ['pop-culture', 'culture', 'celebrities', 'christmas', 'tweets-markets', 'internet-culture', 'food', 'creators', 'social-media', 'mentions']],
];
export const shelf = tags => (CATS.find(([, , ts]) => ts.some(t => tags.includes(t))) || [null])[0];

// ---------------------------------------------------------------- one market row -> our question
const OURS = new Set(['nfl', 'cfb', 'nba', 'cbb']);   // the Games side of the tab has these leagues' games
const BUSY = 500;   // dollars traded in a day: under this the price can be older than the news
const BLANK = /^(?:other|others|another\b.*|any other\b.*|none of.*|field|(?:person|people|company|movie|film|player|candidate|team|party|option|artist|song|album|country|show|model|game|name|individual|nominee|club|driver|token|city|state) [a-z]{1,2})$/i;
const FAST = /^(?:5m|15m|30m|hourly|1h|4h)$/i;
const cut = (s, n) => { const t = String(s ?? '').trim(); return t.length <= n ? t : `${t.slice(0, n - 3).replace(/\s+\S*$/, '')}...`; };
const plain = s => String(s ?? '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/poly ?market(?:\.com)?/gi, 'the market').replace(/[*_#`]+/g, '').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();

/** Polymarket's row -> {id, event, title, question, label, sides, rule, cat, ...}, or {skip: why}. */
export function read(m, now) {
  const e = (m.events || [])[0], sides = list(m.outcomes), tokens = list(m.clobTokenIds).map(String);
  if (!e || !m.id || !m.conditionId || !m.question) return { skip: 'incomplete' };
  if (sides.length !== 2 || tokens.length !== 2 || !sides.every(Boolean) || tokens[0] === tokens[1]) return { skip: 'not two-sided' };
  if (!m.active || m.closed || m.archived || !m.acceptingOrders || !m.enableOrderBook || m.cyom) return { skip: 'not trading' };
  if (m.resolutionStatus && m.resolutionStatus !== 'active') return { skip: 'resolving' };
  if (m.umaResolutionStatus || list(m.umaResolutionStatuses).length) return { skip: 'resolving' };          // somebody already claimed a result
  if (m.negRiskOther) return { skip: 'open-ended "Other"' };                                                // means less every time a name is added
  const tags = [...new Set([...(m.tags || []), ...(e.tags || [])].map(t => t.slug))].filter(Boolean);
  const label = String(m.groupItemTitle || '').trim(), title = plain(e.title || m.question), question = plain(m.question);
  if (BLANK.test(label)) return { skip: 'placeholder' };
  if (tags.includes('up-or-down') || (e.series || []).some(s => FAST.test(s.recurrence || '')) || /\bup or down\b/i.test(title)) return { skip: 'minutes-long' };
  const cat = shelf(tags); if (!cat) return { skip: 'no category' };
  const type = m.sportsMarketType || null, game = e.gameId != null || type != null || /\bvs?\.? /i.test(question);
  const league = String(e.slug || '').split('-')[0];
  if (game && OURS.has(league)) return { skip: 'a game on the Games board' };   // not even its props: the same game twice, priced twice
  const start = m.gameStartTime ? +new Date(m.gameStartTime.replace(' ', 'T').replace(/\+00$/, 'Z')) : null;
  if (game && (cat === 'football' || cat === 'sports' || cat === 'gaming') && !start) return { skip: 'a match with no start time' };
  const end = +new Date(m.endDate); if (!Number.isFinite(end)) return { skip: 'no end date' };
  const q = { id: String(m.id), cond: m.conditionId, tokens, event: String(e.id), title: cut(title, 140), question: cut(question, 220), label: cut(plain(label), 80), sides: sides.map(s => cut(plain(s), 60)),
    rule: cut(plain(m.description || e.description), 1800), cat, tags, ends: new Date(end).toISOString(), starts: start ? new Date(start).toISOString() : null,
    one: m.negRisk === true && e.negRisk === true,   // exactly one of the event's outcomes comes in
    game: Boolean(start), order: Number(m.groupItemThreshold) || 0, volume: Math.round(Number(m.volumeNum) || 0), day: Math.round(Number(m.volume24hr) || 0) };
  if (!q.rule) return { skip: 'no rule' };
  if (q.day < BUSY) return { skip: 'hardly traded' };
  if (/\bodds\b/i.test(title) || (/poly ?market/i.test(m.description || '') && /\bodds\b|\bflips?\b/i.test(question))) return { skip: 'about the market itself' };
  if (/^(?:M|W)\d{2,3} |^UTR/.test(question)) return { skip: 'fringe tennis' };
  const why = unfit(q); if (why) return { skip: why, bad: true };
  if ((start ?? end) <= now) return { skip: 'started or over' };
  return q;
}

// ---------------------------------------------------------------- busy first, but not ten of the same
/** Sets q.rank on every question: the event's money today, halved for each busier event on the same theme. */
export function rankAll(qs) {
  const ev = new Map();
  for (const q of qs) { const e = ev.get(q.event) || { id: q.event, title: q.title, day: 0, dull: q.tags.includes('hide-from-new') }; e.day += q.day; ev.set(q.event, e); }
  const theme = t => (/:/.test(t) ? t.split(':')[0] : t.split(' ').slice(0, 2).join(' ')).toLowerCase().replace(/\d+/g, '#'), seen = new Map();
  for (const e of [...ev.values()].sort((a, b) => b.day - a.day || a.id.localeCompare(b.id))) {
    const k = theme(e.title), n = seen.get(k) || 0; seen.set(k, n + 1);
    e.rank = Number(((e.day * (e.dull ? 0.2 : 1)) / 2 ** Math.min(n, 12)).toPrecision(2));     // two digits: a rank that barely moved isn't a change
  }
  for (const q of qs) q.rank = ev.get(q.event).rank;
  return qs;
}

// ---------------------------------------------------------------- prices
/** An order book -> {bid, ask}: the prices with at least $50 of real money behind them, or null. */
export function top(book, need = 50) {
  const side = (rows, up) => {
    const r = (rows || []).map(x => [Number(x.price), Number(x.size)]).filter(([p, s]) => p > 0 && p < 1 && s > 0).sort((x, y) => up * (x[0] - y[0]));
    let sum = 0;
    for (const [p, s] of r) { sum += p * s; if (sum >= need) return p; }
    return null;
  };
  return { bid: side(book && book.bids, -1), ask: side(book && book.asks, 1) };
}

// ---------------------------------------------------------------- results
/** Is this market still an open question? null, or why not. */
export const settling = g => (!g ? 'missing' : g.closed || g.archived || !g.active || !g.acceptingOrders ? 'not trading' : g.umaResolutionStatus || list(g.umaResolutionStatuses).length || (g.resolutionStatus && g.resolutionStatus !== 'active') ? 'result coming' : null);

/**
 * Where a question stands, from two of the market's own services: g (Gamma's row) and c (the order book service's).
 * {state: 'open' | 'proposed' | 'disputed' | 'missing'} or {state: 'final', value: what the first side is worth, 0 to 1}.
 * Final means: closed, marked resolved, and both services say the same. A price near 100 means nothing here.
 */
export function result(g, c, cond, tokens) {
  if (!g) return { state: 'missing' };
  const ids = list(g.clobTokenIds).map(String);
  if (g.conditionId !== cond || ids[0] !== tokens) return { state: 'missing' };                       // not the question the bet was on
  const uma = g.umaResolutionStatus, done = g.closed === true && (uma === 'resolved' || g.resolutionStatus === 'resolved');
  if (!done) {
    if (uma === 'disputed') return { state: 'disputed' };
    if (uma === 'proposed' || g.resolutionStatus === 'proposed' || g.closed === true) return { state: 'proposed' };
    if (g.archived || g.active === false) return { state: 'missing' };
    return { state: 'open' };
  }
  const p = list(g.outcomePrices).map(Number);
  if (p.length !== 2 || !p.every(x => Number.isFinite(x) && x >= 0 && x <= 1) || Math.abs(p[0] + p[1] - 1) > 1e-6) return { state: 'proposed' };   // can't read it: wait, and let the refund date or a person sort it out
  const t = c && c.condition_id === cond && c.closed === true && Array.isArray(c.tokens) && c.tokens.length === 2 ? c.tokens : null;
  const a = t && t.find(x => String(x.token_id) === tokens), b = t && t.find(x => x !== a);
  if (!a || !b) return { state: 'proposed' };                                                         // no second opinion yet
  const says = a.winner === true && b.winner !== true ? 1 : b.winner === true && a.winner !== true ? 0 : null;
  if (p[0] === 1 || p[0] === 0) return says === p[0] ? { state: 'final', value: p[0] } : { state: 'proposed' };
  return says === null ? { state: 'final', value: p[0] } : { state: 'proposed' };
}
