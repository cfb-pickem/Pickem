"""Pick'em playoff-lines graphic for the last pool week: who's in, everyone's revealed picks, and a branch tree of
how the open playoff spots resolve depending on who covers. Plain code, no LLM.

  playoff_lines.py render [--out PNG]   pull the live state, check it, render the chart, print the hand-check table
  playoff_lines.py run [--dry-run]      the LaunchAgent (com.pickem.playoff-lines, every 2 min): when a pool game goes
                                        final, render and have Picky post the chart to the league group + Charlie's DM
                                        (DM only for games in GROUP_SKIP).
                                        Once per final (state file), unloads itself once every pool game is posted.

Data (read-only): Supabase with the service key (graded games, the week's pool picks once the site reveals them at
the first POOL kickoff), ESPN's game summary for live finals (faster than the DB grading), the data feed cache for
pregame betting lines. Playoff % weights each open game's cover chance by the pregame betting line (engine.py,
Charlie 2026-12-05: keep the odds weighting) and splits ties across the cut evenly (hidden tiebreaker picks decide).

Private state (never in this public repo): /Users/Agent/cfb-pickem-private/playoff_lines/
  state_<season>_w<week>.json   pregame lines + points, posted games, outbox ids, last %s
  out/                          rendered PNGs
  run.log                       one line per run that did something
"""

from __future__ import annotations

import base64
import datetime as dt
import html
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import httpx

HERE = Path(__file__).resolve().parent
SERVER = HERE.parent.parent / "server"
sys.path.insert(0, str(HERE))
sys.path.insert(1, str(SERVER))

import engine  # noqa: E402
import playoff_race  # noqa: E402  (same(), last_pool_week(), CT)

CT = playoff_race.CT
PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
DIR = PRIVATE / "playoff_lines"
FEED = SERVER / "cache" / "data_feed.json"
MEMBERS = PRIVATE / "picky_group_members.json"
SUPABASE = "https://vopdioszofwdkwnujtiq.supabase.co/rest/v1"
ESPN = "https://site.api.espn.com/apis/site/v2/sports/football/college-football/summary?event={}"
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
LABEL = "com.pickem.playoff-lines"
CHARLIE_TEAM = "Chuck P"
# Pool games whose final gets the chart in Charlie's DM only, not the league group. Charlie 12-05: group post
# after the Miami and Georgia games, not after the UCLA at Indiana night game.
GROUP_SKIP = {"401869534"}
SPOTS = engine.SPOTS


# -----------------------------------------------------------------------------
# pull
# -----------------------------------------------------------------------------


class DB:
    def __init__(self):
        key = os.environ.get("SUPABASE_SERVICE_KEY") or subprocess.run(
            ["security", "find-generic-password", "-a", "drake", "-s", "CFB_PICKEM__SUPABASE_SERVICE_KEY", "-w"],
            capture_output=True, text=True, check=True).stdout.strip()
        self.h = {"apikey": key, "Authorization": f"Bearer {key}"}
        self.c = httpx.Client(timeout=30)

    def get_all(self, q, page=1000):
        out, off = [], 0
        while True:
            r = self.c.get(f"{SUPABASE}/{q}&limit={page}&offset={off}", headers=self.h)
            r.raise_for_status()
            out += r.json()
            if len(r.json()) < page:
                return out
            off += page


class NotRevealed(Exception):
    pass


def _kick(g) -> dt.datetime:
    t = dt.datetime.fromisoformat(str(g["Start (CT)"]))
    return t.replace(tzinfo=CT) if t.tzinfo is None else t


def espn_game(gid) -> dict:
    """{'state': pre|in|post, 'done': bool, 'home': (name, pts), 'away': (name, pts)} from ESPN's summary."""
    c = httpx.get(ESPN.format(gid), timeout=20).json()["header"]["competitions"][0]
    st = c["status"]["type"]
    out = {"state": st.get("state"), "done": bool(st.get("completed"))}
    for x in c["competitors"]:
        t = x["team"]
        out[x["homeAway"]] = (t.get("location") or t.get("displayName"), int(float(x.get("score") or 0)))
    return out


