"""
New Year's Day hangover (hangover.py) + the holiday video posts (holiday_posts.py, group_outbox kind "holiday").
Flavor only: the reply's own words, numbers and lines come through untouched; the window is Jan 1 05:00-24:00 CT; the
override file/env and side processes; outbox posts get one touch on their first text, the hungover morning post none.
Holiday posts: due windows, no-video skip, a pre-rendered clip used instead of voice.maybe_clip, no daily cap.
Temp private dir, no network, no model.

Run:  ./.venv/bin/python3 -I test_hangover.py
"""
from __future__ import annotations

import base64
import datetime as dt
import json
import os
import re
import sys
import tempfile
from pathlib import Path

TMP = tempfile.mkdtemp(prefix="hangover-test-")
os.environ["PICKY_PRIVATE_DIR"] = TMP
os.environ.pop("PICKY_HANGOVER", None)  # alltests.sh turns it off for every other test
os.environ.pop("PICKY_SIDE", None)
os.environ.pop("PICKY_GROUP_PORT", None)
os.environ["PICKY_HOLIDAY_LOCK"] = str(Path(TMP) / "lock")
os.environ["PICKY_HOLIDAY_NO_UNLOAD"] = "1"
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
import group_outbox as ob  # noqa: E402
import hangover as H  # noqa: E402
import holiday_posts as HP  # noqa: E402
import humanize  # noqa: E402

ob._coach_post = lambda kind, key, texts, full, lim: texts  # never the live Opus coach from a test
ob.voice.maybe_clip = lambda *a, **k: None  # no voice clip for the cap-filling posts (holiday uses its own)

CT = H.CT
NYD = dt.datetime(2027, 1, 1, 10, 30, tzinfo=CT)
FAILS = []


def check(name, cond, detail=""):
    print(("ok   " if cond else "FAIL ") + name + (f"  [{detail}]" if detail and not cond else ""))
    if not cond:
        FAILS.append(name)


def body_kept(src: str, out: str) -> bool:
    """Every word/number of the reply is still there, in order ('!' may have become '.')."""
    calm = src.replace("!", ".")
    return calm.strip() in out or src.strip() in out


# --- the window -------------------------------------------------------------------------------------------------
check("off on New Year's Eve", not H.active(dt.datetime(2026, 12, 31, 23, 59, tzinfo=CT)))
check("off overnight (still partying)", not H.active(dt.datetime(2027, 1, 1, 4, 59, tzinfo=CT)))
check("on at 05:00 CT Jan 1", H.active(dt.datetime(2027, 1, 1, 5, 0, tzinfo=CT)))
check("on at 23:59 CT Jan 1", H.active(dt.datetime(2027, 1, 1, 23, 59, tzinfo=CT)))
check("off Jan 2 00:00 CT", not H.active(dt.datetime(2027, 1, 2, 0, 0, tzinfo=CT)))
check("UTC input is read in Central", H.active(dt.datetime(2027, 1, 1, 12, 0, tzinfo=dt.timezone.utc))
      and not H.active(dt.datetime(2027, 1, 1, 10, 0, tzinfo=dt.timezone.utc)))
check("any year", H.active(dt.datetime(2030, 1, 1, 9, tzinfo=CT)))
check("off on a normal day", not H.active(dt.datetime(2027, 1, 5, 12, tzinfo=CT)))

# --- overrides + side processes -----------------------------------------------------------------------------------
H.FLAG_FILE.parent.mkdir(parents=True, exist_ok=True)
H.FLAG_FILE.write_text("off\n")
check("flag file off kills it on Jan 1", not H.active(NYD))
H.FLAG_FILE.write_text("on")
check("flag file on forces it", H.active(dt.datetime(2027, 3, 3, tzinfo=CT)))
H.FLAG_FILE.unlink()
os.environ["PICKY_HANGOVER"] = "off"
check("env off wins", not H.active(NYD))
os.environ.pop("PICKY_HANGOVER")
os.environ["PICKY_SIDE"] = "1"
check("side process (exam/replay): never", not H.active(NYD))
os.environ.pop("PICKY_SIDE")

