---
name: verify
description: Prove a change to the pick'em site, the casino or Picky works end to end before calling it done. Use before every push, release or "it's live" claim in this repo.
---

# Verify

**Done means you saw the change work in the real thing:** the page in a browser, the RPC through a real session, or
Picky answering the actual ask. Tests passing is the start. Pick the rows your change touches; run them from your own
worktree (`tools/release/mkwt.sh <dir> <ref>`), never the shared checkout.

## What to run

| Changed | Quick checks | See it work |
|---|---|---|
| Copy, styling, layout | rebuild and stamp (below) | open the page at phone and desktop width; a small tweak needs no more than this |
| Site logic (`js/`, `*.html`) | `node --test tools/*.test.mjs` | `npx serve .`, use the changed screen, no console errors |
| Picks, reveal, standings, playoffs, tiebreakers, lines (SQL) | that rule's `run.sh`: `tools/{reveal-gate,tiebreaker-lock,playoff-tiebreakers,playoff-autopilot,pick-progress,espn-orientation}/run.sh`; `tools/bowlmania/run.sh` | the page as a member and signed out |
| Casino | `node --test tools/casino/*.test.mjs`; `tools/casino/run.sh <name>` (one `tools/casino/sql/<name>.test.sql`); all of it: `tools/casino/test-all.sh` | the feature's `tools/casino/e2e/<name>.mjs` on a lite stack |
| The bug desk (`tools/bugs/`) | `tools/casino/run.sh bugs`; `python3 tools/bugs/test_bugs.py --box` | `tools/bugs/rehearse.py start`, `work`, `rollback` (real models, private copy), then `tools/bugs/install.sh` |
| Odds or payouts | the casino row plus `tools/casino/test-all.sh --long` | the result line, ledger and balance agree |
| Picky (`server/`) | `tools/release/alltests.sh <worktree> test_<area>.py ...`; routing: `server/.venv/bin/python3 -I server/eval/lane_table.py check` | ask the real question on a side sidecar (`server/eval/genius/side.sh`), and again after release |

A new rule or a fixed bug gets a test that fails without the change. `docs/casino.md` names the tests for each casino
feature; `server/eval/README.md` covers Picky's exams.

**CSS and cache stamps:** `npm run css && npm run stamp`, commit what changes. CI fails without it.

**Casino in a browser** (private throwaway stack; pick a free port, stop only your own):

```bash
(cd tools/casino && npm ci); (cd tools/casino/e2e && npm install --no-package-lock)   # once per worktree
node tools/casino/e2e/lite-stack.mjs --port 8871 --root $PWD &          # wait for "ready"; needs are in its header
source /tmp/czlite/8871/env.sh
node tools/casino/e2e/<name>.mjs local --base $BASE --shots /tmp/shots  # then look at the screenshots
```

`layout.mjs` (fits a small iPhone) and `notice.mjs` (nothing covers the game) apply to any casino screen change.
Realtime presence works only on production: `presence-smoke.mjs prod`.

## Picky

- Test traffic carries `X-Picky-Test` (`eval/run.py`, `eval/ask.py` and `canary.py` do it), so members come first and
  nothing is saved. Model work goes through `server/ollama_gate.py`, one runner at a time. Never test in a real chat.
- Ship only with `tools/release/release.sh`, detached (`nohup`; the suite takes 8 to 10 minutes). It refuses new
  failures, runs a canary and rolls itself back. Live is `/Users/Agent/picky-live`, so merged is not live.

## After it ships

- Site: push to `main`, then load the live page. Pages caches for up to 10 minutes.
- Picky: the release log ends in success, `/usr/bin/python3 -I server/canary.py` passes, and the original ask now gets
  the right answer.
- Casino on production: only `*-smoke.mjs prod` and `leaderboard.mjs prod`, which use throwaway "zz" players and clean
  up. Treat every other script as local only.

## Never

- Run a LOCAL ONLY script against production, crown a Lord, force a jackpot, or bet, spin or claim as a real player.
- Skip, loosen or delete a check to go faster. Save time by rerunning only what failed and running independent checks
  side by side (about 3 at once on this Mac).
- Call a failure "pre-existing" without running the same check on `origin/main`. If it is, say so in the report.

## Report

What you ran, what you saw (screenshot, reply or row), and anything you couldn't check.
