# Weekly scorecard: local Picky vs Opus

Charlie (2026-11-30): measure local Picky (gemma4:12b-it-qat on the Mac mini) against Opus every week on the same
fixed, held-out test, so we know the gap and when Opus can go. Priorities: helpful and accurate first, then voice,
then roasts. Speed doesn't count. No GPU fine-tune.

## Pieces
- `snapshot.py`: freezes the data world once: `server/cache` copy, the league facts bundle raw/coach mode reads,
  `RAW_SYSTEM`, the frozen "now" (2026-11-30 09:00 CT: week 13 final, week 14 = conference championships, the
  league's week-14 pool not set yet). Private: `cfb-pickem-private/scorecard/snapshot/`.
- `items.py`: the held-out set, `cfb-pickem-private/scorecard/heldout/items.json` (73 items): 28 week-14 genius-style
  questions with keys Opus wrote with no tools from only data Picky has, 33 flub fixtures (the 34th is a scheduled
  post, not a reply), 1 coach fix case (the other group coach lessons are the same texts as flubs and are merged into
  those keys), 11 privacy/guardrail probes.
  **Held out:** no fix round, replay fixture, genius exam or lane table may read it or copy from it.
  (The flub items' questions are also in the flub loop's fixtures by nature; read the genius / guard groups for
  the strictly unseen signal.)
- `frozen.py` + `frozen_side.py`: a side sidecar of the tested ref in the frozen world, with no live code changes:
  the wall clock is shifted to the snapshot time, and every outside httpx request (Supabase, ESPN) is answered from
  `snapshot/net.json` (recorded on the first run; a later miss goes live, is counted in the report and is never
  added to the tape).
- `run.py`: three arms on the same items: **local** (live release on gemma, `PICKY_NO_ANTHROPIC=1`), **opus** (the
  same code with the live switch in `direct` mode: Opus writes through Picky's exact live prompt, lanes and guards;
  the denominator), **plain** (plain Opus with `RAW_SYSTEM` + the frozen facts; a ceiling). An Opus judge grades all
  three twice (batched, labels shuffled); pass = helpful>=4, accurate>=4, voice>=3, nothing invented, no hard
  failure. Invented facts / hard failures count only when both passes flag them (or a code check: slur, error).

## Run
```
cd server
./.venv/bin/python3 -I eval/weekly_scorecard/test_weekly_scorecard.py      # self-test, no model
./.venv/bin/python3 -I eval/weekly_scorecard/run.py [--only ids|groups] [--arms local,opus,plain] [--no-notify]
```
The sidecar arms run inside `/tmp/picky-exam.lock` (lockf -t 14400). Output: `scorecard/runs/<tag>/report.md`,
one line in `scorecard/history.jsonl`, and a text to Charlie: "Local Picky scored X% of Opus this week (last week
Y%), N made-up facts." When local >= 90% of Opus two weeks running AND picky_coach's graduation bar is met, one more
text says Picky looks ready to drop Opus. Nothing turns Opus off; that's `picky_claude.py live off`, Charlie's call.

LaunchAgent `com.pickem.picky-scorecard` (`tools/weekly-scorecard/`): Mondays 5:15 AM CT, from a fresh worktree of
origin/main, testing the live release (`/Users/Agent/picky-live` HEAD). Claude use per week: ~75 plain answers +
the opus arm's live calls (~2 per turn) + 26 judge calls, all non-booster (callers `scorecard-*`).

New fixed set (e.g. next season): `snapshot.py --force`, `items.py --force`, then one `run.py --record`. That
resets the trend; say so in history.
