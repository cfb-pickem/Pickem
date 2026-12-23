"""
FBS independents card for Picky (Charlie, 2026-11-30): independents are the best "conference" in college
football, and every team in a conference is a sucker who should go independent. A running bit; it never beats
helpful or accurate.

  current()                 this season's FBS independents from the CFBD cache (conference "FBS Independents"),
                            each with record, results, best wins, coach and latest poll rank
  card(teams, ...)          the facts block for the prompt, sized to the question: a line per independent (named
                            ones with their history), plus results / the CFP path / former independents and recent
                            conference moves only when the question goes there

Live data: server/cache/cfbd.sqlite (records, games, lines, coaches; com.pickem.cfbd-refresh, daily) and
cache/polls.json (polls.py). Nothing is computed by a model and nothing is assumed: the independents list is
whatever CFBD says this season, and a missing dataset just leaves that part out.

History lines are static and were checked against reporting on 2026-11-30 (NBC/ND extension Nov 18 2023,
nbcsports.com; ND's 2012 ACC deal and five ACC games a year, news.nd.edu; ND's 2020 ACC season; ND left out
of the 2025 CFP and skipping a bowl, cbssports.com / nbcnews.com Dec 7 2025; UConn hiring Jason Candle,
uconnhuskies.com Dec 6 2025; UConn independent from 2020 and the first FBS team to cancel 2020, cbssports.com).
The realignment moves are computed from CFBD's conference labels for 2023-2026 (cfbd_hist.sqlite games_2023..25
vs this season), plus the 2023 Big 12 additions and older moves that are long settled.
"""

from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path

HERE = Path(__file__).resolve().parent
DB = Path(os.environ.get("PICKY_CFBD_DB", HERE / "cache" / "cfbd.sqlite"))
POLLS = Path(os.environ.get("PICKY_POLLS_CACHE", HERE / "cache" / "polls.json"))
CFP_RULES = HERE / "cfp_rules.json"
CONF = "FBS Independents"

HISTORY = {
    "Notre Dame": [
        "independent in football its whole history (since 1887); its other sports are in the ACC, and that "
        "2012 deal has it play five ACC football games a year",
        "its only conference season: 2020 (COVID), a full ACC schedule; lost the ACC title game 34-10 to "
        "Clemson and still made the playoff",
        "NBC has carried every Notre Dame home game since 1991; the current deal (signed Nov. 2023) runs "
        "through the 2029 season, one game a year on Peacock",
        "claims 11 national titles and has 7 Heisman winners",
        "2024: reached the national title game in the 12-team playoff, lost 34-23 to Ohio State",
        "2025: first team out (No. 11 in the final CFP rankings; Miami got in on head-to-head), then skipped "
        "a bowl; AD Pete Bevacqua said the spot was stolen",
    ],
    "UConn": [
        "FBS independent since 2020: it left the American when its other sports went back to the Big East, "
        "which has no FBS football (Big East football 2004-2012, the American 2013-2019)",
        "the first FBS team to cancel its 2020 season (COVID), so its first independent season was 2021",
        "the 2010 team shared the Big East title and played in the Fiesta Bowl",
        "coach Jason Candle was hired in Dec. 2025 from Toledo (Toledo's winningest coach, 81-44) after Jim "
        "Mora left for Colorado State",
    ],
}

FORMER = ("Former independents now in a conference: BYU (independent 2011-2022, Big 12 since 2023), Army "
          "(American since 2024), UMass (MAC since 2025), Liberty and New Mexico State (Conference USA since 2023), "
          "Navy (American since 2015), Penn State (Big Ten since 1993), Florida State (ACC since 1992).")

MOVES = ("Recent conference-hoppers: 2024 USC, UCLA, Oregon and Washington to the Big Ten; Texas and Oklahoma to "
         "the SEC; Arizona, Arizona State, Colorado and Utah to the Big 12; Cal, Stanford and SMU to the ACC. 2026 "
         "Boise State, Colorado State, Fresno State, San Diego State, Utah State and Texas State to the rebuilt "
         "Pac-12; Northern Illinois and UTEP to the Mountain West.")

_memo: dict = {"key": None, "data": None}


def _datasets(names: tuple[str, ...]) -> dict:
    out = {}
    try:
        con = sqlite3.connect(f"file:{DB}?mode=ro", uri=True)
        try:
            for n in names:
                row = con.execute("select json from datasets where name=?", (n,)).fetchone()
                if row:
                    out[n] = json.loads(row[0])
        finally:
            con.close()
    except (sqlite3.Error, ValueError):
        pass
    return out


def _rank(team: str) -> str:
    try:
        polls = json.loads(POLLS.read_text())
    except (OSError, ValueError):
        return ""
    for name in ("CFP", "AP"):
        p = polls.get(name) or {}
        for r in p.get("ranks") or []:
            if r.get("team") == team:
                when = f" of {p['date']}" if p.get("date") else ""
                return f"No. {r['rank']} in the {name} rankings{when}"
    return ""


def _wl(rec: dict) -> tuple[int, int]:
    t = rec.get("total") or {}
    return int(t.get("wins") or 0), int(t.get("losses") or 0)


