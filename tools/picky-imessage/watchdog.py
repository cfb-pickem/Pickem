"""
Picky's end-to-end watchdog. Runs as Agent every 10 min (LaunchAgent
com.pickem.picky-watchdog, installed by install-watchdog.sh, no sudo).

Checks, in order:
  1. Agent side: the group sidecar (:8768) and chat backend (:8766) answer
     /health. Down and still loaded -> launchctl kickstart. Not loaded means
     someone booted it out on purpose -> leave it alone.
  2. Picky's GUI session exists (a loginwindow owned by `picky`). macOS
     auto-logs in only Agent, so after a reboot picky's session is gone. First
     fix (lock_login, since 2026-12-05): lockscreen/login.sh, run inside
     Terminal.app (Agent's Accessibility grant), locks the screen if a restart
     left it unlocked and nobody has touched the Mac for 5 min (someone using it
     = wait for the next pass, doesn't count as a try), then fast-user-switches
     from Agent's locked console to picky: AX-press "show all users" -> "User: Picky", then
     types the keychain password. Every pass, capped at LOGIN_MAX per outage.
     Fallback: once `picky` is in the
     com.apple.access_screensharing ACL (a one-time setting: enable Screen
     Sharing for the picky user), a loginwindow-less virtual session can be
     opened by connecting Screen Sharing to 127.0.0.1 as picky. So when the
     session is down and that ACL is set, this fires an automated `claude -p`
     fix job (spawn_fix_job) that does exactly that and bootstraps the watcher
     -- rate-limited (FIX_COOLDOWN) and capped (FIX_MAX_JOBS). Charlie is NOT
     texted for this; the fix job is quiet. If the ACL isn't set yet, or the
     fix jobs can't recover it within TELL_CHARLIE (6h), ONE text goes to
     Charlie as a last resort (with the one-time Screen-Sharing instruction).
  3. The watcher's pulse: the sidecar touches cfb-pickem-private/
     picky_watcher_heartbeat on every /outbox poll (every 20 s). Stale while
     the sidecar is up -> restart the watcher inside Picky's session, as
     picky, via `su` with the password already in Agent's keychain
     (CFB_PICKEM__PICKY_MAC_USER_PASSWORD). The watcher's first Apple event
     relaunches Messages too.
  4. The watcher's latest "messages automation check" line has rc=0 (Messages
     answers Apple events, so sends won't hit -1743).
  5. Delivery: the watcher logs "delivery failed handle=...XXXX error=N" (once
     per handle per day) when one of Picky's sends shows error != 0 in chat.db.
     New lines are copied here and to cfb-pickem-private/
     picky_delivery_failures.jsonl (with the member's team). The watcher can't
     write the private dir, and launchd's python here can't read his chat.db
     (TCC), so the work is split.

Alerts go to the coordinator side, not Charlie: ~/Library/Logs/picky-watchdog.log
plus one line appended to the cfb-pickem project memory per problem. Only when
Picky has been down TELL_CHARLIE (6h)+ and the automated fix jobs couldn't bring
him back (or the one-time Screen-Sharing ACL isn't set) does it send ONE text to
Charlie, through the coordinator's own background-job sender (the delegate
watchdog's Messages path, which only ever texts Charlie; never the league).

The sidecar is judged by /health?deep=1 (a code-lane answer through the real
pipeline, no model call), retried once 20 s later before it counts as down.

  /usr/bin/python3 -I watchdog.py            # one pass
  /usr/bin/python3 -I watchdog.py --dry-run  # observe + print the plan, change nothing
"""

from __future__ import annotations