# --- flavor only --------------------------------------------------------------------------------------------------
REPLIES = [
    "Ohio State -7.5 vs Texas, kickoff 3:30 CT. I'm on the Buckeyes. Chuck has Texas!",
    "You're 41-27 ATS, 2nd place, 3 back of Steve. That's not losing, that's lurking.",
    "Rose Bowl line moved from -3 to -4.5. Link: https://cfb-pickem.github.io/Pickem/bowlmania.html",
    "Here's the slate:\n1. Georgia -6.5\n2. Oregon +2.5\n3. Miami -1",
    'He said "no way that covers!" and it covered by 9.',
]
for i, r in enumerate(REPLIES):
    out = H.flavor(r, "dm", now=NYD)
    check(f"reply {i}: flavored", out != r and len(out) > len(r), out)
    check(f"reply {i}: every word + number kept", body_kept(r, out), out)
    check(f"reply {i}: same numbers", re.findall(r"[-+]?\d+(?:\.\d+)?", out) == re.findall(r"[-+]?\d+(?:\.\d+)?", r), out)
check("links and quotes untouched", "bowlmania.html" in H.flavor(REPLIES[2], "dm", now=NYD)
      and '"no way that covers!"' in H.flavor(REPLIES[4], "dm", now=NYD))
check("no shouting", "!" not in H.flavor("Let's go! Cover city!", "group", now=NYD).replace('"', ""))
check("?! calms to ?", "?." not in H.flavor("You took Texas?! Bold.", "group", now=NYD))
check("unchanged on a normal day", H.flavor(REPLIES[0], "dm", now=dt.datetime(2027, 1, 2, 10, tzinfo=CT)) == REPLIES[0])
check("Chinese reply untouched", H.flavor("俄亥俄州立 -7.5", "dm", now=NYD) == "俄亥俄州立 -7.5")
check("raw-markup fallback untouched", H.flavor(H.RAW_FALLBACK, "dm", now=NYD) == H.RAW_FALLBACK)
check("empty / non-text untouched", H.flavor("", "dm", now=NYD) == "" and H.flavor(None, "dm", now=NYD) is None)
check("the hungover morning post itself: untouched", H.flavor("morning.", "outbox:holiday", now=NYD) == "morning.")
outs = [H.flavor(f"Reply number {i} about the bowl games.", "group", now=NYD) for i in range(40)]
check("variety (many different touches over 40 replies)", len({o.split(" Reply")[0] for o in outs}) >= 10)

eve = [H.flavor(f"Evening reply {i}.", "group", now=dt.datetime(2027, 1, 1, 20, tzinfo=CT)) for i in range(60)]
check("no morning lines at night", not any(m in o for o in eve for m in H.MORNING_ONLY))

# --- the banks: no facts in the costume ---------------------------------------------------------------------------
TEAMS = set()
try:
    TEAMS = {k.lower() for k in json.loads((HERE / "team_looks.json").read_text())["teams"]}
except (OSError, ValueError, KeyError):
    pass
for line in H.OPENERS + H.CLOSERS:
    check(f"bank line has no digit: {line!r}", not re.search(r"\d", line))
    check(f"bank line is short: {line!r}", len(line) <= 48)
    check(f"bank line has no em dash or emoji: {line!r}", not re.search(r"[—–\U0001F300-\U0001FAFF]", line))
    words = {w.lower() for w in re.findall(r"[A-Za-z']+", line)}
    check(f"bank line names no team: {line!r}", not (words & TEAMS) or words & TEAMS <= {"aruba"}, words & TEAMS)

