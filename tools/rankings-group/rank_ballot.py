#!/usr/bin/env python3
"""Picky's weekly top 25 for the rankings group: deterministic, from the CFBD cache. No model.

score = w_sor * z(strength of record) + w_power * z(power) + w_qw * z(quality wins) - bad-loss penalty
  power   mean FBS z-score of SP+, FPI, SRS and Elo (newest postgame Elo in the games feed)
  SOR     wins minus the wins a benchmark team (the No. <benchmark_rank> power team) would expect against
          the same schedule (logistic on the point gap, home field counted)
Then: no team sits more than max_power_lift spots above its resume-only rank (conference neutral), and
the favorite team (a personality setting) moves up favorite_bump_spots. Polls only print as a sanity check.
Weights: ballot_config.json next to this file.

  rank_ballot.py [--json] [--names sheet_values.json]
"""

from __future__ import annotations

import json
import math
import re
import sqlite3
import statistics
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
CONFIG = HERE / "ballot_config.json"
CFBD_DB = Path("/Users/Agent/picky-live/server/cache/cfbd.sqlite")
POLLS = Path("/Users/Agent/picky-live/server/cache/polls.json")
TOP = 25


# ---------------------------------------------------------------- data

def load_ds(db_path: Path = CFBD_DB) -> dict:
    db = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    try:
        return {n: json.loads(j) for n, j in db.execute(
            "select name, json from datasets where name in ('games','records','sp','fpi','srs')")}
    finally:
        db.close()


def ratings(ds: dict) -> dict[str, dict[str, float]]:
    out = {"SP+": {r["team"]: r["rating"] for r in ds.get("sp") or []
                   if r.get("team") not in (None, "nationalAverages") and r.get("rating") is not None},
           "FPI": {r["team"]: r["fpi"] for r in ds.get("fpi") or [] if r.get("team") and r.get("fpi") is not None},
           "SRS": {r["team"]: r["rating"] for r in ds.get("srs") or [] if r.get("team") and r.get("rating") is not None}}
    newest: dict[str, tuple] = {}
    for g in ds.get("games") or []:
        for s in ("home", "away"):
            t = g.get(f"{s}Team")
            post = g.get(f"{s}PostgameElo") if g.get("completed") else None
            elo = post if post is not None else g.get(f"{s}PregameElo")
            key = (post is not None, str(g.get("startDate") or ""))
            if t and elo is not None and (t not in newest or key > newest[t][:2]):
                newest[t] = (*key, float(elo))
    out["Elo"] = {t: v[2] for t, v in newest.items()}
    return out


def zscores(vals: dict[str, float], teams: set[str]) -> dict[str, float]:
    xs = [vals[t] for t in teams if t in vals]
    if len(xs) < 20:
        return {}
    mu, sd = statistics.mean(xs), statistics.pstdev(xs) or 1.0
    return {t: (vals[t] - mu) / sd for t in teams if t in vals}


def zs(vals: dict[str, float]) -> dict[str, float]:
    return zscores(vals, set(vals))


# ---------------------------------------------------------------- math

