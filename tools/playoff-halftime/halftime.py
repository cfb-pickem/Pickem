"""Live playoff % at halftime of each open pool game in the last pool week: Picky posts ONE short list to the league
group (score + each contender's live playoff %, highest first). Plain code, no LLM (Charlie 2026-12-05: "Maybe at half
time of each game live % in a short list to the group too").

  halftime.py show [--fake GAMEID:AWAY-HOME[:WP]]   the message it would post now (a fake halftime for testing)
  halftime.py run [--dry-run] [--fake ...]          the LaunchAgent (com.pickem.playoff-halftime, every minute)

Math (same as playoff-lines/engine.py, so the halftime list and the chart agree):
  - season points, revealed picks, finals and pregame betting lines come from playoff_lines.pull()/compute() (compute
    also runs its points cross-checks; any failed check = no post);
  - every remaining game but the live one: P(home covers) = Phi((league_line - pregame market line) / 14);
  - the game at halftime: the second half's margin is Normal(mu, s), s = 14 * sqrt(1/2). mu comes from ESPN's live home
    win probability when the summary has it (P(win) = Phi((lead + mu) / s), so P(cover) = Phi(z_win + league_line / s)),
    else from the pregame market line (mu = -market_line / 2);
  - brute force every outcome (engine.analyze), a tie across the cut is shared evenly (hidden tiebreaker picks decide).
Clinched and eliminated players are left off the list.

Halftime = ESPN summary status STATUS_HALFTIME. Once per game (state file); a game seen past halftime without a post
is marked missed (no late post). The LaunchAgent unloads itself once every open pool game is posted or missed, or
8 h after the last kickoff. Kill switch PICKY_GROUP_PAUSE holds it (group_outbox).

Private state (never in this public repo): /Users/Agent/cfb-pickem-private/playoff_halftime/
"""

from __future__ import annotations

import copy
import datetime as dt
import json
import math
import os
import re
import statistics
import subprocess
import sys
from pathlib import Path

import httpx

HERE = Path(__file__).resolve().parent
LINES = HERE.parent / "playoff-lines"
SERVER = HERE.parent.parent / "server"
sys.path.insert(0, str(LINES))
sys.path.insert(1, str(SERVER))

import engine  # noqa: E402
import playoff_lines as pl  # noqa: E402

CT = pl.CT
DIR = pl.PRIVATE / "playoff_halftime"
LABEL = "com.pickem.playoff-halftime"
HALF_SD = engine.SD * math.sqrt(0.5)
_N = statistics.NormalDist()


# -----------------------------------------------------------------------------
# live game
# -----------------------------------------------------------------------------


def espn_live(gid) -> dict:
    """{'phase': pre|half|first|second|post, 'home': (name, pts), 'away': (name, pts), 'wp': home win prob | None}."""
    d = httpx.get(pl.ESPN.format(gid), timeout=20).json()
    c = d["header"]["competitions"][0]
    st = c["status"]
    t = st["type"]
    out = {"wp": None, "detail": t.get("shortDetail") or t.get("detail")}
    for x in c["competitors"]:
        tm = x["team"]
        out[x["homeAway"]] = (tm.get("location") or tm.get("displayName"), int(float(x.get("score") or 0)))
    period = st.get("period") or 0
    det = (t.get("shortDetail") or t.get("detail") or "").lower()
    if t.get("completed") or t.get("state") == "post":
        out["phase"] = "post"
    elif t.get("name") == "STATUS_HALFTIME" or "halftime" in (det, (t.get("description") or "").lower()):
        out["phase"] = "half"
    elif t.get("state") == "in":
        out["phase"] = "second" if period >= 3 or re.search(r"\b(3rd|4th|ot)\b", det) else "first"
    else:
        out["phase"] = "pre"
    wp = d.get("winprobability") or []
    if wp and wp[-1].get("homeWinPercentage") is not None:
        out["wp"] = float(wp[-1]["homeWinPercentage"])
    return out


