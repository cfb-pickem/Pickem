# Picky autoresearch (ratchet loop)

A strict keep-only-what-helps loop for Picky's prompt, after karpathy/autoresearch (MIT). Built and approved
2026-12-04. **The contract is [program.md](program.md)**; this page is how to run it.

- Mutable target: `server/picky_prompt.py` (persona/rules head, EXAMPLES, ANSWER_REMINDER, draft SAMPLING/ANGLES,
  UNDERSTAND_TAIL, router BANTER_TAIL/FACT_TAIL). It was moved there byte-for-byte; chat.py, picky_brain.py and
  router.py re-export the names.
- Immutable grader: `eval.py` wraps `server/real_replay.py run` (a side sidecar per run, inside
  `/tmp/picky-exam.lock`, PICKY_GROUP_EXAM=1 so ollama_gate yields to live texts) using a frozen grader worktree
  (`GRADER_REF`). Prints `metric: <pass rate>` plus `flub_fixed_pass`, latency, failing ids.
- Runner: `run_loop.py` (one fresh `claude -p` Opus editor per round with Read/Edit only, no shell).
- Private data (never in this repo): `/Users/Agent/cfb-pickem-private/autoresearch/`
  - `heldout/fixtures-heldout.json`: 12 real league asks that are in no replay fixture (the editor is denied reads)
  - `runs/<stamp>/`: `results.tsv`, `run.log`, `loop.log`, `HANDOFF.md`, `summary.json`, `text.txt`, `dev/`
    (the night's fixture snapshot), `driver-NN.txt`
  - `calibration.json`: measured run times the time budget uses

Timing (measured 12-04): one full dev replay of 58 fixtures is about 40 minutes (the 21 full-brain fixtures are
~95 s each), so a night fits a baseline plus several cheap screens and a couple of full evals. The 3x nightly
replays vary by about 1 fixture between runs, so a keep needs +2 fixtures.

## Run / cancel

```sh
cd /Users/Agent/cfb-pickem-wt-autoresearch
/Users/Agent/cfb-pickem/server/.venv/bin/python3 -I tools/autoresearch/run_loop.py --deadline 05:30   # the night
/Users/Agent/cfb-pickem/server/.venv/bin/python3 -I tools/autoresearch/run_loop.py --smoke            # daytime check
/Users/Agent/cfb-pickem/server/.venv/bin/python3 -I tools/autoresearch/eval.py --set dev --ref HEAD   # one eval
```

- Scheduled nights go through `delegate_later.py --at 01:45 --prompt-file tools/autoresearch/night_prompt.md`
  (the delegate starts the loop detached, waits with `wait_done.py`, then texts Charlie the result).
- Cancel before start: delete the file in `/Users/Agent/.imessage-claude/jobs/later/`.
- Stop mid-run: `touch /Users/Agent/cfb-pickem-private/autoresearch/STOP` (finishes the current step, still reports).
- Don't edit or commit in this worktree while a run is going: rounds commit and `git reset --hard` here.

## Shipping a winner

Never automatic. Charlie answers the morning text; if he says ship it, cherry-pick the kept `exp:` commits (and the
picky_prompt.py move, f9cfcad) onto main and ship through the normal release path (canary + exam lock).
