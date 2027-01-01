# Picky's Losers Casino

A play-money casino on `casino.html` for every league member (the name is a joke;
since 2026-12-12 playoff teams get in too).
Picky Bucks are worth nothing and never touch pick'em points.

## Who gets in

`casino_standing(uid)` (core migration) reads `public.playoffs` for the current
season (`max(all_games.cfb_season)`):

| standing | meaning | page shows |
|---|---|---|
| `signed_out` | no session | redirect to `signin.html` |
| `no_team` | signed in, no non-exhibition team | "Picky's casino is for league members. Claim a team and come lose some Picky Bucks." |
| `no_playoffs` | has a team, seeds not set yet | the casino |
| `playoff` | one of the user's teams holds a seed | the casino |
| `eliminated` | has a team, no seed | the casino |
| `commissioner` | `teams.commissioner` (the site's role, same rule as `is_commissioner()`) | the casino |

Allowed in = any standing but `signed_out` / `no_team` (`casino_allowed()`,
migration 20261212100000_casino_open_league.sql; Charlie, 2026-12-12: "anyone in
the league should be able to see it"). Before that it was `eliminated` or
`commissioner` only. The nav link (`js/nav.js`) renders for the same set.
Refused RPC calls raise `casino: league members only`.

## Money rules (all enforced in Postgres)

- `casino_wallets` holds one row per user, `balance >= 0` CHECK. RLS: a member
  reads only their own row; nobody writes it through the API.
- Every chip that moves goes through `casino_apply(uid, game, delta, note)` and is
  logged to `casino_ledger`. `casino_take_bet(uid, game, bet, note)` validates a
  bet (whole number 1..1,000,000, covered by the balance) and debits it.
  Both are **internal**: EXECUTE is revoked from anon/authenticated.
- `casino_require_loser()` is the gate every game RPC calls first (name kept from
  the losers-only days; it now admits any league member). Returns the uid.
- `casino_rounds` holds hidden state (decks, hole cards, race cards). RLS on, no
  policies, all privileges revoked. One `open` round per (user, game).
  `bet > 0` on an open round means money is riding on it.
- Public RPCs: `casino_status()`, `casino_enter()` (creates the wallet and credits
  10,000 exactly once), `casino_broke(phrase)` (+1,000 only at balance 0 with no
  open bets; phrase compared trimmed + case-insensitive).
- **All randomness happens in SQL.** A game RPC draws the cards / reel stops /
  race result, settles through `casino_apply`, and returns the outcome. The page
  only animates what the server already decided.
- Testability without a backdoor: each game splits its RPC into a public wrapper
  that draws randomness and an internal `..._resolve` / `..._start` function that
  takes the randomness (deck, stops, finishing order) as an argument. The internal
  one has EXECUTE revoked from the API roles; SQL tests call it as postgres with a
  stacked deck.

## The new Lord (`casino_lord`, migration 20261211020000)

Public rule (Charlie, 2026-12-10): the first player whose wallet reaches
1,000,000 Picky Bucks is crowned "the new Lord". First-ever only; it never changes.

- `casino_lord`: one row at most (`id boolean primary key default true check (id)`):
  user_id, team_id, team_name, balance_at_crowning, crowned_at. RLS read policy
  for anon/authenticated plus column grants that leave out user_id; no writes
  from the API.
- Crowned server-side only: trigger `casino_lord_crowning` (after update of
  balance on casino_wallets, when the new balance is 1,000,000+ and went up)
  calls `casino_lord_crown(uid, balance)` (internal, EXECUTE revoked), which
  inserts `on conflict (id) do nothing`. Two players crossing at once: the
  second insert waits on the first's key and does nothing; a rolled-back win
  crowns nobody. The commissioner (Chuck P) was left out until 2026-12-23; now the same rules cover him.
- `casino_status()` / `casino_enter()` return `lord`: null or
  `{team_id, name, balance, crowned_at, is_me}`.
- Page: the banner under the header states the rule, then names the lord
  (testids `casino-lord-banner`, `casino-lord-text`); the lord gets the
  crowning modal once per browser (`casino-lord-crowned`, `-text`, `-ok`), and
  the welcome gift comes from the new lord by name.
- Picky (server/casino.py): the snapshot carries `lord`; lore explains the rule
  and, once crowned, hails the new lord and mocks Chuck P as deposed.
  `group_posts.py tick` runs `casino.tick_lord`, which queues ONE group post
  (kind `announce`, key `casino-lord:<team_id>`), waiting out quiet hours and a
  full daily cap instead of dropping it.
- Tests: `tools/casino/run.sh lord` (threshold, settle path, two real sessions
  racing via dblink, client can't crown), `server/test_casino.py`,
  `node tools/casino/e2e/lord.mjs local` (LOCAL ONLY: a crowning on production
  is permanent, so the script refuses any other target).

## Leaderboard tab (`casino_leaderboard()`, migration 20261211030000)

Casino balances are public (Charlie, 2026-12-10). The first tab on casino.html (and the default when it opens)
lists every wallet ranked by balance, ties in a stable order (higher peak, then name), progress as one decimal ("<0.1%" tiny, "0%" none) (`js/casino/leaderboard.js`, polls every
minute while open; a row is one line, tapped open for the stats). `casino_leaderboard()` (security definer, read-only, EXECUTE
for anon + authenticated) returns `{lord_at, lord, players: [{rank, team_id,
name, balance, peak, broke, biggest_win, progress, is_lord, commissioner,
is_me}]}` and nothing else: no user ids, notes or seats. Wallet / ledger RLS is
unchanged (own row only, no writes). `peak` = max(balance, ledger
balance_after); `biggest_win` = the largest net win of one slots / video poker /
blackjack / race payout (casino_feed_net); `progress` = balance / 1,000,000 in
percent, capped at 100. testids: `casino-tab-leaderboard`, `leaderboard-list`,
`leaderboard-row` (data-team-id), `leaderboard-balance`, `-peak`, `-broke`,
`-best`, `-progress` (data-progress), `-lord-mark`, `-rule`, `-updated`.
Tests: `tools/casino/run.sh leaderboard`, `node tools/casino/e2e/leaderboard.mjs local|prod`
(prod never stages money or crowns anyone).

**Picky, the house** (Charlie, 2026-12-11; migration 20261211040000): a gold card pinned above the
players (`leaderboard-house`, `-house-net`, `-house-games`) shows Picky's chip balance = every chip
players lost minus every chip they won. `casino_house()` (internal; service_role only) reads the
ledger, not wallets: `welcome`, `broke` and `test` rows don't count, chips still riding (live seats +
open rounds) don't count until settled, and player-vs-player hold'em pots cancel (no rake), so only
bot-table hold'em moves it. Can be negative. `casino_leaderboard()` carries it as `house: {net,
by_game}`; Picky's leaderboard answer (server/casino.py `house_txt`) reads the same RPC.

## Multiplayer tables (blackjack, hold'em, racing)

Charlie wants solo AND multiplayer, like the bachelor-party casino: shared
blackjack tables, hold'em against other real players, races several players bet
on. Tables seat 1 to 6. Solo = a private one-seat table.

- `casino_tables` (id, game, private, max_seats, phase, phase_at, hand_no, state
  jsonb) and `casino_seats` (id, table_id, seat 1..6, game, user_id, name,
  riding, state jsonb, last_seen, left_at). Both RLS on, no policies, all
  privileges revoked: read them only inside security-definer RPCs, and return
  only what the caller may see (never someone else's hole cards, never the deck).
- **No DELETE anywhere** (Charlie's rule for migrations, applied to function
  bodies too): a seat that leaves gets `left_at = now()`; live seats are
  `left_at is null` (partial unique indexes keep one live seat per (table, seat)
  and per (user, game)). Finished rounds keep their rows with a status.
- `casino_sit(p_game, p_solo default false, p_table default null)` (public):
  returns `{table_id, seat, solo}`. Solo makes a private one-seat table. With
  `p_table` it joins that table or errors `casino: table full`. Otherwise it
  picks the busiest public table with a free seat, or opens a new table when all
  are full (player 7 starts table two). Re-sitting returns your existing seat.
  Hold'em can't be solo through casino_sit; its own `casino_holdem_solo` opens a
  private table against Picky's bots (see below).
- `casino_leave(p_game)` (public): stamps left_at; refused with
  `casino: finish your hand first` while the seat has `riding > 0`.
- Internal money movers for seats: `casino_seat_stake(seat_id, amount, note)`
  (wallet -> felt: takes the bet via casino_take_bet and adds to riding; returns
  the wallet balance) and `casino_seat_settle(seat_id, release, payout, note)`
  (felt -> wallet: subtracts `release` from riding and credits `payout`, the
  total returned; works on a seat that has left, so a walk-away still gets paid).
  Hold'em moves chips between seats' `riding` directly as pots are won (no
  wallet movement until a player stands up and cashes out).
- `casino_riding(uid)`, `casino_name(uid)` (team name), `casino_my_seat(uid, game)`
  are internal helpers. `casino_feed()` (public) is the casino-wide feed of big
  wins, welcome gifts and broke refills.
- Timing works like bach-casino: no cron. Every game RPC (including the state
  poll) first "ticks" the caller's table, advancing any phase whose timer ran out
  (`phase_at`), under `select ... for update` on the table row. Clients poll their
  game's state RPC about every 1.2 s while seated. Touch `last_seen` on every
  call; a seat idle 90 s with nothing riding gets stood up by the tick, and an
  absent player in a hand is auto-acted (blackjack: stand; hold'em: check/fold)
  when their timer runs out.
- Solo tables never wait on a timer: a private table moves as soon as its one
  player acts.

Cards are integers 0..51 everywhere: rank = card % 13 (0 = A, 1 = 2, ... 9 = 10,
10 = J, 11 = Q, 12 = K), suit = card / 13 (0 ♠, 1 ♥, 2 ♦, 3 ♣).

## Game module contract

Each game ships:

| file | what |
|---|---|
| `js/casino/<game>Logic.js` | pure ESM logic (no DOM, no Supabase): evaluation, payouts, paytables. Mirrors the SQL. |
| `js/casino/<game>.js` | `export default function mount(el, casino)`; builds the game UI inside `el`. |
| `supabase/migrations/2026121015xx00_casino_<game>.sql` | the RPCs. Additive and re-runnable only: `create table if not exists`, `create or replace function`, guarded `create policy`. No DROP / DELETE / TRUNCATE. |
| `tools/casino/<game>.test.mjs` | `node --test` unit tests of the logic module. |
| `tools/casino/sql/<game>.test.sql` | SQL tests, run by `tools/casino/run.sh <game>` on a throwaway local Postgres (see `tools/casino/mirror.sql`). |

The `casino` object the shell passes to `mount`:

```js
casino.rpc(fn, args)   // -> Promise<data>. Throws Error whose .message is human text
                       //    ("not enough Picky Bucks"), the 'casino: ' prefix stripped.
casino.balance()       // -> current balance (number)
casino.setBalance(n)   // every game RPC returns `balance`; pass it here right away
casino.roundOver()     // call once each round is fully settled; the shell runs the broke check
casino.hold(stake)     // open when a bet goes in: h.land(res.balance), then h.release() once the result is up.
                       // The header, feed, jackpots and history wait for it (js/casino/hold.js)
casino.say(text)       // Picky says a line in the header speech bubble
casino.toast(text)     // small transient message
casino.betInput(el, { min = 1, initial = 100 })
                       // renders the shared chip/bet picker into el; returns
                       // { get value(), set value(n), disable(bool) }
```

`mount` is called once, the first time the game's tab opens. It must resume any
open round via the game's state RPC so a reload mid-hand loses nothing.

Styling: each module injects one `<style id="casino-<game>-css">` with classes
prefixed `cbj-` (blackjack), `csl-` (slots), `cpk-` (poker), `chr-` (racing).
Use the site tokens (`--cfp-gold #DAA520`, `--cfp-gold-2 #F0C75E`,
`--cfp-ivory #f5f0e0`, `--cfp-black`, `--cfp-charcoal`, `--cfp-gray`), Oswald for
headings. Mobile first: works at 375px wide, tap targets 44px+. No em dashes in
any user-facing text. Picky's voice: a smug, roasting football commissioner who
thinks everyone here is a loser (that's the joke).

Every module gives each primary control a stable `data-testid` (listed per game
in its section below) so the Playwright run can drive it.

### Racing prices and the draw (migration 20261225010000)

- The draw is weighted by the odds (`casino_race_draw`, secure random numbers). Checked 2026-12-24 after "the #3 horse
  always wins": 540,000 races through the real function, every post and every price wins as often as its odds say (#3:
  16.6%), and all 86 real races showed the order they paid. Nothing was wrong with #3.
- What was off was the price: the races kept 10 to 15%. Now a win bet returns 93 to 95% and every other ticket is priced at
  94% of its true chance (`casino_race_price`, `BACK` in racingLogic.js). Minimum 1.05x (a show bet on an even-money
  favorite returns up to 97%). The cap is 5,000x, and a card that would need more is never dealt (`capFree`).
- A card carries its prices (`state.odds`) from the deal, and that's what it pays, so a price change starts with the next card.

### The picture and the sound (12-24)

- Everything on screen comes from the paid (order, seed) once the race is on: `racePlan` (running styles, trips, a pack
  that stays bunched), `slowFinish` (the last 20 m in slow motion), then the photo or the winner. INTRO + the longest
  plan must fit the server's 64 s; `tools/casino/downs.test.mjs` checks that, and that every race lands on its order.
- `downs3d.js` is the 3D picture (raw WebGL2, no library): `downsTrack.js` is the oval and each horse's path,
  `downsHorse.js` how the horse and jockey move (their meshes are `img/downs/*.bin`), `downsWorld.js` the track, stands,
  crowd and shaders, `downsCam.js` the camera operator's hands, `downsLens.js` the shadow map and the lens. Why it looks the way it does, what it costs, how to draw
  test frames and whose models are in it: `docs/race-realism.md`. About 2 MB, fetched only when racing opens. It extends the
  flat picture in `downs2d.js`, which shows while the 3D builds and stays on a phone without WebGL2 (or one that
  loses its GPU). Since 12-27 the flat one isn't a cartoon either: its horses are our own 3D ones photographed pose by pose
  (`downsFlat.js`, `img/downs/flat*.webp`, 260 KB, made by `tools/casino/cine/flatsheet.mjs` + `.py`), dyed for each horse.
- A test browser without a graphics chip shows the FLAT picture. To judge or photograph the real one, draw it on the PC (`docs/race-realism.md`, Looking at it).
- A phone that falls behind drops a gear (antialiasing, then pixels). Since 12-27 eight smooth seconds win a gear back, and one that fails again is left alone (`pace()`). A horse is drawn with its NOSE at its place, and the wire and photo cameras sit on the line.
- Closing odds stay up all race: in the running order (`.o`, favorite marked FAV) and along the bottom of the picture (`running()`, favorite in gold,
  your horses outlined). They are the card's own odds, the ones a win ticket pays (checked row by row against `state.odds.win`).
- How far they win by comes from the seed alone (`MARGINS`), never from who bet or who won. "Watch the finish again" (`race-replay`) runs the
  stretch once more on that phone only. Before a race the announcer names the field over the parade; at a shared table the last 9 s of the
  clock are the walk behind the gate. Sound button off = he's quiet. Why it is shot the way it is: `docs/race-realism.md`, Watching the real thing.
- Cameras: TV (cuts by itself), My horse, Jockey cam, Blimp; remembered per phone. A slow phone drops lens effects,
  then resolution (`GEARS`), never the race's timing. Weather is from the table and race number, never the seed.
- "If it ended now" is `ticketNow` on the order on the screen. It pays nothing; the server does.
- The announcer: out loud he calls the running order on the screen by himself (`nextCall` in `raceSound.js`), only with sound on; the call
  box is `raceCalls`. The clips (`audio/downs/*.mp3`, `raceVoice.js`) are made by `tools/casino/voice/downs_caller.py`; a new horse name
  needs a rerun. The recordings under him: `downs_track.py`. More: `docs/race-realism.md`, The sound.
- The call box is rebuilt only for a new call and has a fixed height in a race; the running order and "If it ended now"
  are up from the gate, so nothing under the picture moves until the result. Longer calls or names: re-measure the heights.
- Sound on an iPhone: `slotsound.js` sets `navigator.audioSession` to `playback` while sound is on (or the silent switch
  mutes it), back to `auto` with the audio suspended when it's off. Tests: `sound.test.mjs`, `e2e/race-call.mjs`.

### Racing results (migration 20261223165000)
- Each result row has `bonus` next to `payout`: what the tier / room adds (or Evil takes). The page shows and nets
  payout + bonus, which is what the ledger pays. A race without it (dealt before the migration) counts as 0.
- `casino_race_state()` with no seat returns `last_result` (my latest race, for 10 minutes): somebody stood up while
  their tab was hidden, or moved off the room's list, still sees how the race ended ("Your last race", in the lobby).
- One ticket's size is up to the room (`casino_take_bet`). Tests: `tools/casino/run.sh race_fixes`.

## Texas Hold'em (`casino_holdem_*`, migrations 150500 + 170700)

No-limit, 2 to 6 players, blinds 10/20 rotating with the button (heads-up: the
button posts the small blind, acts first preflop and last after the flop), min
bet = big blind, a raise must be at least the last full raise, and an all-in short
of a full raise does not reopen the betting for players who already acted (they
may call or fold; `can.raise` is false). Side pots, split pots (odd chip to the
first winner left of the button), 25 s turn timer (auto check, else fold; two
straight timeouts = sitting out), and a 4 s showdown where every hand that got
there is shown and named ("Full House, Kings full of Fours"; `casino_holdem_hand_desc`
== `holdemLogic.handDesc`).

- `casino_holdem_solo(p_bots int default 3, p_buyin bigint default 2000)`: a
  private table, you plus 1 to 5 Picky bots. Your buy-in goes through
  `casino_seat_stake`, standing up through `casino_seat_settle`; each bot gets
  the same stack of house money (no wallet, never touches casino_wallets or
  casino_ledger). A busted bot is replaced between hands; the bots go home when
  you stand. Calling it again while seated there resumes the table.
- Bots act inside the tick after a 0.9 to 1.8 s think, from their own two cards,
  the board and the pot only: a Monte Carlo equity guess over the cards they
  can't see (`casino_holdem_equity`), pot odds, randomness and a per-bot style.
- Players live in `casino_holdem_nl_players` (humans point at their seat row,
  bots carry `bot_stack`). The old `casino_holdem_players` table is unused.
- Page: Hold'em is the default poker mode (video poker is the second button).
  testids: `holdem-solo`, `holdem-bots-1..5`, `holdem-solo-buyin-amount`,
  `holdem-join`, `holdem-buyin-amount`, `holdem-buyin-go`, `holdem-fold`,
  `holdem-check`, `holdem-call`, `holdem-bet`, `holdem-raise`, `holdem-allin`,
  `holdem-amount`, `holdem-stand`, `holdem-topup`, `holdem-back`,
  `holdem-result`, `holdem-table-id`, `holdem-hand-no`, `holdem-seat-count`,
  `holdem-dealer`, `holdem-dealer-says`, `holdem-sound`.
- The live room (2026-12-13, display only, same RPCs): a dealer from the dealer.js
  roster stands top center behind the chip tray and deck (same shift clock as
  blackjack), the button puck slides, blinds go out, hole cards are pitched
  clockwise from the small blind, a burn card goes before each street, the flop
  is spread and turned one card at a time, bets sit in front of the seats until
  the street closes and slide into the pot, the showdown turns hands up (before
  the run-out when all in), lights the winning five and pushes the pot. The beats
  are timestamps turned into CSS animation delays, and the page holds its next poll
  (at most 6 s) and a new hand's view until the show on screen is done.
  `node tools/casino/cine/holdemshots.mjs DIR --base URL [--vp desktop] [--cpu 4]`
  films a hand on the local stack (`--cpu 4`: frame pacing only).
- Tests: `tools/casino/run.sh holdem` and `tools/casino/run.sh holdem_nl`, `node --test tools/casino/holdem.test.mjs`
  (the SQL fuzz runs against `CASINO_PG_URL` or the local stack, skipped if none),
  `node tools/casino/e2e/holdem-nl.mjs local [--base URL]`.

## Diamond tiers, High Roller Room, Lord takeover (2026-12-12)

Migration `20261212080000_casino_diamond_lord.sql` (additive).

- **Tiers** live in one place, `casino_tiers()`: Diamond at 225 reloads (`broke_grants`) = wins at blackjack, slots, video poker and the races pay 5% more, one-tap certify reload (`casino_broke_tap`, Diamond+ only on the server), badge. Black Diamond at 500 = 10% (not stacked) + High Roller Room. The bonus is folded into the payout row in `casino_apply` (`note.diamond_bonus`). Each unlock popup shows once (`diamond_seen_at` / `black_seen_at`).
- **Bet cap**: every bet is capped at 50,000 in `casino_take_bet` unless the player is in the High Roller Room (`casino_wallets.room = 'high'`, entered with `casino_room('high')`: Black Diamond or the commissioner; the Lord has no pass since migration 20261212150000). Tables seat players from every room (see "Playing together"). Hold'em keeps its own 10,000 buy-in cap.
- **Lord**: the first wallet to cross 1,000,000 is crowned, then it goes to whoever passes the Lord with 1,000,000 or more (see the live Lord section below) (`casino_lord` + `reign`/`active`, history in `casino_lord_reigns`). The reload statement becomes "<Lord> is the smartest CFB Genius I have ever met" (`casino_reload_phrase()`). Commissioner: `casino_lord_admin('view' | 'reset')` (Leaderboard admin panel).
- **Blackjack split**: same rank only (K-K, not K-J), `casino_bj_can_split`.
- **Picky**: `server/casino.py` reads the active Lord each snapshot (phrase flips live), TONE_LORD roasts Chuck P as the fallen king, `tiers_fact` in the lore. Group posts for a new Diamond / Black Diamond / Lord (`tick_events`, keys `casino-diamond:<team>`, `casino-black:<team>`, `casino-lord:r<reign>`) are OFF until `PICKY_CASINO_GROUP_POSTS=1`; while off nothing is marked, so events wait.
- Tests: `tools/casino/run.sh` (SQL), `node --test tools/casino/*.test.mjs`, `tools/casino/e2e/diamond.mjs` and `lord.mjs` (local stack only), `server/test_casino.py`.

## Playing together from any room (2026-12-23, migration 20261223210000)

Charlie: "Make it easier to play games together no matter what room or where people are at the casino if it's the same
game they should be able to play together."

- Blackjack, hold'em and the races: one table seats players from every room. Nobody changes room to sit down. The other
  games (craps, roulette, slots, video poker, the daily chest, bowl rooms) have no shared tables.