def pull(db: DB, now: dt.datetime, week: int | None = None, espn=espn_game) -> dict:
    season = db.get_all("all_games?select=cfb_season&order=cfb_season.desc")[0]["cfb_season"]
    week = week or playoff_race.last_pool_week(season)
    tid = {t["team_id"]: t["team_name"] for t in db.get_all("teams?select=team_id,team_name&is_exhibition=is.false"
                                                            "&active=is.true")}
    games = db.get_all('all_games?select=GameId,week,winner,tiebreaker,picked,Home,Away,line,"Start (CT)",'
                       f"HomePts,AwayPts&cfb_season=eq.{season}&picked=eq.true&tiebreaker=eq.false"
                       f"&week=lte.{week}&order=GameId.asc")
    pool = sorted((g for g in games if g["week"] == week), key=_kick)
    if not pool:
        raise NotRevealed(f"no pool games in week {week}")
    reveal = _kick(pool[0])  # the site shows a week's picks at the first POOL kickoff (feedback_picky_reveal_time)
    if now < reveal:
        raise NotRevealed(f"week {week} picks reveal at {reveal:%a %-I:%M %p}")

    # season points from DB-graded pool games (same rule as playoff_race.load: 1 per ATS winner, jackpot always)
    graded = {g["GameId"]: g for g in games if g.get("winner")}
    points = {t: 0 for t in tid.values()}
    ids = sorted(graded)
    for i in range(0, len(ids), 150):
        for p in db.get_all("picks?select=team_id,game_id,pick,jackpot&game_id=in.("
                            + ",".join(map(str, ids[i:i + 150])) + ")&order=id.asc"):
            t = tid.get(p["team_id"])
            if t and (p.get("jackpot") or playoff_race.same(p.get("pick"), graded[p["game_id"]]["winner"])):
                points[t] += 1

    picks = {g["GameId"]: {t: None for t in points} for g in pool}
    gi = {g["GameId"]: g for g in pool}
    for p in db.get_all("picks?select=team_id,game_id,pick,jackpot&game_id=in.("
                        + ",".join(str(g["GameId"]) for g in pool) + ")&order=id.asc"):
        t, g = tid.get(p["team_id"]), gi[p["game_id"]]
        if t:
            picks[g["GameId"]][t] = ("any" if p.get("jackpot") else "home" if playoff_race.same(p.get("pick"), g["Home"])
                                     else "away" if playoff_race.same(p.get("pick"), g["Away"]) else None)

    feed = {str(f["id"]): f for f in json.loads(FEED.read_text()).get("games", [])} if FEED.exists() else {}
    out = []
    for g in pool:
        gid = g["GameId"]
        f = feed.get(str(gid), {})
        row = {"id": gid, "home": g["Home"], "away": g["Away"], "league_line": float(g["line"]),
               "kick": _kick(g).isoformat(), "feed_line": f.get("line"), "picks": picks[gid],
               "db_winner": g.get("winner"), "final": False, "state": f.get("state")}
        e = None
        if not g.get("winner") or g.get("HomePts") is None:
            if _kick(g) <= now:
                e = espn(gid)
                row["state"] = e["state"]
        if e and e["done"]:
            assert playoff_race.same(e["home"][0], g["Home"]) and playoff_race.same(e["away"][0], g["Away"]), \
                ("ESPN home/away differs from the DB", gid, e)
            row.update(final=True, home_pts=e["home"][1], away_pts=e["away"][1])
        elif g.get("winner"):
            row.update(final=True, home_pts=int(g["HomePts"]), away_pts=int(g["AwayPts"]))
        if row["final"]:
            m = row["home_pts"] - row["away_pts"] + row["league_line"]
            assert m != 0, ("push", gid)
            row["covered"] = "home" if m > 0 else "away"
            if g.get("winner"):  # DB grade must agree with the score
                assert playoff_race.same(g["winner"], g["Home" if row["covered"] == "home" else "Away"]), \
                    ("DB winner vs score", gid, g["winner"], row)
            else:  # final on ESPN, not graded in the DB yet: score it ourselves
                for t, s in picks[gid].items():
                    if s == "any" or s == row["covered"]:
                        points[t] += 1
        out.append(row)
    return {"season": season, "week": week, "points": points, "games": out, "now": now.isoformat()}


# -----------------------------------------------------------------------------
# compute
# -----------------------------------------------------------------------------


def compute(d: dict, st: dict) -> dict:
    """Brute force the open games, re-score every outcome independently, attach betting-line weights."""
    games, pts = d["games"], d["points"]
    for g in games:  # pregame line: last line seen while the game was still pre
        k = str(g["id"])
        if not g["final"] and g["state"] in (None, "pre") and g["feed_line"] is not None:
            st.setdefault("lines", {})[k] = g["feed_line"]
        g["market_line"] = st.get("lines", {}).get(k, g["feed_line"])
    if st.get("pregame_points"):  # season points == pregame points + decided-game hits
        exp = dict(st["pregame_points"])
        for g in games:
            if g["final"]:
                for t, s in g["picks"].items():
                    if s == "any" or s == g["covered"]:
                        exp[t] = exp.get(t, 0) + 1
        bad = {t: (exp.get(t), pts[t]) for t in pts if exp.get(t, 0) != pts[t]}
        assert not bad, ("points vs pregame + decided picks", bad)
    open_games = [dict(g, p_home=engine.p_home_cover(g["league_line"], g["market_line"])) for g in games if not g["final"]]
    outs = engine.enumerate_outcomes(pts, open_games)
    assert abs(sum(o["weight"] for o in outs) - 1) < 1e-9
    for o in outs:  # independent re-score + cut
        f = dict(pts)
        for g, side in zip(open_games, o["outcome"]):
            for t, s in g["picks"].items():
                if s == side or s == "any":
                    f[t] += 1
        assert f == o["final"]
        order = sorted(f, key=lambda t: -f[t])
        cut = f[order[SPOTS - 1]]
        above = {t for t in f if f[t] > cut}
        level = {t for t in f if f[t] == cut}
        fits = len(above) + len(level) <= SPOTS
        assert (above | level if fits else above) == {t for t in f if o["share"][t] == 1}
        assert (set() if fits else level) == {t for t in f if 0 < o["share"][t] < 1}

    def full(oc):
        it = iter(oc)
        return [g["covered"] if g["final"] else next(it) for g in games]
    rows = []
    for o in outs:
        sh = o["share"]
        inn = [t for t in sh if sh[t] == 1]
        tie = [t for t in sh if 0 < sh[t] < 1]
        rows.append({"outcome": full(o["outcome"]), "open": list(o["outcome"]), "weight": o["weight"], "in": inn,
                     "tie": tie, "tie_spots": (SPOTS - len(inn)) if tie else 0, "final": o["final"]})
    a = engine.analyze(pts, open_games)
    # who the chart shows: everyone with a chance before the week's first game (pregame points, all games open)
    pre = dict(pts)
    for g in games:
        if g["final"]:
            for t, s in g["picks"].items():
                if s == "any" or s == g["covered"]:
                    pre[t] -= 1
    pre_a = engine.analyze(pre, [dict(g, p_home=0.5) for g in games])
    shown = [t for t in sorted(pts, key=lambda t: (-pre[t], t)) if pre_a["players"][t]["status"] != "eliminated"]
    shown += [t for t in sorted(pts, key=lambda t: (-pts[t], t))
              if t not in shown and a["players"][t]["status"] != "eliminated"]
    return {"games": games, "open": open_games, "rows": rows, "players": a["players"], "points": pts,
            "shown": shown, "week": d["week"], "season": d["season"]}