def p_home_cover_half(lead: int, league_line: float, market_line: float | None, wp: float | None) -> tuple[float, str]:
    """P(home covers the league line) at halftime. lead = home pts - away pts."""
    if wp is not None:
        z = _N.inv_cdf(min(max(wp, 0.001), 0.999)) + float(league_line) / HALF_SD
        how = f"ESPN win prob {wp:.3f}"
    else:
        mu = -float(market_line) / 2 if market_line is not None else 0.0
        z = (lead + mu + float(league_line)) / HALF_SD
        how = f"lead + pregame line {market_line}"
    return _N.cdf(z), how


# -----------------------------------------------------------------------------
# the %
# -----------------------------------------------------------------------------


def live_odds(points: dict, games: list[dict], live: dict[str, float]) -> dict:
    """games: playoff_lines.compute()["games"] (final flag, covered, picks, league_line, market_line).
    live: {game id: P(home covers)} for games in progress; every other open game uses its pregame market line."""
    open_games = [dict(g, p_home=live.get(str(g["id"]), engine.p_home_cover(g["league_line"], g["market_line"])))
                  for g in games if not g["final"]]
    return engine.analyze(points, open_games)


def message(g: dict, e: dict, a: dict, shown: list[str]) -> str:
    P = a["players"]
    alive = sorted((t for t in shown if P[t]["status"] in ("alive", "tiebreaker_only")),
                   key=lambda t: (-P[t]["playoff_pct"], t))

    def pct(x):
        return "<1%" if 0 < x < 0.5 else ">99%" if 99.5 <= x < 100 else f"{math.floor(x + 0.5)}%"
    lines = [f"Halftime: {e['away'][0]} {e['away'][1]}, {e['home'][0]} {e['home'][1]}. Live playoff odds:"]
    lines += [f"{pl.nick(t)} {pct(P[t]['playoff_pct'])}" for t in alive]
    s = "\n".join(lines)
    assert "—" not in s and "–" not in s
    return s


def build(gid: str, e: dict, now: dt.datetime, db=None) -> dict:
    """Pull the league, run playoff_lines' checks, compute live odds with game gid at halftime (ESPN state e)."""
    d = pl.pull(db or pl.DB(), now)
    lst = copy.deepcopy(pl.load_state(pl.state_path(d["season"], d["week"])))  # read-only: never saved
    C = pl.compute(d, lst)
    g = next(x for x in C["games"] if str(x["id"]) == str(gid))
    assert not g["final"], ("halftime game already final", gid)
    assert pl.playoff_race.same(e["home"][0], g["home"]) and pl.playoff_race.same(e["away"][0], g["away"]), \
        ("ESPN home/away differs from the DB", gid, e)
    lead = e["home"][1] - e["away"][1]
    p, how = p_home_cover_half(lead, g["league_line"], g["market_line"], e.get("wp"))
    a = live_odds(C["points"], C["games"], {str(gid): p})
    assert abs(a["weight_check"] - 1) < 1e-6
    return {"text": message(g, e, a, C["shown"]), "p_home": p, "how": how, "game": g, "analysis": a,
            "season": d["season"], "week": d["week"], "games": C["games"]}


# -----------------------------------------------------------------------------
# state + run
# -----------------------------------------------------------------------------


def log(msg: str) -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    line = f"{dt.datetime.now(CT):%Y-%m-%d %H:%M:%S} {msg}"
    print(line, flush=True)
    with open(DIR / "run.log", "a") as f:
        f.write(line + "\n")


def unload(why: str) -> None:
    log(f"{why}; unloading the LaunchAgent")
    subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{LABEL}"], capture_output=True)


def parse_fake(argv: list[str]) -> dict | None:
    """--fake GAMEID:AWAY-HOME[:WP] -> {gid: espn-like halftime dict}; team names are filled in from the DB."""
    if "--fake" not in argv:
        return None
    gid, score, *wp = argv[argv.index("--fake") + 1].split(":")
    a, h = (int(x) for x in score.split("-"))
    return {gid: {"phase": "half", "home": (None, h), "away": (None, a), "wp": float(wp[0]) if wp else None,
                  "fake": True}}


