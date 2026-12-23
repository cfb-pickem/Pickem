"""Santa Picky's Christmas video to the league group, Christmas morning 2026-12-25 8:00 AM CT, once.

Charlie 2026-12-13: Picky posts it on his own, no approval gate. Runs every minute from the Go ticker
(com.charlie.ticker, job xmas-2026; it replaced this folder's LaunchAgent plist on 12-13; it runs the installed copy
cfb-pickem-private/xmas-2026/post_xmas.py so it never depends on the main checkout being current) and exits at once until
8:00 CT on Dec 25. Then it queues the pre-rendered video through Picky's normal group outbox
(group_outbox.post: pause switch, once-only key, dry run, coach, send log; the watcher sends it and
acks "delivered") and the LaunchAgent unloads itself. A paused group or no detected group is retried
every minute until noon; after that it gives up, logs why, and unloads.

group_outbox.post makes its own short voice clip with voice.maybe_clip; for this pre-rendered video
that one call is swapped so post() carries our .mp4 (+ an .m4a fallback), the same way the 12-04
weekend preview was posted (sandbox/weekend-preview/post_preview.py).

  python3 -I post_xmas.py run          # what the LaunchAgent runs
  python3 -I post_xmas.py status       # window, video, outbox state (sends nothing)
  python3 -I post_xmas.py run --now    # post right away (only by hand; still once-only)
"""
from __future__ import annotations

import datetime as dt
import os
import subprocess
import sys
import zoneinfo
from pathlib import Path

CT = zoneinfo.ZoneInfo("America/Chicago")
AT = dt.datetime(2026, 12, 25, 8, 0, tzinfo=CT)
GIVE_UP = dt.datetime(2026, 12, 25, 12, 0, tzinfo=CT)
LABEL = "com.pickem.xmas-2026"
KEY = "holiday:christmas:2026"
KIND = "holiday"
TEXT = "Merry Christmas, a little early, from Santa Picky! The reindeer couldn't handle the hills of Italy, so Dominick stepped in. Buon Natale! 🎄"
PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
VIDEO = PRIVATE / "xmas-2026" / "santa-picky-2026.mp4"         # stable copy (the site has its own in media/)
LOG = PRIVATE / "xmas-2026" / "post.log"
SRV = Path(os.environ.get("PICKY_SERVER_DIR", "/Users/Agent/cfb-pickem/server"))
FFMPEG = "/Users/Agent/picky-video/bin/ffmpeg"


def log(msg: str) -> None:
    LOG.parent.mkdir(parents=True, exist_ok=True)
    with LOG.open("a") as f:
        f.write(f"{dt.datetime.now(CT).isoformat(timespec='seconds')} {msg}\n")


def unload() -> None:
    subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{LABEL}"], capture_output=True)


def queue(now: dt.datetime) -> str:
    import base64
    import tempfile
    sys.path.insert(0, str(SRV))
    import group_outbox
    mp4 = VIDEO.read_bytes()
    with tempfile.TemporaryDirectory() as d:  # .m4a fallback, sent only if the .mp4 attach fails
        m4a = Path(d) / "a.m4a"
        subprocess.run([FFMPEG, "-v", "error", "-y", "-i", str(VIDEO), "-vn", "-c:a", "aac", "-b:a", "96k", str(m4a)],
                       check=True)
        audio = m4a.read_bytes()
    clip = {"audio": base64.b64encode(audio).decode(), "video": base64.b64encode(mp4).decode(),
            "voice_engine": "higgs", "video_engine": "hyperframes", "video_why": "prebuilt Christmas video (one-time)"}
    group_outbox.voice.maybe_clip = lambda kind, texts, deadline=None: dict(clip)
    # a holiday post may use the last slot under the daily cap (a cap skip marks the key done: it would never go)
    group_outbox.PRIORITY_KINDS = tuple(group_outbox.PRIORITY_KINDS) + (KIND,)
    return group_outbox.post(KIND, [TEXT], KEY, expires_s=4 * 3600, now=now, manual=True)


def main(argv: list[str]) -> int:
    now = dt.datetime.now(CT)
    cmd = argv[0] if argv else "status"
    if cmd == "status":
        print(f"post at {AT.isoformat()} (now {now.isoformat(timespec='seconds')}), video {VIDEO} "
              f"{'%.1f MB' % (VIDEO.stat().st_size / 1e6) if VIDEO.exists() else 'MISSING'}, key {KEY}")
        sys.path.insert(0, str(SRV))
        import group_outbox
        print(f"done={group_outbox.done(KEY)} paused={group_outbox.paused()} dry_run={group_outbox.config()['dry_run']}")
        return 0
    if cmd != "run":
        print(__doc__)
        return 2
    if now < AT and "--now" not in argv:
        return 0
    if now > GIVE_UP and "--now" not in argv:
        log("past noon on Christmas and never queued; giving up")
        unload()
        return 0
    if not VIDEO.exists():
        log(f"video missing: {VIDEO}")
        return 1
    st = queue(now)
    log(f"post -> {st}")
    if st in ("queued", "dup"):
        log("done; unloading the LaunchAgent")
        unload()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
