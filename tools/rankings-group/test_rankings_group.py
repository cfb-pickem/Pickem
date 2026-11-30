"""python3 -m pytest tools/rankings-group/test_rankings_group.py (no network, no sheet, no chat.db)."""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rank_ballot as rb  # noqa: E402
import rankings_group as rg  # noqa: E402


def block_sheet(weeks, picky_header_on=None, picky_filled_on=None):
    """Rows 1-28 with 6-wide blocks: rank col, 4 humans, spare col (Picky goes there)."""
    width = 2 + 6 * len(weeks)
    rows = [[""] * width for _ in range(28)]
    for i, w in enumerate(weeks):
        c = 2 + 6 * i
        rows[0][c] = f"Week {w}"
        for j, n in enumerate(["Charlie", "Harley", "Yamsey", "Joe"]):
            rows[2][c + j] = n
        for r in range(25):
            rows[3 + r][c - 1] = f"{r + 1}."
            rows[3 + r][c] = f"Team{r}"
        if w == picky_header_on:
            rows[2][c + 4] = "Picky"
        if w == picky_filled_on:
            for r in range(25):
                rows[3 + r][c + 4] = f"P{r}"
    return rows


def test_target_uses_existing_header():
    t = rg.target(block_sheet([13, 14], picky_header_on=14), "Picky")
    assert t["week"] == 14 and t["col"] == 2 + 6 + 4 and t["has_header"] and not t["filled"]


def test_target_new_column_after_humans():
    t = rg.target(block_sheet([13, 14, 15]), "Picky")
    assert t["week"] == 15 and t["why"] == "new" and t["col"] == 2 + 6 * 2 + 4 and not t["has_header"]


def test_target_filled_is_left_alone():
    assert rg.target(block_sheet([14], picky_header_on=14, picky_filled_on=14), "Picky")["filled"]


def test_no_room_when_next_block_is_adjacent():
    rows = block_sheet([14, 15])
    # squeeze: move week 15's rank labels into the spare column of week 14
    for r in range(25):
        rows[3 + r][2 + 4] = f"{r + 1}."
    rows[0][2 + 6], rows[0][2 + 5] = "", "Week 15"
    col, why = rg.picky_col(rows, {"week": 14, "col": 2}, {"week": 15, "col": 2 + 5}, "Picky")
    assert col is None


def test_col_letters():
    assert [rg.col_letter(i) for i in (0, 25, 26, 36)] == ["A", "Z", "AA", "AK"]


def test_sheet_name_style():
    vals = [[], [], [], ["1.", "Ohio St.", "Ohio St.", "Ohio St", "North Dakota St", "LA Tech", "UCONN"]]
    st = rb.sheet_styles(vals)
    assert rb.sheet_name("Ohio State", st) == "Ohio St."
    assert rb.sheet_name("North Dakota State", st) == "North Dakota St"
    assert rb.sheet_name("Louisiana Tech", st) == "LA Tech"
    assert rb.sheet_name("UConn", st) == "UCONN"
    assert rb.sheet_name("Boise State", {}) == "Boise St"


def test_favorite_never_below_data_rank():
    rows = [{"team": t, "score": s, "resume_rank": i + 1} for i, (t, s) in
            enumerate([("A", 5), ("B", 4), ("C", 3), ("Notre Dame", 2), ("E", 1)])]
    out = rb.favorite(rows, {"favorite_team": "Notre Dame", "favorite_bump_spots": 2})
    assert [r["team"] for r in out].index("Notre Dame") == 1


def test_cap_lift_is_conference_neutral():
    rows = [{"team": "Strong", "score": 9, "resume_rank": 10}, {"team": "R1", "score": 5, "resume_rank": 1},
            {"team": "R2", "score": 4, "resume_rank": 2}, {"team": "R3", "score": 3, "resume_rank": 3}]
    out = rb.cap_lift(rows, 6)
    assert out[0]["team"] != "Strong" and [r["team"] for r in out].index("Strong") >= 10 - 6 - 1