def run(dry: bool = False, now: dt.datetime | None = None, fake: dict | None = None, espn=espn_live) -> int:
    now = now or dt.datetime.now(CT)
    sp = DIR / "state.json"
    st = pl.load_state(sp)
    if st.get("done"):
        print("done")
        return 0
    if "games" not in st:  # first run: the week's pool games (and which were already final: never posted)
        try:
            d = pl.pull(pl.DB(), now)
        except pl.NotRevealed as ex:
            print("not yet:", ex)
            return 0
        st.update(season=d["season"], week=d["week"],
                  games={str(g["id"]): {"kick": g["kick"], "home": g["home"], "away": g["away"]} for g in d["games"]},
                  posted={str(g["id"]): {"ts": now.isoformat(), "how": "already final at first run"}
                          for g in d["games"] if g["final"]})
        if not dry:
            pl.save_state(sp, st)
    last_kick = max(dt.datetime.fromisoformat(g["kick"]) for g in st["games"].values())
    if now > last_kick + dt.timedelta(hours=8) and not dry:
        st["done"] = True
        pl.save_state(sp, st)
        unload("8 h after the last kickoff")
        return 0
    for gid, info in st["games"].items():
        if gid in st["posted"] or dt.datetime.fromisoformat(info["kick"]) > now and not (fake and gid in fake):
            continue
        e = fake[gid] if fake and gid in fake else espn(gid)
        if e.get("fake"):
            e = dict(e, home=(info["home"], e["home"][1]), away=(info["away"], e["away"][1]))
        if e["phase"] in ("second", "post"):
            log(f"{gid} {info['away']} at {info['home']} is past halftime ({e.get('detail')}) with no post: missed")
            if not dry:
                st["posted"][gid] = {"ts": now.isoformat(), "how": f"missed ({e['phase']})"}
            continue
        if e["phase"] != "half":
            continue
        try:
            b = build(gid, e, now)
        except Exception as ex:  # noqa: BLE001 - a wrong % is worse than none: no post, tell Charlie once
            log(f"ERROR building halftime post for {gid}: {ex!r}")
            if not dry and not st.get("alerted", {}).get(gid):
                import group_outbox as go
                go.post_dm(pl.CHARLIE_TEAM, pl.charlie_dm_chat().split(";")[-1],
                           [f"Halftime playoff % for {info['away']} at {info['home']} failed, nothing posted: "
                            f"{str(ex)[:160]}"], key=f"playoff-halftime-fail:{gid}")
                st.setdefault("alerted", {})[gid] = now.isoformat()
                pl.save_state(sp, st)
            continue
        a = b["analysis"]
        log(f"{gid} halftime {e['away']} {e['home']} p_home_cover={b['p_home']:.3f} ({b['how']}); "
            + ", ".join(f"{pl.nick(t)} {p['status']} {p['playoff_pct']}" for t, p in a["players"].items()
                        if p["status"] != "eliminated"))
        if dry:
            log("DRY RUN, would post to the group:\n" + b["text"])
            continue
        import group_outbox as go
        res = go.post_picture(go.config().get("group_guid"), b["text"], None, expires_s=25 * 60)
        log(f"{gid} posted: {res} :: {b['text']!r}")
        if res == "queued":
            st["posted"][gid] = {"ts": now.isoformat(), "text": b["text"], "p_home": b["p_home"], "how": b["how"]}
        pl.save_state(sp, st)
    if not dry:
        if all(gid in st["posted"] for gid in st["games"]):
            st["done"] = True
        pl.save_state(sp, st)
        if st.get("done"):
            unload("every pool game's halftime posted or missed")
    return 0


def main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else "show"
    fake = parse_fake(argv)
    if cmd == "run":
        return run(dry="--dry-run" in argv, fake=fake)
    if cmd == "show":
        return run(dry=True, fake=fake)
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
