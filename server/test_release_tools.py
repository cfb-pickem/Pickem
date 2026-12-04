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
