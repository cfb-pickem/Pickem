#!/bin/zsh
# Run an eval-v2 pass (run_gate.sh or a wrapper like run_qwen_arm.sh) so canned maintenance replies can't be scored:
#   run_guarded.sh [--after PID] <runner> <outdir> <runner args...>
# --after PID: wait for that process to exit first (run the arm after another eval, not alongside it).
# After the pass, maint_guard.py checks the output; maintenance replies -> the dir is renamed <outdir>.INVALID-maint-<ts>
# and the whole pass reruns once. Still dirty (or can't verify) -> exit 3, no result left at <outdir>.
G=${0:A:h}/maint_guard.py
if [[ $1 == --after ]]; then
  while kill -0 $2 2>/dev/null; do sleep 30; done
  shift 2
fi
RUNNER=${1:?runner}; OUT=${2:?outdir}; shift 2
for try in 1 2; do
  $RUNNER $OUT "$@"; rc=$?
  /Users/Agent/cfb-pickem/server/.venv/bin/python3 -I $G $OUT && exit $rc
  mv $OUT $OUT.INVALID-maint-$(date +%H%M%S)
done
echo "run_guarded: $OUT still served maintenance replies after a rerun: INVALID" >&2
exit 3