NICK = {"Liam Bryson": "Liam", "Blinkstradamus": "Blinky"}


def nick(t):
    return NICK.get(t, t)


def side_team(g, s):
    return g["home"] if s == "home" else g["away"]


def hand_check(C: dict) -> str:
    og = C["open"]
    lines = ["HAND-CHECK (remaining: " + (", ".join(f"{g['away']} at {g['home']} {g['league_line']:+g}"
                                                     f" p_home={g['p_home']:.3f}" for g in og) or "none") + ")"]
    for r in C["rows"]:
        oc = " / ".join(f"{side_team(g, s)} covers" for g, s in zip(og, r["open"])) or "final"
        top = sorted(r["final"], key=lambda t: -r["final"][t])[:8]
        lines.append(f"  {oc}  w={r['weight']:.4f}: IN {[nick(t) for t in r['in']]} TIE {[nick(t) for t in r['tie']]}"
                     f" for {r['tie_spots']} | " + ", ".join(f"{nick(t)} {r['final'][t]}" for t in top))
    lines.append("PICKS (remaining) + %:")
    for t in C["shown"]:
        p = C["players"][t]
        lines.append(f"  {nick(t)} {C['points'][t]}: " + ", ".join(
            str(side_team(g, g["picks"].get(t)) if g["picks"].get(t) in ("home", "away") else g["picks"].get(t))
            for g in og) + f"  -> {p['status']} {p['playoff_pct']}%")
    return "\n".join(lines)


# -----------------------------------------------------------------------------
# render (the 12-04 chart, ported from sandbox/weekend-preview/playoff_gen/build.py)
# -----------------------------------------------------------------------------

SHORT = {"Texas Tech": "TTU"}
BOX_SHORT = {"Texas Tech": "TTU", "Wake Forest": "Wake"}  # final-score line in the game boxes only
COL = {"Chuck P": "#e5e7eb", "Ackbar": "#4da3ff", "DaddyFreeman": "#ff9f43", "Liam Bryson": "#2ed573",
       "Blinkstradamus": "#c084fc", "Rettino": "#ff6b9a", "Brian": "#22d3ee"}
EXTRA = ["#facc15", "#a3e635", "#f472b6", "#94a3b8", "#fb923c", "#38bdf8"]
GREEN, ORANGE = "#4ade80", "#f5b041"


def kick_label(iso):
    k = dt.datetime.fromisoformat(iso)
    return f"{k:%a} {k.hour % 12 or 12}{k.strftime(':%M') if k.minute else ''} {'AM' if k.hour < 12 else 'PM'}"