import datetime as dt
import json
import os
import re
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
HEARTBEAT = PRIVATE / "picky_watcher_heartbeat"
STATE_FILE = PRIVATE / "picky_watchdog_state.json"
LOG_FILE = Path.home() / "Library/Logs/picky-watchdog.log"
MEMORY = Path("/Users/Agent/.claude/projects/-Users-Agent/memory/project_cfb_pickem.md")
WATCHER_LOG = Path("/Users/picky/Library/Logs/picky-imessage.log")
WATCHER_LABEL = "com.pickem.picky-imessage"
WATCHER_PLIST = "/Users/picky/Library/LaunchAgents/com.pickem.picky-imessage.plist"
# the coordinator's notification route (texts Charlie only); the old wit-loop script is retired
NOTIFY_MODULE = Path(os.environ.get("PICKY_NOTIFY_MODULE", "/Users/Agent/.imessage-claude/delegate/watchdog.py"))
AGENT_SERVICES = [("com.pickem.picky-group", "http://127.0.0.1:8768/health?deep=1"),
                  ("com.pickem.chat", "http://127.0.0.1:8766/health")]
FAILURES = PRIVATE / "picky_delivery_failures.jsonl"
MEMBERS = PRIVATE / "picky_group_members.json"
FAIL_LINE = re.compile(r"^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d,\d{3}) \w+ delivery failed handle=\.\.\.(\S*) error=(-?\d+)")
STALE = 300            # s without a watcher poll before we call it dead
BOOT_GRACE = 300       # s after boot to let launchd bring things up before judging
TELL_CHARLIE = 6 * 3600   # session still down this long with no automated recovery -> one text to Charlie
FIX_COOLDOWN = 1800    # s between automated session-fix jobs (don't spawn opus every pass)
FIX_MAX_JOBS = 3       # cap automated fix jobs per outage; after that wait for the Charlie text
LOGIN_MAX = 6          # lock-screen fast-user-switch login attempts per outage (one per pass)
LOGIN_IN_USE = 17      # login.sh: the screen is unlocked and someone is at it
LOGIN_SCRIPT = Path(__file__).resolve().parent / "lockscreen" / "login.sh"
LOGIN_DIR = Path.home() / "Library/Caches/picky-lockscreen"
# claude -p fix job: a full agent that logs picky in (Screen Sharing loopback virtual session, which needs
# picky in the com.apple.access_screensharing ACL) and bootstraps his watcher. Output to a log, NOT the
# delegate DB, so it never auto-texts Charlie. The prompt forbids osascript/SendHelper, password changes,
# and coordinator-guard workarounds.
CLAUDE_BIN = Path(os.environ.get("PICKY_CLAUDE_BIN", "/opt/homebrew/bin/claude"))
FIX_CWD = Path("/Users/Agent/.imessage-claude/delegate-cwd")
FIX_LOG = Path.home() / "Library/Logs/picky-watchdog-fix.log"
FIX_PROMPT = """Picky's macOS GUI session (local user `picky`, uid 503) is down, almost certainly after a \
reboot: the Mac auto-logs in only the `Agent` account, so Messages.app and Picky's iMessage watcher \
(LaunchAgent com.pickem.picky-imessage in picky's session) are offline. Bring that session back.

Authorization on file from Charlie: you may log in as macOS user `picky` using the password in Agent's \
login keychain (`security find-generic-password -s CFB_PICKEM__PICKY_MAC_USER_PASSWORD -a drake -w`). \
NEVER print, text, or change that password.

Method: open a headless GUI session for `picky` by connecting Screen Sharing to 127.0.0.1 as `picky` \
(this works once `picky` is in the com.apple.access_screensharing ACL; verify with \
`dseditgroup -o checkmember -m picky com.apple.access_screensharing`). macOS opens a virtual-display Aqua \
session; the watcher LaunchAgent (gui/503/com.pickem.picky-imessage) then bootstraps and its first Apple \
event relaunches Messages. If the session exists but the watcher is not polling, kick it as picky \
(`launchctl kickstart -k gui/503/com.pickem.picky-imessage`, bootstrap the plist if needed).

Verify success: /Users/Agent/cfb-pickem-private/picky_watcher_heartbeat is touched within the last 300s \
(the sidecar touches it on every /outbox poll). On success write "RESTORED" and the heartbeat age to your \
output and exit. On failure write the exact blocker (e.g. "picky not in screensharing ACL - Charlie must \
enable Screen Sharing for the picky user once") and exit.

Hard limits: do NOT text Charlie or anyone. Do NOT send iMessages via osascript or SendHelper. Do NOT \
change the picky password. Do NOT touch the Time Machine SSD. If the coordinator-guard hook blocks a step, \
stop and report it; do not work around it.
"""

