#!/bin/zsh
# The model-free suite (moved into the repo 2026-11-17, review R4; was /Users/Agent/picky-keeper-tools/alltests.sh).
#   alltests.sh <worktree>
# Every server/test_*.py except the live-model ones, plus eval/run.py --no-model and the watcher's own tests.
# Prints "FAILS: none" or "FAILS: <names>"; exit 0 only when nothing failed. Logs: /tmp/kt-<worktree name>-*.log
WT=${1:A}
cd $WT/server || exit 2
PY=./.venv/bin/python3
TAG=$(basename $WT)
# test /group and GATE calls mark "live texts": keep them out of the real /tmp/picky-live, where every one would
# pause the box's background model work for the gate's quiet period (ollama_gate, 2026-12-01)
export PICKY_LIVE_FLAG_DIR=$(mktemp -d /tmp/picky-live-test.XXXXXX)
export PICKY_GATE_QUIET=0  # the quiet period is tested in test_ollama_gate; elsewhere it only slows preemption tests
# ... and the gate's low slot too (eval/run.py --no-model already does this): on the real /tmp/picky-ollama-low.lock a
# test's side stream queued behind whatever real background runner held it (picky-night's replay runs next to this
# suite), so test_live_flag timed out "flaky" and the suite's gate tests could hold up real gated work (2026-12-03)
export PICKY_LOW_LOCK=$PICKY_LIVE_FLAG_DIR/low.lock
# rationed + armed one-shot bits (rare_bits): a test reply must never spend the live budget or a live armed bit
# (2026-12-03: test_router's TG recall answer fired TG's armed line during the release suite)
export PICKY_BITS_STATE=$PICKY_LIVE_FLAG_DIR/bits.json PICKY_ARMED_BITS=$PICKY_LIVE_FLAG_DIR/armed.json
export PICKY_COLD_OPEN=$PICKY_LIVE_FLAG_DIR/cold_open.json  # nor the armed voice cold open (voice.py)
fails=()
for t in test_*.py; do
  case $t in test_grounding.py|test_e2e.py) continue;; esac
  PICKY_NO_ANTHROPIC=1 $PY -I $t > /tmp/kt-$TAG-$t.log 2>&1 || fails+=$t
done
for t in ../tools/picky-imessage/test_*.py; do
  /usr/bin/python3 -I $t > /tmp/kt-$TAG-$(basename $t).log 2>&1 || fails+=$(basename $t)
done
$PY -I eval/run.py --no-model > /tmp/kt-$TAG-nomodel.log 2>&1 || fails+=eval-no-model
# import-linter contract (server/.importlinter): live modules never import eval / flub_loop / test code. Runs from
# its own venv next to the shared one (pip install -r server/requirements-lint.txt), never the live venv.
LINTPY=${$(git -C $WT rev-parse --path-format=absolute --git-common-dir):h}/server/.venv-lint/bin/python3
$LINTPY -I $WT/tools/release/import_contract.py $WT > /tmp/kt-$TAG-imports.log 2>&1 || fails+=import-contract
echo "FAILS: ${fails[*]:-none}"
[ ${#fails} -eq 0 ]