def compute(ds: dict, cfg: dict) -> list[dict]:
    recs = {r["team"]: r for r in ds.get("records") or [] if r.get("classification") == "fbs"}
    fbs = set(recs)
    comp = {k: zscores(v, fbs) for k, v in ratings(ds).items()}
    comp = {k: v for k, v in comp.items() if v}
    power = {t: statistics.mean(c[t] for c in comp.values() if t in c) for t in fbs if any(t in c for c in comp.values())}
    sp_sd = statistics.pstdev([v for t, v in ratings(ds)["SP+"].items() if t in fbs]) or 14.0
    order = sorted(power, key=power.get, reverse=True)
    prank = {t: i + 1 for i, t in enumerate(order)}
    bench = power[order[min(int(cfg["benchmark_rank"]), len(order)) - 1]]
    fcs_z, hfa, scale = float(cfg["fcs_opponent_z"]), float(cfg["hfa_points"]), float(cfg["win_prob_scale"])
    # opponent strength: part ratings, part the opponent's actual record (so rating-driven conference love
    # can't make a .500 league opponent look like a top-20 win)
    wpct = {t: r["total"]["wins"] / max(1, r["total"]["games"]) for t, r in recs.items()}
    z_w, blend = zs(wpct), float(cfg.get("opp_record_blend", 0.0))
    ostr = {t: (1 - blend) * power[t] + blend * z_w.get(t, 0.0) for t in power}
    orank = {t: i + 1 for i, t in enumerate(sorted(ostr, key=ostr.get, reverse=True))}

    per = {t: {"wins": 0, "losses": 0, "exp": 0.0, "qw": 0.0, "bad": 0, "opp": [], "games": []} for t in fbs}
    for g in ds.get("games") or []:
        if not g.get("completed") or g.get("homePoints") is None or g.get("awayPoints") is None:
            continue
        for s, o in (("home", "away"), ("away", "home")):
            t, opp = g[f"{s}Team"], g[f"{o}Team"]
            if t not in per:
                continue
            oz = ostr.get(opp, fcs_z) if opp in fbs else fcs_z
            loc = 0.0 if g.get("neutralSite") else (hfa if s == "home" else -hfa)
            p = 1.0 / (1.0 + math.exp(-((bench - oz) * sp_sd + loc) / scale))
            won = g[f"{s}Points"] > g[f"{o}Points"]
            d = per[t]
            d["exp"] += p
            d["opp"].append(oz)
            d["wins" if won else "losses"] += 1
            orank_ = orank.get(opp, 999)
            if won and orank_ <= 25:
                d["qw"] += 1.0
            elif won and orank_ <= 50:
                d["qw"] += 0.5
            if not won and orank_ > int(cfg["bad_loss_rank"]):
                d["bad"] += 1
            d["games"].append(("W" if won else "L") + f" {opp}")

    sor = {t: d["wins"] - d["exp"] for t, d in per.items() if d["wins"] + d["losses"]}
    z_sor, z_pow, z_qw = zs(sor), zs({t: power[t] for t in sor if t in power}), zs({t: per[t]["qw"] for t in sor})
    z_rec = zs({t: per[t]["wins"] / (per[t]["wins"] + per[t]["losses"]) for t in sor})
    w, pen = cfg["weights"], float(cfg["bad_loss_penalty"])
    rows = []
    for t in sor:
        if t not in z_pow or per[t]["losses"] > int(cfg.get("max_losses", 99)):
            continue
        resume = w["sor"] * z_sor[t] + w["record"] * z_rec[t] + w["quality_wins"] * z_qw[t] - pen * per[t]["bad"]
        score = resume + w["power"] * z_pow[t] + float((cfg.get("conference_bonus") or {}).get(recs[t].get("conference"), 0))
        rows.append({"team": t, "conf": recs[t].get("conference"), "record": f"{per[t]['wins']}-{per[t]['losses']}",
                     "wins": per[t]["wins"], "losses": per[t]["losses"], "score": round(score, 3),
                     "resume": round(resume, 3), "sor": round(sor[t], 2), "power_z": round(power[t], 2),
                     "power_rank": prank[t], "quality_wins": per[t]["qw"], "bad_losses": per[t]["bad"],
                     "sos_z": round(statistics.mean(per[t]["opp"]), 2)})
    rr = {r["team"]: i + 1 for i, r in enumerate(sorted(rows, key=lambda r: -r["resume"]))}
    for r in rows:
        r["resume_rank"] = rr[r["team"]]
    placed = cap_lift(rows, int(cfg["max_power_lift"]))
    for i, r in enumerate(placed):
        r["data_rank"] = i + 1
    placed = favorite(placed, cfg.get("personality") or {})
    for i, r in enumerate(placed):
        r["rank"] = i + 1
    return placed


def cap_lift(rows: list[dict], max_lift: int) -> list[dict]:
    """Greedy: each slot takes the best score among teams allowed there (resume_rank - max_lift <= slot)."""
    left, out = sorted(rows, key=lambda r: -r["score"]), []
    while left:
        slot = len(out) + 1
        ok = [r for r in left if r["resume_rank"] - max_lift <= slot]
        pick = ok[0] if ok else min(left, key=lambda r: r["resume_rank"])
        if pick is not left[0]:
            pick["capped"] = True
        out.append(pick)
        left.remove(pick)
    return out


def favorite(rows: list[dict], p: dict) -> list[dict]:
    team, bump = p.get("favorite_team"), int(p.get("favorite_bump_spots") or 0)
    i = next((i for i, r in enumerate(rows) if r["team"] == team), None)
    if i is None or bump <= 0:
        return rows
    r = rows.pop(i)
    r["favorite_bump"] = min(bump, i)
    rows.insert(max(0, i - bump), r)
    return rows


# ---------------------------------------------------------------- names in the sheet's own style

ALIASES = {"miami (fl)": "miami", "la tech": "louisiana tech", "connecticut": "uconn", "mississippi": "ole miss",
           "app st": "app state", "appalachian state": "app state", "appalachian st": "app state",
           "san josé state": "san jose state", "hawai'i": "hawaii", "usf": "south florida", "ndsu": "north dakota state",
           "ohio st": "ohio state", "southern miss": "southern mississippi", "louisvile": "louisville"}