# --- wired into the send points -----------------------------------------------------------------------------------
H.FLAG_FILE.write_text("on")
out = humanize.reply("Georgia is -6.5. Lock it in!", "dm")
check("humanize.reply flavors member replies (after the rails)", out != "Georgia is -6.5. Lock it in!" and "-6.5" in out, out)
t = humanize.texts(["Bowl trivia: who won the 1985 Rose Bowl?", "A) UCLA B) Iowa"], "outbox:trivia_q")
check("outbox post: only the first text touched", t[1] == "A) UCLA B) Iowa" and t[0] != "Bowl trivia: who won the 1985 Rose Bowl?", t)
check("outbox holiday post untouched", humanize.texts(["morning."], "outbox:holiday") == ["morning."])
H.FLAG_FILE.unlink()
real_active = H.active
for day, same in ((dt.datetime(2026, 12, 20, 12, tzinfo=CT), True), (NYD, False)):  # not today's date
    H.active = lambda now=None, day=day: real_active(now or day)
    check(f"humanize.reply on {day:%b %d}: {'unchanged' if same else 'hungover'}",
          (humanize.reply("Georgia is -6.5.", "dm") == "Georgia is -6.5.") is same)
H.active = real_active

# --- holiday posts ------------------------------------------------------------------------------------------------
nye, nyd = HP.POSTS
check("NYE post at 22:00 CT 12-31", nye["at"] == dt.datetime(2026, 12, 31, 22, tzinfo=CT))
check("NYD post at 09:00 CT 1-1", nyd["at"] == dt.datetime(2027, 1, 1, 9, tzinfo=CT))
for p in HP.POSTS:
    check(f"{p['key']} text fits one post", len(p["text"]) <= ob.DEFAULTS["max_chars"], len(p["text"]))
check("not due the minute before the calendar run", HP.due(dt.datetime(2026, 12, 31, 21, 58, 50, tzinfo=CT)) == [])
check("due at the calendar run (21:59)", [p["key"] for p in HP.due(dt.datetime(2026, 12, 31, 21, 59, 1, tzinfo=CT))] == [nye["key"]])
check("dropped after its window", HP.due(dt.datetime(2026, 12, 31, 22, 46, tzinfo=CT)) == [])
check("NYD due at 09:00", [p["key"] for p in HP.due(dt.datetime(2027, 1, 1, 9, 0, 5, tzinfo=CT))] == [nyd["key"]])

ob.save_config(group_guid="any;+;test", dry_run=False)
at = dt.datetime(2026, 12, 31, 21, 59, 5, tzinfo=CT)
check("no video = no post (never the line alone)", HP.post_one(nye, at) == "no-video" and not ob.done(nye["key"]))
HP.MEDIA.mkdir(parents=True, exist_ok=True)
(HP.MEDIA / nye["video"]).write_bytes(b"MP4DATA")
(HP.MEDIA / nye["video"]).with_suffix(".m4a").write_bytes(b"M4ADATA")
for i in range(6):  # a busy bowl day: the daily cap is full
    ob.post("cover", [f"ping {i}"], f"cap-fill-{i}", now=at - dt.timedelta(hours=1))
r = HP.tick(now=at, echo=lambda *a: None)
check("tick posts the NYE video past a full daily cap", r == ["queued"], r)
items = [json.loads(p.read_text()) for p in sorted(ob.OUTBOX.glob("*.json"))]
hol = [x for x in items if x.get("kind") == "holiday"]
check("queued with the pre-rendered video + audio", hol and base64.b64decode(hol[0]["video"]) == b"MP4DATA"
      and base64.b64decode(hol[0]["audio"]) == b"M4ADATA", hol[:1])
check("expires at the window end", hol and abs(hol[0]["expires"] - nye["until"].timestamp()) < 2, hol[:1])
check("once only", HP.tick(now=at + dt.timedelta(minutes=5), echo=lambda *a: None) == [])
check("not finished before New Year's Day's post", not HP.finished(at))
check("finished after both", HP.finished(dt.datetime(2027, 1, 1, 12, 1, tzinfo=CT)))
check("dry-run tick marks nothing", HP.tick(now=dt.datetime(2027, 1, 1, 9, 0, 1, tzinfo=CT), dry_run=True, echo=lambda *a: None) == []
      and not ob.done(nyd["key"]))

print("FAILS: " + (", ".join(FAILS) if FAILS else "none"))
sys.exit(1 if FAILS else 0)
