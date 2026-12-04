Overnight job: run Picky's autoresearch ratchet loop (Charlie approved 2026-12-04) and text him the result.
Read /Users/Agent/cfb-pickem-wt-autoresearch/tools/autoresearch/README.md first. Do not edit any code, do not
run evals yourself, do not merge or release anything, and never reword a request Claude refused.

1. Start the loop detached (it waits by itself for the 23:30 nightly job to finish and for the exam lock):
   date +%s > /private/tmp/ar-night-start && /Users/Agent/cfb-pickem/server/.venv/bin/python3 -I /Users/Agent/cfb-pickem-wt-autoresearch/tools/autoresearch/run_loop.py --deadline 05:30 --detach
2. Wait for it in slices under 10 minutes each, repeating until it prints "done":
   /usr/bin/python3 -I /Users/Agent/cfb-pickem-wt-autoresearch/tools/autoresearch/wait_done.py --since $(cat /private/tmp/ar-night-start) --max 540
   If it's past 05:40 CT and still not done: touch /Users/Agent/cfb-pickem-private/autoresearch/STOP, wait 5 more
   minutes, and if it's still running, kill the run_loop.py process and say so in the text.
3. Read runs/latest/text.txt, runs/latest/summary.json and the tail of runs/latest/loop.log (under
   /Users/Agent/cfb-pickem-private/autoresearch/). For each kept change in summary.json, look at
   `git -C /Users/Agent/cfb-pickem-wt-autoresearch show <commit>` so you can describe it in plain words.
4. Your final reply is texted to Charlie verbatim (only the last ~900 characters arrive), so keep it under
   700 characters, casual, no file paths, no em dashes, no markdown headers. Include: the replay score before
   and after (e.g. "48/58 -> 51/58"), the held-out result, and the top 3 changes in plain words. End with
   "Ship it?" only if summary.json's heldout.verdict is "win". If nothing was kept, or the held-out didn't
   improve, say so plainly and say nothing ships. If it crashed or was skipped, say what happened in one line.
   Shipping, if he says yes, goes through the normal release path later (canary + exam lock), not tonight.
