#!/bin/zsh
# Bowl Mania ATS on an iPhone viewport, run on the Windows PC (`ssh pc`), no Supabase stack.
#   tools/bowlmania/e2e/ats-mobile.sh          # screenshots land in /tmp/bm-ats/shots
# 1. Real board JSON from the real migrations on a throwaway Postgres (run.sh + ats-fixture.sql).
# 2. Site files + fixtures + ats-mobile.e2e.mjs copied to C:\bowlmania-ats on the PC.
# 3. Playwright (chromium, iPhone 14) runs there; every Supabase call is answered from the fixtures.
set -e
here=${0:A:h}; root=${here:h:h:h}
out=/tmp/bm-ats; mkdir -p $out/shots
VERBOSE=1 $here/../run.sh $here/ats-fixture.sql 2>/dev/null | python3 -c "
import json, sys
b = {}
for l in sys.stdin:
    if l.startswith('BOARD '):
        _, name, js = l.rstrip('\n').split(' ', 2)
        b[name] = json.loads(js)
assert set(b) == {'entered', 'picked', 'joinable'}, sorted(b)
json.dump(b, open('$out/boards.json', 'w'))
print('fixtures:', ', '.join(sorted(b)))"
tar -C $root -czf $out/site.tgz bowlmania.html favicon.svg css js img
cp $here/ats-mobile.e2e.mjs $out/
scp -q $out/site.tgz $out/boards.json $out/ats-mobile.e2e.mjs pc:/C:/bowlmania-ats-in/ 2>/dev/null || {
  ssh pc "mkdir C:\\bowlmania-ats-in" >/dev/null 2>&1 || true
  scp -q $out/site.tgz $out/boards.json $out/ats-mobile.e2e.mjs pc:/C:/bowlmania-ats-in/
}
cat > $out/run.ps1 <<'PS'
$ErrorActionPreference = 'Stop'
$d = 'C:\bowlmania-ats'
New-Item -ItemType Directory $d -Force | Out-Null
Set-Location $d
if (Test-Path site) { Remove-Item -Recurse -Force site }
if (Test-Path shots) { Remove-Item -Recurse -Force shots }
New-Item -ItemType Directory site, shots | Out-Null
tar -xzf C:\bowlmania-ats-in\site.tgz -C site
Copy-Item C:\bowlmania-ats-in\ats-mobile.e2e.mjs, C:\bowlmania-ats-in\boards.json . -Force
if (-not (Test-Path node_modules\playwright)) { npm init -y | Out-Null; npm i playwright@1.59.1 --silent 2>&1 | Out-Null }
$ErrorActionPreference = 'Continue'
node ats-mobile.e2e.mjs --site "$d\site" --fixtures "$d\boards.json" --shots "$d\shots"
exit $LASTEXITCODE
PS
scp -q $out/run.ps1 pc:/C:/bowlmania-ats-in/run.ps1
set +e
ssh pc "powershell -NoProfile -ExecutionPolicy Bypass -File C:\\bowlmania-ats-in\\run.ps1"
rc=$?
scp -q "pc:/C:/bowlmania-ats/shots/*.png" $out/shots/ 2>/dev/null
echo "shots: $out/shots ($(ls $out/shots | wc -l | tr -d ' ') files)"
exit $rc
