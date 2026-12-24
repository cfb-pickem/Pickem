"""The box: where the bug desk's model work runs (docs/casino.md, "Report a bug").

A player's report can say anything, so nothing that follows from one may run with Charlie's hands. A box is a
folder with its own copy of the site's public code, and every command in it goes through macOS sandbox-exec with
a deny-by-default profile: it can read the system, Homebrew and the box, write only inside the box, and talk only
to its own three ports on this Mac. No keychain, no home folder, no internet, no launchd, no Apple events, no
Docker, and a clean environment. The desk reads files back with a command that also runs inside the box, so a
link pointing out of it reads nothing.

    box.py mcp <box>      the MCP server a model in a box gets: run, write_file, view_image, safari. Nothing else.
"""
from __future__ import annotations

import base64
import json
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path

ROOT = Path("/private/tmp/bugbox")          # short on purpose: Postgres socket paths have to fit in 104 characters
HOME = Path.home()
DEPS = Path(os.environ.get("BUG_DEPS") or HOME / "bug-desk/deps")
BROWSERS = HOME / "Library/Caches/ms-playwright"
PORTS = (8990, 18990, 28990)                # lite-stack.mjs: site, Postgres, PostgREST
MAX_OUT = 24_000
MIN_FREE = 1_500_000_000                    # leave the Mac this much disk

PROFILE = r"""(version 1)
(deny default)
(allow process-fork)
(allow process-exec)
(allow signal (target same-sandbox))
(allow process-info* (target same-sandbox))
(allow sysctl-read)
(allow file-read-metadata)
(allow file-read* (literal "/") (literal "/private") (literal "/private/tmp") (literal "/private/tmp/bugbox")
  (subpath "/usr") (subpath "/bin") (subpath "/sbin") (subpath "/System") (subpath "/Library/Fonts")
  (subpath "/Library/Developer/CommandLineTools") (subpath "/Library/Apple")
  (subpath "/opt/homebrew/bin") (subpath "/opt/homebrew/opt") (subpath "/opt/homebrew/Cellar")
  (subpath "/opt/homebrew/lib") (subpath "/opt/homebrew/share")
  (subpath "/opt/homebrew/etc/openssl@3") (subpath "/private/etc/ssl") (literal "/private/etc/localtime") (literal "/private/etc/passwd")
  (literal "/private/etc/hosts") (literal "/private/etc/zshenv") (literal "/private/etc/zprofile")
  (subpath "/private/var/db/dyld") (subpath "/private/var/db/timezone")
  (literal "/dev/random") (literal "/dev/urandom") (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper")
  (literal "/dev/autofs_nowait") (subpath "/dev/fd")
  (subpath "@BROWSERS@") (subpath "@DEPS@") (subpath "@BOX@"))
(allow file-write* (subpath "@BOX@") (literal "/dev/null") (literal "/dev/zero") (literal "/dev/dtracehelper") (literal "/dev/tty"))
(allow file-ioctl (literal "/dev/null") (literal "/dev/dtracehelper"))
(deny file-write* (subpath "@BOX@/base") (literal "@BOX@/box.sb"))
(allow ipc-posix-shm*)
(allow ipc-posix-sem*)
(allow ipc-sysv-shm)
(allow ipc-sysv-sem)
(allow pseudo-tty)
(allow iokit-open (iokit-user-client-class "RootDomainUserClient"))
(allow mach-lookup
  (global-name "com.apple.system.notification_center") (global-name "com.apple.system.opendirectoryd.libinfo")
  (global-name "com.apple.logd") (global-name "com.apple.system.logger") (global-name "com.apple.diagnosticd")
  (global-name "com.apple.fonts") (global-name "com.apple.FontObjectsServer")
  (global-name "com.apple.CoreServices.coreservicesd") (global-name "com.apple.bsd.dirhelper")
  (global-name-regex #"^org\.chromium\.") (local-name-regex #"^org\.chromium\.")
  (xpc-service-name-prefix "com.apple.WebKit") (global-name-regex #"^com\.apple\.WebKit\.")
  (xpc-service-name-prefix "org.webkit"))
(allow mach-register (global-name-regex #"^org\.chromium\.") (local-name-regex #"^org\.chromium\."))
(allow network* (local unix-socket (subpath "@BOX@")) (remote unix-socket (subpath "@BOX@")))
(allow system-socket)
@PORTS@
"""


