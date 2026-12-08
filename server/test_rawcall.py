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


if __name__ == "__main__":
    n = 0
    for k, fn in list(globals().items()):
        if k.startswith("test_") and callable(fn):
            fn()
            n += 1
            print("ok", k)
    print(f"{n} tests ok")
