"""casino_xmas_club.py: who gets the card, and the text (no network, no texts)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import casino_xmas_club as xc  # noqa: E402


def test_only_wallets_with_neither_club():
    def r(n, bal, club=None, evil=None):
        return {"team_name": n, "balance": bal, "club_at": club, "evil_club_at": evil}
    rows = [r("zero", 0), r("plain", 500), r("member", 0, club="x"), r("evil", 0, evil="x"), r("never opened", None)]
    assert [x["team_name"] for x in xc.todo(rows)] == ["zero", "plain"]


def test_text():
    for extra in ("", xc.ZERO, xc.ON_TABLE):
        t = xc.compose("DaddyFreeman", extra)
        assert len(t) <= 300 and "\u2014" not in t and xc.cp.CASINO_URL in t and extra in t


def test_grant_check():
    """At 0: exactly the club's 1,000. At 0 with a bet riding, or with chips: not one chip moves."""
    r = {"user_id": "u", "team_id": 1, "team_name": "T"}
    auto = {"id": 9, "game": "broke", "note": {"auto": "players club auto-reload"}}

    def run(before, riding, after, ledger):
        bal, led = iter([before, after]), iter([[{"id": 8}], ledger])
        xc.cp.rpc = lambda fn, a: riding if fn == "casino_riding" else {"ok": True}
        xc.cp.rest_get = lambda p: ([{"balance": next(bal)}] if p.startswith("casino_wallets") else
                                    [{"club_at": "x"}] if p.startswith("casino_vip") else next(led))
        return xc.grant_one(r)
    assert run(0, 0, 1000, [auto])["ok"] and run(0, 0, 1000, [auto])["reloaded"]
    assert not run(0, 0, 0, [])["ok"] and not run(0, 0, 2000, [auto, auto])["ok"]
    assert run(0, 411, 0, [])["ok"] and run(500, 0, 500, [])["ok"] and not run(500, 0, 1500, [auto])["ok"]


if __name__ == "__main__":
    test_only_wallets_with_neither_club()
    test_text()
    test_grant_check()
    print("3 tests ok")