- **Each player keeps their OWN room**: its minimum, its maximum and its odds (`casino_take_bet`, `casino_diamond_bonus`
  read the player's wallet, `casino_my_room`). Never the table's or the host's. `casino_tables.room` is still filled in
  (the room of whoever opened the table) but decides nothing.
- **Hold'em has one rule for everybody**, because the stacks play each other: 400 to 10,000 on the table, whatever the
  room. No room minimum on a buy-in or a top up. It works from the $10 Million Club too.
- Changing room (by hand, Vegas, thrown out, over or under 10M) doesn't stand anybody up. By hand it is still refused with
  anything on the felt. Thrown out by losing at another game while a hand or race is on: that bet settles at the odds of
  the room it was bet in (`casino_seats.bet_room`, set when the first chip goes down), the next one is a main floor bet.
- **Since 12-26 a table that opened up for a guest has a host**, and there his room's limits go for everybody: see "Ask to
  join" below.
- Solo tables still need the host's "Let in". Sitting down mid-hand waits for the next hand. Six seats, then "Full".
- The page: each of the three games lists the tables playing now (who, from which room, seats, Join) over its lobby, and
  under the felt once you sit; there you can also **Invite** people who are elsewhere in the casino (a broadcast on
  `casino-floor`, a notice with Join on their side, one a minute per person; nothing stored, no DMs, no posts).
- Tests: `tools/casino/run.sh play_together`, `tools/casino/e2e/mp-fuzz.mjs` (six players in different rooms),
  `tools/casino/e2e/play-together.mjs local --game blackjack|holdem|race [--rt off]`.

## Getting from room to room (`js/casino/travel.js`, 2026-12-23)

Charlie: "make it more fun when switching from room to room". Every trip has its own short scene, there and back:
the jet over the Strip (Vegas), velvet drapes that close and part (High Roller Room), the elevator to B666 (Evil
Picky's), the vault door (the $10 Million Club), and a wipe in the bowl's colors with Picky in costume and the score
(bowl rooms). About 2 seconds the first time, about 1 after that (`cz-travel-seen` in localStorage). A tap ends it.

- A room change still reloads the page. `travel(from, to, go)` starts the scene, runs the server call, and reloads once
  the screen is covered; sessionStorage (`cz-travel`) carries the scene over; the inline script at the top of
  casino.html's `<body>` puts it back at the same moment (`--e` = ms since the tap, every delay subtracts it); shell.js
  calls `arrive()` when the room is up. If the server says no ("Finish your hand first"), the scene comes down.
- Nothing keeps it up past `MAX_MS` (5 s from the tap), and a picture that doesn't load leaves its color. Reduced
  motion: a still card that fades.
- The long cinematics (the first Vegas trip, the heist, the first Club visit) still play once, then `land()` hands over
  to the short scene. The Club's now plays only the first time; its door after that is the vault door.
- A bowl room is the same page, so it's just the wipe, and not even that with a hand on the table (`till.busy()`).
- Test: `tools/casino/e2e/travel.mjs local [--vp 375x667]`, every trip with its real reload.

## Playing now + join a friend's table (migration 20261212110000)

Charlie, 2026-12-12: see who's playing what and ask to join their table.

- The page checks in (`casino_here(p_game)`, the open tab; every 20 s since
  2026-12-13, see "Who's here now" below). `casino_presence`
  keeps one row per player; the "Playing now" strip (`#cz-playing`, above the tabs,
  so it shows in the lobby and on the Leaderboard) lists everyone seen in the last
  90 s. `casino_join_why_not()` says why somebody can't be joined (null: they can): a table game
  (blackjack, races, hold'em), a free seat, not a hold'em bot table, and a room you may walk into.
- `casino_join_request(p_presence)` -> the host's banner (`casino-join-banner`,
  Let in / No thanks, 30 s). One open request per requester; 60 s cooldown on the
  same host after a decline or a timeout. `casino_join_cancel()` takes it back.
- `casino_join_answer(p_id, p_accept)` checks `host = auth.uid()`. A seat is only
  granted by `casino_join_try_seat` (internal) for an accepted request, and only
  between hands: a solo blackjack / race table opens up (private -> shared, 6
  seats) once the host has nothing riding; the guest leaves their own seat only
  with nothing riding. Either side's next
  check-in retries; an accepted request that can't seat in 3 minutes expires.
- Knobs: `casino_join_cfg()`. Tests: `tools/casino/run.sh join`,
  `node tools/casino/e2e/join.mjs local` (two browsers, mid-hand accept, decline,
  timeout), `node tools/casino/e2e/join-smoke.mjs prod` (RPC round trip).

### Ask to join any table you see (2026-12-26, migration 20261231010000)

Charlie, with a screenshot of "Brian, Solo table (Vegas)" and nothing to tap: "I should be able to ask to join Brian's".

- **What was wrong**: the row came from Realtime (at once), its button from the server's last answer (`joinable`), which a
  page asks for once a minute since the 12-25 cutback. Somebody who had the game open and then sat down stayed "not at a
  table" in that answer, and the page only asked early about people it had never heard of. So the row had no button for
  up to a minute. Not the rooms, not Charlie's own seat: the server said yes all along. Also, a check-in asked for while
  another was out was dropped, so the server could think he was still in the lobby. Now it runs right after.
- **The button** ("Ask to join", or "Join" at a shared table) goes by the table on the row. `casino_join_table(p_table)`
  asks whoever sits there, whatever tab the server last heard about. `casino_join_request` stays for older pages.
- **Or a reason** (`casino-table-why`): Full, Bots only (hold'em against Picky's bots), Needs 10,000,000 (or 100,000,000), Vegas guests only,
  Black Diamond only, No guests (Evil Picky's). A tap from an older answer gets the server's full sentence.
- **The host's limits**: a solo table that lets somebody in keeps its host (`casino_tables.host`). While he sits there his
  room's minimum and maximum go for everybody (`casino_seat_stake`, `casino_room_limits`; the page's bet box gets them as
  `limits` in the table's state). What rides on a bet (a double, a split) goes by the limits that bet went in under
  (`casino_seats.limit_room`). Odds stay each player's own room's, nobody's room changes, and when the guest or the host
  gets up everybody is back to their own limits. Shared tables without a host are as before: everybody by their own room.
- **Who may sit there**: whoever may walk into the host's room (`casino_room_shut`, by `casino_room_ok`), when asking, when
  the seat is given, and at a Join later. So nobody under 10,000,000 at a Club player's table, and nobody uninvited at a
  Vegas player's. Down is always fine: a Club or Vegas player can ask at any main floor table. The lobby's "Join a table"
  never picks a table with a host.
- A new room needs its line in `casino_room_limits` and `casino_room_shut`, and `WHY` in presence.js.
- **Test players** (`casino_is_test`: let in as a test, or named "zz ...") and real players don't see each other: who's
  here, the counts, the tables, invites, asking, the seat the lobby's Join picks. Real players don't get them in the feed, on the
  Leaderboard or in Picky's Ten; test players see everybody there. The page filters by name too (`isTest` in presence.js).
- Tests: `run.sh ask_join join play_together`, `e2e/ask-join.mjs local --game blackjack|race`, `join-smoke.mjs prod`.

### Who's here now + one-tap Join (2026-12-13, migration 20261213200000)

Charlie, 2026-12-13: make it obvious who else is in the casino, and Join must take
you to the table in one tap (it used to leave you on the game's lobby: the game tab
was already mounted with no table, and only polls while seated, so it never looked
again; the root cause of "I had to tap another button").

- **Presence** is one Supabase Realtime presence channel, `casino-floor`, keyed by
  auth uid. Each page tracks `{name, game, table, solo, seats, max, room}` (the tab it
  has open; game screens report their table through `casino.here(game, info)`), and
  untracks while hidden. Presence lives in the Realtime server, not Postgres.
- It draws: the header cluster (`casino-here`: live dot, up to 4 faces, "N here";
  tap for the list `casino-here-list`), the lobby strip (`#cz-playing`, now "Here
  now", rows say "Brian is at Blackjack table 12, 3 of 6 seats"), a green count on
  each game tab (`casino-tab-count-<tab>`), and "Brian just walked in" through
  `casino.notify` (not for people already there when you arrive; once per session).
- `casino_here` still runs (join requests, seat hand-offs, Picky's view of who's
  around) but every **20 s** while Realtime is up instead of every 4 s; 3 s only while
  my join request is open; back to 4 s if the channel errors. A `join` broadcast
  `{to: name}` on the same channel makes the other side check in at once (request,
  answer, cancel), so the banner still shows up right away.
- `casino_join_view` rows now carry `table`, `solo`, `seats`, `max`.
- **Join**: a friend at a SHARED table: `casino_sit(game, false, table)` (after
  `casino_leave` if I'm at another table of that game), the tab opens and a
  `casino:seated` event makes the game screen fetch its state: seated in one tap
  (~350 ms locally). A friend at their own solo table: the Let in / No thanks
  request as before, but the screen goes to the game right away and seats you the
  moment they let you in. A full table or a hand riding at my own table is said as it is.
- **Links**: `casino.html?join=<name>` (for Picky DMs) joins that friend once they
  show on the list (20 s window); the param is removed from the address.
- Tests: `join.mjs local` now also covers the header list one-tap seat and the
  `?join=` link (10 steps).

## Table feel + the blackjack dealer (2026-12-13)

Charlie, 2026-12-13: "it should feel like I'm sitting at the table with someone",
his own balance always readable, and a live-dealer style dealer for blackjack.

Research notes (what the big ones do, what we took): live-dealer blackjack
(Evolution, Pragmatic) puts the dealer on top, seats in an arc below, each seat with
name, bet chips and a decision bubble, a countdown ring for whoever is deciding, and
per-seat win/lose flashes; dealers rotate on shifts. Poker rooms (PokerStars,
GGPoker, WSOP/Zynga, Pokerrrr) show an avatar + stack under every seat, action
chips ("Call 200", "Fold") that fade, a timer ring, and stacks that count up after a
pot. Social/crypto rooms (Stake, Rollbit) add a live "who's here" list and big-win
callouts. For a friends' league on an iPhone: faces + live stacks + bet + action
bubble + ring + a +/- float per seat, a small dealer character (not video), and a
balance that rolls. No chat-bubble spam, no sound.

- **My balance**: the header number has a gold chip and rolls up/down to the new
  value (`rollBalance` in shell.js; the text is always the real number, the roll is
  drawn in `::after`). Phones: 1.55rem in the sticky game bar. Desktop: once the room
  bar scrolls away, the balance rides at the end of the sticky tabs (`#cz-tabbal`).
  The notice job's "+50" balance tick (notice.js) still sits next to it.
- **Seats** (blackjack, hold'em, racing): `live.js` `face()` (initials on a colour
  from the name), `rollNums()` (stacks count up/down: `data-roll`/`data-v`),
  `delta()` (+2,500 / -1,000 float after a hand). Blackjack seats are pods on an arc
  above my spot: hands, the bet circle with the status, face + name + live stack,
  the action bubble (Hit / Stand / Double!), the turn ring. Everything comes from
  `casino_bj_view` as before: **no new RPCs, no SQL**.
- **Dealer** (`js/casino/dealer.js`): five original SVG characters (Vinnie, Lola,
  Coach Gus, Dot, Picky himself) with lines for hello / bets / your turn / insurance /
  totals / bust / dealer blackjack / player blackjack / new shoe. The dealer on duty
  is `dealerAt(table_id, server clock)`: same on every phone, zero DB. Shift change
  every 20 min (`globalThis.CZ_DEALER_SHIFT_MS` overrides), only between hands: the
  old dealer walks off with an ON BREAK sign, the new one walks in, "Dealer change.
  Vinnie's on break, Lola is in." The deal flick runs on the same delays as the
  cards (no added wait); reduced motion drops the movement.
- **DB load**: measured with `table-feel.mjs --load-only` (RPCs one seated phone
  makes in 30 s, old build vs new); numbers in the commit message.
- Tests: `node tools/casino/e2e/table-feel.mjs local` (3 iPhones at one table: same
  dealer everywhere, faces + stacks, ring + dealer names you, identical result line,
  +/- floats, shift change, chat still opens, no page errors), `layout.mjs`.

### The shoe as a chapter (2026-12-26, `blackjack.js`, display only)

- Solo, the top bar says what this shoe has done for me: net and won-lost-pushed ("This shoe +400, 4-0-0"), kept in sessionStorage, and the
  shuffle sums it up. A run of wins shows from three and the dealer remarks at 5, 7 and 10 (`casino:bjrun`). A push leaves a run alone. Losing runs are never counted or mentioned.
- A solo double lands face down for half a second before it turns, whatever the card is. Shared tables don't (everybody's clock is running).
- The sound button is the slots' one (same setting). About ten lines per outcome, none twice in a shoe. The rules show the side bets' house edge.
- Tests: `node tools/casino/e2e/bj-table.mjs local`, `node --test tools/casino/blackjack.test.mjs`.

## Picky's Casino Las Vegas, the Players Clubs, the heist, Evil Picky's Casino (migration 20261212130000)

All knobs live in `casino_vip_cfg()` (create or replace it to change one): `at` 100,000, `gift` 50,000,
`vegas_pct` +2, `evil_pct` -2, `club_reload` 1,000, `rob_odds` (a house secret: never in the page, the view, Picky or any text), `rob_loot` 150,000, `tenm_at` 10,000,000,
`tenm_pct` 0, `tenm_min` 100,000, and the club names.

- "Balance" for every VIP rule is wallet + money on the felt (`casino_total`), so placing a bet never kicks anyone
  out; losing it does once the hand settles. `casino_vip_sync(uid)` runs from deferred constraint triggers on
  `casino_wallets`, `casino_seats` and `casino_rounds` (end of each transaction) and moves `casino_vip.status`:
  none/out → invited at 100,000; invited → none below it; vegas/evil → out below it (kick_no + 1, room back to main). It never raises (a warning instead), so a VIP hiccup can't break a bet.
- `casino_vip_accept()` opens the Vegas room, makes the player a Players Club member for life, and pays the gift **at most
  once every 24 hours**, the same for everybody (Charlie, 2026-12-28, migration 20261231150000), counted from his last one (`casino_vip.gift_at`,
  `casino_vip_gift_due`). Sooner than that, re-crossing after a kick-out is a new invitation, the trip and the room, without the gift, and the
  card doesn't mention the money: `paid` in `casino_vip_view` is worked out when he looks, so an invitation left waiting past the 24 hours has it. It used
  to pay every time, which could be farmed by dipping just under 100,000 and climbing back, and for one night it was once a player, ever. Test: `tools/casino/run.sh vegas_gift`.
  Nothing else pays for crossing a line: the $10 Million and $100 Million Clubs pay no chips for getting in, the margin hand and
  the bailout only come at true zero, and a heist risks everything in the wallet.
- Room odds fold into the Diamond bonus (`casino_diamond_bonus`): tier pct + room pct (Vegas 5→7, 10→12; Evil
  5→3, 10→8, none → -2), on net winnings only, clamped so a win never pays back less than its stake.
- Players Clubs: at exactly 0 with nothing riding, a member gets 1,000 automatically (`game='broke'`, note
  `{"auto": "players club auto-reload", "club": ...}`, `broke_grants + 1`). One per bankruptcy even with both clubs.
- **Forgotten chips don't hold it up** (Charlie, 2026-12-28, migration 20261231200000). A solo table has no clock, so bets left on one used to count as riding for good and the
  1,000 never came (DaddyFreeman: 158 on a craps table for six days; Rettino: a hold'em stack since 12-15). Now the casino's minute job calls `casino_forgotten()`: a club member at
  exactly 0 whose chips on a table or in an open hand haven't been touched for **30 minutes** (the tax's rule for "not a hand anymore") gets them settled with the game's own
  buttons, as if he had pressed them (`casino_forgotten_settle`). What he could take down himself comes back to his wallet by the ledger: craps place bets, hardways and odds, bets on
  a race that never started, a hold'em stack (his hand is folded, all in plays out). What he couldn't is played out, never handed back: craps line and come bets are rolled with real
  dice, a blackjack hand stands, video poker holds all five, a double up is picked, a rocket lands, a story makes its first move and leaves.
  - The reload rule itself didn't change: chips back means he plays those first, and the 1,000 comes when he's truly out. A live hand (under 30 minutes, or open on his screen) and open
    sports, market and title bets still count as riding, however old. Somebody with chips in his wallet, or under arrest, keeps his bets where they are.
  - It reads the wallets at 0 and writes nothing when nobody's stuck (half a millisecond). A lock in its way: it gives up after half a second and looks again next minute, so a player never waits for it.
  - A new game with `casino_rounds` or a seat that can be left open needs its branch in `casino_forgotten_settle`; without one its bets keep riding. Tests: `tools/casino/run.sh forgotten`, `e2e/forgotten.mjs` (lite stack).
- The heist: `casino_rob()` (public) draws `casino_secure_roll()` (gen_random_uuid bits) and calls the internal
  `casino_rob_resolve(uid, roll)`. One try per kick-out (`robbed_kick`), every try in `casino_rob_log`. Success:
  +150,000, status evil, Evil club for life, straight into the Evil room (no invite). Failure: the wallet is
  seized to 0 (`note.what = 'robbery failed'`); club members get their 1,000 right away, others use the normal
  Post bail (the statement reload).
- `casino_room('tenm')`: the $10 Million Club, open while wallet + riding ≥ 10,000,000; no max bet, 100,000 min.
- `casino_badges()` (anon + authenticated, like the leaderboard): vegas / evil / club / evil_club / tenm per team.
- `casino_grant_club(uid)` (internal, migration 20261217190000): Players Club for life (`club_at`) with no gift,
  no invite and no Vegas room, then a sync so a member sitting at 0 gets the 1,000 at once. First use: Brian's
  bust challenge (`server/casino_bust_challenge.py`, LaunchAgent `com.pickem.bust-challenge`, 12-17: 10 reloads
  between 18:00 and 04:00 CT = the card + one Picky DM). Test: `tools/casino/run.sh grant_club`.
- Picky's Christmas present (Charlie, 12-23): `server/casino_xmas_club.py plan | grant | dm [--dry]` gave the card to
  every real team that had a wallet and no club, checked each against the ledger, then sent one DM each (key
  `casino-xmas-club:<team_id>`, once ever). Teams that never opened the casino are skipped (no wallet, so
  `casino_grant_club` refuses); run `grant` then `dm` again after they open it. At 0 with chips still on a table the
  1,000 waits until those are lost or come back (forgotten chips, above).
- The heist with chips riding (an open sports bet counts): `casino_rob_resolve` refuses it. The curb says so itself (the
  scene covers the notice line), and "Go back" then leaves the offer open: the curb returns once nothing is riding
  (12-24: the refusal was invisible and going back lost the try). Test: `e2e/heist-riding.mjs` (lite stack).
- Page: `js/casino/vegas.js` (invite, trip, throw-out, curb, heist, jail, Evil arrival, room looks, badges).
  Cinematics skip after the first viewing (localStorage) and show still frames under prefers-reduced-motion.
- Tests: `tools/casino/run.sh vegas`, `node tools/casino/e2e/vegas.mjs local --shots DIR` (local only).

## Locked in Evil Picky's (2026-12-27, migration 20261231140000, `tools/casino/evil-lock.sh`)

Charlie, about the players who had collected the Vegas gift over and over: "punished to 1 day in evil Picky's casino and you can't leave for 24 hours",
"it should happen next time they try to play a game a security cut scene", "I like it as a surprise", "ads every 5 mins for them too and make sure it's clear
it's part of their punishment."

- One row per lock in `casino_evil_locks` (closed to players). **Armed** (`locked_at` null): nothing on the page or in any answer hints at it. The next time he puts chips
  down on anything (`casino_evil_gate`, called by `casino_require_loser`), that bet is refused with hint `evil_lock_scene`. A hand or round already open finishes first.
- **Caught:** the page (`toEvil` in shell.js) calls `casino_evil_caught()` first, which starts the 24 hours, then plays the scene (`lockScene` in vegas.js: security, the demons, Evil
  Picky, then the pop-up with the warning, which stays until he closes it). Closing the page, a refresh or another phone changes nothing: he's in, and gets the pop-up without the scene.
  A page that never asks can't bet either.
- **Locked** while `now() < until` and nobody let him out, so it ends by itself; the page then opens by itself. `casino_my_room` is `evil` and `casino_room_ok` says no to every other
  room, at any balance: no Vegas invitation, no heist, no way up at 10M or 100M, and going under 100,000 doesn't throw him out. Hosted tables in other rooms are shut to him; an open
  table isn't (his own odds, as always).
- Nothing is paid, given or taken: no gift, no loot, no Evil club for life, and no offers from Picky meanwhile. The Players Club's 1,000 at zero and typing the statement work as always.
- **Ads:** Picky's Store every 5 minutes of play instead of 30 (`casino_ad_every(uid)`), and at the third refill of a night instead of the sixth, each marked as part of the
  punishment. Everybody else's, and his afterwards, are as before.
- Underneath, `casino_vip.status` and the wallet's room carry on by the normal rules and are what he comes back to. The badges on the Leaderboard read that
  status, and the floor list says 'main' for him, so nobody else is told.
- The room's 5,000 minimum drops to 1 while he has under 100,000 (`casino_vip_min`), so he's never stuck without a bet.
- **Let somebody out early, or call it off:** `tools/casino/evil-lock.sh free "<team>"`. Where they stand: `evil-lock.sh status`. Arm it: `WHY="..." SAY="..." evil-lock.sh arm "<team>" <key> [hours]`.
- His one private text from Evil Picky goes out right after the scene: `server/casino_evil_lock.py tick`, from com.pickem.casino-evil-lock every minute, which removes itself when there's nobody left to text.
- **The way out: kidnap Mrs. Picky** (`kidnap.js`, migration 20261231160000, Charlie 2026-12-28). Only for a lock with `offer` on (`evil-lock.sh offer "<team>"`), only while it's running, once. Evil Picky
  makes the offer when the warning is closed, or on the next visit; "No, I'll do my time" keeps the lock, and a button on the room's bar stays. It always works: `casino_evil_kidnap()` ends the lock,
  and the ads with it, before the scene plays. No chips move and the Las Vegas gift's 24 hours run on. The job above texts him the link (`casino.html?kidnap`) once, after the warning;
  the link carries no power, it only opens the casino. Test: `node tools/casino/e2e/kidnap.mjs local`.
- Tests: `tools/casino/run.sh evil_lock`, `node tools/casino/e2e/evil-lock.mjs local`, `evil-lock-smoke.mjs prod`, `server/test_casino_evil_lock.py`.

## The live Lord and the $10 Million Club (migration 20261212140000)

- The first wallet of an era to cross 1,000,000 is crowned on the spot (`casino_lord_crowning` →
  `casino_lord_crown`, the full coronation, `moved = false`). An era starts at 0 or at the last commissioner reset.
- After that, `casino_lord_sync()` (called by the deferred `casino_vip_trg` after every wallet / seat / round
  change) gives the crown to whoever holds the most (wallet + felt, ties keep it where it is), live, but only at
  1,000,000 or more (Charlie, 2026-12-24; migration 20261225140000). While nobody richer than the Lord has a million he
  keeps it, broke or not. The exception is a Lord arrested for bot play (`casino_in_custody`): with nobody at a million
  his reign ends like a reset, and the next crossing gets the coronation. Every hand-over is a reign with `moved = true`: the page shows a toast ("the crown has changed hands")
  instead of the coronation.
- The commissioner is eligible like anyone (Charlie, 2026-12-23: "if I have the most points I should be eligible to be
  the lord like anyone else"; migration 20261223200000, which only drops the two exclusions from `casino_lord_crown`
  and `casino_lord_sync`). He's crowned, keeps it and loses it by the rules above, no edge either way; the reset tool
  (`casino_lord_admin`) stays and isn't needed for it. While HE is the Lord the site and Picky treat him as the king who
  took his crown back, and nothing calls him fallen (`casino.king_back()`, the `back` flags in shell.js and
  coronation.js). When anybody else reigns he's the dethroned ex-king, as before.
- The reload statement (`casino_reload_phrase`) and Picky read `casino_lord`, so they always name the current Lord.
- After the full coronation the page shows the $10M tease (`tenm.js`). Millionaires see the locked Club door on
  the main floor; at 10,000,000 it opens (`casino_room('tenm')`), with Picky's snooty welcome. Inside: no chips,
  bets are built from items (`tenmItems.js`: diamond 100K, gold bar 250K, gold watch 500K, supercar key 1M,
  AMC share 2.5M, island deed 5M, superyacht 10M; the server only sees the number), the balance shows in Club terms
  (on a phone a line of its own in the room bar, as many things as fit: `showTerms` in `clubs.js`, both Clubs), wins pour gold bars and diamonds, no max,
  100,000 minimum. Under 10,000,000 the room closes (toast + reload).
  Since 20261223165000 `casino_vip_sync` also sets the room back to main, so climbing
  back over 10M means the door again.
- Tests: `tools/casino/run.sh lord`, `node tools/casino/e2e/tenm.mjs local --shots DIR` (LOCAL ONLY: it crowns a
  Lord, which would show a coronation to the whole league on prod).
- Fixed on the way: `body.cz-lord` (the Lord's flair) also matched the banner's `.cz-lord` rule in casino.html,
  turning the Lord's whole page uppercase; the banner rule is now `div.cz-lord`.

- 12-12 (20261212150000): the High Roller Room is Black Diamond or the commissioner only (no Lord pass). The leaderboard shows only the current Lord's crown: no fallen-king / old-lord tags.
## Picky's promo desk: offers that bring players back (migration 20261212200000)

Charlie, 2026-12-12: casino-style promos, picked by code, sent by Picky, automated, no Claude credits.

- **Offers** live in `casino_promo_offers`: own id, `expires_at` (72 h), single use (offered -> used, or
  offered -> armed -> used, under a row lock). One public redeem RPC, `casino_offer_redeem(p_id)` (the
  internal `casino_promo_redeem_core` checks owner, status, expiry). Every chip goes through
  `casino_apply(uid, 'promo', ...)` with `note.offer`, so the ledger has it and the house pays for it
  (Picky's house card shows "Picky's offers"). Kinds and mechanics (one place: `casino_promo_kinds()`,
  bounds in `casino_promo_bounds_ok`):

  | kind | mechanic | what it does |
  |---|---|---|
  | free_chips, comeback, streak | chips | +amount on Claim |
  | reload_match, tier_push | reload_match | armed; the next reload (statement or Players Club auto) pays (mult-1) x more, up to cap |
  | insurance | insurance | armed; the next LOSING blackjack hand is refunded up to cap (wins don't use it) |
  | free_spins | free_spins | armed; N spins at a fixed bet through `casino_promo_spin` (the real slots resolver on Picky's money) |
  | vegas_teaser | win_boost | armed; the next winning slots / video poker / blackjack / race payout gets +pct of the net win, up to cap |

  Armed offers last 7 days. Game hooks are triggers, so no game function changed: `casino_promo_ledger`
  (after insert on `casino_ledger`: reloads and wins) and the deferred `casino_promo_seat` (blackjack seat
  settles: insurance). Both swallow their own errors, so a promo can never break a payout.
- **Pre-send check** `casino_promo_validate(id)`: live, in bounds, a member, kind not paused, and then it
  redeems the offer and makes its game event happen inside a subtransaction it rolls back, checking the
  money moved exactly. Only a passing offer gets a DM. `casino_promo_preview` = issue + validate, all rolled back (dry run).
- **Daily canary** `casino_promo_canary()`: every kind on a throwaway player (auth user + wallet created and
  rolled back inside the function: nothing persists): validate, redeem, exact credit, second redeem refused,
  someone else refused, expired refused. One row per run in `casino_promo_canary_log`.
- **Runner** `server/casino_promos.py` (LaunchAgent `com.pickem.casino-promos`, 10:30 / 15:30 / 19:30 CT): sweep ->
  canary (first run of the day; a failing kind is paused by 'canary' and Charlie gets one text through the uptime
  watchdog's send path; it un-pauses when it passes again) -> reconcile DM deliveries -> quiet hours stop ->
  `casino_promo_stats()` -> features -> one segment (near_vegas, near_diamond, lapsed, broke, streak,
  <game>_fan, regular) -> the rules' candidate kinds -> Thompson sampling on Beta(prior + 72-hour
  return-to-play results per (segment, kind), plus a quarter weight from other segments) -> issue ->
  validate -> `group_outbox.post_dm` (key `casino-promo:<id>`, a Picky-voice template with the deep link
  `casino.html?offer=<id>`) -> `casino_promo_mark_sent`. Why each offer was picked (features, every draw)
  is in the offer's `why` / `pick` and in `cfb-pickem-private/casino_promos.jsonl`.
- **Bonus clock**: only chips really put in play count. A cancelled race bet or a craps bet taken down comes off
  the total (after the buzzer too: that part goes back to Picky). Bonus chips sitting in hold'em at the buzzer are
  owed when they are cashed out; lost at the table, they are never chased. Free spins play by the main floor's
  rules in every room. Test: `tools/casino/run.sh wager_takeback`.
- **Not spammy**: 2 per player per rolling week, 48 h apart, no open offer, not within 3 h of their last bet,
  only in their usual part of the day (unless lapsed), at most 5 DMs a run, group_outbox quiet hours, DMs only
  (`PICKY_CASINO_GROUP_POSTS` stays off). A DM to Picky that is only "stop" or "unsubscribe" (or "stop promos" / "no more offers") opts out
  (`group_chat.promo_optout_dm`, in code before any model; "start promos" undoes it); the page's Offers box
  has the same switch (`casino_offer_optout`).
- **No Claude**: no LLM in the loop; `post_dm` never runs the Opus coach (only `post()` does). `test_casino_promos.py`
  fails if the coach runs on a promo DM or the runner imports any model module.
- **Birthday offer** (12-18, Charlie's ask for TG): `server/casino_birthday.py send <team> [--dry]` issues ONE
  `free_chips` 10,000 (segment `birthday`, `budget_exempt`, the normal 10-minute bet clock) through issue ->
  validate -> a hand-written Picky DM (key `casino-promo:<id>`, so reconcile marks it) -> mark_sent. Skips the
  runner's time window and caps; quiet hours and opt-out still hold. Test: `server/test_casino_birthday.py`.
- **The underground casino** (12-23, Charlie's ask for Ackbar, migration 20261223190000): one free 75,000 roulette spin for
  one player. Kind `free_roulette`, mech chips, params `{"game": "roulette", "stake": 75000, "budget_exempt": true}`. Not in
  `casino_promo_kinds()`, so the runner, the bandit and the canary never touch it; validate knows it.
  - Send another: `server/casino_underground.py send <team> [--dry] [--again]` (issue -> validate -> DM -> mark_sent;
    quiet hours and opt-out hold; `--again` if that player already had one). Test: `server/test_casino_underground.py`.
  - Any ONE bet the European table takes, a straight number included (35 to 1 = 2,625,000; Charlie said yes), the table's own draw, coverage and pay
    functions (`casino_rand_int`, `casino_roulette_cover`, `casino_roulette_pays`). A win credits the winnings only
    (75,000 x what the bet pays) in one `promo` ledger row; a loss moves nothing. The stake never enters the wallet, so no
    room limit, room odds, Diamond bonus or bonus clock touches it. No bet clock on the winnings.
  - `casino_offer_roulette_spin(id, bet)`: single use under the row locks; asked again it returns the same result and pays
    nothing. A bet to the door (human pass). This offer is outside the giveaway budget; the caps are unchanged.
  - Page: `js/casino/offerRoulette.js` in the offer card (`free-roulette`, `-red`..`-column3`, `-mode-*`, `-n-0`..`-n-36`, `-spin`, `-wheel`, `-result`).
  - Tests: `tools/casino/run.sh underground`, `node tools/casino/e2e/underground.mjs local`.
- **Switches**: `cfb-pickem-private/CASINO_PROMOS_PAUSE` (file), the Promo desk kill switch (`casino_promo_cfg`),
  per-kind pause (`casino_promo_paused`), `casino_promos.py dry|live`, `PICKY_GROUP_PAUSE` holds every DM too.
- **Page**: `js/casino/offers.js`, the Offers box under Playing now (`offers-box`, `offer-card`
  [data-offer-id], `offer-claim`, `offer-spin`, `offers-optout`). The commissioner also gets the Promo desk
  (`casino_promo_dash` / `casino_promo_admin`: sent, claimed, 72-hour return rate and paid by kind and segment,
  last canary, opt-outs, pause per kind, kill switch; testids `promo-dash`, `promo-kind-row`, `promo-pause`, `promo-kill`).
- **Tests**: `tools/casino/run.sh promos` (every kind through the real RPCs, stacked blackjack, reloads, slots;
  validator, preview, canary leaves nothing), `server/test_casino_promos.py`, `node tools/casino/e2e/promos.mjs local`
  (REST with real user sessions, the runner's dm-test, the page and the desk; local only).


## Real casino depth (migrations 20261212160000 to 160600)

Everything below is decided and settled in Postgres with `casino_rand_int` / `casino_shuffle` (pgcrypto
`gen_random_bytes`, rejection sampled, no modulo bias). The page only sends the bet and the player's choices.

- **Progressive jackpots** (`160000`): one casino-wide pool, `casino_jackpots`, four tiers.
  Mini seed 1,000, must hit by 2,500 (0.30% of every bet); Minor seed 10,000, must hit by 25,000 (0.25%): for bets
  up to 1,000, bigger bets have their own pair (next point);
  Major seed 100,000 (0.20%); Grand seed 500,000 (0.25%). 1.0% of every slot and video poker bet feeds them.
  Mini and Minor drop at a hidden, random `hit_at` drawn at each reset (seed + 1 to must-hit-by), so a must-hit
  meter can't be timed. Major: a line of 4 Picky Crowns on Tailgate Inferno / Prospector's Gold (3 on Neon 7s),
  Grand: 5 crowns (3 on Neon's middle line) or a royal flush on 5 coins of 1,000+; jackpot lines need a bet of
  `casino_jp_cfg().min_bet` (100). `casino_jp_pay` locks the tier row (`for update`), pays it, resets it to the
  seed and logs `casino_jackpot_wins` (Mini and Minor pay at most their cap: whatever the last bet pushed past
  it starts the next meter on top of the seed, `20261223163000`), so two simultaneous winners can never take the same pot (the second gets
  the reset meter). The lobby and machines show `casino_jackpots_view()` (polled every 12 s). Minor / Major / Grand
  hits become Picky group posts (`casino_jackpot_unposted`, key `casino-jackpot:<id>`), only with
  `PICKY_CASINO_GROUP_POSTS=1` (OFF).
- **Mini and Minor by size of bet** (`20261227020000`, `casino_jackpots_big`): one pair for everybody meant a 600,000
  bet put 1,800 in a Mini that must hit by 2,500, so it "hit" on every pull. Now a bet over 1,000 plays for a pair of
  its own size, picked by the bet and nothing else (`casino_jp_scale`), in every room:

  | Bet | Mini, from / must hit by | Minor, from / must hit by | Mini, about 1 pull in | Minor, about 1 pull in |
  |---|---|---|---|---|
  | up to 1,000 | 1,000 / 2,500 | 10,000 / 25,000 | 250 at 1,000; 2,500 at 100 | 3,000 at 1,000 |
  | up to 10,000 | 10,000 / 25,000 | 100,000 / 250,000 | 500 at 5,000 | 6,000 at 5,000 |
  | up to 100,000 | 100,000 / 250,000 | 1M / 2.5M | 1,000 at 25,000; 250 at 100,000 | 3,000 at 100,000 |
  | up to 1M | 1M / 2.5M | 10M / 25M | 417 at 600,000 | 5,000 at 600,000 |
  | up to 10M | 10M / 25M | 100M / 250M | 833 at 3M | 10,000 at 3M |
  | up to 100M | 100M / 250M | 1B / 2.5B | 500 at 50M | 6,000 at 50M |
  | up to 1B and over | 1B / 2.5B | 10B / 25B | 250 at 1B | 3,000 at 1B |

  - So a Mini always pays at least the bet, a Minor at least ten bets (up to a billion a bet), and never more often than
    about 1 pull in 250. The $100 Million Club needs nothing: its bets already have their sizes. One more size is one
    more pair of rows.
  - Return: a slice of 0.55% plus the seeds = 1.28% of the bet at every size (`rtp/jackpot-sizes.mjs`). Before, a small bet got the
    same 1.28%, but the seeds stopped counting on big ones: 1.21% at 100,000, 1.02% at 600,000, 0.81% at 3M.
  - One Major and one Grand for the whole house, as before.
  - Undo at once, on the casino's database: `update public.casino_jackpots_big set is_open = false where scale > 1;`. Every bet
    is back on the small pair, the page follows within a minute, and the big meters keep what's in them until it's `true` again.
  - A machine's strip shows the pair the bet in the box plays for (`metersFor`), the lobby the one the room's minimum plays for.
  - Tests: `run.sh jackpot_sizes`, `ui.test.mjs`, `e2e/jackpot-sizes.mjs local`.
- **History**: `casino_results` + `casino_history(game)` (the caller's last 20); the page adds a session tally
  (sessionStorage) under each game. Classic and Video Slots share one. A spin whose answer is lost is looked up there
  until it is found (`lost()` in history.js) and the player is told "That spin went through: bet X, paid Y".
  `payout` is what the ledger credited for the round (0 for a loss), never net of the bet: `casino_take_bet` returns the
  balance with the bet already out. Roulette had it one bet too high until 20261224180000. Test: `run.sh roulette_history`.
- **Slots** (`160100`): `casino_slot_spin(machine, bet)`. Picky's Classic (the old 3-reel strips) plus
  Tailgate Inferno (5x3, 20 lines, grill wild, cooler scatter: 10 free spins at 2x), Prospector's Gold (5x3,
  25 lines, dynamite wild that doubles, money bag scatter: 8 free spins at 3x) and Neon 7s (3x3, 5 lines, 2X / 3X
  multiplying wilds, any-bar, cherries). The server draws one stop per reel and the window is cut straight from
  the strip (no near-miss logic); the reels the page shows are those strips. Exact RTPs (every stop combination,
  `tools/casino/rtp/slots-exact.mjs`): Tailgate 94.34%, Prospector's 95.03%, Neon 94.24%, Classic 95.7%;
  at bets of 100 or more, where the crown lines pay the progressive instead, 94.32%, 95.01% and 93.86% plus the jackpots.
  Machine data lives in `js/casino/machines.js` and is generated into the SQL (`tools/casino/gen-machines.mjs`).
  In Evil Picky's room the WIN shown is what was paid (2% less). Screen checks: `tools/casino/e2e/slots-ui.mjs`.
- **Video poker** (`160200`): `casino_vpx_deal(game, coins, coin)` / `_draw(holds)` / `_collect` / `_double` /
  `_pick(idx)`. Jacks or Better 9/6 (99.54%), Deuces Wild (98.91%), Double Double Bonus (98.98%), exact with
  perfect play (`rtp/vp-exact.mjs`). Double up: the dealer shows a card, you pick one of four, higher wins
  double, a tie pushes, lower loses the win. Old `casino_vp_*` rounds still finish.
- **Roulette** (`160300`): `casino_roulette_spin(wheel, bets)`, European (97.30%) or American (94.74%; the 5-number
  top line is 92.11%), every inside and outside bet, validated server side (legal number sets only).
- **Craps** (`160400`): `casino_craps_state / _roll(bets) / _take_down(kind, num)`. Pass / don't pass, come /
  don't come, odds (3-4-5x, lay up to 6x), place 4-10, field (2 and 12 double), hardways, any seven, any craps,
  2 / 3 / 11 / 12. Contract bets can't be taken down once a point is on. `rolls` (last 20) and `hand` (this shooter's
  rolls, 0 after a seven-out) carry on from round to round. When an answer is lost, the page reads the state (craps) or
  the history (roulette) before the next bet, so a roll or spin that went in is shown, not bet again.
- **Blackjack rules** (`160500`): 6-deck shoe with a cut card at about 75% (reshuffle after the hand), dealer
  stands on soft 17 (configurable in `casino_bj_rules()`), double after split, re-split up to three times for 4 hands
  (same rank only), split aces get one card each and can't be split again, late surrender, insurance and even money, Perfect Pairs (6 / 12 / 25 to 1)
  and 21+3 (5 / 10 / 30 / 40 / 100 to 1) via `casino_bj_bet2(bet, pp, t3)`. The page shows the shoe and the
  discard tray.
- **Blackjack clocks** (`20261223161000`): the page deals one card at a time, up to 9 s at a full table with a
  fresh shoe, so the server's clocks wait for it: insurance (10 s) and the first turn (20 s) start once the
  deal has landed (`casino_bj_deal_secs`), and a settled shared hand stays up 4 s or longer when the dealer
  drew more cards or the hand ended on the deal (`casino_bj_done_secs`). These follow `PACE` in `pace.js` and
  `SCOOP_MS` / `SHUFFLE_MS` / `PEEK_MS` in `blackjack.js`: change them together. In Vegas, Evil Picky's and
  the $10 Million Club the minimum is for the bet that opens the hand; doubles, splits, insurance and side
  bets ride on it. Test: `tools/casino/run.sh bj_clock`.
- **Four hands on a phone** (2026-12-24): split hands share the felt side by side and their cards close up as they
  grow (`--g`, the gaps in a hand); three or four hands are two rows of two, with the result on the message's line, so
  the moves stay on screen from 320 px up. Another player's three or four hands show the one in play and every total.
  Tests: `tools/casino/run.sh bj_resplit` (every order of splitting, money, aces, clocks) and
  `tools/casino/e2e/split-hands.mjs local` (320 to 1280 px, `--engine webkit` too).
- Odds modifiers (Diamond, Black Diamond, Vegas, Evil) apply to every new game through `casino_diamond_bonus`
  (net win only, never jackpots). Bet caps and rooms are unchanged.

### Tests
- `tools/casino/test-all.sh` runs everything fast (node unit + fast-check property + SQL parity vectors, the SQL
  suite, Picky's casino tests); `tools/casino/test-all.sh --long` adds the Monte Carlo RTP run, which writes
  `tools/casino/rtp/REPORT.md` (every game x modifiers 0, +2, +3, +5, +7, +8, +10, +12, -2) and fails if a
  documented RTP is off tolerance.
- `node tools/casino/e2e/real-smoke.mjs prod` is the prod-safe check (one fixture user, one small round per new game,
  the page on a phone, removed afterwards).
- `node tools/casino/e2e/real.mjs` (LOCAL ONLY, it forces a Mini jackpot) plays every new game on iPhone and
  desktop viewports.
- Finding for Charlie (not changed): `casino_diamond_bonus` rounds a boosted win UP (`ceil`), so on 1-chip bets
  the boost is worth far more than its percent (roulette even money at bet 1 is about 146% RTP with +5%,
  blackjack about 131%). At normal bets (100) the highest combo is about 105-106% (video poker / blackjack at
  +12%). See REPORT.md, "Over 110%".

## Daily chest + the giveaway budget (migration 20261213071500)

Charlie, 2026-12-12: a daily login bonus with a streak, kept small ("Picky is already losing money, I don't want
it too juiced"), and ONE house-wide budget every free-money source draws from.

- `casino_giveaway_cfg` (key, value): `day_cap` 50,000 (whole house per Chicago day), `week_cap` 250,000 (last 7
  Chicago days), `player_day_cap` 25,000, `daily_1`..`daily_7` = 500 / 1,000 / 1,500 / 2,500 / 3,500 / 5,000 /
  7,500, `bowl_player_cap` 2,500. Change one with an UPDATE (with a WHERE).
- Budgeted = ledger games `daily`, `bowl`, `promo` (every promo payout: free chips, bounce-back, reload match, win
  boost, insurance, free spins). `casino_giveaway_left(uid)` takes the budget lock and returns what's left; a BEFORE
  INSERT trigger on casino_ledger (`casino_giveaway_guard`) refuses a bigger giveaway row: "Picky's tapped out on
  free chips today". A promo claim is refused and stays claimable, an armed promo just doesn't fire, the promo
  runner's validate fails so nothing is sent. Not budgeted: the welcome gift, broke / Players Club reloads (the
  floor), Charlie's apology top-ups (`kind = 'apology'`), the canary's `source = 'test'` offers.
- `casino_daily()` / `casino_daily_claim()` (authenticated): once per (user, America/Chicago day) by primary key
  on `casino_daily_claims`, so a double tap pays once and both taps get the same answer. Day n of an unbroken
  streak pays `daily_n` (7+ holds at `daily_7`); a missed day restarts at day 1. Budget out = the day still counts
  for the streak, pays 0 (`paused`).
- Page: `js/casino/daily.js` puts a flame (`casino-streak`) under the balance and shows the chest card
  (`casino-daily`, `-open`, `-amount`, `-ok`, `-later`) on the first visit of the day, only once no other notice
  (welcome, Vegas, coronation...) is up.
- Tests: `tools/casino/run.sh daily` (once a day, streak math, reset, caps, promo refusal, apology exempt, dblink
  double tap, two players racing for the last of the budget).

## Bowl Night: live bowl rooms (migration 20261213073000)

While a bowl game is live the casino dresses as that bowl, with a small bonus per bowl.

- Live = `bowlmania_games` (Bowl Mania's bowl list, `bowl` and `cfp`) joined to `all_games."Status" =
  'in_progress'` (the site's score feed, sync_espn_scores). `casino_bowls_live()` lists them, FEATURED first:
  closest score, ties to the later kickoff.
- MULTIPLE BOWLS: each live bowl is its own room. With two or more on, a score card (`casino-bowl-room`) is also the
  door: tapping it calls `casino_bowl_enter(game_id)`; "Closest game" (`casino-bowl-main`, null) is the main floor and
  follows the featured bowl. A picked room that goes final falls back to the main floor. Bonuses come only
  from the room you're in (`casino_bowl_room_of`).
- SCORES (2026-12-23, migration 20261224050000, `js/casino/scorebug.js`): the Bowl Night strip in the lobby has a card
  per live bowl (teams, score, quarter and clock, who has the ball, the down, the last play in plain words), then
  finals from the last three hours and the next kickoffs in Central time. A score that goes up flashes and shows "+7".
  While a game is open the room's score sits in the room bar where the casino's name was (`casino-bowl-mini`; tap: the
  lobby). `scoreRow(g)` is the one way the casino draws a football score: reuse it.
  - Feed: `live-scores` (edge function, every 10 s in game windows) applies the scores as before, then sends the
    situation to `casino_bowl_now_put` (service role only, own table `casino_bowl_now`, never `all_games`). If that part
    dies, scores carry on without the down and the play.
  - Layout (12-24): on a phone live games stack in full, with the down and the last play only for the room you're in.
    Finals and kickoffs are one short row each (`scoreSlim(g)`) under them, at every width. No sideways strip.
  - Freshness, measured on two bowls on 12-23: ESPN to our database 5 s in the middle, 35 s at worst. The page used to
    add up to 30 s; it now asks every 10 s while a bowl is on (and in the last 10 minutes before one), else each minute,
    never in a hidden tab. A live score nobody has looked at for 90 s says "Updated N min ago" and drops the ball, the
    down and the play.
  - Scores show at once, even mid-hand. The bonus total, the room and the pop-up still wait for the hand (`hold.js`).
- `casino_bowl_bonuses`: one row per bowl (regex on the ESPN name, `default` for the rest): Mayo Dunk, Toaster Pop,
  Hot Potato, Elvis Tip, Gator Chomp, Onion Tears, Peach Pit, Orange Squeeze, Rose Toss, Sugar Rush, Cotton Candy,
  Piñata Smash, Trophy Polish (title), Bowl Bonus. A winning payout of slots / video poker / blackjack / racing /
  roulette / craps (ledger trigger `casino_bowl_ledger`, secure RNG) fires the room's bonus with `chance_pct`% and
  pays `pct`% of the net win (min 1), capped by `cap` per win (400-750), `bowl_player_cap` per player per bowl and
  the giveaway budget. Logged as ledger game `bowl` (note: bowl_game, bonus, ledger, net).
- RTP: the boost is at most chance_pct x pct / 10000 of a game's return (E[net win] < 1 chip per chip bet for every
  game here); a CHECK (`chance_pct * pct <= 100`) keeps every row at +1.0% or less. Shipped rows: 0.75%-1.0% at the
  top, ~0.4% on even-money games, less with the caps. Hold'em (player vs player) is left out.
- Page: `js/casino/bowls.js` uses Bowl Mania's `js/bowlmania/themes.js` (colors, costume, gag item) and
  `art.js` (Picky in costume, items): hero + felt tint with the bowl's item on the felt, the header Picky and Picky
  on the classic reels in costume, a slow drift of the bowl's item, a bonus pop + gag (`casino-bowl-pop`; the Mayo
  room dunks). prefers-reduced-motion: no drift, no rain. Asks `casino_bowls` as above and 1.2 s after any
  balance change.
- Picky: `server/casino.py` lore (daily chest, budget, Bowl Night) and the live rooms from
  `casino_bowls_public()` (service role).
- Tests: `tools/casino/run.sh bowls` (0 / 1 / 2+ live bowls on a mocked feed, caps, trigger hit rate, the RTP
  CHECK, grants); `node tools/casino/e2e/bowls-daily.mjs` (iPhone, whole API mocked, no stack: chest, one notice at
  a time, 0 / 1 / 3 live bowls, room picking, reduced motion).

## New Year's: Midnight in Aruba (migration 20261213160000, js/newyear.js)

Charlie, 2026-12-13: Picky rings in 2027 on a beach in Aruba (UTC-4), where midnight is 10:00 PM Central.

- Site-wide strip (index, picks, Bowl Mania, casino; `js/newyear.js` + pure dates in `js/newyearLogic.js`, all
  America/Chicago): 12-31 00:00 a countdown to midnight in Aruba (22:00 CT), 22:00-05:00 "Happy New Year from
  Aruba!", 1-1 05:00 to 1-2 00:00 hungover Picky. Party hat + lei (hangover: crooked hat + shades) on every
  `[data-picky]` and the leaderboard launcher as CSS pseudo-elements; string lights on the casino hero. Inline,
  dismissible per phase for the session, pointer-events none, reduced motion = no confetti or fireworks motion.
  Nothing imports it; casino.html loads it as its own module script (in CASINO_MODULES).
- Previews: `?ny=nye | nye-midnight | hangover | off`, or `?ny_now=2026-12-31T21:59:50-06:00` (the clock ticks
  from there). Without a parameter the real clock decides. (Not `?holiday=`: the Christmas card forces itself on
  for any `?holiday`.)
- The bonus: `casino_nye()` (window + claimed) and `casino_nye_claim()` (authenticated, `casino_require_loser()`).
  Once per player per year (`casino_nye_claims`), only 22:00-22:30 CT on Dec 31 of cfg `nye_year` (2026), pays
  cfg `nye_bonus` (2,027) as ledger game `promo`, note `{kind: 'nye'}`: never exempt, so the giveaway budget
  (day / week / player caps and the ledger guard) covers it; over budget = "The bubbly is gone" and nothing is used
  up. `casino_feed()` rows carry `kind` ('nye' on these, null otherwise) for the floor line. The page tells the
  shell to re-read the balance with a `casino:resync` event.
- Tests: `node --test tools/newyear.test.mjs` (window edges, DST, preview clock), `tools/casino/run.sh nye`
  (window, once, members only, budget, double tap, feed, grants), `node tools/casino/e2e/newyear.mjs` (prod-safe:
  casino API mocked, other pages read public data as anon; screenshots to /tmp/ny-site-shots).

## Notices: one line in the room bar (`js/casino/notice.js`, 2026-12-13)

Charlie, 2026-12-13: the Players Club +1,000 and Diamond bonus pop-ups ate the
iPhone screen; then the thin bottom banner floated over the reels and the bet row
("the notification needs to be out of the way", "Diamond bonus shouldn't show every
spin"). Every casino message goes through ONE line that never covers the game.
**New bonus / promo / streak notices must use it** (`casino.notify({...})`, or
`import { notify } from './notice.js'`), not a new pop-up.

- Where: on the room bar, over Picky's quip row (~30 px), whenever the bar is on
  screen. On a phone the bar is sticky, so that's always: it covers nothing but
  Picky's line, which comes back when it goes. With no bar on screen (a wide screen
  scrolled down) it docks at the very bottom (Safari toolbar + home bar aware, the
  page padded to match), or the top if a control is right there. Under the open
  table chat (which covers the bar) it waits.
- Small routine rewards: `notify({ routine: true, key, icon, text, label, amount })`
  shows NO line. The balance pulses with a tiny "+$50" under it, at most once every
  2 minutes per `key`; the rest fold in silently and add up per tab session in
  `routineTotals()`, which the game's session stats line shows ("💎 Diamond +300").
  The Diamond bonus on a win is routine. Use it for any per-spin / per-hand bonus.
- `casino.toast(text)` is `notify(text)`: plain messages show at once (2.6-5 s).
- Rewards: `notify({ icon: '♠', text: 'Players Club', amount: 1000, detail: '...' })`
  shows "♠ Players Club +$1,000" for ~2.6 s; tap for `detail` (the timer waits), x or
  swipe to dismiss.
- Needs an answer: `action: { label: 'Accept', testid, run: async handle => ... }`
  (stays up 10 s+). `run` can `handle.update({...})` to turn the line into its result;
  return `false` to keep it up. Used by the phone versions of the offer pop
  (`pop: true` offers) and the daily chest.
- Several at once queue as "+N more" (never a stack); `key` replaces an older one.
- The bounce-back wagering clock docks on the same row (`dockInHead`), one line with a
  2 px progress bar, and folds into the notice as a chip while one is up.
- Phones (<= 600 px) get the line instead of the daily-chest card, the offer pop
  and the Bowl Night bonus pop/rain; desktop keeps those. Celebration = the icon pop
  and one shine across the line, both off under prefers-reduced-motion.
- Test: `node tools/casino/e2e/notice.mjs --base <local site> --shots DIR` (LOCAL
  ONLY; every game at 390x844, 430x932 and 375x667, shared tables with chat, Vegas,
  Evil, the real chest + Players Club reload, Diamond x6 = one tick + session total,
  reduced motion, desktop at the top and scrolled).

## The page around the games, on a phone (2026-12-23, `casino.html`, `shell.js`)

- Deal / Spin / Bet is on screen at 375x629 (iPhone X, 11 Pro, mini with Safari's bars) and 390x664 after a tab tap.
  Short phones (max-height 659 px) get one line from Picky, tighter tabs and margins. New rows above a game cost that room.
- The room bar on a phone (12-24): two rows inside 66 px. The room's name takes two lines, or the short part of it (the
  `<i>` in `ROOM_TITLES` goes) when "1 here" needs the second one; what's riding stacks in two short lines. Never set
  `position` on it from JS: an inline style beats `sticky` and the bar scrolls away.
- Nothing in the bar overlaps with a 5 to 10 digit balance, chips riding or a notice up, 320 to 430 px: `header.mjs`
  (12-26). On a short phone a notice is only as tall as Picky's row.
- The chest tag is one word in the room bar's own row; while chips ride at another game, that shows instead.
- Pop-ups cover the site bar and hold the page behind still. That lock has to be on `html` as well as `body`: `html` has
  an overflow of its own, so Chrome ignores the one on `body`.
- Test: `phone.mjs` (`--engine webkit` for iPhone, `--part head,fold,cards,santa,load,polls`).

### The lobby, the rooms and the game tabs, at every width (2026-12-23, `casino.html`)

- One order on phone and desktop, set with flex `order` in `casino.html`: room bar, tabs, the room I'm in, offers, Bowl
  Night, the holiday card, "Other rooms" with one row per door, then the Diamond banner, the Lord, jackpots, the House
  Records, who's here, the floor feed and the board (Picky's Ten sits with the offers). Before this the doors sat in three places and looked like three different things.
- A game tab shows only the room bar, the tabs and the game. On a wide screen every tab used to open on the same lobby,
  with its game below the fold.
- A room door is a compact row (`.is-door`): its painted plate, its name, one line, "Go in". The room I'm in is a painted
  bar (`.is-inside`) with "Main floor". A new room gets a `.cz-plate` and one of these two, not a card of its own.
- Small phone controls (Hold, coins, bet chips, European / American) keep their size and get a bigger tap area from an
  `::after`. Making them taller would push Deal and Spin off short phones.
- Hold'em: "All in" fills in the amount like Pot does and the brass button plays it, so a slip next to Pot isn't a whole
  stack. The slider moves by 20, the big blind.
- Test: `layout.mjs` (its `[desktop]` lines check a tab opens on its game).

## Poker fixes (2026-12-23, migration 20261224020000, `holdem.js`, `poker.js`)

- All in: the label under my cards, the bar and Stand up wait for the board on screen (`settling`, `boardUp`). Video poker
  names, lights and offers a hand only once its cards have turned over (`landing` in `show()`).
- All in and Stand up: the seat stays until the showdown is over; `casino_holdem_stand_idle` cashes it out on the next tick.
- Top up can be tapped any time. During a hand it waits for the end; a bot table then holds the next deal for up to a
  minute while the form is open (the page just doesn't ask). The server takes a top up whenever no hand is being played.
- No bet or raise when everybody else is all in (`can` in the view, and the bots). Three players down to two: the last big
  blind gets the button. Chips left behind by someone who stood up are shared by the last pot's winners.
- Phones: `casino.intoView(root)` puts the felt right under the tabs when a table opens, so my cards and Fold / Call /
  Raise are on screen with it; short phones (720 px or less) get a flatter felt and one row for the amounts. Programmatic
  scrolls use `behavior: 'instant'`: Safari drops the site's smooth scroll while a table draws.
- Video poker: the bet follows the coins (100 on 3 coins is 99), `refit()` in ui.js.
- Tests: `sql/poker_fixes.test.sql`, `poker-fixes.mjs local` (it feeds the deck; `--part lay,runout,leave,topup,vp`).

## Table chat (`js/casino/chat.js`, migration 20261213070000; phone rework 2026-12-23)

Charlie: "formatting on mobile of the chat really sucks, kind of hard to use". Display only: same two RPCs
(`casino_chat`, `casino_chat_send`), so old and new tabs mix at one table.

- Phone: a sheet over the bottom 70%. `layout()` follows visualViewport, so with the keyboard up the box sits on its
  edge (quick lines step aside). The page behind is held still. Close: X, a tap above, swipe the header down, Esc.
- Your turn while it's open (blackjack, insurance, hold'em): a brass bar over the box with the table's clock. One tap
  closes the chat and shows the buttons; a half-typed line is kept.
- A line shows the moment you send it. Sends go out one at a time, 2.1 s apart (the server's limit is 2 s); a failed one
  stays in the list with its reason and "Tap to retry".
- Rows are kept, not rebuilt: new lines never move you when you've scrolled back ("N new messages" jumps down).
- Table scrolled so its top bar is under the tabs: a copy of the button (with the unread count) takes the place of
  Picky on the room bar (he moves over for it). A line from Picky, or from a seat out of sight, pops beside it with the name.
- Desktop: the same list in a small drawer at the top right, no backdrop.
- Lock order (20261224010000): the send locks the table and then the seat, like every other table call. The other way
  round it deadlocked with the sender's own refresh (a second's stall, now and then a lost line). `sql/chat_lock.test.sql`.
- Tests: `chat.mjs local` (two phones, real server), `chat-phone.mjs` (LOCAL ONLY: made-up members, stand-in keyboard,
  390x844, 390x664 = Safari's bars showing, 375x667; `--engine chromium` for Android, `--part phone|safari|small|turns`).

## Slot cabinets: Picky's slot + the video machines feel like a real floor machine (`js/casino/reelfx.js`, 2026-12-13)

Display only. `casino_slot_spin` still draws the stops and settles the money first; `slotsLogic.js` and
`machines.js` are unchanged. `reelfx.js` is the shared cabinet kit; `slots.js` and `videoslots.js` use it;
`reelart.js` draws the video machines' symbols (flat drawings with an outline, no emoji).

- Cabinet: brass (classic) or chrome (video) rim, glass reflections over the reels, drum shading, a lit
  topper with chasing bulbs, LED CREDIT / BET / PAID (WIN when ahead) meters (the video BET label carries the per-line
  split on phones). Kept plain on purpose (Charlie 2026-12-13): no neon purple, no glow halos, no
  sparkles, rays or confetti, no hype words.
- Reels: kick back, run blurred at speed (the fast rows are drawn blurred once, never a per-frame filter),
  stop left to right with a detent bounce and a thunk; a video reel starts from what it showed.
- Anticipation: when the reels that have ALREADY landed show a bonus is one away (classic: two Pickys or
  two Trophies on the line; video: two scatters, or crowns on every landed reel one short of the Major),
  the next reel gets a blinking gold frame and crawls in late under a rising drone. `closeAt()` reads only
  landed reels (`tools/casino/reelfx.test.mjs` proves it), so it plays the same whether the bonus hits.
- **A result plays exactly as big as it is** (2026-12-26): `ladder(paid, bet)` in `reelfx.js`, one ladder for both slots, a feature's total and roulette, by what came back against
  the TOTAL bet. Under the bet: "Paid 40 of 100", no coins, no rising ticks, no notes. The bet itself: "Bet back". Over it the last meter turns from Paid to a gold Win: a few coins and
  two notes, a phrase from 3x, and from 10x, 25x and 75x a BIG WIN card over the cabinet, each longer, with more coins and a longer phrase. Tap to collect. Don't add a party to anything
  at or under the bet. A progressive jackpot keeps its own full-screen party and the only full fanfare. Win sounds fade on collect or the next spin.
- Picky's line after a miss comes up as often on the tenth miss as on the first: never more on a losing run.
- Mini and Minor say what they must hit by next to the reels too.
- Free spins: a FREE SPINS card, the spins played brisker with a running total, a retrigger card, a
  FEATURE WIN total, then the win card. A tap on the reels during the feature hurries the rest.
- Tests: `node tools/casino/e2e/slots-ui.mjs local` (its `size` part checks the ladder on the page), `tools/casino/reelfx.test.mjs`, `node tools/casino/cine/slotshots.mjs DIR` (real rounds, every machine) and
  `node tools/casino/cine/slotfeatures.mjs DIR [--throttle 4] [--noshots]` (scripted jackpot, anticipation,
  25x, free spins, Neon big win; frame timing split reels vs takeover). LOCAL ONLY, run the browser on the
  PC (`PW_WS`). `layout.mjs` keeps both machines on one 375x667 screen (short phones get shorter rows).
## Look: one visual system (2026-12-13)

Charlie: "Casino looks like an AI slop mess." Every casino screen now draws from one set of tokens, defined once in `casino.html` on `body[data-page="casino"]` and read by every module's injected CSS as `var(--cz-*, fallback)`.

- Colors: page `--cz-bg`, panels `--cz-panel` / `--cz-panel-2`, inputs `--cz-input`, felt `--cz-felt`, hairlines `--cz-line`, brass `--cz-brass` (the only accent; `--cz-brass-hi` for brass text, `--cz-line-strong` for brass borders), text `--cz-ivory` / `--cz-muted`, money `--cz-win` / `--cz-loss`.
- Two fonts: Oswald for labels, buttons and numbers (tabular), Roboto for sentences. No Teko, Georgia or system fonts in the UI.
- Radius `--cz-r` (10px panels) and `--cz-r-sm` (6px buttons, inputs); 999px only for round chips and avatars. One shadow, `--cz-shadow`, only on things that float.
- Buttons: primary (flat brass, dark type) for the one go button of a screen (Deal, Spin, Roll, Post time, Claim); secondary (brass hairline) and quiet (grey hairline) for everything else. Game moves are one style, not a color per move.
- At most one tag per row. No emoji as icons (card suits and chat quick replies are content). `notify({ icon })` is ignored.
- No glows, text-shadows, backdrop blur, shine sweeps or looping UI animations. Play motion (cards, chips, wheel, dice, horses, reels) and the painted room art stay.
- Chips are one house set: the bet chips (`ui.js`) and the table stacks (`live.js` DENOMS) use the same colors.
- The casino page has its own dark background instead of the site's stadium photo; the rooms (Vegas, Evil, High Roller, $10M) tint it.

## The Lord gets the king treatment (2026-12-22, Charlie)

- While a Lord is crowned he gets what Chuck P gets otherwise: always-warm when he texts, state-media reverence when
  others bring him up, no roasts. Chuck P is roasted like any other member meanwhile, unless he's the Lord himself. No Lord (a reset, a failed
  lookup, `PICKY_CROWN=0`) = Chuck P's treatment, as before.
- `casino.load_crown()` / `pin_crown()` read `casino_lord` (15 s cache) once per reply or tick; `casino.crown()` is the
  pinned row, `casino.crown_rule()` the prompt text (tool path, fact pack, classic path, banter, the coach).
- Tone only: `ctx["leader"]` stays Chuck P for aliases, commissioner powers and privacy; `chat.adored()` is who gets
  the reverence. Chuck's texts still never reach member memory. Extra groups (Pond Poll) keep the old treatment.
- Exams and side sidecars default to off (`PICKY_CROWN=1` turns it on). Tests: `server/test_crown.py`.

## Evil Picky for a member caught cheating (2026-12-22, Charlie)

- A member on the private list (`cfb-pickem-private/picky_evil.json`) only ever gets Evil Picky: `casino.evil(team)` is
  read on every reply, so `tools/picky_evil.py on|off "<team>"` works on the next text. No end date.
- It wins over the crown: while he's the Lord nobody is worshiped (`read_crown` returns None, Chuck P's treatment is
  back), and `crown_rule()` gives his texts the villain rule. Also: member memory reads "cold" whatever he says, the fact
  lines gloat, the coach keeps the villain voice, and his promo DMs come from Evil Picky.
- Tone only: facts, the reveal rules and Picky's content limits don't change. Exams default to off. `PICKY_EVIL=0` turns
  it off for a process. Tests: `server/test_evil.py`.

## The door: showing Picky you're a person (2026-12-23, migration 20261223040000, `js/casino/human.js`)

- Every bet, spin, card and roll needs a fresh human pass. The gate is in `casino_require_loser()` -> `casino_door(uid)`,
  so it covers every game RPC, old and new; an allow list names the few calls that are NOT checked (looking, seats,
  chat, claims). A call with no `request.path` (cron, psql, Picky's jobs) is never checked.
- A pass = Cloudflare Turnstile (free), checked by Postgres with Cloudflare (`casino_human_verify`, extension `http`,
  Vault secret `casino_turnstile_secret`, keychain `CFB_PICKEM__TURNSTILE_CASINO_SECRET`). It belongs to one login on one
  browser, not to the account: a person's pass never covers a bot signed in as them.
- It runs out after 120 minutes, 500 bets, or when another login of the same player bets inside 3 minutes. A hand already
  dealt can be finished. Named bots (AI agent browsers, headless Chrome, scripts) are refused outright; bets closer than 450 ms
  are refused ("One bet at a time"). All knobs: `casino_door_cfg`.
- The page: an RPC refused with the hint `human_check` opens a small card, and the same move goes in when it passes.
- Switch: `tools/casino/door.sh on | off | status`. Takes effect on the next bet.
- Tests: `tools/casino/run.sh door`, `node tools/casino/e2e/door.mjs local --part guard|scene|own` (local stack with
  `create extension http schema extensions`, Vault secret `1x0000000000000000000000000000000AA`, door on, and sitekey
  `1x00000000000000000000AA`: Turnstile's public test keys). Production smoke tests mark their throwaway user in
  `casino_human` with session `*` (`lib.mjs` does it).

## The back room: caught with a bot (2026-12-23, migration 20261223040100, `js/casino/arrest.js`)

- `casino_arrest_seize(key, uid, charges)` (service only): once per key, the whole wallet in ONE ledger row (game
  `seizure`), a row in `casino_arrests` with the exact amount. Chips on the felt finish by the normal rules. Undo:
  `tools/casino/door.sh undo <key>` gives back exactly that and takes the scene down.
- No Players Club bail for a seizure, no promo DMs for 7 days; the player types the statement and gets 1,000 like anybody.
  Picks, standings, entry and login are never touched. The crown moves by its own rule.
- `evil_only` (on the arrest row, default true, no end date): over 100,000 the only room is Evil Picky's, no gift. Off:
  `update casino_arrests set evil_only = false where key = '<key>'`.
- **The escape spin** (12-23, Charlie: "give him 1 spin a day that if he hits he gets out of Picky's casino", "he can put it on
  red or black"; migration 20261223193000, `js/casino/escape.js`). For an arrested player on `evil_only` with `escape_on`:
  - Once per Chicago calendar day (unique `user_id, day` in `casino_escape_spins`) he calls red or black on the single-zero
    wheel: 18 in 37 (48.6%), green loses, the table's own draw. No stake, no payout, no ledger row. A second tap, tab or
    refresh gets the same answer. The door treats it as a bet. Not the free 75,000 offer spin; neither uses up the other.
  - A hit, in the same transaction: `evil_only` false, `freed_at` set, out of the evil room, and his invitation is the gold
    one again (with the usual gift if that invitation wasn't used). The arrest, the seizure and his balance stay. No more spins.
  - Evil Picky's texts: `casino_arrest.py escaped()` in the 5-minute `com.pickem.casino-bigloss` job takes his team off
    `picky_evil.json` once per escape (`casino_escape_done.json`) and texts Charlie one line. Nothing to the group.
  - Off: `tools/casino/door.sh escape-off <key>` (`escape-on` to restore). Undo a hit: `door.sh back <key>`, then
    `tools/picky_evil.py on "<team>"`. `door.sh status` shows where he stands.
  - Picky's one DM: `server/casino_arrest.py offer "<team>" [--dry]`, once ever, after the 75,000 spin's DM is delivered.
  - Tests: `tools/casino/run.sh escape`, `server/test_casino_arrest.py`, `node tools/casino/e2e/escape.mjs local`.
- The scene: a mob-movie cartoon on the cinematic player, once per person (`casino_arrest_views`), for two weeks,
  skippable, numbers from the play log. The stock guest, never a likeness.
- The player in it (12-23, migration 20261223140000: "block his bot first"): `casino_arrest()` answers `human_check` until
  this login and browser has a pass from the last 120 minutes, so the page shows the check at the door, then the scene.
  `casino_arrest_seen` refuses his own view without that pass, and until it's recorded every bet is refused (hint `arrest`;
  the page plays the scene, then the same bet goes in). "Not now" = he can look around, no scene, no bets, still waiting,
  with no end date. Door off = no check, no scene, he plays, and it keeps waiting. Everybody else: as before.
- Picky's line to the group (`server/casino_arrest.py`, fixed text, no model): once his own view is recorded, ONE post,
  once ever (outbox key + `cfb-pickem-private/casino_arrest_post.json`), from the 5-minute `com.pickem.casino-bigloss` job.
  Never after an undo. See it: `casino_arrest.py status`. Off: `touch cfb-pickem-private/CASINO_ARREST_PAUSE`.
- Off switches for the rest: `tools/casino/door.sh off` (nobody is checked), `door.sh undo <key>` (no scene, no post).

## The Sportsbook (2026-12-23, migration 20261224000000, `js/casino/sportsbook.js` + `sportsLogic.js`)

Charlie: "Add sports betting to Picky's casino." Play money, no real books, no branding. The Sports tab.

- **What**: college football (every remaining bowl and the playoff), NFL, NBA, college basketball. All four are the same
  ESPN scoreboard shape, read and settled by the same code; a league is a row in `casino_sports_leagues` (`active`).
  Spread, moneyline ("To win"), total. One pick is a single, 2 to 6 picks from different games one parlay. Parlays are pregame only.
- **Off switch**: `tools/casino/sportsbook.sh off` (`on`, `status`). No board, no bets; open tickets still settle.
- **Lines** (faster since 20261224100000): `casino_sports_feed_tick()` in the minute tick reads up to 8 scoreboard days a
  minute from ESPN (`casino_sports_due()`): every minute while a game is on, about to start (15 min) or waiting for its
  second final read; every 2 within 3 hours of a start; 5 for today and tomorrow; 15 further out; 30 to 60 for days with
  no games. CFB looks 14 days ahead, NFL 8, NBA and college basketball 5. Both sides of a market must agree or it isn't
  offered; a missing spread or total price is -110; a missing moneyline isn't offered. `lines_at` is when a line was last
  read: 45 minutes old (15 within 3 hours of the start) and it's hidden and can't be bet. Our first read decides who is
  "home", so a neutral-site swap can't flip a bet. How ESPN behaves (measured 12-23): its page cache is 1 to 90 seconds,
  its own pregame lines move a few times an hour per game at most, and it drops a game's odds from the scoreboard at kickoff.
- **The page** refreshes itself every 30 seconds, 15 while a game is on, shows "Lines updated ... ago" per day, marks a
  price that just moved, lists live and just-finished scores per league, and shows each open leg as winning, losing,
  "Needs 12 more" and so on (`standing()`; the server still decides). An empty league says when its next game is.
- **It mends itself, in SQL, no model anywhere**: a failed read is retried after 1, 2, 4, 8, 15 minutes, every other time
  on ESPN's second host (`site.web.api.espn.com`, same JSON). A board whose games or lines all vanish at once is treated
  as a changed page: last good lines stay with their own age and run out; one pulled line is hidden at once. A price that says OFF
  was taken down by the book: hidden at once and never put back, a whole day of them too, and the read counts as good (20261231080000;
  12-27 at noon the book took down every NFL game of the next week, and the guard called it a changed page). They return by
  themselves; with none 4 hours before the games, that's a problem as always. **Games against small schools** (20261231170000, 12-28:
  ten in one morning set off the alarm) never get a line anywhere: `small` = ESPN sends no odds and exactly one team has no conference
  there. They aren't on the board and don't count for the alarm, which for college basketball is five other games and not one line. One bad game,
  board or ticket never stops the others. A game with money on it that left its day is asked for by id (`/scoreboard/<id>`).
  `casino_sports_heal()` (service role, idempotent) ends a read hung on its lock for 5+ minutes, puts back missing job
  rows, re-reads days with overdue bets, and does the minute tick's work when that has stopped. The Mac's uptime watchdog
  calls it whenever `casino_sports_health()` isn't clean. Still not clean 20 minutes later, the watchdog starts a repair job by itself
  (Charlie, 12-28: "don't bring me these things just fix them yourself"); he hears only if that job tried and failed. New days, seasons, bowls and moved games come from the calendar and ESPN; nothing to maintain.
- **Betting** (`casino_sports_bet` -> `casino_sports_place`): the page sends the line and price the player saw; if either
  moved, or a game closed, nothing is taken and the current quotes come back. Closes at the scheduled kickoff by server
  time, or at once when ESPN or the pool's own `all_games` says the game started. `key` makes a double tap one ticket. The
  normal bet rules (`casino_take_bet`), the door, one ticket returns 1,000,000 at most, 20 open tickets per player.
- **The slip on the page** (`js/casino/slip.js`, 2026-12-23). First fixed after Charlie couldn't bet from his iPhone (the logs
  showed no bet call ever left it), then rebuilt the same night to work like the big apps ("Ours is super clunky").
  - *One slip for everything*: games, live prices, our playoffs, whatever comes next. Tap a price: it lights up and is on the
    slip with a stake and one button (a single is two taps, a 3-pick parlay four). Up to six picks. Parlay (with the combined
    price) and Singles (own stakes, one button) sit side by side. The receipt offers Done, the same picks again, My bets.
  - *Never a parlay*: a live bet, a playoff bet, or two picks from the same game (they rise and fall together and we have no
    fair price for that). The slip says which, and they go in as singles.
  - *Money*: singles go to the server one at a time, each with its own key, so one that fails neither undoes nor repeats
    another. The key stays when no answer came back: trying again finds the bet. No SQL of its own.
  - *Prices*: a better one is taken as it comes, a worse one has to be accepted on the button ("Take the new price").
    The button only ever bets what was drawn on it.
  - *Fingers*: nothing under a finger is redrawn until it lifts (Safari drops the click when it is): draw through
    `steady.held(draw)`. The button stays above the keyboard (`visualViewport`) and 44 px clear of the bottom, where Safari's
    tucked-away toolbar takes the tap. It always says what it does or why it can't; Max stops at the 1,000,000 payout.
    A price that's off answers a tap. The daily chest waits while there are picks on the slip.
  - *Adding a kind of bet*: `slip.toggle(pick)`, the shape is at the top of `slip.js`; `title.js` and `markets.js` are the examples. The big board shows its rule under the answer they tap.
  - *My bets*: Open, Live now, Settled, a dot per leg. `<div data-cash="<ticket id>">` in every open ticket is the cash out's,
    and survives a redraw.
  - *Tests*: `betflow.mjs` bets with real taps while prices move (plain `click()` hid all of this), `slip.mjs` is the money,
    `sports-smoke.mjs prod` looks at the live page and never bets.
- **Rounding, once**: `casino_sports_payout()`, stake x exact odds of the winning legs, rounded down.
- **Money**: ledger game `sportsbook`, one debit and at most one credit per ticket (unique index). Room, Diamond and bowl
  bonuses and win boosts do NOT apply. While an offer's betting clock runs, sports bets are refused ("play your bonus at
  the tables first"): a ticket can come back as a push days later.
- **Riding**: `casino_riding()` includes open stakes, so at 0 with a live ticket a player isn't broke (no reload), and VIP,
  the throw-out, the Lord, the heist ("finish first") and the house card behave; the leaderboard ranks by wallet + riding.
  Bowl Mania's tiebreak still reads the wallet alone (Charlie's call). A seizure takes the wallet; open tickets finish. A lost ticket moves no
  money, so a trigger on the ticket runs the VIP and Lord checks.
- **Settling** (`casino_sports_settle`, every minute and right after each read): only a final read twice, 3+ minutes apart (paid about 4 minutes after ESPN says final). Push or called-off legs drop out of a
  parlay; nothing left = the stake back. Overtime counts. No result 48 hours after kickoff = refund, but not while our own
  reads are failing. All web reads come before any write in the feed job, so a known start is committed at once. A final that changes after payout is flagged (`casino_sports_health()`), never clawed back.
- **Watchdog**: uptime services `sportsbook` (`casino_sports_health()->'problems'`: ticket overdue 8+ hours, no good read in an hour,
  the minute tick dead 30+ minutes, a day unreadable for over an hour, games that should have lines in 4 hours and not one) and `sportsbook-scores`
  (a corrected final that would have graded a bet differently).
- **In-game betting** (20261224120000, Charlie: "pull in a poly market api or something ... live sports odds for free").
  Spread, to win and total while a game is played, singles only, NFL, CFB, NBA and college basketball: whatever the market lists.
  - *Source*: Polymarket's public order books (reads only: no account, key, wallet or trade; its name isn't shown on the
    page). Checked 12-23: every NBA and NFL game, 26 of 28 bowls, 310 of 399 college basketball games in the next 12 days.
    Half-point lines only, overtime counts, so it means the same bet as ours. Its terms allow reading data by API and bar
    professional data users; there is also a general anti-scraping line, so it's a judgment call Charlie made by asking for
    it. Kalshi's developer terms limit its API to its own members' trading: don't use it. ESPN's scoreboard drops odds at
    kickoff; ESPN's DraftKings live moneyline (core API, provider 200) is only the cross-check.
  - *The program*: `tools/casino/sportslive/run.mjs`, LaunchAgent `com.pickem.sports-live`, copy in `~/sportslive`
    (`install.sh` after any change, log `~/sportslive/run.log`). No model. Every 3 seconds while a game is on: ESPN's
    scores, the books, then `casino_sports_live_push()`. Fast scores land on the board and on tickets too. It never sends a
    final. `run.mjs --dry 5` prints what it sees and touches nothing. `logic.mjs` is the pure part.
  - *Scores and lines keep up* (2026-12-24, 20261225110000; Charlie: live scoring "is either delayed or buggy", "the odds and lines are
    what feel stale"). Football and NBA scores come from ESPN's game feed (core API: status and both scores, 10 games at most), 4 to 15
    seconds before its scoreboard, which is the fallback; betting stays paused until the two agree. `take()` in `logic.mjs`: a score goes
    up at once and down only if it stays down 8 seconds (paused meanwhile), and the clock shown never runs backwards or faster than time
    (ESPN sent 6:41, 2:40, 6:39, 6:41 that day). The raw clock still decides when betting closes. The main line moves as soon as another
    is 4 cents nearer to even; before, a total could sit 4 points off the market. The minute tick leaves a live score alone while the
    program is alive (35 seconds). The page gives an answer 6 seconds, then asks again (one lost answer used to stop the prices until a
    reload), a finger counts for 10 seconds at most, prices nobody confirmed for 20 seconds go off with "no connection", and My bets
    follows the board every 5 seconds while a bet of yours is being played. Test: `tools/casino/e2e/sportsfresh.mjs`.
  - *Matching* (`homeOf()` in `sportslive/logic.mjs`, before games too): both teams (nickname and, in college, school) and the start time, exactly one
    candidate. The two pages spell a sixth of the college teams differently ("NC State", "North Carolina State"), and until 12-28 those games
    quietly had no prices (51 of the next 287); now one school matching in full, the other's nickname and the start time are enough. Then the
    market's own score has to agree with ESPN's (football: the same; basketball: within 4).
  - *Price*: what that side costs on the market + 2 cents (`live_margin`), rounded against the player. Not offered: a gap over
    4 cents, no quote in 90 seconds or since the last score, a side under 4% or over 95%.
  - *Pauses*: after a football score (20 s, and until both feeds agree), feeds that disagree, play stopped, last two
    minutes of football, last minute of basketball, overtime. A quote older than 15 seconds doesn't exist, so when the
    program, the Mac or the market stops, in-game betting is off by itself and everything else goes on.
  - *A bet* (`casino_sports_live_bet`) only asks. It takes the stake, waits 8 seconds (`live_delay`); `casino_sports_live_decide()`, run by the
    next push, places it only on a read made after the wait with the same score, the same line, no pause and a price within
    1.5 cents (`live_slack`, always smaller than the margin). Otherwise the stake goes back. The player can't pick the
    moment, so knowing about a touchdown first is worth nothing. Undecided after 45 seconds: dead. Measured 12-23: the market
    moved 10 to 66 seconds before ESPN's scoreboard showed a score.
  - *Switches*: `tools/casino/sportsbook.sh live-off | live-on [league]`; one game: `casino_sports_games.live_off`.
    Watchdog: uptime service `sportsbook-live` restarts the program; if that doesn't help, a repair job starts.
- **Fair prices** (20261224160000, Charlie: "make sure all the odds are working perfectly so that no one arbitrages it").
  - *Before a game* every price is checked against the betting market (`casino_sports_refs`, read by `sportslive/pregame.mjs`
    every 20 seconds within 6 hours of a start, every minute further out or with nobody in the casino). A price more than half a cent better for the player
    than the market's middle, a line the market isn't quoting, or a check older than 3 minutes (75 seconds within 3 hours of
    the start): that market is off the board and the server refuses it (`casino_sports_priced()`, inside every quote), ESPN is
    asked again at once, and it comes back by itself. No check, no bet, so a game the market doesn't list isn't offered.
    Measured 12-23: ESPN's lines cost 1 to 3 cents more than the market's middle, none could be sold back at a profit.
  - *During a game* the stake is taken when the bet is asked and given back if it isn't placed (`casino_sports_asks.hold`, counted
    as riding, expired by the minute tick when the program dies). Before that a player could spend the wallet during the wait
    and the bet fell through: a free look. Nothing a player does during the wait may change whether a bet goes in.
  - *No sure wins*: a bet that with the player's other open bets on that game pays back everything staked whatever the score is
    refused (`casino_sports_sure_win()`: all markets, parlays, pregame and in-game; a trigger on `casino_sports_legs`, so a new way to bet
    can't skip it). A smaller hedge is fine. A line moving after a bet is luck, and honest tickets are never touched.
  - *Not covered on purpose*: two friends taking opposite sides at different times (each pays the margin), and hedging a parlay
    across several games.
  - Switch: `tools/casino/sportsbook.sh check-off | check-on`. Watchdog: uptime service `sportsbook-prices` (`casino_sports_price_health()`)
    restarts the program; if that doesn't help, a repair job starts. Test: `tools/casino/run.sh sportsbook_fair`.
- **Never reads picks**: of the pool's tables only `all_games."Status"`.
- Tests: `tools/casino/sportslive.test.mjs`, `tools/casino/sql/sportsbook_live.test.sql` (the touchdown attack, seven ways),
  `tools/casino/e2e/sportslive.mjs`, and `tools/casino/run.sh 'sportsbook*'` (`sportsbook_heal` breaks the feed, the lock, the tick, the job rows and a payout, and checks the money), `tools/casino/sports.test.mjs`, `tools/casino/e2e/sportsbook.mjs` (lite stack).

## Cash out (2026-12-23, migration 20261225000000, `js/casino/cashout.js`)

Charlie: "Make sure that there are always live cash out options". Every open ticket in My bets has a row that says what it
pays right now: singles before and during a game, parlays with some legs decided, playoff bets. Polymarket questions have
their own (`casino_mkt_sell`).

- **What a ticket is worth**: stake x the odds of each leg x the chance the market would PAY for it now (what buyers bid, not
  the middle). A won leg counts its exact odds, a push or a called-off game counts 1. `casino_cash_value()`.
- **The house's part**: 4% x sqrt((1-p)/p) of it, legs added in squares, never over half: 2 cents on the dollar at even
  chances, 5% of the value at 50%, 1.5% at 95%, 27% at 5%. Rounded down. `casino_cash_cfg.cut`.
- **The prices** come from the Mac (`tools/casino/sportslive/cash.mjs`, inside `com.pickem.sports-live`), for exactly the lines
  on open tickets: every 3 s while one is being played, 10 s before (10 and 30 with nobody in the casino). A buyer of a harder line counts for an easier one. If a
  line's own book is thin (over 5 cents apart in play, 8 before), basketball is read between the two nearest good lines at most
  5 points apart, less 2 cents; football in play never is (hidden-book replay: too high 2 to 7% of the time there, 0.3% in
  basketball). ESPN's own live odds aren't used: 4 cents or more off the market a quarter of the time.
- **It works like a live bet**: ask, wait `live_delay` (8 s), decided by the next push on prices read AFTER the wait. Paid as
  asked if the offer hasn't dropped by more than `slack` (75%) of the house's part, so what is paid is always under what the
  market itself pays at that moment. Otherwise nothing happens and the bet stays on. No cancelling; dead after 45 s. A playoff
  bet is worked out and paid on the spot, like the bet itself.
- **Several at once** (2026-12-24, migration 20261225040000, `js/casino/cashmany.js`; Charlie: "let people cash out multiple bets at
  once"). "Cash out several at once" in My bets puts a tick box on every open ticket (games, parlays, playoffs, the big board), with
  All, a running total and one button. `casino_cash_many()` gets the list in one call, each ticket with the amount on the screen and
  a key of its own, and hands each to the function that cashes it out alone (`casino_cash_out`, `casino_mkt_sell`). It decides
  nothing about money itself, so together or alone a bet ends the same way; `cash_many.test.sql` holds twins to prove it.
  All are asked in the same moment and none can be pulled back: nobody picks the next one after seeing how the last went, and a bet
  that fell during the wait stays on while the rest pay. The page lists what was paid, what wasn't and why.
  The big board takes one waiting cash-out per ticket now (it was one waiting anything per player); bets there are still one at a time.
- **When there's no amount**, the row says why: a football score until both feeds agree and 20 s more, feeds that disagree, a
  read older than 15 s (60 before a game), a thin market, a final waiting to be counted, playoffs shut (`casino_title_shut`),
  worth nothing. It stays open in the last minutes and overtime, unlike new bets.
- **A price the market had already left** when the bet was taken (the pregame check can be a minute old): the first read after
  the bet is kept (`casino_cash_start`) and that head start never comes back out.
- **Money**: wallet, then ticket (`skip locked`, settling locks the other way round), status `cashed` and one credit in one
  transaction; the ledger allows one credit per ticket. While it waits the ticket is open: it rides, it counts for the 20 and
  for sure wins, and settling may beat it. Nothing changes about bonus clocks, VIP or the Lord: no bet is made.
- **Off**: `tools/casino/sportsbook.sh cash-off` (`cash-on`, `status`). Bets go on as before. If the Mac stops, cash out pauses by
  itself. `casino_cash_health()`: `wrong` must be 0. The switch closes several-at-once for every kind of bet, the big board too (one by one still works there).
- **Measured 2026-12-23** (`~/cfb-pickem-private/cashout-20261223`): six games in play that night, every line people would
  hold, 169,000 looks: an amount 89% of the time, 4% worth nothing, 6% no fair price, 1% waiting after a score; last two
  minutes 64%, and 22% worth nothing. 86% of asks paid as shown. The house kept 8% on average, 5.5% typically; 0.12% of payments
  went over that line's own buyers, by 1.4 cents at most (a harder line paid more). 153 finished games by the minute: every
  simple rule (out at +20%, at -20%, after a jump, after a drop, at any minute) gives back less than was staked. The market
  moves 15 to 55 s before ESPN's football score does, and knowing a score 5 to 30 s before ESPN loses too.
- Tests: `tools/casino/sql/cash_out.test.sql`, `cash_title.test.sql`, `tools/casino/cashout.test.mjs`,
  `tools/casino/cashout-race.mjs` and `e2e/cashout.mjs` (lite stack). Several at once: `cash_many.test.sql`, `cashmany-race.mjs`, `e2e/cashmany.mjs`.

## The big board (2026-12-23, migration 20261224200000, `js/casino/markets.js` + `marketsLogic.js`)

Charlie: "Can we let them bet on anything polymarket can". Sports tab, "Markets": single play-money bets on open questions
about futures, other sports, movies, politics, money, crypto and tech.

- **Source**: Polymarket's public API (questions, order books, results). Reads only: no account, key, wallet or trade, a small
  part of its published rate limits, and its name isn't on the page. Its terms: the API docs call the data public with no
  sign-in and invite integrations; US people are barred from *trading*, not reading. There is also a general line against
  scraping and data mining, and copying question and rule text isn't addressed. So: not forbidden, but less clearly allowed
  than reading live odds. If they object: `markets.sh off` and unload the reader.
- **The reader** is `tools/casino/markets/run.mjs`, LaunchAgent `com.pickem.markets` on the Mac (copy in `~/pickem-markets`,
  put there by `install.sh`). Plain code, no model. Every question about every 15 minutes, every price every 5, prices of what
  somebody is looking at every 5 seconds, results of open tickets every 3 minutes. It asks for waiting bets in that
  same call; with nobody at the board it says hello every 10 seconds, every 30 when nobody is on the Sports tab at all. It hands everything to `casino_mkt_push()`,
  which decides everything about money. If it stops, the board empties itself within 15 minutes and nothing new can be bet.
- **What's listed**: at least $5,000 on the book, $5,000 traded ever and $500 traded today; $50 or more waiting on both sides
  within 4 cents; a side that costs 3 to 95. Busiest first, repeats of one theme pushed down. The front is a few of each.
- **What's left out** (`logic.mjs`, checked by tag, by words in the title, question and answer, and by words in the rule):
  deaths, war, terror, disasters, sexual content, crimes and courts, private lives, slurs, and leaders leaving office (that
  can turn on a death). A category it doesn't know is hidden. Good questions get lost this way; that's the deal. Also out:
  anything on an NFL, college football, NBA or college basketball game (the Games board has those), minutes-long price bets,
  "Other", placeholders, and questions already in review.
- **Switches**: `tools/casino/markets.sh off | on | status`, `find <words>`, `hide | show <shelf | event:N | question:N>`.
- **Price**: what a side costs to buy plus 2 cents, rounded against the player.
- **The wait**: a bet and a cash-out each wait 8 seconds. The stake leaves the wallet when the bet is asked for, so there's no
  free change of mind, and comes back if the bet doesn't go in. It goes in only on a price read *after* the wait, within 1.5
  cents of the one they saw, with the question still open and nobody having reported a result. The slack is smaller than the
  margin.
- **Jumps**: a price 6 cents off the last one (or that changed a long shot by 60%) closes that question for 10 minutes,
  also when it comes back after a gap. Betting stops an hour before the listed end, or at the start of a match.
- **No sure things**: never both sides of a question. Where exactly one answer wins, a player's tickets together may not win
  whatever happens, and the event closes while its prices don't add up. Anywhere else, one question of an event at a time.
  Singles only, never in a parlay.
- **Limits**: 100,000 a ticket (the room's own limits still apply), 1,000,000 back at most, 250,000 on one event, 30 open,
  and 5,000,000 at risk for the house on one event. No bets while a bonus clock runs.
- **Paying**: only on the final result. Both the question feed and the order-book service have to call it closed and the same
  answer, and it has to read the same again 10 minutes later. A price near 100, a proposed result or a disputed one pays
  nothing. A split (50/50) pays that share of the ticket, at most the stake: a full refund would make a favorite worth more
  than it cost. Gone from the market for 7 days, or no result 60 days after its latest end date: stake back. A date that
  slips moves the clock. A ticket keeps the question and rule the player read; a question whose number starts meaning
  something else is switched off and its result ignored. A result that changes after paying is reported, never clawed back.
- **Chips locked for months.** An open ticket counts as chips riding (total, leaderboard, VIP rooms, the Lord) at what it
  cost, less as its chance falls, never more, and nothing once its chance is under 3%. Why: at full cost a dead ticket would
  hold a status or block a reload until 2028; at market value a price swing could make somebody the Lord. The reload stays
  closed while a ticket still counts for anything; cashing out frees the chips. The heist still wants nothing riding. Bowl
  Mania's tiebreak still reads the wallet only, so chips in a ticket don't count there. Cash-out is the market's buying price
  less 2 cents, never in the last hour or once a result is in review.
- **Shared code touched**: `casino_riding` and `casino_house`, two lines each. Ledger game `sportsbook`, ticket `m<number>`.
- **Watchdog**: `casino_mkt_health()`, service `markets` in `~/uptime`: restarts the reader; if that didn't help, a repair job starts (12-28, all casino
  checks: Charlie hears only when that job tried and failed).
- Tests: `tools/casino/markets.test.mjs`, `sql/markets.test.sql`, `e2e/markets.mjs` (lite stack), and by hand
  `node tools/casino/markets/run.mjs --dry --bad` (reads everything, writes nothing, prints what it hid and why).

## Who wins the pick'em playoffs (2026-12-23, migration 20261224150000, `js/casino/title.js`)

Charlie: "let people bet picky bucks on live odds as to who will win our pickem playoffs". Sports tab, "Playoffs".

- **The chance** is the leaderboard's own "Chance to Win" (`js/playoffWinOdds.js`), worked out exactly in SQL instead of
  simulated (`casino_title_input` -> `casino_title_odds`): graded games, picks that have shown, the live score and line for a
  game being played, the market's move off our line for one about to start, then the league's playoff tiebreakers. Change one,
  change both: `tools/casino/title-crosscheck.mjs` compares them.
- **Hidden picks are never used.** `casino_title_input` is the only function that reads picks, only through
  `picks_revealed_for_game()`. A game still hidden is the same coin flip for all four, whoever has or hasn't picked. The
  test changes the hidden picks five ways and every answer, price, refusal and stored row stays the same.
- **Who may bet on whom**: still in it, only on yourself. Out, on anybody. A correction that puts someone back in refunds
  their bets on others, once it has stood for 5 minutes.
- **Price**: chance + 2.5 points each (all four add up to 110%), rounded against the player. None under 2%. Past 93% for
  anyone, betting is over.
- **Shut** from 10 minutes before a playoff kickoff until that game is graded, 5 minutes after any fact changes (result,
  pick, new game, correction), and when the minute tick is 5 minutes late. Prices still move on the page. The bet works the
  price out again itself, after the wallet lock and on the real clock, and takes that price or nothing.
- **Limits**: the casino's bet rules and bonus clock, 20 open tickets with the rest of the sportsbook, 1,000,000 back at
  most on all of a player's title bets together, and no covering every contender for a sure win.
- **Paying**: nothing in the pick'em records a champion, so it's the graded games plus the tiebreakers, the same answer for 30
  minutes running. A tie nothing breaks waits 48 hours for `tools/casino/title.sh champion <team_id>`, then pays as a dead
  heat. Seeds changed: those bets go back. No champion 30 days after the last kickoff: all go back. A change after
  paying is reported, never clawed back.
- **It only reads the pick'em.** Casino chips aren't a playoff tiebreaker (The Pit's chips are separate). Bowl Mania's first
  tiebreak is the casino wallet, so winnings count there like any others; nothing flows back.
- **Every season by itself**: it opens when four seeds exist. Off: `tools/casino/title.sh off` (`on`, `status`).
- **Watchdog**: `casino_title_problems()` is part of `casino_sports_health()`; `casino_sports_heal()` restarts its step.
- **Futures**: a bet on one answer to one question is a `casino_sports_tickets` row without legs plus `casino_future_bets`,
  written by `casino_future_place()` and paid by `casino_future_settle()`.
- Tests: `tools/casino/sql/playoff_odds.test.sql`, `tools/casino/title-crosscheck.mjs` and `e2e/title.mjs` (lite stack).

## Report a bug (2026-12-24, migration 20261225100000, `js/bugReport.js`, `tools/bugs/`)

Charlie: "add a user report bug feature where user gets 20 K if they report a bug to you and you identify is actually a bug
and then you fix it without involving me".

- **Where**: "Report a bug" in the site menu (signed in) and under the games in the casino. Words, an optional screenshot
  (shrunk on the phone, deleted once the report is answered), and by itself: page, game, room, version, browser, screen size and the page's last errors with
  anything like a name, address or id taken out (`js/bugTrail.js`). The player's own list shows received, checking,
  confirmed and paid, fixed, or not a bug with one of ten fixed reasons. No model's words ever reach a player.
- **The reward**: exactly 20,000 through `casino_apply`, game `bug`, so no tier or room odds on it. Once per bug
  (`casino_bug_rewards`, one row per bug and per report, and a unique index on the ledger), to whoever reported it first:
  reports are checked strictly in order. Nothing for duplicates, known bugs, wishes, bad luck or a page the player changed.
- **Limits** (`casino_bug_cfg`): 3 reports a day per player (1 after four misses in a row), 40 for everyone; 8 checks and
  4 automatic fixes a day. The rest wait for the next day.
- **Off switches**, at once, no deploy: `tools/casino/bugs.sh off | on` is the whole feature, `fix-off | fix-on` only the
  automatic fixes (bugs are still checked and paid, and wait). `status` shows what's waiting. A check or fix that is under
  way stops before it pays or ships. `known "title" area` writes down a bug we know, so nobody is paid for it.

**The bug desk** is `com.pickem.bug-desk` on the Mac: plain code that looks for a report once a minute and asks Claude only
when there is one. It runs from its own copy in `~/bug-desk`; after changing `tools/bugs/`, run `tools/bugs/install.sh`.

| Step | Who | What it sees | What it can do |
|---|---|---|---|
| Read | a model | the player's words and picture | answer with a short claim. No tools at all |
| Reproduce | a model in a box | the claim, not the words | write one test that fails because of the bug |
| Prove | code | the test | runs it twice in fresh boxes; no `BUG:` twice, no reward |
| Judge | a model in a box | the test and the code | real or not, new or not, ordinary or protected |
| Pay | code | | `casino_bug_confirm` |
| Fix | a model in a box | the test and the judge's summary | change page code or a casino function |
| Guard | code (`guard.py`) | the patch | refuses anything off its short list |
| Check | code | the patch | the bug's test passes and nothing that passed before fails |
| Review | a model in a box | the patch and the test | a last no |
| Ship | code | | lock, migration, push, live look; takes it all back if the live site isn't healthy |

- **The box** (`box.py`) is a throwaway copy of the public code under macOS `sandbox-exec`, closed by default: no home
  folder, keychain, internet, other programs or production. The models get no other tool, no memory and no settings.
- **Never fixed automatically**: sign-in, permissions, secrets, picks, pool results, anything that pays more or changes odds,
  balances, limits and checks, stored data, other systems, the bug desk itself. Those bugs are still paid; if one lets
  somebody take chips and an off switch covers it, the desk turns that off (`casino_bug_switch_off`).
- **Charlie hears about** a protected bug, or a fix that failed or was taken back: one line, 8 AM to 10 PM, four a day at
  most. What was found is in `~/bug-desk/state/bug-<id>/`, never in this repo.
- An automatic fix is a commit "Bug desk: ..." with the bug's test in it, so the bug can't come back unnoticed.
- `~/bug-desk/run.log` has ids and fixed words only, because other programs read logs.
- Tests: `tools/casino/run.sh bugs`, `python3 tools/bugs/test_bugs.py --box`, `tools/casino/e2e/bug-report.mjs`
  (`--engine webkit` too, lite stack), `bug-report-smoke.mjs prod` (the live form and desk), and the whole thing with real models on a private copy: `tools/bugs/rehearse.py`.

## Its own database (2026-12-25, `js/casinoHome.js`, `tools/casino/home.sh`)

Charlie, 12-25: "I'm not paying but I want to play so figure it out". Playing cost football's database more disk than its free allowance refills, whatever we trimmed
(below). So the casino can live in a second free Supabase project, "Losers Casino" (`nnbnhtixkjrhwruhnpck`, same organization, the free plan allows two), with
an allowance of its own. Football stays in "CFB Pickem" (`vopdioszofwdkwnujtiq`).

| | |
|---|---|
| Where is it now, is the link fine | `tools/casino/home.sh status` |
| Do both sides have the same rows (right after a move) | `tools/casino/home.sh check` |
| **Undo: back to football's database** | `tools/casino/home.sh football` (chips, bets and history made since go along) |
| To its own again | `tools/casino/home.sh own` |

- **A move** takes under a minute. It stops the side it's on, saves every casino row in `~/cfb-pickem-private/casino-moves/<time>/`, copies, compares every row, and only then opens the other side.
  Hands in play go along. Anything that doesn't match opens the old side again. Nothing is deleted on either side: the side it left keeps its rows as they were.
- **Never in two places**: `casino_home.here` is true on exactly one side. On the other, players and programs may not call any `casino_*` function, and a trigger refuses every write to a
  wallet or the ledger.
- **The page** asks one side, and when that side says "not here" it asks the other and stays there (`casinoHome.js`), so an open page follows a move by itself. A page opened before 12-25 4 PM CT
  doesn't know the second address: it gets an error on a bet, no chips move, and a refresh fixes it.
- **Logins** are football's: same accounts, same password, no sign-ups on the new project. It can't check football's logins itself, so the page swaps the login for a pass: football's
  `login_pass()` checks the login and signs one for the same player and session that ends when the login does. Its key (Vault `casino_pass_key`, keychain `CFB_PICKEM__CASINO_PASS_KEY`) is good for
  the casino's database only, where it sits as a standby signing key; a pass is worth nothing on football's.
- **Football tells the casino** what changed in teams, games, playoffs, picks and the bowls, each minute and right after live scores (`casino_mirror_tick`, inside the minute tick, only
  changed rows). Players can't read any of that there. **The casino tells football** the balances every 5 minutes, for the Bowl Mania tiebreak (`casino_balance_of`).
  Both carry a random word (Vault `casino_link_token`, keychain `CFB_PICKEM__CASINO_LINK_TOKEN`); neither side holds the other's admin key.
- **When the casino refuses a message, football sends everything again** each time, 10 s apart in a game. 12-30 7 PM to 12-31 10:25 PM: the casino's `logos` was empty, a new pick
  names a school in it, so every message got a 409. Since `20270101010000` the schools go along before the picks, and a checksum per table skips what didn't change. Is it fine: the
  answers in football's `net._http_response`, `tools/casino/mirror-check.sql` on both sides, uptime service `casino-copy`. A new table `picks` or `teams` points at has to be in
  `casino_mirror_tables()` too. Undo of the lighter copy: `tools/casino/mirror-undo.sql`.
- **Programs on the Mac** (Picky's answers, promos, big losses, bug desk, sports readers, `games.sh` and the other tools here) read `~/cfb-pickem-private/casino_home.json`; no file means football. `home.sh` writes it.
- **Room** (12-25, uses a second, 250 is free on each side, the casino also has 20.8 million saved up): ten test players nonstop for 18 minutes, 465 hands and 1,100 spins, no errors, calls answered in 0.09 s
  (slowest 5% 0.6 s): casino 94 to 260, football 143 to 268. Bursts from Supabase's own box are in both. So the whole league can play at once, and what they do no longer shows on football's side.
- **A new casino migration has to run on both databases** (`supabase db query --remote=<ref> --yes -f` and `migration repair` for each), or the next move refuses to start (it compares tables and functions). The bug desk's own fixes go to both. On the casino's own, new
  functions and tables are closed until the migration grants them.
- What only that side has (its minute job, football's tables closed) is `tools/casino/own-database.sql`. A free project can be put to sleep after a week without use; the watchdog reads it every 15 minutes.
- Tests: `tools/casino/sql/home.test.sql`, `tools/casino/home.test.sh` (moves there and back, a broken copy), `tools/casinoHome.test.mjs`, `server/test_casino_db.py`.
- Watchdog: uptime service `casino-disk`. At zero the casino gets slow and football doesn't notice.
- **At most 5 database connections for the site** (`db_pool`, 12-28; football has 4). A new project comes with 10, and that is too many here: the server has 432 MB for everything, about 110 free, and a
  connection that has done some work takes about 10. Supabase's own housekeeping reads hundreds of MB about every 10 minutes; on 12-28 at 12:53 PM CT it met two pages opening (11 calls each) and the server
  swapped for 2.5 minutes: 10 to 18 s a call, 27 calls failed, about 2,000 disk uses a second. The savings were full, so `casino-disk` was fine. Read it:
  `curl -H "Authorization: Bearer <token>" https://api.supabase.com/v1/projects/nnbnhtixkjrhwruhnpck/postgrest | jq 'del(.jwt_secret)'`; set it: the same address, `PATCH {"db_pool":5}` (a 2 s blip, so between hands).
  Not under 5: three of them can be waiting on a rocket (`casino_rocket_state`).

## Picky's Ten and the House Records (2026-12-26, migration 20261227000000, `js/casino/ten.js`, `wall.js`)

Charlie: study real casinos and make this one as hard to put down. Four agents read up on floors, slots, tables and clubs; what got built is the part that's
fun (a daily event, rivalry, names on a wall, wins that sound like their size), not the part that's a trick. **House rules for anything added later:** no faked or
steered near-misses, no party for a payout under the bet, the same published odds for everybody, no made-up countdowns, no "come back" guilt, nothing aimed at
somebody on a losing run, every sound mutable.

**Picky's Ten.** One blackjack contest a day, 5 AM to 5 AM Chicago. Everybody starts with 1,000 points and gets the same ten hands; bets 50 to 500 points, hit, stand,
double, split, the table's rules without insurance and surrender. Most points takes the day.
- **Points, not Picky Bucks, and no chip prize.** No wallet or ledger row moves. The cards are the same for everybody, so a prize could be farmed: a second login looks
  first. The title is the prize. Don't add one without solving that.
- Fair by design: my cards and the dealer's come off two piles of one six-deck shuffle, so what I do never changes what the dealer gets. `casino_ten_days.shoes` never leaves the server.
- Nobody sees anybody's score or cards before their own ten are played (`casino_ten_view`): the lobby only says how many have finished. After that the board opens, with everybody's
  hands next to mine. A run that isn't finished doesn't count, and nobody is reminded of it.
- Opens as `#ten` from its lobby row (not an eighth tab). A reload, or a lost answer, lands back on the same hand.
- RPCs: `casino_wall()` (both halves, one read), `casino_ten_bet(points)`, `casino_ten_act('hit'|'stand'|'double'|'split')`; all through `casino_require_loser()`.

**House Records.** Who holds what, this week (Monday to Sunday, Chicago) and ever: the Ten's best score, blackjack wins in a row (a push keeps the run), biggest slot hit as a multiple of the
bet (what the machine paid, no jackpots or bonuses), biggest single win, most cards in a winning hand. Rounds of 100 and up. Multiples and runs, so a balance of 5,000 can hold one.
- A trigger on `casino_results` (`casino_record_trg`): one small write a blackjack hand (`casino_streaks`), one more when a mark falls. It never waits for a lock and swallows its own errors,
  so it can't hold up or break a payout; `casino_records_rebuild()` picks up anything it skipped. Test players (`casino_human.how = 'test'`) hold nothing.
- The page says a new mark once, after the reveal, to whoever set it (an all-time one, or a week's one taken from somebody). Nobody is told they lost one.

**The lobby** opens with the Ten, the floor feed comes before the board, a player is one line (tap for the rest), and the feed says what was won without the stake
(`net` in `casino_feed()`). Over a million without the crown, the row says what's really left: the Lord's balance.

Off: `tools/casino/fun.sh off ten`, `off records` (scores are kept); `fun.sh status`, `fun.sh rebuild`.
Tests: `tools/casino/run.sh ten records`, `node tools/casino/e2e/fun.mjs local`, `fun-smoke.mjs prod`.

## Going broke, going big (2026-12-26, migrations 20261229000000, 002000, 004000)

Why these four: what the ledger says about the group (Dec 10 to 26; the numbers are the baseline below). They start with blackjack, stop when they're broke and
come back when somebody else is on: a visit with a friend playing runs half again as long, and a visit starts within a friend's twice as often as chance would
have it. Going broke is the most common thing that happens in here and it was the dullest (a refill every 7 seconds, 98 in 100 bet all of it at once), and there was
nothing above ten million. So: something happens when you're broke a lot, something happens when you fall from the top, and there's a top to fall from.
**Where it stands (12-27, for the morning roundup).** Finished and live: Picky Punishment, Margin Call, the $100 Million Club, Too Big to Fail, the fixes from the attack review, Grudge Match (below). Not built: "Call a Game" (saying "hold'em at 9"
inside the casino; the group text already does that). Open: the 100M club's own game (Creative Accounting) comes with the story games and has their switch (`tools/casino/story.sh`), and nobody has reached 100,000,000 yet, so the room has only been seen by test players. Picky's chat doesn't know about any of these
yet, and nothing was said to the group: both wait for Charlie.

Switches: `tools/casino/friends.sh status`, `on|off punish|margin|club100|bailout|grudge|ad`. Off = the page never mentions it; nothing anybody has is touched.

**Picky Punishment** (`punish.js`). The 6th refill of a night (noon to noon Chicago): Picky, full screen, once a player a night. "Nah I'm good" works from the first
moment. It never holds up a refill, and it costs and pays nothing. `casino_broke_nights`: one row a player a night.
- **Also after 30 minutes of play straight** (12-27, 20261231060000). Charlie: "Wife trigger should also go if they've been playing for 30 mins straight". From the first bet to the latest
  one, any mix of games, with no pause over **5 minutes** (`casino_play_break()`; of all the gaps between bets so far, 99 in 100 are under 2 minutes. The 20 minutes that splits visits in the
  table below is too long for "straight"). Having the page open isn't play. After five quiet minutes it isn't due any more.
- **Once a day a player** (20261231070000). Charlie: "Don't do it every 30 just once a day". The day is the sixth refill's, noon to noon Chicago (`casino_night()`); a skipped one counts. The sixth refill
  keeps its own once a night and goes first when both are due, so a player can get one of each in a day, at least half an hour of play after a sixth-refill one. Any punishment starts the clock over at the next bet.
- Timed by Postgres from the bets it took (`casino_play_streaks`, one row a player: triggers on the ledger, `casino_results`, and chips going into a hold'em pot), so a reload, another game or a
  second tab changes nothing. Empty at the start: nobody was charged for time before it went live.
- It waits (`casino_mid_round`): chips riding on a table, a round open and touched in the last five minutes, or a seat at hold'em, where the next hand would take a blind while they're away. On the
  page also for the reels, the ball and any other full screen. `casino_punish_take()` says why ('broke' or 'long') and gives it to one tab only; `casino_punish_show()` stays for old pages.
- **All of this is the wife version, and it's what players get only while Picky's Store is closed to them** (or with `friends.sh off ad`). Open, it's the ad below.

### The store's ad

Charlie, 12-27: "when people go bankrupt or play for 30 mins we send them an ad instead of the wife notif", then "make the ads so we can actually try to get them to buy it. Every 30 mins of total gameplay". `js/casino/pitch.js` (loaded only when one is due), migration 20261231120000.
- **It switches by itself, player by player,** the moment `casino_store_on()` says yes: the store is open, or they have a preview pass. No deploy, no other switch. Store closed again: the wife version and its own rules are back at once.
- **When:** the sixth refill of a night, once a night (the trigger that was there: "go bankrupt" is read as that one, not every refill), and every **30 minutes of play in all**, added up over visits and days (`casino_play_streaks.ad_secs`: the time from one bet to the next when it's under
  5 minutes, so an open tab or a break counts for nothing). It comes at a bet, never to somebody who only opened the page. Every ad puts the count back to zero, and no two come within 10 minutes of each other (`casino_ad_gap()`), whatever brought them.
- **Everybody starts at zero when the store opens:** a trigger (`casino_ad_zero` on `casino_lounge_cfg`) sets every `ad_secs` to 0 when `store` goes from off to on, and nothing is counted for anybody the store isn't open to. So the first ad can come after 30 minutes of play from then on. To check:
  `select count(*), max(ad_secs) from casino_play_streaks` right after opening is all 0. Opening it twice changes nothing.
- **It waits for the hand** exactly as the Punishment does (`casino_mid_round`, the till, any other full screen). One tab gets it. "Nah, I'm good" is as big as Buy and works at once; Escape too. No clock, no wait.
- **Which one:** 14 with a line of their own (`ADS`, the Clubhouse Quarter-Zip first), plus whatever people go for in the Featured deck or is pinned there. What this player hasn't seen yet goes first, then the one they closed longest ago; liked ones come around three ads sooner; never the same one twice in a
  row (`order()`, the server keeps their list in `ad_seen`). Hidden from the deck (`featured.sh hide ID`) is hidden from the ads. Not for sale any more, or its picture is gone: the next one. No picture loads at all: nothing at the half hour, the wife version at the sixth refill.
- **Buy** is a plain link to that item's own page, at its sizes, and counts as a tap in the Featured deck.
- **What it may say:** a joke, the name, the price, "plus shipping". Nothing in return, no luck, no hurry, no stock, nobody's name (`tools/casino/pitch.test.mjs`). It isn't kinder or meaner to somebody who's losing: at the sixth refill the joke is "Lost your shirt? I sell shirts."
- **To look at it:** `casino.html?ad` signed in as somebody the store is open to (Charlie's preview counts); load it again for the next one, `?ad=broke` for the other joke, `?ad=turf` for one item. It doesn't use up anybody's real one.
- Off, wife version back: `tools/casino/friends.sh off ad`. Neither: `off punish`. `friends.sh status` says which ad people saw last.
- The big picture needs a sharp photo: `store.mjs pics` ("Sharp photos", in the store's chapter).
- Tests: `tools/casino/run.sh store_ad`, `node --test tools/casino/pitch.test.mjs`, on a lite stack `pitch.mjs` (`--only closed|open|fit`), live `pitch-smoke.mjs prod` (works with the store open or closed; `punish-smoke.mjs` only while it's closed).


**Margin Call** (`margin.js` decides when, `marginTable.js` is the screen). Had 10,000,000 or more on this run, now at true zero (nothing riding): one hand of blackjack.
- Win: exactly 10,000,000, whatever the high was. Push: dealt again. Lose or no thanks: zero, nothing owed. After a lost hand every refill is 5,000 for good, "your rich
  friends bailed you out" (`casino_refill(uid)`; the clubs' own reload too, which waits for the hand).
- Hit or stand only, six fresh decks, dealer stands on 17. **47 in 100**, said before the tap (`margin_odds.py`: 47.4 exact, 600,000 hands agree).
- One a run. Being put back by the win isn't a new run: after one, the next takes a million won at the tables (`casino_runs.after`). The hand is a row (`casino_margin`), so a reload, a lost answer or
  a second phone is the same hand; `casino_margin_act(move, step)` ignores an old tap.

- Closed the first night, after an attack review (20261229020000, `margin_holes.test.sql`): an open prediction ticket means not broke, even one marked at zero; hold'em is friends' money, so it
  never makes a run and a million lost there is no margin call; an arrest ends the hand; `casino_vip_sync` locks the wallet before it reads it. A 'tax' row never opens one either.

**The $100 Million Club** (`palace.js`, `palaceLines.js`, bets in `clubs.js`; room key `club100`). Open at 100,000,000 (wallet and felt), checked by Postgres: no max, 1,000,000 minimum, one tougher rule at your own blackjack table ("The ladder"), everything else the odds everybody
has, no chips for getting in. Castles, stadiums, space programs, small countries, football conferences and moons; every one is just a number to the server.
- A member number the first time, for good (`casino_club100`; test players get none). Under 100,000,000 at the end of a hand: down to the $10 Million Club, or the main floor.
- From ten million up you can look past the rope. In the $10 Million Club Picky ribs them: 28 lines from a shuffled bag, never one twice in a row, three to five minutes apart, never with
  a round on screen, never in the ten minutes after losing a tenth of what they had. "Enough, Picky" turns it off on that phone.
- `#cz-club100-games` in the room is hidden and empty: the place for games only this room has.
- Sir Picky deals every blackjack hand in there (`dealer.js`, not on the shift roster).

**Too Big to Fail** (`bailout.js`). Had 100,000,000 or more on this run, at zero, margin hand lost, passed or used: one pick of five, each exactly 20 in 100
(`casino_bailout_roll`), for exactly 1,000,000. All said on the screen first. Then the refills as usual. Once a run, and it's instead of the robbery, for those players only.

**What it does to the economy.** Next to nothing at the bottom, a cushion at the top. Of about 4,240 refills, two ever climbed to ten million, so a margin hand is rare, and it pays exactly what the
climb already had. The one that lasts is the 5,000 refill: about five times the chance per refill of reaching any given height, for whoever has lost a margin hand. A bailout is worth 200,000 on average, once per
hundred million. Refills are counted, not summed, everywhere (leaderboard, Diamond at 225, Black Diamond at 500), so 5,000 is still one. Known leftover: Picky's own bot text says "for 1,000 more" to everybody.

**The baseline (Dec 10 to 26), and what to look for on January 10.** 11 players, 209 visits, 13,758 bets. Same query then, casino closed days left out:
| | before | it worked if |
|---|---|---|
| visits that end broke and are followed by another within 24 h | 78 in 100 (93 with chips left) | the gap closes |
| refills followed by one all-in bet | 98 in 100 | lower |
| margin hands dealt when offered (`friends.sh status`) | none yet | more dealt than passed |
| players who ever held 1,000,000 / 10,000,000 | 9 runs / 2 people | more people, not longer visits for the same two |
| visits that start while a friend is playing | 54 of 209 | up |
Not a goal: more minutes from anybody who's losing. If the Punishment is closed in under two seconds nearly every time, turn it off.

Tests: `tools/casino/run.sh punish punish_half_hour margin margin_holes club100 club100_big`; live `punish-smoke.mjs prod`; on a lite stack `punish.mjs`, `punish-half-hour.mjs`, `margin.mjs`, `club100.mjs` (`--only` a part; `bail` and `chain` one at a time). Local only: they hand out millions, which would crown a Lord.


## Grudge Match (2026-12-27, migration 20261229030000, `js/casino/grudge.js`)

Why: visits run longer when a friend is on (median 9.3 minutes against 6.4) and start while somebody else is playing about twice as often as chance would have it, but nothing in the casino was *between* two of them
unless both were at one table at one time. And a 1,000 refill can't be compared with a 15 million balance. So: you against one friend, ten rounds each (five races), any time.

- **It counts bets, not chips.** Even-money win +1, loss -1, a double counts double, blackjack 1.5, a slot or a number that pays 5x is +4. So 1,000 plays 5 million even, and betting bigger does nothing. Bets of 100 and up.
  Side bets, insurance, jackpots and anybody's room or Diamond bonus don't count (`casino_grudge_points`). Craps, hold'em, video poker and the Lounge games don't go on a card.
- **It reads rounds people play anyway** (triggers on `casino_results` and finished races). No bet, odds, payout or balance changes, and a match that breaks never breaks a payout. No chips as a prize: a second login would farm
  them. The prize is the all-time record between the two, which everybody sees on the sheet.
- **The other card is face down past your own round**, so nobody chases a number the other one couldn't see. Results wait for the reels and the hand.
- One match at a time, three out at most. Up for three days; once taken, at least a day to finish. Finished beats started-and-didn't; never started is nothing.
- Leaving is one tap. Nobody took it, or you haven't played: it's nothing. You've played some and they're in it: they win. Calling off a card you've played on before anybody took it means no new one for 12 hours (you can still take
  one), or you'd just redo it until it's good. No thanks: gone from your screen for good, and nobody's told.
- News is one line, once a phone: called out by name, or the cards are in. No texts, no posts, no badge.
- Cost: a short stamp in `casino_status`; the page asks for the rest (`casino_grudge_state`) only when it moves, after a round of a match, or when the other player's page nudges it (Realtime). No timer of its own.
- Off: `tools/casino/friends.sh off grudge` (the page doesn't even load the file). Tests: `tools/casino/run.sh grudge`; on a lite stack `e2e/grudge.mjs local`; live `e2e/friends-smoke.mjs prod`.
- **January 10:** `friends.sh status` lists matches by how they ended. Working: 10 or more taken, by 4 or more people, and at least one rivalry past 3 matches. Fewer than 3 taken: turn it off.

## The Members' Lounge and Picky's Store (2026-12-26, migrations 20261228000000, 20261229025000, 20261231100000, `js/casino/lounge.js`, `drop.js`, `rocket.js`, `store.html`): store OPEN, lounge HIDDEN

Two separate things that share a chapter because they once were one. **The store has been open to the whole league since 12-27, 9:38 PM CT** (Charlie: "get it all live to everyone"), and the ads with it. The lounge is hidden and shut until he says so. Picky hasn't announced the store: telling the group is Charlie's call.

**To close the store: `tools/casino/lounge.sh store off`** (at once, no deploy: the links in the menu and the casino lobby, the page and the ads go, the wife pop-up is back). `store on` opens it again and puts everybody's 30 minutes back to zero. Printify's own pages keep selling to anybody with a link to them.

### Merch gives nothing in the casino

Charlie, 12-27: "Don't do anything that'll get us banned from the site. I just want to sell merch. So be conservative w the casino bonuses". Standing rules:
- **Buying never gives anything in the casino:** no pass, game, Picky Bucks, bonus or badge, and no word anywhere (our page, Printify's pages, `items.json`, the lounge door, Picky) may suggest it. Themes and names like Picky's Casino or
  Tax the Rich are designs, that's fine. Until 12-27 a paid order opened the lounge; nobody had bought anything, so nobody lost anything. Migration 20261231100000 makes it impossible: every way an order came in answers "ignored", and a
  pass for an order is refused by the table itself. The functions `casino_merch_*`, the table of (cancelled, unpaid) test orders and the edge function `merch-order` are still there, dead. The Vault still holds a copy of the shop's key that nothing uses.
- **Easy on Printify:** its API only, one call at a time, two seconds apart, and only when something changed. No made-up orders, no carts, no checkout walks, and no program opens its pages: its terms (H.9.14, read 12-27) forbid robots on the website,
  and card-testing patterns are what Stripe bans. Ordering was proven on 12-27 with eleven unpaid orders and a lot of checkouts, which is plenty. Don't schedule `store.mjs`; nothing runs it by itself.
- **The cost line** on `store.html`: "Every sale helps cover the AI and server bill for Picky and this site. He talks a lot." One line, confident, a fact. Never "please", "support us", "donate" or guilt, and never "all of it goes to": he makes a few dollars an item, so it helps cover.
- `lounge.test.mjs` fails if any of this comes back.

**Where it stands (12-27).** The store is open, and nobody has paid for an order yet: the first customer's order is the test (Charlie won't place one). `~/picky-merch/orders/watch.py` (LaunchAgent `com.pickem.store-orders`, one API read an hour from 8 AM to 10 PM, no model) texts him once when that order is paid and in production, and once for any order still not in production after a day; it never names the buyer. The lounge is finished and off. Whether it opens one day, for everybody or by invitation, is Charlie's call.

**The games.** Everybody's odds, on the screen, whatever anybody bought. No Diamond, room, bowl or promo bonus applies, no record or crown help. The table limits are the casino's own (`casino_take_bet`).
- *The Drop* (`plinko`): 1 to 10 footballs, twelve pegs, thirteen slots, three risks. Gives back 96.01%, 95.99% and 95.99% (exact, from the pay table). Top slot 100x.
- *Moonshot* (`rocket`): the chance of getting to x is 96 in x, so every way out gives back 96%. 100x is the moon and pays by itself. The height is drawn before liftoff and never leaves the server in
  flight. A cash out pays the height at the instant it arrives on the server's clock, and nothing if the rocket's gone: a slow phone loses the race, a tampered one can't win it. One write at launch and one
  at the end, none in between; the page asks for the result with one call that waits (4 s at most, three at a time).
- Checked against the database's own draws, 700,000 a bet: `node tools/casino/rtp/lounge.mjs`.

**The pass** (`casino_lounge_passes`) opens the door and nothing else: no Picky Bucks, no odds. Kinds: `gift` and `preview` (works while hidden), both by hand with `lounge.sh`. While the lounge is open, anybody without one sees the door and "Invite only".

**The store page** (`store.html`, `js/store.js`, `js/storeFind.js`; new look 12-27, Charlie: "way better and easier to see items"). This is the page the league gets; Printify's own shop page is only where a card's Buy opens that one item.
- Big photos, two across on a phone, buttons that stay on screen (Shirts, Hats, Mugs, Trinkets, Stickers, More, Bowl hats; `store.html#mugs` works as a link) and a search. The whole card is the link to the item's own page there.
- An item finds its shelf by its name (`SHELVES`; anything new and unknown gets "Everything else"), so a new row in `items.json` needs no change here. An odd number on a shelf makes the first one bigger instead of leaving a hole.
- 12-27, evening: a quarter-zip (Shirts shelf) and a printed fake turf rug ("Everything else") went in, 64 items. Any item can have a `pic`, not only the caps: both of these show a closer picture here than on Printify's page. Printify opens an item on its first size, so set the usual one (`is_default` through the API, then publish). The white one of the quarter-zip, and of the performance hoodie, has its own art (black words), put there by API: `store.mjs` places one picture per item and leaves a made product's art alone (`~/picky-merch/README.md`).
- 12-27, later: a performance hoodie and a stretch quarter-zip (`tech-hoodie`, `stretch-zip`), one item each in four colors. One card per item: its `pic` shows all the colors, the words name them, and the buyer picks color and size on Printify's page. A color that costs cents more to make
  doesn't move the price (`extra` in `store.mjs`). With several colors, set which pictures show by API, one `mockup-selection` group a color, and leave `view` out of the row: `view` puts them all in one group.
- Later that evening: the CFB Genius line (cap, shirt, crewneck, mug, sticker; each on its own shelf, all five by typing "genius") went in and the Loser Hat came off, 68 items.
- 12-27, night: the Picky's Casino line (`casino-shirt`, `casino-crewneck`, `casino-mug`, `casino-sticker`, `cap-casino-sign`): the Tax the Rich drawing with only the name on it, each on its own shelf, all five by typing "picky's casino". Just a design: no perk, offer or play in any word. Art and rows: `~/picky-merch/casino-line/`.
- 12-27, night: the No Conference line (`noconf-zip`, `noconf-shirt`, `noconf-mug`, `noconf-sticker`, `cap-noconf`), 80 items: normal Picky in navy, gold and green, and the joke that his team never joined a conference. Each on its own shelf, all five by typing "no conference". No school's name, mark, place or slogan in any word, picture or search word: keep it so. The phrases that are taken, art and rows: `~/picky-merch/README.md`.
- 12-28: **the trinkets** (Charlie: "Add some cheaper picky Knick backs and trinkets to the store"), 9 items from $5 to $12, 89 in all: two buttons, a bumper sticker, a fridge magnet, a sticker sheet, a can cooler, a bottle opener, sticky notes, a coaster. They have a shelf and a button of their own (Trinkets), and it goes by
  id: anything `tk-...` in `items.json` is on it, whatever its name, so a bumper sticker isn't lost among the stickers. All nine by typing "trinket" (or "knick knack"). Shipping to Chicago is $4.99 to $6.29, so what matters is the price with shipping: a key tag and a ball marker were dropped for that. Art, rows, costs, photos: `~/picky-merch/trinkets/` and its README.
- **Taking an item off sale without deleting it** (12-27, the Loser Hat): PUT `{ "visible": false }` on the product, publish it again, and its page on Printify answers 404 within seconds. Take its row out of `items.json`, then `go --hold`. `visible: true` and publish undoes it.
- The search reads the name, the color and `find` in `items.json` (sent to `casino_store_items.find`, migration 20261231090000): what he's wearing, then the town. The hats' names still say no bowl or sponsor, so "ReliaQuest" finds nothing and "Tampa" does; typing any other real bowl's name puts its hat first or second.
- `view` in `items.json` names the picture that leads, on Printify's page too (`left` for the mugs, whose first one is the blank middle, `hanging-1` for the shirts). `go` sets it.

- **Fewest steps to buy** (12-27, Charlie: "super super easy for them to place an order"). From our page: a hat or mug is Buy, Add to cart, Go to checkout; something with sizes is Pick size, the size, Add to cart, Go to checkout. Then Printify's form: name, email, phone; address;
  card; review. A pay button at the top of it (Google Pay seen in Chrome; Apple Pay is only what Printify says) fills that in. Nothing shorter exists there: a link can't pick a size (`?variant=`, `?size=` and five others do nothing), and a checkout opens only in the browser that made it.
- **Sizes:** their page starts at the picture with Add to cart always on screen and the sizes below, so a link to something with sizes ends in `#:~:text=Size%20guide` (`pageOf` in `store.mjs`): the phone opens at the size buttons (checked in Chrome's and Safari's engines; a browser that doesn't know it opens at the top as before).
  `store.js` says "Pick size" for exactly those links. `go` also makes each one open on a large (`opensOn`, `is_default` there): left alone, the shop picks (the hoodie was an M). Both reach new items by themselves.
- The cart there is one cart: add something, come back, add another. Its shipping is a guess, up to about a dollar low until the address is in. Shipping to Chicago, 12-27: stickers $4.99, shirts $5.35, dad hat $5.49, mugs $7.69, caps $8.19, hoodie, crewneck and quarter-zip $9.19, rug $11.59.

- **Sharp photos** (12-27): Printify shrinks an uploaded picture to 400 px after a while, too soft for a phone. Our own photos (`pic` in `items.json`) live in `img/store`, named after what's in them, and `store.mjs go` uses those when they're there. New or changed photo: `store.mjs pics`, commit and push, then `store.mjs pics use`. No call to Printify. While the store is open keep a replaced photo in the repo until `pics use` has run (`git checkout` it back): the page still points at it. The performance hoodie's shows the graphite one alone (Charlie wanted the gray one featured; it's pinned first, 12-27); the words name the other colors.
- Charlie has had a preview pass since 12-27 (`lounge.sh preview "Chuck P"`), from before the store opened; now it only shows him the lounge. `end` takes it back.

**The Featured deck** (12-27, Charlie: "design it to be super addicting to buy from ... have it learn based on how much each item is interacted with"; `js/storeDeck.js` the cards, `js/storeFeatured.js` what's in them, migration 20261231110000, `tools/casino/featured.sh`). The top of All: swipe, tap a picture for a closer look and another line from Picky, Buy, and at the end "Show me five more" until everything has been shown. A shelf or a search puts it away.
- **What's in it** (7): pins, then up to 3 that people like, the hand-picked starters (`STARTERS`), one item that came in the last 14 days ("New"), one off the shelves and the hat of the day. The last three change at midnight, so everything gets its turn whatever is popular; no more than two from one shelf among the liked and the starters. Nobody has touched anything, or the counting fails or takes over 0.4 s: the starters. A new row in `items.json` is in by itself.
- **How it learns:** going to buy counts 3 (2 from the deck, where everybody sees it first), a closer look 1, a search that ends on three things or fewer 1 each. One person tops out at 4 an item, so two people who tapped once beat one who tapped fifty times. All of it halves every week. Under 1.5 it isn't "liked". "Popular" shows only when three or more people went for it lately. Swiping past counts for nothing.
- **Never counted:** the commissioner, anybody with a preview pass, test players (`counts` false: kept so it can be checked, never added up).
- **Kept:** one number per person per item (`casino_store_taps`), with a scramble instead of the person, a different one for every item. No list of what anybody did. The page gets an order, never numbers or names.
- **By hand**, at once, no deploy: `featured.sh status`, `pin turf cap-30` (`pin` alone: none), `hide ID` / `show ID` (still for sale), `learn off` (just the starters), `forget TEAM`. To change the starters: `STARTERS` (Charlie put the quarter-zip in, 12-27).
- **Using the picks somewhere else** (the casino's ads): `featured(items, shown)[0].i` in `js/storeFeatured.js`, with `items` from `casino_store()` and `shown` from `casino_store_shown()`: the same picks, pins and all, best first, and nothing at all while the store is hidden. Going to buy from there is `casino_store_tap(item, 'deck')`. Keep those three names.
- **Rules:** fun, not tricks: no countdowns, no "only 2 left", no made-up popularity, no pop-ups, nothing to spin or win. What Picky says is `SAYS`, 80 letters at most so a card never changes height.
- Tests: `node --test tools/casino/featured.test.mjs`, `tools/casino/run.sh store_featured`, on a lite stack `e2e/featured.mjs local` (`--items` with the real rows); live, `e2e/featured-smoke.mjs prod` (throwaway players, forgets its own taps).

**Printify's own page**, https://pickys-store.printify.me: the API can change words, prices and which picture leads (12-27: yes, `mockup-selection.json`, main one first). It can't take our photos, or change the order, theme, welcome text or footer:
republishing keeps a product's place. Those are Charlie's, in the app: https://printify.com/app/storefront/collections, "All products", drag (help.printify.com, "How do I rearrange products in my Pop-Up store?"). Don't unpublish to reorder: it could change an item's address (not tried).

**The store** is a Printify Pop-Up Store: no monthly fee, takes the cards at its own checkout, prints, ships, answers support, pays out monthly. `store.html` lists what `casino_store()` says, and goes home when it says nothing;
its two links, in the site menu on every page (with a bag, `js/nav.js`) and the last row of the casino lobby's rooms (`#cz-store`, `showStore` in `shell.js`), show only when `casino_status()` has `store`. Names, words and prices are in `~/picky-merch/print/items.json` (not here: this repo is public).

**Opening it:**
1. Charlie, on his phone: printify.com, sign up, My Stores, Add new store, Pop-Up Store, Launch. Then Store settings, Verification: name, birth date, address (it shows on customers' invoices, no PO box), SSN and bank account, straight into Printify. Store settings, order
   approval: 1 hour. Then My Profile, Connections, Generate (all scopes) and text the key.
2. `security add-generic-password -U -a drake -s CFB_PICKEM__PRINTIFY_TOKEN -w` (it asks for the key), then `node tools/casino/store.mjs go` (`go --hold` does everything but opening).
   It checks the art against Printify's print areas, makes the products, refuses anything that would leave under $1, publishes what changed, reads it all back through the API, and only then opens
   the store (never the lounge). Any step fails: it says which and nothing changes. Run it again after fixing; nothing is made twice.
   Before there's a Pop-Up Store, `store.mjs load [ID ...]` makes the products and stops (Printify won't connect a Pop-Up Store until the account has one product). `go` finds them by name and makes no second one.
   **The caps** (ids `cap-...`, 48 of them on 12-27) are many and alike, so none of them can hold up the store: one that can't be made or priced is left out by name, `check` takes a broken one out instead
   of closing, and `store.html` gives the 46 bowl hats their own shelf at the end. An item with a `pic` shows that photo on our page (put on the shop's public uploads by itself); Printify's own page shows its
   drawing of the cap, front view only. New words in `items.json` reach products already made on the next `load` or `go`; new art doesn't.
3. `node tools/casino/store.mjs check`, by hand and seldom: asks the shop whether each item is still for sale there at our price, and closes the store if not. The key lasts a year.

**The rules, read 12-27** (Printify's terms, Pop-Up Store terms, IP policy and API terms; Stripe's restricted list). None of them mentions a gambling theme in the art; Stripe's list is about games "with a monetary or material prize", which merch isn't. So with
the perk gone there's nothing to ask support. What can get an account suspended is several trademark complaints (IP policy F.3), and Printify also blocks "inspired by" designs of known brands by itself. No name in the store is a bowl, team or sponsor: keep it so, `find` words too.
The closest calls, Charlie's to pull or keep: the Pompadour cap ("has left the building", Elvis) and the Toaster Pastry cap (Pop-Tarts). On adidas things, never the adidas name or logo in the art. Printify's help pages on forbidden content and adidas prints couldn't be read by a program.

Off, at once: `tools/casino/lounge.sh close`, `off plinko`, `off rocket`, `store off`; also `status`, `preview TEAM`, `gift TEAM`, `end TEAM`.
Tests: `tools/casino/run.sh lounge`; `node --test tools/casino/lounge.test.mjs`; on a lite stack `e2e/lounge.mjs local door|drop|rocket|calm` and `e2e/store.mjs` (a made-up shop that counts every call: no order, cart, checkout or page, and every way opening can fail);
live `e2e/lounge-smoke.mjs prod`; the open store as an ordinary member on a phone, `e2e/store-smoke.mjs prod` (throwaway player, a minute, no Buy link followed), and its ads, `e2e/pitch-smoke.mjs prod`.

## Being rich: the tax, the clubs, the ladder, the tower, the prizes (2026-12-27, migrations 20261231020000 to 20261231022000)

Charlie, 12-26: "his prizes and shit make people watch", "the upper tiers really need to feel special", "tax the rich", "slightly harder as you get more money".
Six switches, `tools/casino/tiers.sh status | on|off tax|share|bonus|prizes|tower|ladder`: at once, no deploy, on whichever database the casino lives on. Off takes nothing away from anybody.

**Where it stands (12-27, 2:00 AM Central): all four are live and on.** Migrations on both databases, checked on the live site with one throwaway player (`e2e/tiers-smoke.mjs prod`).
- Finished: Tax the Rich, both clubs' new rooms (penthouse, throne room), the ladder, Picky Tower, the prize windows.
- **The tax started on 12-27 at 8:16 AM Central**, by hand, the day before it would have by itself (Charlie: "Tax the rich should start today rn"): `tiers.sh tax-start`, 500,000 each from Chuck P (14,638,327 left) and
  Ackbar (9,549,655 left, so he's out of the club and pays nothing more until he's back). The next one is the normal run, Monday 12-28, 5 AM. Chuck P had seen the old pop-up ("first bill Tuesday") six minutes before, so the corrected one was queued for him.
- Not proven on production, only on test copies: a real 5 AM charge, a real prize win, and being inside the clubs (that would take somebody's real money or login).
- Known and small: on a short phone (Safari's bars showing) Deal in the two club rooms is about 45 px under the screen, as it was before this; `adv-money.mjs` hasn't been told about newer functions and fails on that list everywhere.

**Tax the Rich** (`tax.js`, `casino_tax_*`). Worth 10,000,000 or more (wallet and felt, as the crown counts it): 500,000 a day. 100,000,000 or more, while that club is open: 1,000,000 instead. Picky keeps half; everybody under 10,000,000 gets the other half, in equal shares, as bonus bets (next).
- The pop-up comes first. It says the amount, every day, until when, and the day of the first bill, and it's also the "you moved up" note (what's harder, what you got). **Nobody is billed until a whole
  day after it was on their screen**: the first 5 AM Central at least 24 hours later. Until it's seen there is no bill at all. The big club has its own; until that one is a day old, the small rate goes on.
- `casino_tax_run()` is asked every hour by `pg_cron` ("casino-tax"). The first time at or after 5 AM decides who owes that day (`casino_tax_days`, one row a day), the other times only finish what a hand held up.
  One bill a player a day is the table's key, so reruns and two copies at once can't bill twice. A day nobody ran it is a day nobody pays; nothing is collected later in a lump.
- Only from the wallet, never the last 100,000 in it, never a bet. A hand on the table (or one touched in the last half hour): it waits, that day only.
- Under the line at 5 AM: nothing, and coming back into the club starts over with the pop-up and its free day.
- The ledger row is game `tax`. It isn't a gambling loss (big losses, records, Diamond, the Punishment and Grudge Match read bets and results), not the house's winnings (`casino_house()`), and never opens a margin
  call or a bailout (`casino_taxed_out`). "Picky collected 500,000 this morning" shows once, on the next visit.
- `tiers.sh tax-start` (`casino_tax_start()`, 20261231050000) skips the free day for everybody who's in a club that minute: today's bill now (still one a day), then every 5 AM. The pop-up still shows once and says what was
  already taken and when the next bill is. It ends when they fall out of the club; anybody who joins later has the pop-up and the free day.
- **Shared out** (20261231210000 and 20261231220000, Charlie 12-28: "Picky's rich tax should be redistributed to the rest of the league members", "Once they hit 10m they don't get any of the split tho", "Actually 50-50 but it's only in the form of
  bonus bets that they have to bet that day"). `casino_tax_split()`, at the end of every `casino_tax_run()`: half of every bill taken since the last time (`shared` in `casino_tax_cfg()`; a bill's `pot`, rounded down), split evenly, rounded down, between the
  league members with a team and a wallet who are worth **under 10,000,000** at that moment (wallet and felt). At 10,000,000 or more: nothing, taxed that day or not. Whoever paid a bill gets none of that one (taxed out of the club, they do get a share of
  the others'). Not in: test players (a zz name), and somebody under arrest. Somebody timed out, locked in Evil Picky's or mid-hand gets theirs like anybody. 500,000 between 11: 22,727 each, 249,997 in all, and Picky's cut is 250,003.
  - Picky's half, the few chips that don't divide, and all of it when nobody is under the line, leave the game: not in `casino_house()`, like the tax itself. `tiers.sh status` shows it as "Picky's cut".
  - Once a bill: `casino_tax.split_at`, and one row a bill a player in `casino_tax_shares`. A bill a hand held up is split when it comes in, between whoever is under the line then. All or nothing: if somebody's wallet is busy for half a second, the bill
    stands and the split waits for the next hour.
  - "Your bonus bets +$22,727", with a Bet them button, once, on the next visit or within a minute on an open page (not if they ran out first). The payer's own note says what Picky kept, what went out and between how many (tap it). "That's how government
    works" is Charlie's line, in both. Every place that says who gets it reads the percentage (`share`) from the server.
  - Off: `tiers.sh off share` or `off bonus` (all of the tax leaves the game again) or `off tax` (no bills, no shares). What's collected while it's off has no `pot` and is never handed out later. Same for 1,500,000 from before it went on: Chuck P 500,000
    on 12-27 and on 12-28, Ackbar 500,000 on 12-27.
- **Bonus bets** (`casino_bonus`, one row a player; `casino_bonus_bet`; `bonus.js`; 12-28). Not chips: not in the wallet, `casino_total` or `casino_riding`, so having them doesn't move the crown, Vegas or the 10,000,000 line, isn't a hand in play, and doesn't
  stop the 1,000 reload, a margin call or a bailout.
  - **Gone at the next 5 AM Central** (`casino_bonus_until`): what's left disappears, nothing runs to do it. Handed out with under 4 hours to go (only `tax-start` at night can), it's the 5 AM after. The next morning's starts from zero; a late bill's adds to that day's.
    Closing the casino doesn't stop that clock.
  - **Good on two games**, in pieces of 1 to 50,000, whatever the room's minimum: Picky's Loser Slots (the classic machine) and **one roulette spot a spin**. Both are over in one transaction, so there's nothing to cancel, take down, surrender, cash out or walk
    away from. Blackjack isn't in: splits, doubles, surrender and shared tables would each need their own rule.
  - **A win pays what the game always pays, the stake too, in real chips** (Charlie: "No you keep bonus and winnings"). A loss takes the stake. Neither game has a push or pays less than the bet, so there's no such case; a game added later that has one gives a
    push back as bonus, not chips, and pays a part payment as it is.
  - **No near-certain bet**: the stake turning into chips makes covering both sides nearly free money. So one spot, nothing next to it (not even my own chips), and the widest spot is 18 pockets of 37. Don't add a game where two bets can cover each other.
  - Ledger game `bonusbet`, only for a win. Those chips are like any others from then on. Left out like the shares: `casino_house()`, the feed, biggest wins, the Diamond and room bonus, the prize windows, the jackpots, Grudge Match, promo clocks. Every bet is
    a row in `casino_bonus_bets`.
  - The page: a row in the lobby while there's something left, and in the two games a line with Bet them, which swaps my own bet box for the bonus one. It opens on a fifth of what's left.
  - `tiers.sh off bonus`: no bonus bet goes in and nobody sees theirs. `off share` or `off tax` leave what somebody already has.
- `tiers.sh on tax` puts everybody who's in a club right then on the pop-up list; `tiers.sh tax-show "TEAM NAME"` shows it once to somebody who may be under the line, in words that are true for them ("nothing is being taken").

**The ladder** (`ladder.js`, `casino_ladder_rules`). One tougher rule a club, at your own blackjack table only, the same for everybody who plays there. On the felt before the bet, with the edge:
| | the dealer | house edge, best play | smallest bet | tax a day |
|---|---|---|---|---|
| Main floor, Vegas, every shared table | stands on all 17s | 0.34% | 1 (Vegas 5,000) | none |
| $10 Million Club | hits soft 17 | 0.54% | 100,000 | 500,000 |
| $100 Million Club | hits soft 17, no surrender | 0.63% | 1,000,000 | 1,000,000 |
- `ladder_odds.py` works the edges out (six decks, every first deal weighed exactly); 3.7 million hands through our own engine agree on the steps (0.20 and 0.28, give or take 0.02). `--check` holds the page to them.
- It's the room the bet came from, written on the deal (`state.rules`) and settled by that: changing rooms, tabs or the switch mid-hand changes nothing. Cards, reels, wheels, horses, Margin Call and Too Big to Fail are the same for everybody.

**The clubs from the inside.** `palace.js`: the $100 Million Club's throne room (`tools/casino/prizes/throne.py`), the member's name on the silver plate, the same hall behind every game. `tenm.js`: the penthouse with the member's name on the brass plate on the desk, black tables with a gold rail, black and gold cards, the same room behind every game. `rank.js`: a metal plate around the name of
everybody with 100,000 or more, wherever names show (tables, the board, who's here), and the thing they own next to it. A walk-in by somebody from the clubs is announced in gold. The dealer greets them by name (`dealer.js` CLUB_LINES).

**Picky Tower** (`tower.js`, top of the lobby). A building with its front off, one floor a casino, everybody standing on the floor their money puts them on, lit up when they're in here. Tap a floor: who's there, what you get, what's harder, how far away you are.

**The prize windows** (`prizes.js`, `casino_prize_*`). Eight ridiculous things, one of each in the whole casino. One is in the street window, one in the $10 Million Club's. Every hand, spin or roll of 100 or more is a flat 1 in 1,500 at the one in the
window of the floor you're playing on: the same for every bet size, said on the window. Win it and it's yours until somebody else wins it: by your name everywhere and on your floor. One a player a day. A thing to show off: no chips, no odds, no resale.
Hold'em, races and the sportsbook don't count (nobody can trade them back and forth).
- The draw is a trigger on `casino_results`, after the round has paid; anything wrong in it can't touch the round. The hand-over locks the window. The page only believes `casino_prizes()`, not the "somebody won" message.
- One read, `casino_prizes()`: at the start and once a minute (on the page's shared beat). It carries the tax pop-up and the ladder switch too.
- Pictures: `tools/casino/prizes/*.py` (Blender, on the PC), a 72-frame turntable each.

Tests: `tools/casino/run.sh tax tax_share bonus ladder prizes`; `tax.test.mjs`; on a lite stack `tax.mjs`, `taxshare.mjs` (a fresh stack), `bonus.mjs local slots|roulette`, `prizes.mjs` (run it without `--shots`: a screenshot hides the other page, which then misses the shout), `tenm.mjs`, `club100.mjs`. Live: `tiers-smoke.mjs prod`.

## Story games: Fourth and Long Island, Creative Accounting (2026-12-27, migration 20261231040000, `js/casino/story*.js`)

Bet, then live through a story and choose your way out: a manhunt on an island (the $10 Million Club and up) and a white-collar caper (the $100 Million Club).
Everybody else sees the cards locked, with a preview. How they work, the odds, the switches and the tests: **docs/story-games.md**. Off: `tools/casino/story.sh off hunt|caper`.

**Where it stands (12-27, early morning):** both are live and switched on since about 3:35 AM CT.
- **Finished:** both games, every scene and all 127 endings; the odds (every plan gives back exactly 96%, worked out over every state of both games); resume after a reload, a lost signal or a second tab; the locked cards with a preview; the board; sound, skip, reduced motion and a flat version for phones without 3D.
- **Checked:** the odds and repeat/tamper tests in SQL, every ending in a browser, three phone sizes, well over ten hunt runs played start to finish, several blind reviews, and a live run of both with a throwaway player.
- **Not checked:** a real iPhone (only phone-size browsers), and nobody has listened to the sounds.
- **Worth knowing:** nobody is in the $100 Million Club yet, so the caper shows as locked for everyone; two players have the chips for the hunt today. Nothing was announced and Picky posts nothing about either.

## Picky's security desk (2026-12-27, migrations 20261231000000, 20261231230000, `js/casino/backroom.js`, `tools/casino/security.sh`)

Charlie: "make sure picky is catching and punishing if anyone tries to do something that would get them kicked out of a real casino."
A small program on the Mac (com.pickem.casino-security, every five minutes, no Claude) reads the new part of the play log and the
request log. What counts as cheating and where the lines are is NOT in this repo, because the repo is public: the rules, their tests and
the dry run over all of real play are in `~/cfb-pickem-private/casino-security/` (README there). In general terms:

**Where it stands:** live since 12-27, watching from 12:46 AM CT and punishing by itself from 1:14 AM. By itself: self-declared bots, late sports bets, card counting.
On real play (14,729 rounds, 24,713 ledger rows, 13,497 signed-in requests, 10 players) those three flagged nobody; late bets had only 3 real tickets to be
tried on. Waiting for Charlie's yes, or only written down: everything else in the table. In its first minutes the "overpaid" rule was wrong about Clam (five slot jackpots
paid correctly, older than the desk's first read). Nothing was shown, taken or texted; it's fixed, tested, and case 4 is closed as a no.

| What | What happens |
|---|---|
| A program that says it's a bot trying to bet on somebody's login | by itself: the back room |
| Bets that never came from the casino page; poking at the casino's locked parts | Charlie's yes until Jan 3 (only one day of request logs to try them on), then by itself if no case was turned down |
| A sports bet that got in after kickoff or the result | by itself: called off, stake back. Already paid out: Charlie's yes |
| Doubling the bet after every loss, clearly and again and again | by itself: the bouncers come over; seen doing it: a warning, then the back room for 15 minutes (below) |
| Counting cards with the bets | by itself: one joke and a new shoe for the whole table. Never the odds, never a time-out |
| Being overpaid by a bug again and again without reporting it | Charlie's yes: exactly the extra, nothing else |
| Records that don't add up, chips passed between two players at hold'em | Charlie is told, nobody is punished |
| Inhumanly fast rounds, the Vegas gift over and over | written down only |

Never a reason: the heist, broke refills, long sessions, big bets, hot streaks, two devices, shared wifi, an even rhythm (somebody here
really clicks like that by hand). An AI in an ordinary browser that passes the human check looks like a person, and the desk says nothing about it.

**The back room** (`backroom.js`): Picky points at a screen, the fellas walk him out, and he sits on the little stool in the tall hat while
the board fills with his line. Ten minutes on the server's clock from the moment he's in the chair, then the bet he was making goes in. He
can walk out and look around; only new chips wait. A hand already dealt is finished, a running bonus clock is played out first, picks are never
touched. For a day a small "Supervised" tag is by his name on the Leaderboard: everybody sees the tag, only he sees why. The words come from the server.

**Doubling after every loss** (Charlie, 2026-12-28: "Have security warn and toss people out if they are clearly doing a sequence where they double the bet
every time they lose", migration 20261231230000). The same for everybody, him too. One or two doubles after a loss are ordinary gambling and nothing happens. What counts as clear is
private (`doubling.py` in the private folder), judged on the first bet of each round at blackjack, roulette, slots, video poker and craps: doubling down, splits, insurance and side bets
aren't a raise, and bonus bets (`casino_bonus_bets`) are never read.
- **The warning**: Picky at his screens, what he saw, "Got it". It comes between hands within a minute or at the next bet, whichever is first (`casino_case_gate`). That bet doesn't go in and no
  chips move. Tapping "Got it" is what counts as read. Charlie isn't texted.
- **The time-out**: only for bets made after he read it, and only if they are a clear run of their own. 15 minutes in the back room, no "Supervised" tag, no chips; Charlie gets the usual text. The server refuses
  one without a read warning, whatever the desk says (`casino_case_open`). After it nothing more for 12 hours (the limit below), then it starts with a warning again. A warning is used up after some hours.
- **When it looks**: after its five-minute round the desk stays for a quick look a minute, only while somebody is playing (`casino_security_bets`, one small read on the shared second). Nothing runs at a bet but the
  one lookup that was already there.
- The three-players-a-day stop doesn't apply: every time-out has its own warning in front. An undo does: from then on it only asks, until `doubling-on` again.
- **Switch:** `tools/casino/security.sh doubling-off` (a warning or time-out from it ends at once) and `doubling-on` (only play from then on counts).

**The bouncers** (Charlie, 2026-12-28: "it should be like you're in the casino doing martingale trying to hide it from the bouncers", migration 20261231234500, `js/casino/bouncers.js`).
With `bouncers-on` a clear doubler gets Tiny and Moose at the table instead of a warning straight away. They look, wander off (a donut, the phone, a nap), come back. Doubling after a loss
**while one of them looks** heats things up: first a remark, then the warning above, then the same 15 minutes. While they look away he gets away with it, and some normal bets cool it off. They leave by
themselves when he stops. The same visit for somebody who looks like they're counting cards: there it's a big jump in the bet, and being seen means the old joke and a new shoe, never a time-out.
Real cheating (bots, late sports bets, bets that skip the page, overpayments, locked parts) never goes near this.
- **The server decides** (`casino_watch`, closed to players). It draws up when they look at the start of a visit, before anything happens, and judges each round by the moment its first bet came in
  (`casino_watch_judge`, a trigger on `casino_results` that is one look at a nearly empty index for everybody else, and can never break a round). The page only draws it.
- **Fair:** he sees them turn around 3 seconds before every look. The edges of a look don't count, so a slow connection can't make a hidden bet a seen one; nor does anything before they were on his screen
  (`casino_watch_shown`) or past what his page had been told. A page that never shows them gets the plain warning and time-out from the desk.
- **On the page:** in Picky's place on the room bar with a sign (Not looking, Turning around, Watching you) and a thin frame around the screen, so nothing moves and nothing is covered; notices leave the sign
  free. Reduced motion: the same without movement. Only his own page is told (in the `casino_backroom` it reads once a minute anyway), plus one read after a round with a bigger bet.
- **Every number is private** (`PLAN` in `doubling.py`) and travels with the visit; the ones in the tests and the preview are made up.
- **Try it:** `casino.html?bouncers`, pretend bets, nothing is sent and nothing goes on anybody's record.
- **Live since 2026-12-28**, turned on together with the doubling rule.
- **Switch:** `security.sh bouncers-off` (they leave at once, doubling gets the plain warning and time-out again) and `bouncers-on`. They also need `doubling-on`. `status` shows the last visits.

**How it's held** (`casino_cases`, closed to players): one case per thing that happened, with what set it off. By itself only if punishing is
on, only for things after it was switched on, one time-out per 12 hours, 30 minutes and 24 hours at the very most, and never chips. Chips are only
ever taken on Charlie's yes, at most the case's amount, never below zero, and an undo returns exactly that. A rule Charlie says no to, or undoes, never acts by itself
again; a rule that sees three players in a day stops itself. Test players ("zz") are left out. Texts to Charlie 8 AM to 10 PM: he answers "case 3 yes", "case 3 no" or "case 3 undo".

**Switches:** `tools/casino/security.sh detect-off` (nothing is looked at, and nothing from meanwhile is judged later), `punish-off` (cases are only written
down, every time-out and tag ends at once), `status`, `show <case>`.

**The Vegas gift** used to be paid on every new trip and was collected over and over. It's at most once every 24 hours now (Las Vegas, above), so there's
nothing left to limit: `security.sh gift` is gone and `casino_security_cfg.gift_days` isn't read any more.

**Tests:** `tools/casino/run.sh security doubling bouncers`, `bouncers.test.mjs`, `e2e/backroom.mjs`, `e2e/doubling.mjs` and `e2e/bouncers.mjs` (local), and in the private folder `test_doubling.py`, `replay_doubling.py` and `replay_bouncers.py` (all of real play), `test_desk_doubling.sh <stack port>`, `test_rules.py` (a staged cheat and an honest lookalike per rule),
`test_desk.sh <stack port>` (the whole round on a local copy), `dryrun.py` (all of history, and the desk started cold at 59 moments of it), `replay_live.py` (the live
feed, reads only). On production: `e2e/backroom-smoke.mjs prod` (one zz player, cleans up). The first two and the smoke flip the same switch: one at a time per stack.
The uptime watchdog restarts the desk if it goes quiet (`casino-security`).

## What a call costs

The database is Supabase's free size: 407 MB of memory, already full, so the box swaps to disk and its disk budget is
250 operations a second. Measured 12-24: writes are nothing (0.3 MB a minute), nearly all of the disk use is swap, and it
grows with the number of API calls, whatever they do. So:

- **Count the moments, not the calls** (58 minutes of 12-25): about 130 a second with nothing calling, plus about 23 for every separate
  second of the minute in which something calls, however many call in it. Supabase's own box adds a burst of 900 to 1,900 for a
  minute about every 12 minutes, with no call of ours in it.
- **What keeps it awake is spread-out calls, not many calls** (measured 12-25, nobody on the site): the two readers on the Mac
  asking every 10 to 25 s on their own clocks held it at 190 to 360 a second; frozen for nine minutes it fell to 46 to 80.
  So everything that repeats runs on shared marks, 2 seconds past the minute and every 5, 10, 20 or 30 s from there, just
  after football's own score job (:00, :10, ...), which goes first (`toMark()`, `nextRound()` in `sportslive/logic.mjs`, the same line in `markets/run.mjs`, the bug desk), right after the minute tick.
- **Nobody on the Sports tab** (`casino_sports_state()` leaves a `page` row in `casino_sports_beat`, 2 minutes; `near` in the answers of `casino_cash_push` and `casino_mkt_push`):
  both readers say hello every 30 s, pregame prices go once a minute, and live prices are read as often as ever but sent every
  30 s, so whoever opens the tab during a game waits up to that long for live odds. Not slower: a bet or cash out waits 45 s at most, and the first one after somebody opens the tab has to make that.
  **Somebody on it**: live prices and open tickets every 5 s, a score or a pause at once, waiting cash outs every 3.
- **A casino page has one clock** (`js/casino/pulse.js`): `every(ms, fn)` runs on its 10 s beat, the same second on every phone (3 s past the readers' minute), and the background reads of one
  beat go out as one `casino_pulse()`. An open lobby made about 22 requests in 40 s, now 4. What's only nice to know (feed, meters, offers, Leaderboard, who's
  here) goes out once a minute (`BACKGROUND_MS`). A finished round asks for nothing: its answer has the balance (and, for spins, the history), and the page's minute
  asks for the rest, at once only when the chips are gone or the total crosses 100k, 1M or 10M (`canWait()` in `shell.js`). New background read: add it to
  `TOGETHER` and to `casino_pulse()`, never a new `setInterval`.
- Before adding a timer, look for one that already runs. Nothing polls from a hidden tab.
- A table where only I can change something (`solo`) checks in once a minute (blackjack; a race every 30 s) and right when a clock runs out; a
  shared one every 1.2. A table's chat waits for its poke and polls every 30 (4 when the socket is down).
- A program on the Mac asks for everything in one call a round, and slows down when nobody is around.
- Don't listen to a table with `postgres_changes`: it holds four database connections and reads the change log twice a
  second while anybody listens. Send a message from a trigger instead (`trg_tell_pages` on `all_games`).
- **Any live connection from a casino page (Realtime: who's here, a shared table) costs it too**: Supabase then holds three database connections
  and asks the database for something every 2 seconds until the last page leaves. That's the `floor` switch below.
- Watchdog: uptime service `database-disk`.
- **A restart of the Mac can bring finished jobs back** (found 12-31): `launchctl bootout` only lasts until the next restart. The three playoff text jobs, done since Dec 5, came back on 12-30
  at 8:25 PM and read every game, team and pick each minute, day and night. A job that's done now also turns itself off (`unload_agent()` in `tools/playoff-lines/playoff_lines.py`). To see who
  asks: the Management API's `analytics/endpoints/logs` (`source = 'edge_logs'`, by path and user agent).

## Switches for each part (2026-12-25, migration 20261225200000, `tools/casino/games.sh`)

**Everything is open** (Sports back since 12-25 4:33 PM CT, once the casino had its own database). That afternoon the whole place was closed 2:37 to 2:54 PM CT to save football's disk allowance, and
Charlie wanted it back at once: don't close all of it again without his word. Each part is one switch, at once, no deploy, nothing deleted.
`tools/casino/games.sh status` shows what's closed and who still has chips on a closed table.

| Part | Off | Back on |
|---|---|---|
| **The whole casino** (and the two programs that text people offers) | `games.sh close house` | `games.sh open house` |
| The Sports tab (sportsbook, in-game, cash out, big board, playoffs bet) and its two programs on the Mac | `games.sh sports-off` | `games.sh sports-on` |
| Texas Hold'em | `games.sh close holdem` | `games.sh open holdem` |
| Playing together: shared blackjack and race tables, who's here, joining a friend, table chat | `games.sh close floor` | `games.sh open floor` |
| Races, blackjack | `games.sh close race`, `blackjack` | `games.sh open ...` |
| Picky's Ten, the House Records | `fun.sh off ten`, `off records` | `fun.sh on ...` |

- The house (`casino_house(true|false)`): `casino_require_loser()` refuses everybody with nothing out. Somebody with a hand, a table or an open bet gets in, to that only. The page is one line
  and asks for nothing after it; a page that was open reloads into it. Open offers and running bonus clocks stand still (moved a year ahead, moved back on opening), and a daily streak that was
  alive at closing is alive on opening. Midnight in Aruba (Dec 31, 10 PM CT) doesn't wait.
- `casino_games_cfg` holds the switches; `casino_open_check()` refuses a new seat with a plain line, so a page opened before the cut gets it too. Whoever is sitting
  keeps playing, finishes and cashes out: the game stays open for them (`casino_closed(uid)`), and settling never looks at the switch.
- The page hears `closed` in `casino_enter()` and `casino_status()` and puts a "closed for now" line in the game's place. A page opened before a switch follows on its next load.
- Tests: `tools/casino/sql/closed_games.test.sql`, `tools/casino/e2e/closed.mjs` (LOCAL ONLY).

### What was measured (12-25, 1:40 to 3:05 PM CT, uses a second, 250 is free)

Two meters: the alert's own 15 minute readings (`/Users/Agent/uptime/logs/database-disk.tsv`), and one reading a minute, which itself asks once a minute. Windows of 8 to 17 minutes are
noisy (one or two of Supabase's own bursts of 800 to 1,900 fall in each), so take these as rough.

| When | Average | Separate moments a minute |
|---|---|---|
| Sports readers stopped, nobody playing (10 min) | 212 | 3 to 5 |
| Whole casino closed, nobody playing (16 min) | 282 | 2 to 6, some from checks of the closed page |
| Open again, nobody playing (8 min) | 275 | 1 to 6 |
| The alert's reading, nobody playing (2:47 to 3:02 PM) | 223 | |
| One player, solo blackjack, page before 12-25 2:35 PM (13 min) | 592 | 15 to 19 |
| One player, solo blackjack, page since then (17 min) | 450 | 12 to 13 |
| Two players at once, one on each page (9 min) | 677 | 11 to 20 |

- **With nobody playing it is already 210 to 280, about the refill rate.** Closing the casino did not get it clearly under 250, so what's left has to come from that floor or from moving play off this database.
- **What each cut saved**: the Sports tab and its two readers about 100 a second (317 before, 212 after). The lighter page about 140 per blackjack player (592 to 450). Hold'em, races, shared
  tables: nothing measured, hardly anybody uses them (they only cost while used). Bug desk from every minute to every 5: not measured apart.
- **Cost per kind of call**: only blackjack was measured. Roughly 23 to 27 a second for each separate moment in a minute, whatever the call is. A blackjack hand is one `casino_bj_bet` and about 1.2
  `casino_bj_act`; a slot or roulette spin is one call by design. An open page adds about 2 a minute (`casino_pulse`, and `casino_bowls` during a bowl).
- **Played in the 7 days before** (what's worth keeping): blackjack 2,974 hands by 9 or 10 people, slots 1,642 spins, roulette about 1,455, races 50, video slots 13, hold'em 11 ledger rows, sports bets 3, craps 1,
  video poker 0. On a busy day (12-22 to 12-24) somebody was playing for 190 to 340 minutes.
- Not the main cause: the live connection (Realtime). One player without it still averaged 450. It stays up for minutes after the last page that used it leaves, and the football pages use it too.
- **Not tried**: a call that skips PostgREST (an edge function or the Mac talking to Postgres through the pooler), to see whether the cost sits in PostgREST waking up or in Postgres; play decided outside this
  database with chips written once in a while; a restart of the project. (A second free project: done, see "Its own database".)

## Where the "make it more fun" and racing work stands (2026-12-27, for the morning roundup)

**Finished and live**
- Picky's Ten, a once-a-day blackjack contest with the same cards for everybody, and the House Records. No chips are paid for either, on purpose: a prize could be farmed with test accounts.
- Lobby and floor feed tidied, slot wins celebrated by their real size (a win smaller than the bet is never cheered as a win), blackjack shoe as a chapter with its history.
- Racing covered the way the big races are: four long camera shots, a still gate, one swing down the stretch, a caller who says what's happening, honest margins, winner's circle with a results board.
- Every horse's closing odds stay up the whole race, in the running order and along the bottom of the picture, favorite marked. They're the odds the tickets pay.
- The race picture graded against frames of real broadcasts (dirt, grass, sky, crowd, camera heights, motion blur, dust), and the backup picture redone with real-looking horses.
- Odds, payouts and how a race is decided are unchanged: none of this touched the racing SQL.

**Not finished, or worth knowing**
- Nobody has tried the new race on a real iPhone or listened to the sounds by ear. The real page holds 55 to 60 frames a second on a PC's built-in graphics chip, and one frame takes under 2 ms to draw in Safari's engine on a Mac.
- No footage of a post parade, the bugler, an odds board or the roses could be watched; those parts are from written descriptions.
- Old things seen on the way and left alone (the Vegas gift that came again on every climb is fixed, 12-27): the racing "leave" and bet type buttons are a little small for thumbs.
- Football's database was already using its disk faster than it refills before tonight (about 2.5 million uses of its savings left at midnight, down from 4.4 at 2 PM); the uptime watchdog texts if it runs low.
- Nothing was announced to the group.

Off switches: `tools/casino/fun.sh off ten`, `off records`; racing pictures have no switch, going back is reverting the "Racing:" commits of 12-26 and 12-27.
