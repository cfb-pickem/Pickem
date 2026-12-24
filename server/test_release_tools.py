"""tools/release (review R4): scripts parse, the freeze is checked before anything ships, the repoint plan
moves code paths (never logs or venvs) and leaves the eval jobs on the dev tree."""
import plistlib
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
REL = HERE.parent / "tools" / "release"
sys.path.insert(0, str(REL))
import repoint  # noqa: E402


def test_scripts_parse():
    for f in ("release.sh", "alltests.sh", "mkwt.sh"):
        assert subprocess.run(["/bin/zsh", "-n", str(REL / f)]).returncode == 0, f


def test_release_order():
    s = (REL / "release.sh").read_text()
    i_freeze, i_suite = s.index("freeze.py check-freeze"), s.index("alltests.sh $WT")
    i_tag, i_live = s.index("tag -a $TAG"), s.rindex("__live $TAG $SHA")
    assert i_freeze < i_suite < i_tag < i_live, "freeze -> suite -> tag -> switch"
    assert 'FAILS: none' in s and "rolled-back" in s and "canary.py --model" in s and "$ELOCK" in s


def test_repoint_plan():
    d = Path(tempfile.mkdtemp())
    dev, live = "/Users/Agent/cfb-pickem", "/Users/Agent/picky-live"
    for label, args in (("com.pickem.picky-group", [f"{dev}/server/.venv/bin/python3", f"{dev}/server/group_chat.py"]),
                        ("com.pickem.genius-nightly", ["/bin/zsh", f"{dev}/server/eval/genius/nightly.sh"]),
                        ("com.pickem.picky-watchdog", ["/usr/bin/python3", "-I", f"{dev}/tools/picky-imessage/watchdog.py"])):
        (d / f"{label}.plist").write_bytes(plistlib.dumps({"Label": label, "ProgramArguments": args,
                                                          "WorkingDirectory": f"{dev}/server",
                                                          "StandardErrorPath": f"{dev}/server/logs/x.log"}))
    repoint.AGENTS = d
    plan = {nd["Label"]: nd for _, nd in repoint.plan(dev, live)}
    assert set(plan) == {"com.pickem.picky-group", "com.pickem.picky-watchdog"}, plan.keys()
    g = plan["com.pickem.picky-group"]
    assert g["ProgramArguments"] == [f"{dev}/server/.venv/bin/python3", f"{live}/server/group_chat.py"]
    assert g["WorkingDirectory"] == f"{live}/server" and g["StandardErrorPath"] == f"{dev}/server/logs/x.log"


def test_alltests_scrubs_live_flags_and_runs_named_tests():
    """the suite tests code defaults whoever calls it: a caller whose env carries the chat plist's flags (picky-night
    imports eval/run.py, which copies them) must not pass them on (2026-12-04: 5 tests red on the night only)."""
    d = Path(tempfile.mkdtemp())
    srv, agents = d / "wt" / "server", d / "home" / "Library" / "LaunchAgents"
    (srv / ".venv" / "bin").mkdir(parents=True)
    agents.mkdir(parents=True)
    (srv / ".venv" / "bin" / "python3").symlink_to(sys.executable)
    (agents / "com.pickem.chat.plist").write_bytes(plistlib.dumps(
        {"EnvironmentVariables": {"PICKY_NEW_FLAG": "1", "PATH": "/usr/bin:/bin"}}))
    (srv / "test_probe.py").write_text("import os, sys\nleaked = [k for k in ('PICKY_NEW_FLAG', 'PICKY_SIDE', "
                                       "'PICKY_NONBOOSTER_JOB') if k in os.environ]\nprint(leaked)\n"
                                       "sys.exit(1 if leaked or 'KEEP_ME' not in os.environ else 0)\n")
    (srv / "test_other.py").write_text("raise SystemExit(1)\n")
    (d / "wt" / "tools" / "picky-imessage").mkdir(parents=True)
    (d / "wt" / "tools" / "picky-imessage" / "test_watch.py").write_text("raise SystemExit(1)\n")
    env = {"HOME": str(d / "home"), "PATH": "/usr/bin:/bin", "KEEP_ME": "1",
           "PICKY_NEW_FLAG": "1", "PICKY_SIDE": "1", "PICKY_NONBOOSTER_JOB": "picky-night"}
    p = subprocess.run(["/bin/zsh", str(REL / "alltests.sh"), str(d / "wt"), "test_probe.py"], env=env,
                       capture_output=True, text=True, timeout=120)
    assert p.stdout.strip().endswith("FAILS: none"), (p.stdout, p.stderr)  # scrubbed; the unnamed tests never ran


def _suite(files: dict, *names, **env):
    """alltests.sh on a throwaway tree of {test file: source} -> (last line, exit code, {name: exit code that ran})"""
    d = Path(tempfile.mkdtemp())
    wt = d / f"wt-{d.name}"
    (wt / "server" / ".venv" / "bin").mkdir(parents=True)
    (wt / "server" / ".venv" / "bin" / "python3").symlink_to(sys.executable)
    (wt / "tools" / "picky-imessage").mkdir(parents=True)
    (wt / "tools" / "picky-imessage" / "test_watch.py").write_text("")
    for n, src in files.items():
        (wt / "server" / n).write_text(src)
    p = subprocess.run(["/bin/zsh", str(REL / "alltests.sh"), str(wt), *names], capture_output=True, text=True,
                       env={"HOME": str(d), "PATH": "/usr/bin:/bin", **env}, timeout=120)
    ran = Path(f"/tmp/kt-{wt.name}-ran.txt")
    rows = dict(ln.split()[:2] for ln in ran.read_text().splitlines())
    for f in Path("/tmp").glob(f"kt-{wt.name}-*"):
        f.unlink()
    return p.stdout.strip().splitlines()[-1], p.returncode, rows