# Every su step runs as picky against Picky's own launchd domain (gui/<uid>).
SU_EXPECT = r'''
set timeout 30
log_user 0
spawn /usr/bin/su picky -c $env(PICKY_CMD)
expect {
  "Password:" { send -- "$env(PICKY_PW)\r" }
  timeout { exit 98 }
}
log_user 1
expect eof
catch wait r
exit [lindex $r 3]
'''


def log(msg: str) -> None:
    line = f"{dt.datetime.now():%Y-%m-%d %H:%M:%S} {msg}"
    print(line)
    with LOG_FILE.open("a") as f:
        f.write(line + "\n")


def sh(*cmd: str, timeout: int = 30, env: dict | None = None) -> subprocess.CompletedProcess:
    return subprocess.run(list(cmd), capture_output=True, text=True, timeout=timeout, env=env)


def http_ok(url: str, retry_after: float = 20.0) -> bool:
    """200 from the URL. A deep check (pipeline run) gets 70 s and one retry before it counts as down."""
    deep = "deep=1" in url
    for attempt in range(2 if deep else 1):
        try:
            with urllib.request.urlopen(url, timeout=70 if deep else 8) as r:
                if r.status == 200:
                    return True
        except Exception:
            pass
        if attempt == 0 and deep:
            time.sleep(retry_after)
    return False


def notify(text: str) -> bool:
    """One text to Charlie through the coordinator's delegate sender (Messages.app, Charlie only)."""
    import importlib.util
    try:
        spec = importlib.util.spec_from_file_location("delegate_watchdog", str(NOTIFY_MODULE))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        return bool(mod._send_imessage(text))
    except Exception as e:  # noqa: BLE001
        log(f"notify failed: {e}")
        return False


def picky_procs() -> str:
    # `ps -u picky` misses loginwindow (root real uid), so filter the full list by effective user
    out = sh("/bin/ps", "-axo", "user=,command=").stdout.splitlines()
    return "\n".join(ln.split(None, 1)[1] for ln in out if ln.split(None, 1)[0:1] == ["picky"] and " " in ln.strip())


def automation_rc() -> int | None:
    """rc from the watcher's latest startup Messages check (None = no line seen)."""
    try:
        lines = WATCHER_LOG.read_text(errors="replace").splitlines()
    except OSError:
        return None
    for ln in reversed(lines):
        if "messages automation check rc=" in ln:
            try:
                return int(ln.split("rc=", 1)[1].split()[0])
            except ValueError:
                return None
    return None


def screenshare_allowed() -> bool:
    """True when `picky` may accept a Screen Sharing connection (in the com.apple.access_screensharing ACL),
    which is what makes an unattended loopback virtual-session login possible. False until Charlie enables
    Screen Sharing for the picky user once."""
    r = sh("/usr/sbin/dseditgroup", "-o", "checkmember", "-m", "picky", "com.apple.access_screensharing")
    return r.returncode == 0


def observe(now: float) -> dict:
    procs = picky_procs()
    try:
        hb_age = now - HEARTBEAT.stat().st_mtime
    except OSError:
        hb_age = None
    return {
        "services": {lbl: http_ok(url) for lbl, url in AGENT_SERVICES},
        "session": "/loginwindow.app/" in procs,
        "watcher_proc": "picky-imessage/watcher.py" in procs,
        "messages_proc": "/Messages.app/Contents/MacOS/Messages" in procs,
        "heartbeat_age": hb_age,
        "automation_rc": automation_rc(),
        "screenshare_acl": screenshare_allowed(),
    }