def build_html(C: dict, built: dt.datetime) -> str:
    games, P = C["games"], C["players"]
    PLAYERS = list(C["shown"])
    col = dict(COL)
    for t in PLAYERS:
        if t not in col:
            col[t] = EXTRA[len([x for x in col if x not in COL]) % len(EXTRA)]
    CLINCHED = [t for t in PLAYERS if P[t]["status"] == "clinched"]
    BUB = [t for t in PLAYERS if t not in CLINCHED]
    OPEN = SPOTS - len(CLINCHED)
    NOPEN = sum(not g["final"] for g in games)
    NG = len(games)
    esc = html.escape

    def tm(g, side):
        return esc(SHORT.get(g[side], g[side]))

    def ln(g, side):
        L = g["league_line"]
        return f'{(L if side == "home" else -L):+g}'

    def kick(g):
        if g["final"]:
            return "FINAL"
        return kick_label(g["kick"]) + (", live" if g.get("state") == "in" else "")

    # ---------- tree from brute force ----------
    def key(r):
        ins = tuple(sorted((t for t in r["in"] if t not in CLINCHED), key=BUB.index))
        return (ins, tuple(sorted(r["tie"], key=BUB.index)), r["tie_spots"])
    assert all(t in r["in"] for r in C["rows"] for t in CLINCHED)
    assert all(t in PLAYERS for r in C["rows"] for t in r["in"] + r["tie"])
    truth = {tuple(r["outcome"]): key(r) for r in C["rows"]}
    assert len(truth) == 2 ** NOPEN

    def build(lv, pre):
        sub = {oc: k for oc, k in truth.items() if oc[:lv] == pre}
        if lv < NG and games[lv]["final"]:
            return {"game": lv, "decided": games[lv]["covered"], "child": build(lv + 1, pre + (games[lv]["covered"],))}
        if len(set(sub.values())) == 1:
            return {"leaf": next(iter(sub.values()))}
        h = {oc[lv + 1:]: k for oc, k in sub.items() if oc[lv] == "home"}
        a = {oc[lv + 1:]: k for oc, k in sub.items() if oc[lv] == "away"}
        if h == a:
            return {"game": lv, "either": build(lv + 1, pre + ("home",))}
        return {"game": lv, "home": build(lv + 1, pre + ("home",)), "away": build(lv + 1, pre + ("away",))}
    tree = build(0, ())

    def walk(n, oc):
        while "leaf" not in n:
            n = n["child"] if "decided" in n else (n["either"] if "either" in n else n[oc[n["game"]]])
        return n["leaf"]
    assert all(walk(tree, oc) == truth[oc] for oc in truth)

    # ---------- geometry ----------
    W, PADX, HDR_Y = 2800, 56, 0
    TREE_Y0 = HDR_Y + 142 + 72
    ROW = 66
    X0 = PADX + 26
    XLEAF = 1660
    CC = (XLEAF - X0) / max(NG, 1)

    def xg(k):
        return X0 + k * CC
    leaves, nodes, edges = [], [], []

    def lay(n):
        if "leaf" in n:
            y = TREE_Y0 + len(leaves) * ROW
            leaves.append((n["leaf"], y))
            return y
        kids = ([("done", n["child"])] if "decided" in n else
                [("either", n["either"])] if "either" in n else [("home", n["home"]), ("away", n["away"])])
        ys = [(s, lay(c), c) for s, c in kids]
        y = (ys[0][1] + ys[-1][1]) / 2
        nodes.append((n["game"], y, "decided" in n))
        g = games[n["game"]]
        for s, cy, c in ys:
            tx = XLEAF if "leaf" in c else xg(c["game"])
            label = ("either result" if s == "either" else
                     f'{tm(g, g["covered"])} covered' if s == "done" else f"{tm(g, s)} covers")
            edges.append((xg(n["game"]), y, tx, cy, label, s if s in ("either", "done") else "", "leaf" not in c))
        return y
    lay(tree)
    H = int(leaves[-1][1] + (40 + ROW if NOPEN == 0 else 40))

    svg = []
    R, SPL = 24, 44
    for x, y, tx, cy, label, kind, tonode in edges:
        svg.append(f'<path d="M{x + R},{y} H{x + SPL} V{cy} H{tx - (R if tonode else 0)}" fill="none" stroke="#8b94a7" '
                   f'stroke-width="4" stroke-linejoin="round"/>')
    for k, y, dn in nodes:
        svg.append(f'<circle cx="{xg(k)}" cy="{y}" r="{R}" fill="{"#12261a" if dn else "#1f2633"}" '
                   f'stroke="{GREEN if dn else "#c9d3e3"}" stroke-width="4"/><text x="{xg(k)}" y="{y + 10}" '
                   f'text-anchor="middle" font-size="28" font-weight="800" fill="#fff">{k + 1}</text>')

    def chip(t, filled, big=False):
        c = col[t]
        st = f"background:{c};border-color:{c}" if filled else f"border-color:{c};color:{c}"
        return f'<span class="{"chip big" if big else "chip"}" style="{st}">{esc(nick(t))}</span>'

    parts = []
    for x, y, tx, cy, label, kind, tonode in edges:
        parts.append(f'<div class="{("elab " + kind).strip()}" style="left:{x + SPL + 14}px;top:{cy - 44}px">{label}</div>')
    for (ins, tie, spots), y in leaves:
        tie_s = (f'<span class="tbl">tie for {spots} spot{"s" if spots > 1 else ""}:</span>'
                 + "<i>/</i>".join(chip(t, False) for t in tie)) if tie else ""
        if NOPEN == 0:  # the final field: everyone in on one row, a tie across the cut on the row below
            parts.append(f'<div class="leaf" style="left:{XLEAF}px;top:{y - 28}px">'
                         + "".join(chip(t, True) for t in CLINCHED + list(ins)) + "</div>")
            if tie:
                parts.append(f'<div class="leaf tie" style="left:{XLEAF}px;top:{y - 28 + ROW}px">{tie_s}</div>')
            continue
        parts.append(f'<div class="{"leaf tie" if tie else "leaf"}" style="left:{XLEAF}px;top:{y - 28}px">'
                     + "".join(chip(t, True) for t in ins) + tie_s + "</div>")
    for k, g in enumerate(games):
        if g["final"]:
            cv = g["covered"]
            sc = f'{BOX_SHORT.get(g["away"], g["away"])} {g["away_pts"]}, {BOX_SHORT.get(g["home"], g["home"])} {g["home_pts"]}'
            fs = min(33, int((CC - 66) / (0.53 * len(sc))))  # one line inside the box (Texas 24, Georgia 20 wrapped at 33)
            parts.append(f'<div class="ghdr done" style="left:{xg(k) - R}px;top:{HDR_Y}px;width:{CC - 30}px">'
                         f'<span>GAME {k + 1} &middot; FINAL</span><b class="sc" style="font-size:{fs}px">{esc(sc)}</b>'
                         f'<b class="cv">{tm(g, cv)} {ln(g, cv)} covered</b></div>')
        else:
            parts.append(f'<div class="ghdr" style="left:{xg(k) - R}px;top:{HDR_Y}px;width:{CC - 30}px">'
                         f'<span>GAME {k + 1} &middot; {kick(g).upper()}</span><b>{tm(g, "away")} {ln(g, "away")}</b>'
                         f'<b>at {tm(g, "home")} {ln(g, "home")}</b></div>')
    if NOPEN:
        rh = f'Who gets the {OPEN} open spot{"s" if OPEN != 1 else ""}'
        rem = 'Filled = in. <u>Orange box</u> = tied, hidden tiebreaker picks decide.'
    else:
        rh = "The playoff field"
        rem = ('Filled = in. <u>Orange box</u> = tied, hidden tiebreaker picks decide.'
               if any(r["tie"] for r in C["rows"]) else "Every pool game is final.")
    parts.append(f'<div class="ghdr lhdr" style="left:{XLEAF}px;top:{HDR_Y}px"><span>RESULT</span><b>{rh}</b>'
                 f'<em>{rem}</em></div>')

    # ---------- contender grid ----------
    GL = 470
    CW = (W - 2 * PADX - GL) / len(PLAYERS)
    grid = ['<table class="grid"><tr><th class="gl"></th>']
    for t in PLAYERS:
        grid.append(f'<th style="width:{CW}px">{chip(t, True, True)}</th>')
    grid.append('</tr><tr class="stat"><td class="gl">Points now / max</td>')
    for t in PLAYERS:
        grid.append(f'<td><b>{P[t]["points"]}</b><span> / {P[t]["best"]}</span></td>')
    grid.append(f'</tr><tr class="stat"><td class="gl">{"Playoff chance" if NOPEN else "Playoffs"}</td>')
    for t in PLAYERS:
        p = P[t]
        if p["status"] == "clinched":
            v = f'<b class="cl">{"CLINCHED" if NOPEN else "IN"}</b>'
        elif p["status"] == "eliminated":
            v = '<b class="out">OUT</b>'
        else:
            pc = p["playoff_pct"]
            c = GREEN if pc >= 60 else ("#fbbf24" if pc >= 20 else "#f87171")
            v = f'<b style="color:{c}">{round(pc)}%</b>'
            if p["status"] == "tiebreaker_only":
                v += f'<span class="tbo">{"tiebreaker only" if NOPEN else "tiebreaker decides"}</span>'
        grid.append(f"<td>{v}</td>")
    grid.append("</tr>")
    for k, g in enumerate(games):
        if g["final"]:
            grid.append(f'<tr class="pk"><td class="gl"><span class="gn done">{k + 1}</span>{tm(g, "away")} at '
                        f'{tm(g, "home")}<em class="fin">FINAL {g["away_pts"]}-{g["home_pts"]}, '
                        f'{tm(g, g["covered"])} covered</em></td>')
        else:
            grid.append(f'<tr class="pk"><td class="gl"><span class="gn">{k + 1}</span>{tm(g, "away")} at '
                        f'{tm(g, "home")}</td>')
        for t in PLAYERS:
            s = g["picks"].get(t)
            txt = f"{tm(g, s)} {ln(g, s)}" if s in ("home", "away") else ("jackpot" if s == "any" else "no pick")
            res = "" if not g["final"] else (" hit" if s == g["covered"] or s == "any" else " miss")
            grid.append(f'<td class="{s}{res}">{txt}</td>')
        grid.append("</tr>")
    grid.append("</table>")

    css = f"""
*{{box-sizing:border-box;margin:0;padding:0}}
body{{background:#0e1014;color:#f3f4f6;font-family:-apple-system,'Helvetica Neue',Helvetica,Arial,sans-serif;width:{W}px;padding:30px {PADX}px 26px}}
.tree{{position:relative;height:{H}px;margin:26px -{PADX}px 0}}
.head{{display:flex;align-items:baseline;gap:34px}}
h1{{font-size:60px;font-weight:800;letter-spacing:-.5px;white-space:nowrap}}
.sub{{font-size:31px;color:#c7ccd6}}
.band{{margin-top:18px;background:#151a22;border:3px solid #2c3546;border-radius:22px;padding:14px 0 10px}}
.bl{{font-size:26px;font-weight:800;letter-spacing:3px;color:#ffe08a;margin:2px 0 4px 26px}}
.grid{{border-collapse:collapse;width:100%;table-layout:fixed}}
.grid th,.grid td{{text-align:center;padding:5px 6px;font-size:31px}}
.grid .gl{{width:{GL}px;text-align:left;padding-left:26px;color:#aeb8c9;font-size:28px;font-weight:600}}
.grid th{{padding:4px 6px 4px}}
.stat td b{{font-size:38px;font-weight:800}}
.stat td span{{color:#aeb8c9;font-size:30px}}
.stat td .tbo{{display:block;font-size:22px;color:{ORANGE};font-weight:700;margin-top:-2px}}
.cl{{color:#e5e7eb;letter-spacing:1px;font-size:32px!important}}
.pk td{{border-top:2px solid #262e3c;font-weight:700}}
.pk td.home{{color:#ffffff}} .pk td.away{{color:#ffffff}}
.pk td.gl{{color:#e6eaf1;font-weight:700}}
.gn{{display:inline-block;width:40px;height:40px;line-height:34px;border-radius:50%;border:3px solid #c9d3e3;text-align:center;font-size:24px;font-weight:800;margin-right:14px;color:#fff;vertical-align:2px}}
.chip{{display:inline-block;font-size:30px;font-weight:800;color:#0b0d10;border:4px solid;border-radius:999px;padding:3px 16px;white-space:nowrap}}
.chip.big{{font-size:32px;padding:4px 20px}}
svg{{position:absolute;left:0;top:0}}
.elab{{position:absolute;font-size:31px;font-weight:700;color:#ffe08a;white-space:nowrap;line-height:38px}}
.elab.either{{color:#aab2c0;font-style:italic;font-weight:600}}
.leaf .chip{{font-size:29px;padding:1px 15px}}
.leaf{{position:absolute;height:56px;display:flex;align-items:center;gap:10px;background:#12261a;border:4px solid #2ed573;border-radius:16px;padding:0 14px;white-space:nowrap}}
.leaf.tie{{background:#2a2310;border-color:{ORANGE}}}
.tbl{{font-size:27px;font-weight:700;color:{ORANGE};margin:0 2px 0 8px}}
i{{font-style:normal;font-size:30px;color:{ORANGE};font-weight:800}}
.ghdr{{position:absolute;background:#1f2633;border:3px solid #5b6b86;border-radius:16px;padding:10px 18px;height:142px}}
.ghdr span{{display:block;font-size:22px;font-weight:800;letter-spacing:2px;color:#aeb8c9;margin-bottom:4px}}
.ghdr b{{display:block;font-size:33px;font-weight:800;color:#fff;line-height:42px}}
.lhdr{{background:none;border:none;padding-left:4px}}
.lhdr em{{display:block;font-style:normal;font-size:26px;color:#c7ccd6;margin-top:6px}}
.lhdr u{{text-decoration:none;color:{ORANGE};font-weight:700}}
.foot{{margin-top:22px;font-size:24px;color:#9aa3b2}}
.pk td.hit{{color:{GREEN}}} .pk td.miss{{color:#6b7280;text-decoration:line-through}}
.fin{{display:block;font-style:normal;font-size:22px;color:{GREEN};font-weight:700;margin:-2px 0 0 56px}}
.gn.done{{border-color:{GREEN};color:{GREEN}}}
.out{{color:#6b7280;letter-spacing:1px;font-size:32px!important}}
.elab.done{{color:{GREEN}}}
.ghdr.done{{border-color:{GREEN};background:#12261a}}
.ghdr b.cv{{color:{GREEN}}}
.ghdr b.sc{{white-space:nowrap}}
"""
    when = built.strftime("%a %b ") + str(built.day) + built.strftime(", %-I:%M %p")
    nums = {1: "Both ways", 2: "All 4 ways", 3: "All 8 ways", 4: "All 16 ways", 5: "All 32 ways"}
    if NOPEN == 0:
        ways = "Final standings"
    else:
        ways = f'{nums.get(NOPEN, f"All {2 ** NOPEN} ways")} the {"last game" if NOPEN == 1 else ("" if NOPEN == NG else "last ") + f"{NOPEN} games"} can go'
    if NOPEN == 0:
        sub = 'Top 4 make it. Every pool game is final. "Covers" = beat the league line.'
    elif CLINCHED:
        cl = [esc(nick(t)) for t in CLINCHED]
        sub = (f'Top 4 make it. {cl[0] if len(cl) == 1 else ", ".join(cl[:-1]) + " and " + cl[-1]} {"has" if len(cl) == 1 else "have"} '
               f'clinched, so {OPEN} spot{"s are" if OPEN != 1 else " is"} open. "Covers" = beats the league line.')
    else:
        sub = 'Top 4 make it. "Covers" = beats the league line.'
    foot = (f"{ways} checked against everyone's revealed week {C['week']} picks."
            + (" Playoff % uses pregame betting lines and splits tiebreaker ties evenly." if NOPEN else "")
            + f" Built {when} CT.")
    page = f"""<!doctype html><html><head><meta charset="utf-8"><style>{css}</style></head><body>
<div class="head"><h1>Pick'em playoff lines, week {C['week']}</h1><div class="sub">{sub}</div></div>
<div class="band"><div class="bl">{"IN CONTENTION" if NOPEN else "FINAL STANDINGS"}</div>{''.join(grid)}</div>
<div class="tree"><svg width="{W}" height="{H}" xmlns="http://www.w3.org/2000/svg" font-family="-apple-system,Helvetica,Arial">{''.join(svg)}</svg>
{''.join(parts)}</div>
<div class="foot">{foot}</div>
</body></html>"""
    assert "—" not in page and "–" not in page
    return page


