"""python3 -m pytest tools/bowlmania/test_sync.py (or: python3 tools/bowlmania/test_sync.py)"""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import sync  # noqa: E402


def ev(i, date, note, away, home, away_id="1", home_id="2"):
    return {"id": str(i), "date": date, "competitions": [{
        "notes": [{"headline": note}],
        "competitors": [{"homeAway": "away", "team": {"id": away_id, "location": away}},
                        {"homeAway": "home", "team": {"id": home_id, "location": home}}]}]}


def test_parse_bowls_cfp_and_tbd():
    rows = sync.parse([
        ev(401874419, "2026-12-26T20:30Z", "Duke's Mayo Bowl", "Illinois", "North Carolina"),
        ev(401874300, "2027-01-15T00:30Z", "College Football Playoff Semifinal at the Capital One Orange Bowl", "TBD", "TBD", "-1", "-2"),
        ev(1, "2026-12-26T20:30Z", "", "A", "B"),  # no bowl name: not a bowl
    ])
    assert [r["game_id"] for r in rows] == [401874419, 401874300]
    mayo, semi = rows
    assert mayo == {"game_id": 401874419, "season": 2026, "bowl": "Duke's Mayo Bowl", "kind": "bowl",
                    "start_ct": "2026-12-26T14:30:00", "away": "Illinois", "home": "North Carolina"}
    assert semi["kind"] == "cfp" and semi["season"] == 2026 and semi["away"] is None and semi["home"] is None
    assert semi["start_ct"] == "2027-01-14T18:30:00"


def test_week_for_uses_the_nearest_postseason_row():
    known = [{"week": 16, "Start (CT)": "2026-12-19T11:00:00"}, {"week": 18, "Start (CT)": "2027-01-02T11:00:00"}]
    assert sync.week_for("2026-12-20T10:00:00", known) == 16
    assert sync.week_for("2027-01-01T10:00:00", known) == 18
    assert sync.week_for("2027-01-01T10:00:00", []) == 16


def test_missing_bowl_insert_leaves_out_the_generated_column():
    """all_games.cfb_season is a generated column: sending it is a 400 (2026-12-15)."""
    posts = {}
    rows = sync.parse([ev(401874404, "2026-12-16T02:00Z", "Frisco Football Classic", "Buffalo", "North Texas")])
    real = sync.fetch, sync._http
    sync.fetch = lambda: rows
    sync._http = lambda method, path, body=None, headers=None: posts.update({path.split("?")[0]: body}) if method == "POST" else []
    try:
        assert sync.main([]) == 0
    finally:
        sync.fetch, sync._http = real
    assert posts["all_games"] == [{"GameId": 401874404, "week": 16, "Start (CT)": "2026-12-15T20:00:00",
                                   "Away": "Buffalo", "Home": "North Texas"}]


if __name__ == "__main__":
    test_parse_bowls_cfp_and_tbd(); test_week_for_uses_the_nearest_postseason_row()
    test_missing_bowl_insert_leaves_out_the_generated_column(); print("ok")