def profile(box: Path, deps: Path) -> str:
    ports = "\n".join(f'(allow network-bind network-inbound (local ip "localhost:{p}"))\n(allow network-outbound (remote ip "localhost:{p}"))' for p in PORTS)
    return (PROFILE.replace("@BROWSERS@", str(BROWSERS)).replace("@DEPS@", str(deps.resolve())).replace("@BOX@", str(box)).replace("@PORTS@", ports))


class Full(Exception):
    """The Mac is short of disk. Nothing that ran then says anything about a bug or a fix."""


class Box:
    """Box.new(name, tree, deps) copies `tree` (a clean checkout, no .git) in twice: base (read-only) and work."""

    def __init__(self, path: Path):
        self.path = Path(path)
        self.work = self.path / "work"
        if self.path.parent != ROOT or not re.fullmatch(r"[a-z0-9-]{1,40}", self.path.name):
            raise ValueError(f"not a box: {path}")

    @classmethod
    def new(cls, name: str, tree: Path, deps: Path, only_work: bool = False) -> "Box":
        b = cls(ROOT / name)
        b.destroy()
        if shutil.disk_usage("/private/tmp").free < MIN_FREE + 500_000_000:
            raise Full("the disk is nearly full")
        ROOT.mkdir(mode=0o700, exist_ok=True)
        for d in ("t", "home", "cz/bin", "out"):
            (b.path / d).mkdir(parents=True)
        for d in (("work",) if only_work else ("base", "work")):
            subprocess.run(["cp", "-Rc", str(tree), str(b.path / d)], check=True)
        for sub in ("tools/casino", "tools/casino/e2e", "."):       # npm packages: links to the shared read-only copies
            at = b.work / sub / "node_modules"
            src = deps / sub / "node_modules"
            if src.is_dir() and at.parent.is_dir() and not at.exists():
                at.symlink_to(src.resolve())
        (b.path / "cz/bin/postgrest").symlink_to((deps / "bin/postgrest").resolve())
        (b.path / "box.sb").write_text(profile(b.path, deps))
        return b

    def env(self) -> dict:
        b = str(self.path)
        return {"PATH": "/opt/homebrew/bin:/opt/homebrew/opt/postgresql@17/bin:/usr/bin:/bin:/usr/sbin:/sbin", "HOME": f"{b}/home",
                "TMPDIR": f"{b}/t", "TMPPREFIX": f"{b}/t/zsh", "CASINO_TMP": f"{b}/t", "CZLITE_HOME": f"{b}/cz", "LANG": "en_US.UTF-8", "LC_ALL": "en_US.UTF-8",
                "PLAYWRIGHT_BROWSERS_PATH": str(BROWSERS), "USER": "box", "SHELL": "/bin/zsh", "TERM": "dumb", "JOBS": "3",
                "BOX_PORT": str(PORTS[0]), "NO_COLOR": "1"}

    def run(self, cmd: str, timeout: float = 600, stdin: bytes | None = None, cwd: str = "work", raw: bool = False):
        """(exit code, output). Everything the command left running in its group is stopped on a timeout."""
        out = self.path / f"out/{time.time_ns()}.txt"
        with out.open("wb") as f:
            p = subprocess.Popen(["/usr/bin/sandbox-exec", "-f", str(self.path / "box.sb"), "/bin/zsh", "-f", "-c", cmd],
                                 cwd=self.path / cwd, env=self.env(), stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL,
                                 stdout=f, stderr=subprocess.DEVNULL if raw else subprocess.STDOUT, start_new_session=True)
            if stdin is not None:
                try:
                    p.stdin.write(stdin); p.stdin.close()
                except BrokenPipeError:
                    pass
            end, code = time.time() + timeout, None
            while code is None:
                code = p.poll()
                if code is None:
                    full = shutil.disk_usage("/private/tmp").free < MIN_FREE
                    if time.time() > end or full:
                        code = 124
                        try:
                            os.killpg(p.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        p.wait()
                        if full:
                            raise Full("the disk is nearly full")
                    else:
                        time.sleep(0.05)
        data = out.read_bytes()
        out.unlink(missing_ok=True)
        if raw:
            return code, data
        text = data.decode("utf-8", "replace")
        if len(text) > MAX_OUT:
            text = text[:6000] + f"\n... {len(text) - MAX_OUT} characters cut ...\n" + text[-(MAX_OUT - 6000):]
        if code == 124:
            text += f"\n[stopped after {int(timeout)} s]"
        return code, text

    def read(self, path: str, limit: int = 2_000_000) -> bytes | None:
        """A file out of the box, read from inside it. None if it isn't there (or points outside)."""
        code, data = self.run(f'/usr/bin/head -c {limit + 1} -- "$(/bin/cat)"', 30, stdin=path.encode(), raw=True)
        return data if code == 0 and len(data) <= limit else None

    def write(self, path: str, data: bytes) -> bool:
        code, _ = self.run('IFS= read -r p; /bin/mkdir -p -- "${p:h}" && /bin/cat > "$p"', 30, stdin=path.encode() + b"\n" + data)
        return code == 0

    def diff(self) -> str:
        """What changed in work, as a patch (made inside the box; packages and leftovers left out)."""
        _, data = self.run("/usr/bin/diff -ruN -x node_modules -x .DS_Store base work", 120, cwd=".", raw=True)
        return data.decode("utf-8", "replace")

    def stop(self) -> None:
        """Stop whatever still runs in here: by the box's path, and by its ports."""
        me = os.getpid()
        for _ in range(3):
            pids = set()
            ps = subprocess.run(["/bin/ps", "-axo", "pid=,command="], capture_output=True, text=True).stdout
            for line in ps.splitlines():
                pid, _, cmd = line.strip().partition(" ")
                if str(self.path) + "/" in cmd and "box.py mcp" not in cmd and int(pid) != me:
                    pids.add(int(pid))
            for args in (["-t", "+c0", "-a", "-d", "cwd", "+D", str(self.path / "work")], *(["-t", f"-iTCP@127.0.0.1:{p}", "-sTCP:LISTEN"] for p in PORTS)):
                r = subprocess.run(["/usr/sbin/lsof", *args], capture_output=True, text=True)
                pids |= {int(x) for x in r.stdout.split() if x.isdigit() and int(x) != me} if args[1] != "+c0" else set()
            if not pids:
                return
            for pid in pids:
                try:
                    os.kill(pid, signal.SIGKILL)
                except (ProcessLookupError, PermissionError):
                    pass
            time.sleep(0.3)

    def destroy(self) -> None:
        if self.path.exists():
            self.stop()
            shutil.rmtree(self.path, ignore_errors=True)


# ---- the MCP server (newline-delimited JSON-RPC on stdio)

TOOLS = [
    {"name": "run", "description": "Run a zsh command in the box, from the repo copy (work/). No internet, no access outside the box. "
     "Start servers with `&` and send their output to a file. Output is cut in the middle past 24,000 characters.",
     "inputSchema": {"type": "object", "properties": {"command": {"type": "string"},
                     "timeout_seconds": {"type": "integer", "minimum": 1, "maximum": 900}}, "required": ["command"]}},
    {"name": "write_file", "description": "Write a whole text file. The path is relative to the repo copy (work/).",
     "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}, "content": {"type": "string"}}, "required": ["path", "content"]}},
    {"name": "view_image", "description": "Look at a PNG or JPEG in the box (a screenshot you took).",
     "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}}, "required": ["path"]}},
    {"name": "safari", "description": "One look at the box's casino in WebKit, the iPhone's engine (it can't run inside the box). Start the casino first with "
     "tools/bugs/stack.sh. Steps: {\"tap\": css} {\"fill\": [css, text]} {\"wait\": css or ms} {\"js\": page expression} {\"scroll\": px}. "
     "player: signed in as a new test player. check: a page expression, true when all is well. Returns ok, value, errors and a screenshot.",
     "inputSchema": {"type": "object", "properties": {"path": {"type": "string"}, "player": {"type": "boolean"}, "wide": {"type": "boolean"},
                     "steps": {"type": "array", "items": {"type": "object"}}, "check": {"type": "string"}}, "required": ["path"]}},
]


def safari(job: dict, deps: Path) -> tuple[dict, bytes | None]:
    """The trusted driver, outside the box: it only ever opens the box's own casino (safari.mjs)."""
    with tempfile.TemporaryDirectory() as d:
        env = {"PATH": "/opt/homebrew/bin:/usr/bin:/bin", "HOME": d, "PLAYWRIGHT_BROWSERS_PATH": str(BROWSERS), "BUG_E2E": str(deps / "tools/casino/e2e")}
        try:
            r = subprocess.run(["/opt/homebrew/bin/node", str(Path(__file__).with_name("safari.mjs")), f"http://127.0.0.1:{PORTS[0]}/", f"{d}/s.png"],
                               input=json.dumps(job), capture_output=True, text=True, timeout=240, env=env, cwd=d)
            res = json.loads(r.stdout.strip().splitlines()[-1])
        except (subprocess.TimeoutExpired, ValueError, IndexError):
            return {"ok": False, "broken": True, "errors": ["Safari didn't finish"]}, None
        pic = Path(d, "s.png")
        return res, pic.read_bytes() if pic.is_file() else None


def call(box: Box, name: str, a: dict) -> dict:
    text = lambda s, bad=False: {"content": [{"type": "text", "text": s}], "isError": bad}
    if name == "run":
        code, out = box.run(str(a.get("command", "")), min(int(a.get("timeout_seconds") or 300), 900))
        return text(f"[exit {code}]\n{out}")
    if name == "write_file":
        ok = "\n" not in str(a.get("path", "")) and box.write(str(a.get("path", "")), str(a.get("content", "")).encode())
        return text("written" if ok else "could not write that", not ok)
    if name == "view_image":
        data = box.read(str(a.get("path", "")), 4_000_000)
        kind = "image/png" if data and data[:4] == b"\x89PNG" else "image/jpeg" if data and data[:2] == b"\xff\xd8" else None
        return {"content": [{"type": "image", "data": base64.b64encode(data).decode(), "mimeType": kind}]} if kind else text("not a PNG or JPEG here", True)
    if name == "safari":
        res, pic = safari({k: a.get(k) for k in ("path", "player", "wide", "steps", "check")}, DEPS)
        got = text(json.dumps(res), bool(res.get("broken")))
        if pic:
            got["content"].append({"type": "image", "data": base64.b64encode(pic).decode(), "mimeType": "image/png"})
        return got
    return text("no such tool", True)


def serve(box: Box) -> None:
    for line in sys.stdin:
        try:
            m = json.loads(line)
        except ValueError:
            continue
        if "id" not in m:
            continue
        method, p = m.get("method"), m.get("params") or {}
        if method == "initialize":
            r = {"protocolVersion": p.get("protocolVersion", "2025-06-18"), "capabilities": {"tools": {}}, "serverInfo": {"name": "box", "version": "1"}}
        elif method == "tools/list":
            r = {"tools": TOOLS}
        elif method == "tools/call":
            try:
                r = call(box, p.get("name", ""), p.get("arguments") or {})
            except Exception as e:  # noqa: BLE001 - a bad call answers with an error, the server stays up
                r = {"content": [{"type": "text", "text": f"failed: {type(e).__name__}"}], "isError": True}
        else:
            r = {}
        sys.stdout.write(json.dumps({"jsonrpc": "2.0", "id": m["id"], "result": r}) + "\n")
        sys.stdout.flush()


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "mcp":
        serve(Box(Path(sys.argv[2])))
    else:
        sys.exit(__doc__)