def screenshot(page: str, out: Path) -> Path:
    from PIL import Image
    work = DIR / "work"
    work.mkdir(parents=True, exist_ok=True)
    (work / "chart.html").write_text(page)
    raw = work / "raw.png"
    raw.unlink(missing_ok=True)
    subprocess.run([CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", f"--user-data-dir={work / 'chrome'}",
                    "--force-device-scale-factor=1", "--window-size=2800,2400", f"--screenshot={raw}",
                    f"file://{work / 'chart.html'}"], capture_output=True, timeout=120)
    im = Image.open(raw).convert("RGB")
    w, h = im.size
    bg = im.getpixel((5, h - 5))
    px = im.load()
    y = h - 1
    while y > 0 and all(px[x, y] == bg for x in range(0, w, 3)):
        y -= 1
    assert y > 400, "blank render"
    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(".tmp-" + out.name)
    im.crop((0, 0, w, min(h, y + 34))).save(tmp)
    os.replace(tmp, out)
    return out


# -----------------------------------------------------------------------------
# caption (plain code, Picky's group voice: short, buddy-in-the-thread)
# -----------------------------------------------------------------------------


def caption(C: dict, new: list[dict], prev: dict | None) -> str:
    P, games = C["players"], C["games"]
    bits = []
    for g in new:
        cv = g["covered"]
        bits.append(f"{g['away']} {g['away_pts']}, {g['home']} {g['home_pts']}. "
                    f"{side_team(g, cv)} {(g['league_line'] if cv == 'home' else -g['league_line']):+g} covers.")
    alive = [t for t in C["shown"] if P[t]["status"] in ("alive", "tiebreaker_only")]

    def names(ts):
        ts = list(ts)
        return ts[0] if len(ts) == 1 else ", ".join(ts[:-1]) + " and " + ts[-1]
    if all(g["final"] for g in games):
        r = C["rows"][0]
        if r["tie"]:
            spot = "the last spot" if r["tie_spots"] == 1 else f"the last {r['tie_spots']} spots"
            bits.append(f"That's the regular season. {names(r['in'])} are in. {names(r['tie'])} are tied for {spot}, "
                        f"so the tiebreaker picks settle it.")
        else:
            bits.append(f"That's the regular season. Your playoff field: {names(r['in'])}.")
    else:
        for kind, verb in (("clinched", "in"), ("eliminated", "out")):
            ch = [t for t in C["shown"] if (prev or {}).get(t, {}).get("status") not in (None, kind)
                  and P[t]["status"] == kind]
            if ch:
                bits.append(f"{names(ch)} {'is' if len(ch) == 1 else 'are'} {verb}.")
        bits.append("New playoff odds: " + ", ".join(f"{t} {round(P[t]['playoff_pct'])}%"
                                                     for t in sorted(alive, key=lambda t: -P[t]["playoff_pct"])) + ".")
    s = " ".join(bits)
    assert "—" not in s and "–" not in s
    return s[:440]