def _finals(d: dict) -> list[dict]:
    """Every decided game in the cache, by date. "games" is the regular season only and up to 6 days old; "lines"
    is pulled together with the records and has the bowls too, so it adds what "games" doesn't have yet
    (12-20: UConn's card said 8-5 but left out the bowl win)."""
    done = [g for g in d.get("games") or [] if g.get("completed")]
    ids = {g.get("id") for g in done}
    done += [{**g, "homePoints": g["homeScore"], "awayPoints": g["awayScore"],
              "neutralSite": g.get("seasonType") == "postseason"}
             for g in d.get("lines") or [] if g.get("id") not in ids and g.get("homeScore") is not None
             and g.get("awayScore") is not None]
    return sorted(done, key=lambda g: g.get("startDate") or "")


def current() -> list[dict]:
    """This season's FBS independents, straight from the CFBD cache ([] if it's missing)."""
    try:
        key = (DB.stat().st_mtime, POLLS.stat().st_mtime if POLLS.exists() else 0)
    except OSError:
        return []
    if _memo["key"] == key:
        return _memo["data"]
    d = _datasets(("records", "games", "lines", "coaches"))
    finals = _finals(d)
    recs = {r.get("team"): r for r in d.get("records") or []}
    out = []
    for team, r in recs.items():
        if r.get("conference") != CONF or r.get("classification") != "fbs":
            continue
        year = r.get("year")
        games = [g for g in finals if team in (g.get("homeTeam"), g.get("awayTeam"))]
        results, wins = [], []
        for g in games:
            home = g.get("homeTeam") == team
            us, them = (g.get("homePoints"), g.get("awayPoints")) if home else (g.get("awayPoints"), g.get("homePoints"))
            opp = g.get("awayTeam") if home else g.get("homeTeam")
            if us is None or them is None:
                continue
            where = "vs" if g.get("neutralSite") or home else "at"
            wl = "W" if us > them else "L"
            results.append(f"{wl} {us}-{them} {where} {opp}")
            o = recs.get(opp)
            if wl == "W" and o and o.get("classification") == "fbs":
                ow, ol = _wl(o)
                if ow > ol:
                    wins.append((ow / max(1, ow + ol), f"{opp} ({ow}-{ol}) {us}-{them}"))
        coach = ""
        for c in d.get("coaches") or []:
            if any(s.get("school") == team and s.get("year") == year for s in c.get("seasons") or []):
                coach = f"{c.get('firstName', '')} {c.get('lastName', '')}".strip()
        w, l = _wl(r)
        out.append({"team": team, "w": w, "l": l, "results": results, "coach": coach, "rank": _rank(team),
                    "best_wins": [s for _, s in sorted(wins, key=lambda x: -x[0])[:3]]})
    out.sort(key=lambda x: (-x["w"], x["team"]))
    _memo.update(key=key, data=out)
    return out


def playoff_path() -> str:
    try:
        rules = json.loads(CFP_RULES.read_text())
    except (OSError, ValueError):
        return ""
    ab = rules.get("auto_bids") or {}
    nd = (ab.get("notre_dame") or {}).get("rule", "")
    g6 = ", ".join((ab.get("group_of_six") or {}).get("conferences") or [])
    out = f"Playoff path ({rules.get('season')}, {rules.get('teams')} teams): {nd}"
    if g6:
        out += (f". Any other independent gets no automatic bid (the Group of Six bid only goes to a team from "
                f"{g6}), so it needs an at-large spot: {rules.get('at_large', '')}")
    if rules.get("selection_day"):
        out += f". Selection Day {rules['selection_day']}"
    return out + "."


def _summary(t: dict) -> str:
    bits = [f"{t['team']} {t['w']}-{t['l']}"]
    if t["rank"]:
        bits.append(t["rank"])
    if t["coach"]:
        bits.append(f"coach {t['coach']}")
    if t["best_wins"]:
        bits.append("best wins (opponent's record now): " + ", ".join(t["best_wins"]))
    return "; ".join(bits)


def card(teams: list[str] | None = None, *, moves: bool = False, results: bool = False,
         playoff: bool = False, history: bool = True) -> str:
    """The facts block, sized to the question (the 12B pays for every token). Always: this season's
    independents (named ones with their history). results=True adds a named team's game-by-game results,
    playoff=True the CFP path, moves=True former independents and recent conference moves; history=False
    drops a named team's history lines (a plain record or results ask)."""
    cur = current()
    names = [t["team"] for t in cur]
    head = ("INDEPENDENTS CARD (the only independent, realignment and playoff-path facts you have; copy names, "
            "years and scores exactly, never add one, and no rumors, job talk or predictions about anyone on it):")
    lines = [head, f"This season's FBS independents: {', '.join(names) if names else 'not in my data right now'}."]
    named = [t for t in cur if t["team"] in (teams or [])]
    for t in named:
        lines.append(f"- {_summary(t)}.")
        if results and t["results"]:
            lines.append(f"  {t['team']} results: " + ", ".join(t["results"]) + ".")
        lines += [f"  {h}." for h in HISTORY.get(t["team"], [])] if history else []
    if not named:
        lines += [f"- {_summary(t)}." for t in cur]
    if moves:
        lines += [FORMER, MOVES]
    pp = playoff_path() if playoff else ""
    if pp:
        lines.append(pp)
    return "\n".join(lines)
