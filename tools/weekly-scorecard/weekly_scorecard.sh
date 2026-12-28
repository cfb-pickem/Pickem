#!/bin/zsh
# Weekly scorecard: local Picky vs Opus on the fixed held-out set (LaunchAgent com.pickem.picky-scorecard,
# Mondays 5:15 AM CT). Runs the runner from a fresh detached worktree of origin/main (never from a checkout
# someone may be editing), texts Charlie the result, cleans up. See server/eval/weekly_scorecard/README.md.
set -u
REPO=/Users/Agent/cfb-pickem
CODE=/private/tmp/picky-scorecard/code
LOG=/Users/Agent/cfb-pickem-private/scorecard/weekly.log
NOTIFY=(/usr/bin/python3 -I /Users/Agent/picky-marathon/wit_eval.py notify)
ARGS=()
[[ -n ${SCORECARD_QUIET:-} ]] && { NOTIFY=(echo "quiet, not texted:"); ARGS=(--no-notify); }  # a repair re-run
exec >> $LOG 2>&1
echo "== $(date '+%Y-%m-%d %H:%M')"
mkdir -p ${CODE:h}
git -C $REPO fetch -q origin 2>/dev/null || echo "fetch failed; using the last fetched origin/main"
git -C $REPO worktree remove --force $CODE 2>/dev/null; rm -rf $CODE; git -C $REPO worktree prune
git -C $REPO worktree add -q --detach $CODE origin/main || { $NOTIFY "Picky's weekly local-vs-Opus scorecard couldn't start this week (git worktree failed)."; exit 1; }
cd $CODE/server && $REPO/server/.venv/bin/python3 -I eval/weekly_scorecard/run.py $ARGS
RC=$?
cd /; git -C $REPO worktree remove --force $CODE; git -C $REPO worktree prune
echo "rc=$RC"
case $RC in
  0|3) ;;
  2) $NOTIFY "Picky's weekly local-vs-Opus scorecard was skipped this week: Claude wasn't available for the judge." ;;
  *) $NOTIFY "Picky's weekly local-vs-Opus scorecard failed this week (rc $RC); details in cfb-pickem-private/scorecard/weekly.log." ;;
esac
exit $RC