# -----------------------------------------------------------------------------
# state + run
# -----------------------------------------------------------------------------


def state_path(season, week) -> Path:
    return DIR / f"state_{season}_w{week}.json"


def load_state(p: Path) -> dict:
    try:
        return json.loads(p.read_text())
    except (OSError, ValueError):
        return {}


def save_state(p: Path, st: dict) -> None:
    p.parent.mkdir(parents=True, exist_ok=True)
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(json.dumps(st, indent=1, default=str))
    os.replace(tmp, p)


def log(msg: str) -> None:
    DIR.mkdir(parents=True, exist_ok=True)
    line = f"{dt.datetime.now(CT):%Y-%m-%d %H:%M:%S} {msg}"
    print(line, flush=True)
    with open(DIR / "run.log", "a") as f:
        f.write(line + "\n")


def charlie_dm_chat() -> str:
    for m in json.loads(MEMBERS.read_text())["members"]:
        if m["team"] == CHARLIE_TEAM and m.get("handles"):
            return "any;-;" + m["handles"][0]
    raise RuntimeError("no handle for Charlie in the members map")


def send(png: Path, text: str, st: dict, dry: bool, to_group: bool = True) -> dict:
    """Picky posts the chart to the league group (unless to_group is False) and Charlie's DM through the outbox
    (watcher drains it)."""
    import group_outbox as go
    group, dm = go.config().get("group_guid"), charlie_dm_chat()
    # Charlie 2026-12-05: "Picky doesnt need to text me first every time": group only, no DM copy
    targets = (("group", group),) if to_group else ()
    if dry:
        return {n: f"dry-run ...{(c or '')[-6:]}" for n, c in targets} | {"text": text}
    if to_group:  # an older chart still sitting undelivered must not land after this one (a DM-only send keeps it)
        for f in st.get("queued_files", []):
            old = go.OUTBOX / f
            if old.exists():
                old.unlink()
                log(f"removed undelivered older chart {f}")
    b64 = base64.b64encode(png.read_bytes()).decode()
    res, files = {}, ([] if to_group else list(st.get("queued_files", [])))
    for name, chat in targets:
        before = set(os.listdir(go.OUTBOX)) if go.OUTBOX.exists() else set()
        res[name] = go.post_picture(chat, text, b64, expires_s=4 * 3600, fallback=text)
        files += sorted(set(os.listdir(go.OUTBOX)) - before)
    st["queued_files"] = files
    return res | {"files": files}


