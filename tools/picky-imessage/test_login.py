"""lockscreen/login.sh against made-up screens. ioreg, stat, who, pgrep and the three helpers are fakes on PATH and
in a throwaway HOME, so nothing is locked, typed or logged in, and the password is never read.
Run:  /usr/bin/python3 -I tools/picky-imessage/test_login.py
"""
import os
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import watchdog as w  # noqa: E402

LOGIN = HERE / "lockscreen/login.sh"


def run(*args, locked=False, idle=900, console="Agent", session=False, lock_works=True):
    """(exit code, last line, helper calls in order)"""
    with tempfile.TemporaryDirectory() as tmp:
        t = Path(tmp)
        path, helpers = t / "path", t / "Library/Caches/picky-lockscreen"
        path.mkdir()
        helpers.mkdir(parents=True)
        (t / "locked").write_text("Yes" if locked else "No")

        def fake(p, body):
            p.write_text("#!/bin/sh\n" + body + "\n")
            p.chmod(0o755)

        fake(path / "ioreg", f"""case "$*" in *IOHIDSystem*) echo '    | |  "HIDIdleTime" = {idle}000000000';;
*) echo "  \\"IOConsoleLocked\\" = $(cat {t}/locked)";; esac""")
        fake(path / "stat", f"echo {console}")
        fake(path / "who", "echo 'picky            console      Dec 30 20:40'" if session else "echo 'Agent  console  Dec 30 20:25'")
        fake(path / "pgrep", 'case "$*" in *-f*) exit 1;; *) echo 179;; esac')  # picky's login window never appears
        fake(path / "sleep", "exit 0")
        fake(helpers / "lock", f"echo lock >> {t}/calls" + (f"; echo Yes > {t}/locked" if lock_works else ""))
        for h in ("ax", "ev"):
            fake(helpers / h, f'echo "{h} $*" >> {t}/calls')
        r = subprocess.run(["/bin/zsh", "-f", str(LOGIN), *args], capture_output=True, text=True, timeout=60,
                           env={"HOME": tmp, "PATH": f"{path}:/usr/bin:/bin:/usr/sbin:/sbin"})
        calls = (t / "calls").read_text().splitlines() if (t / "calls").exists() else []
        return r.returncode, (r.stdout.strip().splitlines() or [r.stderr])[-1], calls


STEPS = ["ev key 56 sleep 1.5", "ax 179 press show all users", "ax 179 press user: picky"]


def test_unlocked_and_idle_locks_first_then_goes_on():
    rc, out, calls = run()
    assert calls == ["lock"] + STEPS and rc == 14, (rc, out, calls)


def test_already_locked_never_locks_again():
    rc, out, calls = run(locked=True, idle=5)
    assert calls == STEPS and rc == 14, (rc, out, calls)


def test_someone_using_the_mac_is_left_alone():
    rc, out, calls = run(idle=20)
    assert rc == w.LOGIN_IN_USE and calls == [] and "using the Mac" in out, (rc, out, calls)


def test_unreadable_idle_time_counts_as_in_use():
    assert run(idle="x")[0] == w.LOGIN_IN_USE


def test_lock_that_does_not_take_stops_there():
    rc, out, calls = run(lock_works=False)
    assert rc == 18 and calls == ["lock"], (rc, out, calls)


def test_dry_run_only_talks():
    for kw, code, says in (({}, 0, "would lock"), ({"locked": True}, 0, "from the lock screen"),
                           ({"idle": 20}, w.LOGIN_IN_USE, "using the Mac"), ({"session": True}, 0, "already has")):
        rc, out, calls = run("--dry-run", **kw)
        assert rc == code and says in out and calls == [], (kw, rc, out, calls)


def test_watchdog_does_not_open_terminal_while_in_use():
    ran, real = [], (w.sh, w.log)
    w.sh = lambda *c, **k: ran.append(c) or subprocess.CompletedProcess(c, w.LOGIN_IN_USE, "someone is using the Mac", "")
    w.log = lambda m: None
    try:
        assert w.lock_login() is False
    finally:
        w.sh, w.log = real
    assert len(ran) == 1 and ran[0][-1] == "--dry-run", ran


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("  ok ", name)
    print("ALL GREEN")
