"""
Picky's holiday videos in the league group (2026-12-13): pre-rendered videos with a hand-written line, posted at a set
Central time through the normal group outbox (kill switch, group detection, dry run, once-only key, send log; kind
"holiday" = no coach rewrite, outside the daily cap). No model call.

  2026-12-31 22:00 CT  New Year's Eve: Picky's beach party in Aruba, where it's midnight at 10 PM Central.
  2027-01-01 09:00 CT  New Year's Day: Picky, hungover, before the bowl games.

LaunchAgent com.pickem.holiday-posts runs `holiday_posts.py tick` at each post's minute (StartCalendarInterval, a few
seconds early: the watcher polls every 20 s) and every 5 minutes as a backstop (a missed minute while the Mac slept
or restarted). A tick posts every entry whose window [at - LEAD_S, until] contains now and whose key isn't done; past
`until` an entry is dropped (no NYE video at 3 AM). The post expires at `until`. Once every entry is done or past,
the tick boots its own LaunchAgent out (nothing runs all year).

Videos live in cfb-pickem-private/holiday/ (made by tools/holiday-video, see its README).
  holiday_posts.py status | tick [--dry-run]
"""

from __future__ import annotations

import base64
import datetime as dt
import fcntl
import os
import subprocess
import sys
import zoneinfo
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import group_outbox  # noqa: E402

CT = zoneinfo.ZoneInfo("America/Chicago")
PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
MEDIA = PRIVATE / "holiday"
LABEL = "com.pickem.holiday-posts"
LOCK = Path(os.environ.get("PICKY_HOLIDAY_LOCK", "/tmp/picky-holiday-posts.lock"))
LEAD_S = 60  # the calendar run fires at the minute before: queued then, the watcher (polls every 20 s) sends it by the minute


def _ct(y, mo, d, h, mi=0) -> dt.datetime:
    return dt.datetime(y, mo, d, h, mi, tzinfo=CT)


POSTS = [
    {"key": "holiday:nye:2026", "at": _ct(2026, 12, 31, 22), "until": _ct(2026, 12, 31, 22, 45),
     "video": "nye-2026.mp4",
     "text": "HAPPY NEW YEAR from Aruba! It's midnight here at 10 Central. I picked the one island where this league "
             "can party with me and still be in bed by 10:30. You're welcome."},
    {"key": "holiday:nyd:2027", "at": _ct(2027, 1, 1, 9), "until": _ct(2027, 1, 1, 12),
     "video": "nyd-2027.mp4",
     "text": "morning. please don't text loud today. I was the ball drop in Aruba last night and I have regrets. "
             "bowl games all day. sunglasses stay on."},
]


def due(now: dt.datetime, posts=None) -> list[dict]:
    """Entries whose window holds `now` and whose key isn't done yet."""
    return [p for p in (posts or POSTS) if p["at"] - dt.timedelta(seconds=LEAD_S) <= now <= p["until"]
            and not group_outbox.done(p["key"])]


def finished(now: dt.datetime, posts=None) -> bool:
    """Every entry is done or past its window."""
    return all(group_outbox.done(p["key"]) or now > p["until"] for p in (posts or POSTS))


def clip_for(p: dict) -> dict | None:
    mp4 = MEDIA / p["video"]
    m4a = mp4.with_suffix(".m4a")
    if not mp4.is_file() or not m4a.is_file():
        return None
    return {"audio": base64.b64encode(m4a.read_bytes()).decode(), "video": base64.b64encode(mp4.read_bytes()).decode(),
            "voice_engine": "higgs", "video_engine": "prebuilt", "video_why": "holiday video " + p["video"]}


def post_one(p: dict, now: dt.datetime, echo=print) -> str:
    clip = clip_for(p)
    if clip is None:  # never a bare text for a video post: the line only makes sense with it
        group_outbox.log_event("skipped", kind="holiday", key=p["key"], why="no-video", texts=[p["text"]])
        echo(f"{p['key']}: video missing in {MEDIA}")
        return "no-video"
    expires = max(60, int((p["until"] - now).total_seconds()))
    return group_outbox.post("holiday", [p["text"]], p["key"], expires_s=expires, now=now, echo=echo, clip=clip)


def unload_self() -> None:
    subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{LABEL}"], capture_output=True)


def tick(now: dt.datetime | None = None, dry_run: bool = False, echo=print) -> list[str]:
    now = now or dt.datetime.now(CT)
    LOCK.touch(exist_ok=True)
    with open(LOCK) as lk:  # the calendar run and the 5-minute backstop can start together
        fcntl.flock(lk, fcntl.LOCK_EX)
        out = []
        for p in due(now):
            if dry_run:  # a real dry run would mark the once-only key (group_outbox.post): only say what would go
                echo(f"[dry-run] would post {p['key']} ({'video ok' if clip_for(p) else 'NO VIDEO'}): {p['text']}")
                continue
            r = post_one(p, now, echo=echo)
            echo(f"{now:%Y-%m-%d %H:%M:%S} {p['key']}: {r}")
            out.append(r)
        if not dry_run and finished(now) and os.environ.get("PICKY_HOLIDAY_NO_UNLOAD") != "1":
            echo("every holiday post is done or past: unloading " + LABEL)
            unload_self()
        return out


def status(now: dt.datetime | None = None) -> str:
    now = now or dt.datetime.now(CT)
    rows = []
    for p in POSTS:
        mp4 = MEDIA / p["video"]
        state = ("done" if group_outbox.done(p["key"]) else "past" if now > p["until"] else
                 "DUE" if p in due(now) else "waiting")
        rows.append(f"{p['key']}: {state}, at {p['at']:%Y-%m-%d %H:%M %Z}, video "
                    f"{'ok ' + str(mp4.stat().st_size // 1024) + ' KB' if mp4.is_file() else 'MISSING'}"
                    f"{'' if mp4.with_suffix('.m4a').is_file() else ' (no .m4a!)'}")
    return "\n".join(rows)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else "status"
    if cmd == "tick":
        tick(dry_run="--dry-run" in sys.argv)
    else:
        print(status())
