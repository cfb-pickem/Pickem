#!/bin/zsh
# The model-free suite (moved into the repo 2026-11-17, review R4; was /Users/Agent/picky-keeper-tools/alltests.sh).
#   alltests.sh <worktree> [name ...]
# Every server/test_*.py except the live-model ones, plus eval/run.py --no-model and the watcher's own tests.
# With names (test_x.py, eval-no-model, import-contract), only those: picky-night's one-test re-run uses this so a
# re-run gets the same env as the suite. Prints "FAILS: none" or "FAILS: <names>"; exit 0 only when nothing failed.
# Logs: /tmp/kt-<worktree name>-*.log
WT=${1:A}
only=(${@:2})
want() { (( ${#only} == 0 || ${only[(Ie)$1]} )) }
cd $WT/server || exit 2
PY=./.venv/bin/python3
TAG=$(basename $WT)
# the suite tests the code's defaults, whoever calls it: drop the live chat plist's flags (read from the plist, so a
# new one can't slip in) and the side marker. picky-night imports eval/run.py in-process, which copies the plist env
# into its own os.environ (PICKY_FACT_PACK/EMBED/BM25=1 since 12-02, PICKY_SIDE=1), and every child inherited it:
# test_fact_pack, test_burst_load, test_fact_miss_banter, test_flag_flub ... went red on the night only (2026-12-04).
# Tests that import group_chat / eval/run.py still copy the plist themselves, as they do on the live box.
for k in ${(f)"$(/usr/bin/python3 -I -c 'import plistlib,pathlib,sys
p = pathlib.Path.home() / "Library/LaunchAgents/com.pickem.chat.plist"
print("\n".join(k for k in (plistlib.loads(p.read_bytes()).get("EnvironmentVariables") or {}) if k != "PATH") if p.exists() else "")' 2>/dev/null)"} PICKY_SIDE PICKY_NONBOOSTER_JOB; do
  unset $k
done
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
export PICKY_CROWN=0  # nor tonight's real casino Lord: tone tests mean Chuck P's treatment (test_crown sets its own)
export PICKY_EVIL=0  # nor the live Evil Picky list (test_evil sets its own)
export PICKY_BITS=off  # nor Picky's own bits: no test may start a real preview job (auto_bits.py)
export PICKY_HANGOVER=off  # nor New Year's Day's hangover flavor on every reply (hangover.py; test_hangover sets its own)
export PICKY_BRAIN_STATE=$PICKY_LIVE_FLAG_DIR/brain.json  # model defaults stay gemma's whatever live runs (brain.py, 12-08)
fails=()
for t in test_*.py; do
  case $t in test_grounding.py|test_e2e.py) continue;; esac
  want $t || continue
  PICKY_NO_ANTHROPIC=1 $PY -I $t > /tmp/kt-$TAG-$t.log 2>&1 || fails+=$t
done
for t in ../tools/picky-imessage/test_*.py; do
  want ${t:t} || continue
  /usr/bin/python3 -I $t > /tmp/kt-$TAG-$(basename $t).log 2>&1 || fails+=$(basename $t)
done
if want eval-no-model; then
  $PY -I eval/run.py --no-model > /tmp/kt-$TAG-nomodel.log 2>&1 || fails+=eval-no-model
fi
# import-linter contract (server/.importlinter): live modules never import eval / flub_loop / test code. Runs from
# its own venv next to the shared one (pip install -r server/requirements-lint.txt), never the live venv.
LINTPY=${$(git -C $WT rev-parse --path-format=absolute --git-common-dir):h}/server/.venv-lint/bin/python3
if want import-contract; then
  $LINTPY -I $WT/tools/release/import_contract.py $WT > /tmp/kt-$TAG-imports.log 2>&1 || fails+=import-contract
fi
echo "FAILS: ${fails[*]:-none}"
[ ${#fails} -eq 0 ]
