"""Offline checks for halftime.py (synthetic league, no network): the live % match an independent 8-branch hand count
with pregame inputs, the halftime cover model behaves, and the message lists only live contenders, highest first."""
import datetime as dt
import itertools
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import halftime as ht  # noqa: E402

PTS = {"A": 37, "B": 34, "C": 32, "D": 33, "E": 32, "F": 32, "G": 30, "H": 20}
PICKS = [
    {"A": "away", "B": "home", "C": "away", "D": "home", "E": "away", "F": "home", "G": "away", "H": "home"},
    {"A": "home", "B": "home", "C": "home", "D": "home", "E": "away", "F": "home", "G": "away", "H": "home"},
    {"A": "away", "B": "home", "C": "away", "D": "home", "E": "away", "F": "away", "G": "away", "H": "any"},
]
LEAGUE = [-3.5, -9.5, -13.5]
MARKET = [-3.0, -8.5, -14.0]


def games():
    return [{"id": 10 + k, "home": f"Home{k}", "away": f"Away{k}", "league_line": LEAGUE[k], "market_line": MARKET[k],
             "picks": PICKS[k], "final": False} for k in range(3)]


def phi(x):
    return 0.5 * (1 + math.erf(x / math.sqrt(2)))


def hand_count(p_home):
    """8 branches by hand: who covers each game -> final points -> top 4, a tie across the cut shared evenly."""
    pct = {t: 0.0 for t in PTS}
    for oc in itertools.product(("home", "away"), repeat=3):
        w = 1.0
        f = dict(PTS)
        for k, side in enumerate(oc):
            w *= p_home[k] if side == "home" else 1 - p_home[k]
            for t, s in PICKS[k].items():
                if s == side or s == "any":
                    f[t] += 1
        cut = sorted(f.values(), reverse=True)[3]
        above = [t for t in f if f[t] > cut]
        level = [t for t in f if f[t] == cut]
        for t in above:
            pct[t] += w
        for t in level:
            pct[t] += w * (4 - len(above)) / len(level)
    return {t: 100 * v for t, v in pct.items()}


def test_pregame_inputs_match_8_branch_hand_count():
    a = ht.live_odds(PTS, games(), {})
    exp = hand_count([phi((LEAGUE[k] - MARKET[k]) / 14) for k in range(3)])
    assert a["n_outcomes"] == 8
    for t in PTS:
        assert abs(a["players"][t]["playoff_pct"] - exp[t]) < 0.06, (t, a["players"][t]["playoff_pct"], exp[t])
    assert abs(sum(exp.values()) - 400) < 1e-9


def test_live_game_override_matches_hand_count():
    p0, _ = ht.p_home_cover_half(7, -3.5, -3.0, None)
    a = ht.live_odds(PTS, games(), {"10": p0})
    exp = hand_count([p0, phi((LEAGUE[1] - MARKET[1]) / 14), phi((LEAGUE[2] - MARKET[2]) / 14)])
    for t in PTS:
        assert abs(a["players"][t]["playoff_pct"] - exp[t]) < 0.06, t


def test_final_game_drops_out():
    gs = games()
    gs[0].update(final=True, covered="home")
    pts = dict(PTS)
    for t, s in PICKS[0].items():
        if s in ("home", "any"):
            pts[t] += 1
    a = ht.live_odds(pts, gs, {})
    exp = hand_count([1.0, phi((LEAGUE[1] - MARKET[1]) / 14), phi((LEAGUE[2] - MARKET[2]) / 14)])
    assert a["n_outcomes"] == 4
    for t in PTS:
        assert abs(a["players"][t]["playoff_pct"] - exp[t]) < 0.06, t


def test_halftime_cover_model():
    # ESPN win prob: a pick'em league line (0) means cover == win
    assert abs(ht.p_home_cover_half(0, 0.0, -3.0, 0.62)[0] - 0.62) < 1e-9
    # laying points lowers the cover chance below the win chance, getting points raises it
    assert ht.p_home_cover_half(0, -3.5, -3.0, 0.62)[0] < 0.62 < ht.p_home_cover_half(0, 3.5, -3.0, 0.62)[0]
    # no win prob: a home lead of half the pregame spread, league line == market line -> 50/50
    assert abs(ht.p_home_cover_half(2, -4.0, -4.0, None)[0] - 0.5) < 1e-9
    # a bigger lead only helps; a blowout win prob of 1.0 is clamped, not an error
    assert ht.p_home_cover_half(14, -3.5, -3.0, None)[0] > ht.p_home_cover_half(3, -3.5, -3.0, None)[0]
    assert 0.99 < ht.p_home_cover_half(28, -3.5, -3.0, 1.0)[0] < 1


def test_message_lists_live_contenders_highest_first():
    a = ht.live_odds(PTS, games(), {})
    e = {"home": ("Home0", 14), "away": ("Away0", 10)}
    s = ht.message(games()[0], e, a, list(PTS))
    lines = s.splitlines()
    assert lines[0] == "Halftime: Away0 10, Home0 14. Live playoff odds:"
    P = a["players"]
    live = [t for t in PTS if P[t]["status"] in ("alive", "tiebreaker_only")]
    assert len(lines) == 1 + len(live)
    names = [ln.rsplit(" ", 1)[0] for ln in lines[1:]]
    assert names == sorted(live, key=lambda t: (-P[t]["playoff_pct"], t))
    assert "H" not in names and not any(P[t]["status"] == "clinched" for t in names)
    assert "—" not in s and len(s) < 280


def test_fake_parse_and_espn_phase():
    f = ht.parse_fake(["x", "show", "--fake", "401858318:10-14:0.7"])
    assert f["401858318"]["home"][1] == 14 and f["401858318"]["away"][1] == 10 and f["401858318"]["wp"] == 0.7
    assert ht.parse_fake(["x"]) is None


def test_missed_halftime_marks_and_no_post(tmp_path, monkeypatch):
    monkeypatch.setattr(ht, "DIR", tmp_path)
    kick = dt.datetime(2026, 12, 5, 11, 0, tzinfo=ht.CT)
    st = {"season": 2026, "week": 14, "posted": {},
          "games": {"1": {"kick": kick.isoformat(), "home": "Miami", "away": "Wake Forest"}}}
    ht.pl.save_state(tmp_path / "state.json", st)
    monkeypatch.setattr(ht, "unload", lambda why: None)
    ht.run(now=kick + dt.timedelta(hours=2), espn=lambda gid: {"phase": "second", "detail": "8:00 - 3rd"})
    st = ht.pl.load_state(tmp_path / "state.json")
    assert st["posted"]["1"]["how"].startswith("missed") and st["done"]
