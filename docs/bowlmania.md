# Picky's Bowl Mania

`bowlmania.html`: an opt-in side contest for bowl season, open to any league member and pitched at the
players knocked out of the pool playoffs. Built 2026-12-12; against the spread since 2026-12-13.

## Rules (as Charlie set them)

- Nobody is signed up automatically. You tick "I've paid Clam the $30 buy-in" under the notice "$30 buy-in, pay
  Clam before joining, winner take all" and press Join. Clam is the league member who holds the money. The site
  takes no payment and tracks none (Charlie, 2026-12-13: no paid toggle for anyone). `bowlmania_paid` and
  `bowlmania_set_paid` are still in the database, unused (the RPC is closed to the API).
- Pick every non-CFP FBS bowl **against the spread**. CFP games (first round, quarterfinals, semis, title) are not
  part of it; they only show in the "Meanwhile in the Playoff" strip.
- **The line.** Same source as the pool: `all_games.line` (home team's number), written by `sync_espn_lines()`.
  A Bowl Mania bowl's line keeps tracking ESPN until **12:00 PM CT the day before its kickoff**
  (`bowlmania_line_lock_at`), then `bowlmania_lock_lines()` copies it into `bowlmania_games.line` and a trigger
  refuses any later change. The pool's other rules carry over: no line at the deadline = the first line published
  afterwards; still none at kickoff = a pick'em. A daily `bowlmania-lines-noon` cron run (11:50 CT) refreshes lines
  for the next two days just before the lock. Pool games keep their Tuesday 11:00 lock.
- **Picks before the lock.** You can pick any time until kickoff. Every pick is graded against the locked line,
  whenever it was made. The page shows the current line as "Not final · locks <day> noon CT" until then.
- **Pushes.** Handled the pool's way: the half-point trigger (`half_point_line()`) is on the frozen column too, so
  every line ends in .5 and a push can't happen. The cover rule is `set_winner_on_final()`'s:
  home covers iff HomePts + line > AwayPts.
- **Lock and reveal = the pool's.** A pick locks when `picks_open_for_game()` says the game is closed (a bowl is
  postseason, so its own kickoff). Other people's picks show when `picks_revealed_for_game()` says so (the same
  kickoff). One deliberate difference: the commissioner is not exempt, because he plays too.
- Most covers takes it. Tiebreak 1: Picky's Casino balance, live during bowl season and frozen when the last bowl goes
  final. Tiebreak 2: a coin flip, done once at the same moment: the seed is
  `bowlmania:<season>:<last game id>:<away pts>-<home pts>`, each entrant's coin is
  `sha256(seed || ':' || team_id)`, and the lowest hash ranks first. The page shows the seed and every hash, so
  anyone can recheck it.

## Where things live

| Piece | File |
|---|---|
| Tables, RLS, RPCs, grading, finalize (pg_cron every minute) | `supabase/migrations/20261213050000_bowlmania.sql` |
| ATS: frozen line, noon-day-before lock (in `sync_espn_lines` too), `bowlmania_slate`, pool lock/reveal reuse, no paid | `supabase/migrations/20261213150000_bowlmania_ats.sql` |
| Bowl list from ESPN (postseason, groups=80); adds missing bowls to `all_games` | `tools/bowlmania/sync.py`, LaunchAgent `com.pickem.bowlmania-sync` (15 min, runs the live tree `/Users/Agent/picky-live`) |
| Page | `bowlmania.html`, `js/bowlmania/page.js`, `css/bowlmania.css` |
| Per-bowl Picky costumes and gags (data table; unknown bowls get a default) | `js/bowlmania/themes.js`, `js/bowlmania/art.js` |
| "You're out of the playoffs" nudge (leaderboard + casino) | `js/bowlmania/nudge.js`, wired in `js/nav.js` |
| CFP bowl costumes on the Make Picks cards | `js/bowlmania/cfpCards.js`, called from `picks.html` |
| Picky's facts (`bowl_mania` tool + classic-path note) | `server/bowlmania.py` (`PICKY_BOWLMANIA=0` turns it off) |

Grading reads finals from `all_games` (the same score feed as the pool) and the frozen `bowlmania_games.line`, not
the pool's `winner` column (that trigger only fires on pool games). A final whose line isn't frozen yet isn't graded
until the cron job freezes it. `bowlmania_games_state()` is the old straight-up view, left in place unused.
A game can be voided by the commissioner (`bowlmania_set_void`) if a bowl is cancelled.

## Tests

- SQL: `tools/bowlmania/run.sh` (throwaway Postgres, loads the pool's real line/lock/reveal migrations): opt-in,
  locks, RLS reveal, one pick per game, ATS grading, tiebreaks, finalize once (`sql/bowlmania.test.sql`); the
  noon-day-before lock, frozen line, half-point/push rule, early picks graded on the locked line, and the line
  sync's two deadlines against a fake ESPN (`sql/lines.test.sql`).
- JS: `node --test tools/bowlmania/logic.test.mjs`.
- iPhone check without a Supabase stack: `tools/bowlmania/e2e/ats-mobile.sh` builds board JSON from the real
  migrations (`e2e/ats-fixture.sql`), then runs `e2e/ats-mobile.e2e.mjs` on the Windows PC (`ssh pc`) with every
  Supabase call answered from it. Screenshots in /tmp/bm-ats/shots.
- Full mobile e2e (local Docker stack only): `tools/bowlmania/e2e/local-setup.sh`, then
  `cd tools/casino/e2e && node ../../bowlmania/e2e/bowlmania.e2e.mjs`.
- Picky: `server/test_bowlmania.py`.