def unload_agent(label: str) -> None:
    """Stop a finished LaunchAgent for good. bootout alone lasts until the next restart: on 2026-12-30 the Mac restarted
    and three jobs done since Dec 5 came back and read the league's database every minute.
    Next season: launchctl enable gui/$UID/<label>, then launchctl bootstrap gui/$UID <plist>."""
    service = f"gui/{os.getuid()}/{label}"
    subprocess.run(["launchctl", "disable", service], capture_output=True)
    subprocess.run(["launchctl", "bootout", service], capture_output=True)  # last: it ends this process


def run(dry: bool = False, now: dt.datetime | None = None) -> int:
    now = now or dt.datetime.now(CT)
    db = DB()
    try:
        d = pull(db, now)
    except NotRevealed as e:
        print("not yet:", e)
        return 0
    sp = state_path(d["season"], d["week"])
    st = load_state(sp)
    if st.get("done"):
        print("done for the week")
        return 0
    last_kick = max(dt.datetime.fromisoformat(g["kick"]) for g in d["games"])
    if now > last_kick + dt.timedelta(hours=18):  # a postponed or never-graded game must not keep this running
        log(f"week {d['week']} still not settled 18 h after the last kickoff; unloading the LaunchAgent")
        unload_agent(LABEL)
        return 0
    finals = [g for g in d["games"] if g["final"]]
    if "posted" not in st:  # first run of the week: no retro posts for games already final
        st["posted"] = {str(g["id"]): {"ts": now.isoformat(), "how": "already final at first run"} for g in finals}
    new = [g for g in finals if str(g["id"]) not in st["posted"]]
    C = compute(d, st)  # also refreshes pregame lines while games are still pre
    if not new:
        if not dry:
            save_state(sp, st)
        print(f"no new finals ({len(finals)}/{len(d['games'])} final)")
        return 0
    try:
        n = sum(g["final"] for g in d["games"])
        out = DIR / "out" / f"playoff_{d['season']}_w{d['week']}_after{n}.png"
        screenshot(build_html(C, now), out)
        text = caption(C, new, st.get("last_players"))
        log("\n" + hand_check(C))
        res = send(out, text, st, dry, to_group=any(str(g["id"]) not in GROUP_SKIP for g in new))
    except Exception as e:  # noqa: BLE001 - a wrong chart is worse than a late one: no post, alert once
        log(f"ERROR rendering/sending after {[g['id'] for g in new]}: {e!r}")
        if not dry:
            st.setdefault("fail_since", now.isoformat())
            if not st.get("fail_alerted") and now - dt.datetime.fromisoformat(st["fail_since"]) > dt.timedelta(minutes=15):
                import group_outbox as go
                go.post_dm(CHARLIE_TEAM, charlie_dm_chat().split(";")[-1],
                           [f"Playoff chart update failed after a final, nothing posted: {str(e)[:160]}"],
                           key=f"playoff-lines-fail:{d['week']}:{n}")
                st["fail_alerted"] = True
            save_state(sp, st)
        raise
    log(f"{'DRY RUN ' if dry else ''}posted after {[g['id'] for g in new]}: {res} :: {text}")
    if dry:
        return 0
    for g in new:
        st["posted"][str(g["id"])] = {"ts": now.isoformat(), "png": str(out), "result": res}
    st["last_players"] = {t: {"status": p["status"], "pct": p["playoff_pct"]} for t, p in C["players"].items()}
    st.pop("fail_since", None)
    st.pop("fail_alerted", None)
    if all(str(g["id"]) in st["posted"] for g in d["games"]):
        st["done"] = True
    save_state(sp, st)
    if st.get("done"):
        log("every pool game posted; unloading the LaunchAgent")
        unload_agent(LABEL)
    return 0


def main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else "render"
    if cmd == "run":
        return run(dry="--dry-run" in argv)
    if cmd == "render":
        now = dt.datetime.now(CT)
        d = pull(DB(), now)
        st = load_state(state_path(d["season"], d["week"]))
        C = compute(d, st)
        out = Path(argv[argv.index("--out") + 1]) if "--out" in argv else DIR / "out" / "preview.png"
        screenshot(build_html(C, now), out)
        print(hand_check(C))
        print("caption:", caption(C, [g for g in C["games"] if g["final"]][-1:], st.get("last_players")))
        print("wrote", out)
        return 0
    print(__doc__)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
