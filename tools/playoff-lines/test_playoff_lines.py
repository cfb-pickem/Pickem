"""Offline checks for playoff_lines (synthetic league, no network): every stage from 3 open games to all final
computes, renders a tree with one leaf path per outcome, and the % match a hand count."""
import copy
import datetime as dt
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import playoff_lines as pl  # noqa: E402

NOW = dt.datetime(2026, 12, 5, 9, 0, tzinfo=pl.CT)


def league():
    pts = {"A": 37, "B": 33, "C": 32, "D": 32, "E": 32, "F": 31, "G": 30, "H": 20}
    picks = [  # per game: team -> side
        {"A": "away", "B": "home", "C": "away", "D": "home", "E": "away", "F": "home", "G": "away", "H": "home"},
        {"A": "home", "B": "home", "C": "home", "D": "home", "E": "away", "F": "home", "G": "away", "H": "home"},
        {"A": "away", "B": "home", "C": "away", "D": "home", "E": "away", "F": "away", "G": "away", "H": "any"},
    ]
    games = [{"id": 10 + k, "home": f"Home{k}", "away": f"Away{k}", "league_line": -3.5, "feed_line": -3.5,
              "kick": f"2026-12-05T{11 + 4 * k}:00:00", "picks": p, "final": False, "state": "pre"}
             for k, p in enumerate(picks)]
    return {"season": 2026, "week": 14, "points": pts, "games": games}


def settle(d, k, home_pts, away_pts):
    g = d["games"][k]
    g.update(final=True, home_pts=home_pts, away_pts=away_pts, state="post")
    g["covered"] = "home" if home_pts - away_pts + g["league_line"] > 0 else "away"
    for t, s in g["picks"].items():
        if s in ("any", g["covered"]):
            d["points"][t] += 1


def test_every_stage_renders_and_hand_counts():
    d = league()
    for stage in range(4):
        C = pl.compute(copy.deepcopy(d), {})
        assert len(C["rows"]) == 2 ** (3 - stage)
        # equal lines = 50/50, so a % is (in + share of ties) over the outcomes
        for t, p in C["players"].items():
            exp = sum((1 if t in r["in"] else r["tie_spots"] / len(r["tie"]) if t in r["tie"] else 0)
                      for r in C["rows"]) / len(C["rows"])
            assert abs(p["playoff_pct"] - round(100 * exp, 1)) < 0.11, (stage, t)
        page = pl.build_html(C, NOW)
        assert ("The playoff field" in page) == (stage == 3)
        assert page.count("GAME ") == 3 and page.count("&middot; FINAL") == stage
        new = [d["games"][stage - 1]] if stage else []
        cap = pl.caption(C, new, None)
        assert "—" not in cap and len(cap) <= 440
        if stage < 3:
            settle(d, stage, 30, 20)


def test_pregame_points_check_catches_drift():
    d = league()
    settle(d, 0, 30, 20)
    st = {"pregame_points": league()["points"]}
    pl.compute(copy.deepcopy(d), st)  # consistent
    st["pregame_points"]["B"] += 1
    try:
        pl.compute(copy.deepcopy(d), st)
    except AssertionError:
        return
    raise AssertionError("drift not caught")


def test_group_only_no_dm_copy():  # Charlie 2026-12-05: no DM copies
    import types
    saved = sys.modules.get("group_outbox"), pl.charlie_dm_chat
    sys.modules["group_outbox"] = types.SimpleNamespace(config=lambda: {"group_guid": "any;+;group123456"})
    pl.charlie_dm_chat = lambda: "any;-;+15550001111"
    try:
        both = pl.send(Path("x.png"), "t", {}, dry=True)
        dm_only = pl.send(Path("x.png"), "t", {}, dry=True, to_group=False)
    finally:
        pl.charlie_dm_chat = saved[1]
        if saved[0] is None:
            sys.modules.pop("group_outbox")
        else:
            sys.modules["group_outbox"] = saved[0]
    assert set(both) == {"group", "text"} and set(dm_only) == {"text"}
    assert "401869534" in pl.GROUP_SKIP  # UCLA at Indiana, the 12-05 night game: no group post
    assert not {"401858318", "401869545"} & pl.GROUP_SKIP  # Miami and Georgia finals still post to the group


def test_a_finished_job_stays_off_after_a_restart(monkeypatch):
    calls = []
    monkeypatch.setattr(pl.subprocess, "run", lambda cmd, **k: calls.append(cmd[1]))
    pl.unload_agent("com.pickem.test")
    assert calls == ["disable", "bootout"]
