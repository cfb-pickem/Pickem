# Story games: bet, then live through it

Two games on one engine (2026-12-27, Charlie: "the most dangerous game that's for the $10m or $100m").

| Game | Key | Opens at | In one sentence |
|---|---|---|---|
| Fourth and Long Island | `hunt` | the $10 Million Club (the 100M club too) | You fall off a boat, and a bored Count hunts his dinner guests. |
| Creative Accounting | `caper` | the $100 Million Club | You borrowed forty million from Picky's casino, and the audit is at nine. |

You bet, a scene plays, and you choose: every choice shows its real chance and exactly what you'd hold if it works. Win and you hold more.
A bad break costs you part of it and something you're wearing. Caught and the house keeps the bet. After the first choice you can take the
money at every stop, or push on. The hunt is up to six scenes, the caper up to five; a full run is about a minute, two if you read everything.
The hunt's premise is Richard Connell's 1924 story; the people, words, island and pictures are ours. In both, the one in trouble is the player.

## What makes the tenth run different
- **Nights**: six in the hunt (fog, moon, storm, cold, soup, calm), five in the caper. Each moves the chances of some choices, and some choices only exist on some nights.
- **Routes**: a choice leads to a kind of place, and the place is drawn from the ones you haven't seen this run. The caper opens in one of four places after your first run.
- **Things you carry** open choices later on (a dog, a rope, a crab who is CEO).
- **Secrets**: a few choices aren't on the list. Something in the picture looks odd; tap it. Missing one costs nothing but the story.
- **Endings to collect**, each with its own picture: nine ways out of each, 64 ways to be caught on the island and 45 at the office. The map at the end keeps every trail you've walked (on that phone only).
- **The board**: the biggest escape by multiple, so a small bet can lead it. Everybody can read it, only the club can get on it.

## How it stays fair
- All numbers are in `js/casino/storyOdds.js`. A choice names only its chances; what it pays is worked out so the choice is worth exactly what you hold.
  The house takes 4% once, on the first choice. So **every plan gives back 96%**: careful, reckless, leaving early or never. There is no best play and no trap.
- `tools/casino/story.test.mjs` walks every state of both games (151,000 and 10,000): best play 0.960000, worst play 0.960000. Longest shots: 2,771x and 464x.
- Postgres holds its own copy of the numbers (`casino_story_book()`), and draws at the moment of the choice, so there is no future to leak. After a change: `node tools/casino/gen-story.mjs`. Once live, a change to the numbers needs a new migration.
- "He checks 2 of the 5" is drawn after you choose, and the picture shows the places really drawn. Nothing is ever staged to look close.
- The share in "10 in 100 get out that way" is worked out from the run's own chances.

## The server (migration 20261231040000)
- `casino_story_state()` what's open, your run, your endings, the board. `casino_story_bet(game, bet)`, `casino_story_act(run, step, choice, pick)`, `casino_story_leave(run, step)`.
- **One write a choice**: the run is one row in `casino_rounds`. The page never polls. About four to seven calls a run.
- The step number makes every move safe to repeat: a second tab, a retry or a lost answer gets the outcome already drawn. Leaving twice pays once.
- The club is checked when a run starts. A run already going always finishes, whatever happens to your chips or the off switch.
- Bets follow the room (100,000 or 1,000,000 at least). Over a trillion is refused, so the longest shot stays a safe number.
- Starting goes through `casino_require_loser()` and the door like every game. One `casino_result_log()` row a run. The crown rules are untouched.

## The page
`storyDoor.js` (2 KB) is the lobby card: play it, or look at it locked with a preview. Everything else loads on the first tap: about 135 KB a game, compressed, and no video or models.
`story.js` is the game's screen, `storyStage.js` the director, `storyGl.js` the renderer (WebGL2, no library), `storyCast.js`/`storyKit.js`/`storySet.js` the bodies and shapes, `storySound.js` every sound (made in the browser).
Each game adds `<game>Book.js` (every word), `<game>Sets.js` (places), `<game>Play.js` (who stands where, getting there), `<game>Acts.js` (every outcome and ending), `<game>Show.js` (what the engine loads).
- Taps skip any scene. Sound follows the casino's mute. Reduced motion cuts straight to the pictures. No WebGL2, or a phone that can't keep up: the same game as a picture book (`img/story/`).
- It watches its own frame rate and turns the picture down before it stutters.
- To try things: `localStorage['cz-story-flat'] = '1'` (picture book), `localStorage['cz-story-gear'] = '0'..'3'` (picture quality).

## Switches
`tools/casino/story.sh status`, `on hunt`, `off hunt`, `on caper`, `off caper`. At once, no deploy.

## Tests
- `node --test tools/casino/story.test.mjs`; `tools/casino/run.sh story` (every choice, night and thing: worth, repeats, tampering, leaving, the clubs); `run.sh story_runs` (1,800 random runs through the real calls, the draws themselves, the four openings).
- `tools/casino/e2e/story.mjs local --game hunt|caper [--only doors,door100,ends,caught,safe,sizes,flat,still]` on a lite stack: every way out and every way to be caught, reloads, two tabs, a lost answer, three phone sizes.
- `tools/casino/e2e/story-smoke.mjs prod`: one throwaway player, let past the club doors, plays both and is removed. Works with the games off.
