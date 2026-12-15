"""
rawcall + its send-time use in humanize (12-08, MiniCPM5): raw <function>/<param> markup is parsed into calls and
never sent. Cases are the 11 raw replies from the Mac eval's proxy log (results/minicpm5-mac-1208/proxy.jsonl).

Run:  ./.venv/bin/python3 -I test_rawcall.py
"""
from __future__ import annotations

import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import humanize  # noqa: E402
import rawcall as R  # noqa: E402

ONE = '<function name="search_facts"><param name="query">Chuck P team standings points season</param></function>'
TWO = ('<function name="search_facts"><param name="query">Northwestern game Dec 8 2026</param></function>\n'
       '<function name="team_info"><param name="team">Northwestern</param><param name="topic">sched</param></function>')
CUT = '<function name="search_facts"><param name="query">Tennessee vs Iowa December 19 2026</param></function>\n<function name="'


def test_detect():
    for t in (ONE, TWO, CUT, "ok <param name=x>1</param>", "</function>", "<tool_call>{}</tool_call>"):
        assert R.has_raw(t), t
    for t in ("Chuck P is 1st at 40-20.", "x < 3 and y > 2", "the function of a bye week", None, 7, ""):
        assert not R.has_raw(t), t


def test_parse():
    assert R.parse(ONE) == [{"function": {"name": "search_facts",
                                          "arguments": {"query": "Chuck P team standings points season"}}}]
    two = R.parse(TWO)
    assert [c["function"]["name"] for c in two] == ["search_facts", "team_info"]
    assert two[1]["function"]["arguments"] == {"team": "Northwestern", "topic": "sched"}
    assert R.parse("<function name='get_standings'><param name='topic'>all-time</param>")[0]["function"] == \
        {"name": "get_standings", "arguments": {"topic": "all-time"}}, "unclosed tags and single quotes"
    assert R.parse("plain text") == []


def test_scrub():
    for t in (ONE, TWO, CUT):
        assert R.scrub(t) == "", t
    assert R.scrub("Chuck P is the 1 seed. " + ONE) == "Chuck P is the 1 seed."
    assert R.scrub("plain") == "plain" and R.scrub(None) is None


def test_humanize_never_sends_markup():
    old = os.environ.get("PICKY_HUMANIZE")
    try:
        for flag in ("1", "0"):  # even with the AI-tell scrub off
            os.environ["PICKY_HUMANIZE"] = flag
            assert (humanize.humanize(ONE, "group") or None) is None
            assert humanize.humanize("Chuck P is the 1 seed. " + ONE, "group") == "Chuck P is the 1 seed."
            assert humanize.texts(["first", TWO, "third"], "outbox") == ["first", "third"]
    finally:
        os.environ.pop("PICKY_HUMANIZE", None)
        if old is not None:
            os.environ["PICKY_HUMANIZE"] = old


def test_member_reply_markup_only_gets_safe_fallback():
    """A member reply (group/DM/web/beef send points use humanize.reply) never carries markup and is never silent:
    markup-only -> the fixed fallback line (no numbers), mixed -> the human part, plain -> unchanged."""
    for flag in ("1", "0"):
        os.environ["PICKY_HUMANIZE"] = flag
        try:
            for t in (ONE, TWO, CUT):
                out = humanize.reply(t, "group")
                assert out == humanize.RAW_FALLBACK and not R.has_raw(out), (t, out)
            assert humanize.reply("Chuck P is the 1 seed. " + ONE, "dm") == "Chuck P is the 1 seed."
            assert humanize.reply("Chuck P is the 1 seed.", "web") == "Chuck P is the 1 seed."
            assert humanize.reply(None, "web") is None and humanize.reply("", "web") == ""
        finally:
            os.environ.pop("PICKY_HUMANIZE", None)
    assert not any(c.isdigit() for c in humanize.RAW_FALLBACK)


def test_group_chat_send_points_use_reply():
    src = (Path(__file__).resolve().parent / "group_chat.py").read_text()
    assert "humanize.humanize(" not in src, "every member send point goes through humanize.reply"
    assert src.count("humanize.reply(") == 1 and "out = humanize.reply(reply, where, q=q)" in src  # inside send_text
    assert src.count('"reply": send_text(') == 3  # group/DM, beef, web


if __name__ == "__main__":
    n = 0
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
