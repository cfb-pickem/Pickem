#!/bin/zsh
# The model-free suite (moved into the repo 2026-11-17, review R4; was /Users/Agent/picky-keeper-tools/alltests.sh).
#   alltests.sh <worktree> [name ...]
# Every server/test_*.py except the live-model ones, plus eval/run.py --no-model and the watcher's own tests.
# With names (test_x.py, eval-no-model, import-contract), only those: picky-night's one-test re-run uses this so a
# re-run gets the same env as the suite. Prints "FAILS: none" or "FAILS: <names>"; exit 0 only when nothing failed.
# Logs: /tmp/kt-<worktree name>-*.log; what ran, seconds and exit code of each: /tmp/kt-<worktree name>-ran.txt
# PICKY_SUITE_JOBS files run at a time (default 3; 1 = one after another), then SERIAL ones alone (2026-12-23: the
# suite took an hour one by one). A file that left no exit code (killed, never started) is a failure.
if [ "$1" = __one ]; then  # __one <name> <file>: one file with its own flag dir, called by the pool below
  name=$2 f=$3 t0=$SECONDS
  # test /group and GATE calls mark "live texts": keep them out of the real /tmp/picky-live, where every one would
  # pause the box's background model work for the gate's quiet period (ollama_gate, 2026-12-01)
  export PICKY_LIVE_FLAG_DIR=$SUITE/$name.live
  d=$SUITE/$name.d  # its own locks and state: never in the flag dir, where any new file reads as a live text (5 min)
  mkdir -p $PICKY_LIVE_FLAG_DIR $d
  # ... and the gate's low slot too (eval/run.py --no-model already does this): on the real /tmp/picky-ollama-low.lock
  # a test's side stream queued behind whatever real background runner held it (picky-night's replay runs next to this
  # suite), so test_live_flag timed out "flaky" and the suite's gate tests could hold up real gated work (2026-12-03)
  export PICKY_LOW_LOCK=$d/low.lock
  # rationed + armed one-shot bits (rare_bits): a test reply must never spend the live budget or a live armed bit
  # (2026-12-03: test_router's TG recall answer fired TG's armed line during the release suite)
  export PICKY_BITS_STATE=$d/bits.json PICKY_ARMED_BITS=$d/armed.json
  export PICKY_COLD_OPEN=$d/cold_open.json  # nor the armed voice cold open (voice.py)
  export PICKY_BRAIN_STATE=$d/brain.json  # model defaults stay gemma's whatever runs live (brain.py)
  export PICKY_CASINO_HOME=$d/casino_home.json  # the casino's stand-in database, wherever the real one lives (casino_db.py)
  case $name in
    eval-no-model) $PY -I eval/run.py --no-model > /tmp/kt-$TAG-nomodel.log 2>&1;;
    import-contract) $LINTPY -I $WT/tools/release/import_contract.py $WT > /tmp/kt-$TAG-imports.log 2>&1;;
    *) if [[ $f == ../* ]]; then /usr/bin/python3 -I $f > /tmp/kt-$TAG-$name.log 2>&1
       else PICKY_NO_ANTHROPIC=1 $PY -I $f > /tmp/kt-$TAG-$name.log 2>&1; fi;;
  esac
  print $? $((SECONDS - t0)) > $SUITE/$name.rc
  exit 0  # xargs would stop the pool on a 255
fi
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
export PICKY_GATE_QUIET=0  # the quiet period is tested in test_ollama_gate; elsewhere it only slows preemption tests
export PICKY_CROWN=0  # not tonight's real casino Lord: tone tests mean Chuck P's treatment (test_crown sets its own)
export PICKY_EVIL=0  # nor the live Evil Picky list (test_evil sets its own)
export PICKY_BITS=off  # nor Picky's own bits: no test may start a real preview job (auto_bits.py)
export PICKY_HANGOVER=off  # nor New Year's Day's hangover flavor on every reply (hangover.py; test_hangover sets its own)
# import-contract = import-linter (server/.importlinter): live modules never import eval / flub_loop / test code. Runs
# from its own venv next to the shared one (pip install -r server/requirements-lint.txt), never the live venv.
LINTPY=${$(git -C $WT rev-parse --path-format=absolute --git-common-dir):h}/server/.venv-lint/bin/python3
export SUITE=$(mktemp -d /tmp/picky-live-test.XXXXXX) WT PY TAG LINTPY
typeset -A file
names=()
for t in test_*.py ../tools/picky-imessage/test_*.py; do
  case $t in test_grounding.py|test_e2e.py) continue;; esac
  want ${t:t} && { names+=${t:t}; file[${t:t}]=$t; }
done
for t in eval-no-model import-contract; do want $t && { names+=$t; file[$t]=$t; }; done
# the slowest start first, so the pool never ends waiting on one of them; tight clocks (a render or stream that must
# finish or time out within seconds) run alone, after the pool
FIRST=(eval-no-model test_gate.py test_zero_maintenance.py test_answer_first.py test_rules.py)
SERIAL=(test_voice_hf.py test_voice_video.py test_voice_mix.py test_voice.py test_speed.py test_keep_warm.py
        test_live_flag.py)
pool=(${FIRST:*names} ${${names:|FIRST}:|SERIAL})
for t in $pool; do print -r -- $t $file[$t]; done | xargs -P ${PICKY_SUITE_JOBS:-3} -L 1 /bin/zsh ${0:A} __one
for t in ${SERIAL:*names}; do /bin/zsh ${0:A} __one $t $file[$t]; done
fails=()
for t in $names; do
  rc=(missing 0); [ -s $SUITE/$t.rc ] && rc=($(<$SUITE/$t.rc))
  print -r -- $t $rc
  [ "$rc[1]" = 0 ] || fails+=$t
done > /tmp/kt-$TAG-ran.txt
rm -rf $SUITE
echo "FAILS: ${fails[*]:-none}"
[ ${#fails} -eq 0 ]