def decide(obs: dict, state: dict, now: float) -> tuple[list[str], dict]:
    """Pure: what to do this pass. Actions: kick:<label>, kick_watcher, lock_login, fix_delegate, alert:<key>:<text>,
    tell_charlie:<text>, recovered. Returns (actions, new_state)."""
    st = dict(state)
    acts = [f"kick:{lbl}" for lbl, ok in obs["services"].items() if not ok]
    sidecar_ok = obs["services"].get("com.pickem.picky-group", False)
    hb = obs["heartbeat_age"]
    alive = obs["session"] and hb is not None and hb < STALE
    if alive:
        if "down_since" in st:
            acts.append("recovered")
        bad_rc = obs["automation_rc"] not in (None, 0)
        for k in ("down_since", "told_charlie", "kicks", "last_fix", "fix_jobs", "logins"):
            st.pop(k, None)
        st["alerted"] = ["automation"] if bad_rc and "automation" in st.get("alerted", []) else []
        if bad_rc:
            acts.append(f"alert:automation:Picky's watcher is up but Messages refused its Apple event "
                        f"(rc={obs['automation_rc']}); sends will fail until Automation is re-granted")
        return acts, st
    if not sidecar_ok:  # the watcher can't poll a dead sidecar; fix that first, judge next pass
        return acts, st
    st.setdefault("down_since", now)
    down_for = now - st["down_since"]
    acl = obs.get("screenshare_acl", False)
    if not obs["session"]:
        acts.append("alert:session:Picky's Mac session is not running (probably a reboot or power loss); "
                    "his iMessage is offline until the session is reopened")
        # Self-heal 1: fast-user-switch login from Agent's lock screen (lockscreen/login.sh), no ACL needed.
        if st.get("logins", 0) < LOGIN_MAX:
            st["logins"] = st.get("logins", 0) + 1
            acts.append("lock_login")
        # Self-heal 2: an automated claude -p job logs picky in (Screen Sharing loopback virtual session) and
        # bootstraps his watcher. Only possible once picky is in the screensharing ACL. Rate-limited + capped
        # so we never spawn opus every pass.
        if acl and (now - st.get("last_fix", 0) >= FIX_COOLDOWN) and st.get("fix_jobs", 0) < FIX_MAX_JOBS:
            st["last_fix"] = now
            st["fix_jobs"] = st.get("fix_jobs", 0) + 1
            acts.append("fix_delegate")
    else:
        st["kicks"] = st.get("kicks", 0) + 1
        acts.append("kick_watcher")
        if st["kicks"] >= 3:
            acts.append("alert:watcher:Picky's watcher keeps going quiet after restarts "
                        "(no /outbox poll for %d min)" % ((hb or down_for) // 60))
    # Last resort only: Charlie hears nothing until the outage is long AND the automated path couldn't fix it.
    if down_for >= TELL_CHARLIE and not st.get("told_charlie"):
        if not obs["session"] and not acl:
            why = ("my lock-screen login didn't work (see ~/Library/Logs/picky-watchdog.log). Fallback one-time fix: System Settings > General > "
                   "Sharing > turn on Screen Sharing and allow the 'picky' user (or run once: "
                   "sudo dseditgroup -o edit -a picky -t user com.apple.access_screensharing). After that "
                   "I self-heal on every reboot")
        elif not obs["session"]:
            why = "my automated login+watcher fix hasn't brought his session back"
        else:
            why = "his watcher won't stay up and restarts didn't fix it"
        acts.append(f"tell_charlie:Heads up: Text Picky has been offline for {int(down_for // 3600)}h; {why}.")
    return acts, st


def watcher_failures(lines: list[str], seen: str) -> list[dict]:
    """Pure: the watcher's "delivery failed" log lines stamped after `seen`."""
    out = []
    for ln in lines:
        m = FAIL_LINE.match(ln)
        if m and m.group(1) > seen:
            out.append({"logged": m.group(1), "handle": "..." + m.group(2), "error": int(m.group(3))})
    return out


def team_for(last4: str) -> str:
    try:
        members = json.loads(MEMBERS.read_text())["members"]
    except (OSError, ValueError, KeyError):
        return ""
    teams = {x.get("team", "") for x in members for h in x.get("handles") or [] if last4 and h.endswith(last4)}
    return teams.pop() if len(teams) == 1 else ""


def check_deliveries(state: dict) -> None:
    try:
        lines = WATCHER_LOG.read_text(errors="replace").splitlines()
    except OSError:
        return
    events = watcher_failures(lines, state.get("delivery_seen", ""))
    for e in events:
        e["team"] = team_for(e["handle"][3:])
        log(f"delivery failed handle={e['handle']} error={e['error']} team={e['team'] or '?'}")
        with FAILURES.open("a") as f:
            f.write(json.dumps(e) + "\n")
    if events:
        state["delivery_seen"] = events[-1]["logged"]


def su_picky(cmd: str) -> subprocess.CompletedProcess:
    pw = sh("/usr/bin/security", "find-generic-password", "-a", "drake", "-s",
            "CFB_PICKEM__PICKY_MAC_USER_PASSWORD", "-w").stdout.strip()
    env = dict(os.environ, PICKY_PW=pw, PICKY_CMD=cmd)
    return sh("/usr/bin/expect", "-c", SU_EXPECT, timeout=60, env=env)


def kick_watcher() -> bool:
    uid = sh("/usr/bin/id", "-u", "picky").stdout.strip()
    cmd = (f"/bin/launchctl kickstart -k gui/{uid}/{WATCHER_LABEL} 2>/dev/null || "
           f"/bin/launchctl bootstrap gui/{uid} {WATCHER_PLIST}")
    r = su_picky(cmd)
    log(f"kick watcher rc={r.returncode} {r.stdout.strip()[-200:]}")
    return r.returncode == 0


def fix_job_running(state: dict) -> bool:
    pid = state.get("fix_pid")
    if not pid:
        return False
    try:
        os.kill(int(pid), 0)
        return True
    except (OSError, ValueError):
        return False


def spawn_fix_job(state: dict) -> None:
    """Detach a `claude -p` agent that logs picky back in and bootstraps his watcher. Writes to FIX_LOG,
    never the delegate DB, so it stays quiet (no text to Charlie). One at a time."""
    if fix_job_running(state):
        log("fix job already running; not spawning another")
        return
    if not CLAUDE_BIN.exists():
        log(f"fix job skipped: {CLAUDE_BIN} not found")
        return
    FIX_CWD.mkdir(parents=True, exist_ok=True)
    stamp = f"{dt.datetime.now():%Y-%m-%d %H:%M:%S}"
    with FIX_LOG.open("a") as out:
        out.write(f"\n===== picky session fix job {stamp} =====\n")
        out.flush()
        proc = subprocess.Popen(
            [str(CLAUDE_BIN), "-p", "--model", "opus", "--effort", "high",
             "--dangerously-skip-permissions", "--output-format", "text"],
            stdin=subprocess.PIPE, stdout=out, stderr=subprocess.STDOUT,
            start_new_session=True, cwd=str(FIX_CWD), text=True,
        )
    proc.stdin.write(FIX_PROMPT)
    proc.stdin.close()
    state["fix_pid"] = proc.pid
    log(f"spawned claude -p session fix job pid={proc.pid} (log {FIX_LOG})")


def lock_login() -> bool:
    """Run lockscreen/login.sh inside Terminal.app (the only process holding Agent's Accessibility grant) and
    wait for it. Its exit code + last line land in the watchdog log. False = someone is using the Mac, so nothing
    was tried: that's asked here first, because opening Terminal would already take the keyboard from them."""
    pre = sh("/bin/zsh", str(LOGIN_SCRIPT), "--dry-run")
    if pre.returncode == LOGIN_IN_USE:
        log(f"lock_login waiting: {pre.stdout.strip()}")
        return False
    LOGIN_DIR.mkdir(parents=True, exist_ok=True)
    done, out, cmd = LOGIN_DIR / "login.done", LOGIN_DIR / "login.out", LOGIN_DIR / "login.command"
    done.unlink(missing_ok=True)
    cmd.write_text(f"#!/bin/zsh\n/bin/zsh {LOGIN_SCRIPT} > {out} 2>&1\necho $? > {done}\n"
                   "(sleep 1; osascript -e 'tell application \"Terminal\" to close (every window whose name "
                   "contains \"login.command\")') >/dev/null 2>&1 &\nexit\n")
    cmd.chmod(0o755)
    sh("/usr/bin/open", "-a", "Terminal", str(cmd))
    for _ in range(120):
        if done.exists():
            break
        time.sleep(1)
    rc = done.read_text().strip() if done.exists() else "timeout"
    last = (out.read_text(errors="replace").strip().splitlines() or [""])[-1] if out.exists() else ""
    log(f"lock_login rc={rc} {last}")
    return rc != str(LOGIN_IN_USE)


def kick_agent(label: str) -> None:
    dom = f"gui/{os.getuid()}"
    if sh("/bin/launchctl", "print", f"{dom}/{label}").returncode != 0:
        log(f"{label} unhealthy but not loaded (booted out on purpose?), leaving it")
        return
    r = sh("/bin/launchctl", "kickstart", "-k", f"{dom}/{label}")
    log(f"kickstart {label} rc={r.returncode}")


def remember(text: str) -> None:
    with MEMORY.open("a") as f:
        f.write(f"\n- {dt.datetime.now():%Y-%m-%d %H:%M} CT picky-watchdog: {text}\n")


def uptime(now: float) -> float:
    out = sh("/usr/sbin/sysctl", "-n", "kern.boottime").stdout  # "{ sec = 1763..., usec = ... } ..."
    try:
        return now - int(out.split("sec =", 1)[1].split(",", 1)[0])
    except (IndexError, ValueError):
        return BOOT_GRACE


def main(argv: list[str]) -> int:
    dry = "--dry-run" in argv
    now = time.time()
    if not dry and uptime(now) < BOOT_GRACE:  # RunAtLoad at login: services are still starting
        return 0
    try:
        state = json.loads(STATE_FILE.read_text())
    except (OSError, ValueError):
        state = {}
    obs = observe(now)
    acts, new = decide(obs, state, now)
    hb = obs["heartbeat_age"]
    summary = (f"session={obs['session']} watcher={obs['watcher_proc']} messages={obs['messages_proc']} "
               f"pulse={'none' if hb is None else f'{int(hb)}s'} "
               f"services={','.join(k.split('.')[-1] + ('=ok' if v else '=DOWN') for k, v in obs['services'].items())}"
               f" automation_rc={obs['automation_rc']}")
    if dry:
        print(summary)
        print("plan:", acts or ["nothing"])
        return 0
    if acts:
        log(f"{summary} -> {acts}")
    alerted = set(new.get("alerted", []))
    for a in acts:
        if a.startswith("kick:"):
            kick_agent(a[5:])
        elif a == "kick_watcher":
            kick_watcher()
        elif a == "lock_login":
            if not lock_login():
                new["logins"] -= 1  # nobody's session was touched, so it doesn't use up a try
        elif a == "fix_delegate":
            spawn_fix_job(new)
        elif a.startswith("alert:"):
            _, key, text = a.split(":", 2)
            log(f"ALERT {text}")
            if key not in alerted:  # one memory line per problem per outage
                remember(text)
                alerted.add(key)
        elif a.startswith("tell_charlie:"):
            ok = notify(a.split(":", 1)[1])
            log(f"told Charlie ok={ok}")
            new["told_charlie"] = ok
        elif a == "recovered":
            down = int((now - state.get("down_since", now)) // 60)
            log(f"Picky back after ~{down} min")
            if state.get("alerted"):
                remember(f"Picky's iMessage is back after ~{down} min.")
    new["alerted"] = sorted(alerted)
    check_deliveries(new)
    STATE_FILE.write_text(json.dumps(new))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
