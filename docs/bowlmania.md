# Picky's Bowl Mania

`bowlmania.html`: an opt-in side contest for bowl season, open to any league member and pitched at the
players knocked out of the pool playoffs. Built 2026-12-12.

## Rules (as Charlie set them)

- Nobody is signed up automatically. You tick "$30 buy-in, pay Charlie before joining, winner take all" and press
  Join. The site takes no payment; the commissioner marks each entrant paid (only the commissioner sees paid/unpaid).
- Pick the winner of every non-CFP FBS bowl, **straight up** (the main pool is against the spread; Bowl Mania is not).
  CFP games (first round, quarterfinals, semis, title) are not part of it; they only show in the
  "Meanwhile in the Playoff" strip.
- Each game locks at its own kickoff. Other people's picks for a game show only once it has kicked off.
- Most wins takes it. Tiebreak 1: Picky's Casino balance, live during bowl season and frozen when the last bowl goes
  final. Tiebreak 2: a coin flip, done once at the same moment: the seed is
  `bowlmania:<season>:<last game id>:<away pts>-<home pts>`, each entrant's coin is
  `sha256(seed || ':' || team_id)`, and the lowest hash ranks first. The page shows the seed and every hash, so
  anyone can recheck it.

## Where things live

| Piece | File |
|---|---|
| Tables, RLS, RPCs, grading, finalize (pg_cron every minute) | `supabase/migrations/20261213050000_bowlmania.sql` |
| Bowl list from ESPN (postseason, groups=80); adds missing bowls to `all_games` | `tools/bowlmania/sync.py`, LaunchAgent `com.pickem.bowlmania-sync` (15 min, runs the live tree `/Users/Agent/picky-live`) |
| Page | `bowlmania.html`, `js/bowlmania/page.js`, `css/bowlmania.css` |
| Per-bowl Picky costumes and gags (data table; unknown bowls get a default) | `js/bowlmania/themes.js`, `js/bowlmania/art.js` |
| "You're out of the playoffs" nudge (leaderboard + casino) | `js/bowlmania/nudge.js`, wired in `js/nav.js` |
| CFP bowl costumes on the Make Picks cards | `js/bowlmania/cfpCards.js`, called from `picks.html` |
| Picky's facts (`bowl_mania` tool + classic-path note) | `server/bowlmania.py` (`PICKY_BOWLMANIA=0` turns it off) |

Grading reads finals from `all_games` (the same score feed as the pool), using points, not the ATS `winner` column.
A game can be voided by the commissioner (`bowlmania_set_void`) if a bowl is cancelled.

## Tests

- SQL: `tools/bowlmania/run.sh` (throwaway Postgres): opt-in, locks, RLS reveal, one pick per game, grading,
  tiebreaks, finalize once.
- JS: `node --test tools/bowlmania/logic.test.mjs`.
- Mobile e2e (local stack only): `tools/bowlmania/e2e/local-setup.sh`, then
  `cd tools/casino/e2e && node ../../bowlmania/e2e/bowlmania.e2e.mjs`.
- Picky: `server/test_bowlmania.py`.
