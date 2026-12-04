# Picky autoresearch: the loop contract

A strict ratchet loop in the style of karpathy/autoresearch (MIT): one mutable file, one immutable grader,
keep only what measurably helps. Charlie approved it 2026-12-04. It runs overnight on its own and never asks
questions. Winners are NOT released: Charlie says "ship it" first, then the normal release path (canary +
exam lock) ships them.

## Pieces

| What | Where | Who may change it |
|---|---|---|
| Mutable target | `server/picky_prompt.py` (persona/rules head, EXAMPLES, ANSWER_REMINDER, draft SAMPLING/ANGLES, UNDERSTAND_TAIL, router BANTER_TAIL/FACT_TAIL) | the editor (one `claude -p` Opus session per round) |
| Immutable grader | `tools/autoresearch/eval.py` | nobody (chmod 444, sha256 pinned at run start, re-checked before every keep) |
| Runner | `tools/autoresearch/run_loop.py` | nobody during a run |
| Dev set | `<private>/autoresearch/dev/` = snapshot of the replay fixtures taken at run start (real-day fixtures + the flub never-twice set) | nobody |
| Held-out set | `<private>/autoresearch/heldout/` (real league asks that are in no fixture file) | nobody; the editor is denied read access and must never look for it |
| Run state | `<private>/autoresearch/runs/<stamp>/`: `results.tsv` (untracked), `run.log`, `HANDOFF.md`, `summary.json`, `text.txt` | runner |

Picky's runtime brain stays the local gemma model. The editor only edits text and params in the target. It never
writes training data, ideal replies or "reasoning" for gemma to imitate, and if Claude ever refuses something,
the loop does not reword the request to get around it.

## One round

1. **Hypothesis.** The editor reads this file, `HANDOFF.md`, the results so far and the currently failing dev
   fixtures, forms ONE falsifiable hypothesis about a general behavior ("the model drops the second half of a
   two-part question because rule 1 is far from the question"), and makes the smallest edit to
   `server/picky_prompt.py` that tests it. It ends its reply with `HYPOTHESIS: ...` and `NEXT_IDEAS: ...`.
2. **Commit.** The runner commits `exp: <hypothesis>`.
3. **Scope check.** If the commit touches any file other than `server/picky_prompt.py`, or the module no longer
   imports, it's reverted at once (`git reset --hard HEAD~1`).
4. **Hack guard.** No hardcoded answers or lookup hacks: an edit that adds a fixture's answer-key word (a proper
   noun or number from an `answers` / `must_not` key), a member's name, or a fixture question's wording is
   reverted. Fix the behavior, not the test.
5. **Screen** (cheap): replay only the best commit's failing dev fixtures, once. Fewer than 2 flipped to passing
   = discard. (An edit that only shrinks the target skips the screen; see "simpler wins".)
6. **Full eval:** the whole dev set, once, `eval.py` with a strict timeout, output appended to `run.log`.
7. **Keep or revert.** Keep only if
   - passes on the full run >= best + 2 fixtures. The noise floor is max(1 fixture, 1 std). The 3x replays on
     12-03 and 12-04 varied by 1 fixture between runs (std about 0.6), so a gain must be bigger than 1. Every
     flipped fixture has then passed twice (screen + full), which is the repeat; and
   - no fixed never-twice flub fails that passed on the best commit (hard guardrail: the flub set never
     regresses), and the replay had no error flood; and
   - `eval.py` still matches its pinned sha256 and is still read-only.
   Otherwise `git reset --hard HEAD~1`. Every round, kept or not, gets a row in `results.tsv`.
8. **Simpler wins.** When gains are equal, keep the simpler version. An edit that shrinks the target (net
   fewer lines/chars) is kept when its full run is >= best and the guardrail holds.

## Stopping

Stop at the first of: the round cap (default 40), 8 discards in a row, or the time budget. The run ends by
05:30 CT: rounds stop starting once a round plus the held-out check would no longer fit. Then, if anything was kept:
**held-out check**: replay the held-out set on the start commit and on the best commit. The loop only calls it a
win if the held-out pass rate also goes up. Equal or worse = "not proven", and nothing gets offered for
shipping.

`HANDOFF.md` is rewritten every 15 rounds and at the end: best commit, what was kept, dead ends, next ideas.
Each round's editor starts a fresh session and reads it, so its context stays small.

## Rules for the editor

- Edit only `server/picky_prompt.py`. No shell, no other files, no evals: the runner does all of that.
- One hypothesis per round. Small, testable diffs beat rewrites.
- Everything in `head()` and `EXAMPLES` is part of the shared prompt prefix: no per-user, per-minute or per-request
  text there. Keep `head(n)`'s signature and every name the module exports (`head`, `EXAMPLES`,
  `ANSWER_REMINDER`, `SAMPLING` (a list of 4 dicts), `ANGLES` (4 strings), `UNDERSTAND_TAIL`, `BANTER_TAIL`,
  `FACT_TAIL`). The JSON tails must keep asking for the same JSON keys.
- Prompt length costs speed on a 16 GB Mac mini (prefill): don't bloat it. Removing a rule that doesn't help is a
  good hypothesis too.
- Never put a fixture's answer, a member's name, a team-specific fact or a question's wording into the prompt.
  Never touch facts: the model gets facts only from LEAGUE DATA.
- House style for anything user-facing: no em dashes.

## Running it

- Nightly (scheduled): `run_loop.py --deadline 05:30` starts after picky-night has released the exam lock.
- Cancel before it starts: delete its file in `/Users/Agent/.imessage-claude/jobs/later/`. Cancel mid-run:
  `touch <private>/autoresearch/STOP` (it finishes the current step, skips the rest, still reports), or kill
  the `run_loop.py` process (its worktree keeps the last state; `git reset --hard <best>` if a round was
  mid-flight).
- Smoke test (daytime, through ollama_gate): `run_loop.py --smoke`.