SUITE = {"test_ok.py": "", "test_bad.py": "raise SystemExit(1)", "test_255.py": "raise SystemExit(255)",
         "test_dir.py": "import os\nassert not os.listdir(os.environ['PICKY_LIVE_FLAG_DIR']), os.environ['PICKY_LOW_LOCK']\n"
                       "open(os.environ['PICKY_LOW_LOCK'], 'x')\n"
                       "assert not os.listdir(os.environ['PICKY_LIVE_FLAG_DIR'])",
         "test_dir2.py": "import os\nassert not os.listdir(os.environ['PICKY_LIVE_FLAG_DIR']), os.environ['PICKY_LOW_LOCK']\n"
                       "open(os.environ['PICKY_LOW_LOCK'], 'x')\n"
                       "assert not os.listdir(os.environ['PICKY_LIVE_FLAG_DIR'])",
         # takes its whole pool worker down: no exit code is left behind
         "test_kill.py": "import os, signal\nos.kill(os.getppid(), signal.SIGKILL)",
         "test_speed.py": "raise SystemExit(1)", "test_z.py": "raise SystemExit(1)"}


def test_parallel_suite_loses_no_failure():
    """same verdict, order and files one by one or three at a time; a killed worker and whatever it kept from starting
    count as failed; each file gets its own locks, outside its flag dir (a file in there
    reads as a live text)"""
    calm = {k: v for k, v in SUITE.items() if k != "test_kill.py"}
    want = "FAILS: test_255.py test_bad.py test_speed.py test_z.py eval-no-model import-contract"
    one, three = _suite(calm, PICKY_SUITE_JOBS="1"), _suite(calm)
    assert one[:2] == three[:2] == (want, 1), (one, three)
    assert one[2] == three[2] and set(one[2]) == {*calm, "test_watch.py", "eval-no-model", "import-contract"}, three
    line, rc, ran = _suite(SUITE)
    assert rc == 1 and ran["test_kill.py"] == "missing" and set(want.split()) | {"test_kill.py"} <= set(line.split()), line
    assert _suite(calm, "test_ok.py", "test_dir.py") == ("FAILS: none", 0, {"test_ok.py": "0", "test_dir.py": "0"})


def _gate(fails: str, live: str | None) -> str:
    """release.sh's own gate block on a suite line, with alltests.sh on the live commit answering `live` -> what blocks"""
    s = (REL / "release.sh").read_text()
    a = s.index("    FAILS=(${=${OUT#FAILS: }})")
    block = s[a:s.index("    if [ ${#BAD} -gt 0 ]; then", a)]
    d = Path(tempfile.mkdtemp())
    (d / "base" / "tools" / "release").mkdir(parents=True)
    (d / "mkwt.sh").write_text("#!/bin/zsh\n")
    (d / "mkwt.sh").chmod(0o755)
    # the live commit's suite: `live` lists what fails there; it only ever prints a name it was asked to run
    (d / "base" / "tools" / "release" / "alltests.sh").write_text(
        f"live=({live})\nr=()\nfor n in ${{@:2}}; do (( ${{live[(Ie)$n]}} )) && r+=$n; done\necho ${{@:2}} > {d}/asked\n"
        "echo \"FAILS: ${r[*]:-none}\"\n" if live is not None else "echo boom\n")
    block = block.replace("/private/tmp/picky-release-base", str(d / "base")).replace(
        "/tmp/kt-picky-release-wt-", f"{d}/kt-")
    hard = next(s[i:s.index(")", i) + 1] for i in [s.index("HARD_TESTS=(")])
    p = subprocess.run(["/bin/zsh", "-c", f"say() {{ : }}; git() {{ echo abc }}; HERE={d}; LIVE={d}; REPO={d}; OUT='{fails}'\n"
                        f"{hard}\n{block}\nprint -r -- \"BAD ${{BAD[*]}}\""], capture_output=True, text=True, timeout=60)
    assert p.returncode == 0 and "BAD" in p.stdout, (p.stdout, p.stderr)
    if live is not None and not any(h in fails for h in ("test_privacy.py",)):
        assert (d / "asked").read_text().split() == fails.split()[1:], "the baseline runs exactly the failed names"
    return p.stdout.strip().splitlines()[-1][4:]


def test_baseline_runs_only_the_failed_names():
    assert _gate("FAILS: test_a.py test_b.py", "test_a.py test_b.py test_c.py") == ""  # live fails them too: tolerated
    assert _gate("FAILS: test_a.py test_b.py", "test_a.py") == "test_b.py"
    assert _gate("FAILS: test_new.py", "test_a.py") == "test_new.py"  # not on live at all = new
    assert _gate("FAILS: test_a.py", None) == "baseline-suite-did-not-run"
    assert _gate("FAILS: test_a.py test_privacy.py", "test_a.py test_privacy.py") == "test_privacy.py"  # HARD


if __name__ == "__main__":
    fails = 0
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            try:
                fn()
                print("ok  ", name)
            except AssertionError as e:
                fails += 1
                print("FAIL", name, e)
    print("ALL PASS" if not fails else f"{fails} FAILED")
    sys.exit(1 if fails else 0)