def key(name: str) -> str:
    k = re.sub(r"\s*\(\d+\)\s*$", "", (name or "").strip().lower()).replace(".", "").replace("’", "'")
    k = re.sub(r"\s+", " ", k)
    k = re.sub(r" st$", " state", k)
    return ALIASES.get(k, k)


def default_style(team: str) -> str:
    if team == "UConn":
        return "UCONN"
    if team == "Louisiana Tech":
        return "LA Tech"
    return re.sub(r" State$", " St", team)


def sheet_styles(values: list[list[str]]) -> dict[str, str]:
    """key -> the spelling used most in the sheet (rank rows only)."""
    counts: dict[str, dict[str, int]] = {}
    for row in values[3:28]:
        for v in row:
            v = (v or "").strip()
            if v and not re.fullmatch(r"\d+\.?", v):
                counts.setdefault(key(v), {}).setdefault(v, 0)
                counts[key(v)][v] += 1
    return {k: max(c, key=lambda s: (c[s], -len(s))) for k, c in counts.items()}


def sheet_name(team: str, styles: dict[str, str]) -> str:
    return styles.get(key(team)) or default_style(team)


# ---------------------------------------------------------------- sanity log

def sanity(ballot: list[dict], polls: dict, gap: int) -> list[str]:
    lines = []
    for name in ("CFP", "AP"):
        p = polls.get(name) or {}
        pr = {key(r["team"]): r["rank"] for r in p.get("ranks") or []}
        if not pr:
            continue
        mine = {key(r["team"]) for r in ballot}
        both = [r for r in ballot if key(r["team"]) in pr]
        lines.append(f"{name} wk{p.get('week')}: {len(both)}/25 overlap")
        for r in ballot:
            k = key(r["team"])
            if k not in pr:
                lines.append(f"  {name} unranked: {r['team']} (me {r['rank']}, {r['record']}, power #{r['power_rank']}, sor {r['sor']})")
            elif abs(pr[k] - r["rank"]) >= gap:
                why = "resume (sor %.2f, %s QW) over ratings" % (r["sor"], r["quality_wins"]) if r["rank"] < pr[k] \
                    else "ratings/resume lower (power #%d, resume #%d, %d bad L)" % (r["power_rank"], r["resume_rank"], r["bad_losses"])
                lines.append(f"  {name} gap: {r['team']} me {r['rank']} vs {pr[k]}: {why}")
        for t, k in ((r["team"], key(r["team"])) for r in p.get("ranks") or []):
            if k not in mine and pr[k] <= 25:
                lines.append(f"  {name} has {t} at {pr[k]}, I don't")
        sec_me = [r["rank"] for r in ballot if r["conf"] == "SEC"]
        sec_poll = sorted(r["rank"] for r in p.get("ranks") or [] if r["rank"] <= 25 and key(r["team"]) in SEC_KEYS)
        lines.append(f"  SEC: me {len(sec_me)} at {sec_me} | {name} {len(sec_poll)} at {sec_poll}")
    return lines


SEC_KEYS: set[str] = set()


def ballot(cfg: dict | None = None, ds: dict | None = None, polls: dict | None = None,
           sheet_values: list | None = None) -> tuple[list[dict], list[str]]:
    cfg = cfg or json.loads(CONFIG.read_text())
    ds = ds or load_ds()
    polls = polls if polls is not None else (json.loads(POLLS.read_text()) if POLLS.exists() else {})
    SEC_KEYS.clear()
    SEC_KEYS.update(key(r["team"]) for r in ds.get("records") or [] if r.get("conference") == "SEC")
    rows = compute(ds, cfg)
    styles = sheet_styles(sheet_values or [])
    top = rows[:TOP]
    for r in top:
        r["sheet"] = sheet_name(r["team"], styles)
    log = [f"{r['rank']:>2}. {r['sheet']:<16} {r['record']:>5} {r['conf'] or '':<12} score {r['score']:+.2f} "
           f"(sor {r['sor']:+.2f}, power #{r['power_rank']}, resume #{r['resume_rank']}, QW {r['quality_wins']}, "
           f"badL {r['bad_losses']}{', capped' if r.get('capped') else ''}"
           f"{', fav +%d (data #%d)' % (r['favorite_bump'], r['data_rank']) if r.get('favorite_bump') else ''})"
           for r in top]
    return top, log + sanity(top, polls, int(cfg["sanity_gap_flag"]))


def main(argv: list[str]) -> int:
    vals = None
    if "--names" in argv:
        vals = json.loads(Path(argv[argv.index("--names") + 1]).read_text())
    top, log = ballot(sheet_values=vals)
    if "--json" in argv:
        print(json.dumps([{"rank": r["rank"], "team": r["team"], "sheet": r["sheet"], "record": r["record"]} for r in top]))
    else:
        print("\n".join(log))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
