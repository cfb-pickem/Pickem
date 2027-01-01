"""
Picky's task-shaped tools for the agentic reply path (tool_brain.py, PICKY_ARCH=tools). 2026-12-05.

Ported from the harness (cfb-pickem-private/qwen4-eval/agentic/tools.py, where gemma4 with these tools beat the
router + retrieval setup). Playbook: docs/tool_agent_playbook.md.

Rules kept here:
- PURE functions over one data dict D (see data_keys below), so the live sidecar (tool_brain.load_data) and the
  harness snapshot.json drive the exact same code.
- Every tool returns a FINISHED answer first ("answer": "...") plus a few supporting fields. All math is code
  (close_cover.cover_math, playoff_race.need_answer, the scenario table below); the model only phrases it.
- Schemas: every field required ("" / "none" mean not given), additionalProperties false, enums for members,
  no parameter named type/description (Gemma 4 renderer bug). Errors say how to fix the call.
- PRIVACY: only revealed picks. Pool picks only for games in ctx["revealed_game_ids"]; tiebreaker picks only for
  tiebreaker games that have kicked off. Nothing else about picks ever leaves this module.
"""
from __future__ import annotations

import datetime as dt
import itertools
import json
import re
import time

import bowlmania
import casino
import close_cover
import real_kick

TB_ORDER = ("1) conference championship game wins (tiebreaker picks right), 2) Army v Navy, 3) chips in The Pit, "
            "4) Celebration Bowl, 5) win % over last 8 decided picks, 6) coin flip")

# data_keys: ctx (chat.league_ctx shape), race/race_meta (playoff_race.load), feed (title_games.feed_games list),
# facts (fact pack text), season_games/season_picks (graded games + their picks, all final = all revealed),
# teams ([{team_id, team_name}]), rules (text), now (datetime, CT naive), fact_answer (callable(kind, q) -> str|None)


# ---------------------------------------------------------------- helpers
def _clock(iso) -> str:
    try:
        d = dt.datetime.fromisoformat(str(iso).replace("Z", ""))
    except ValueError:
        return str(iso)
    return d.strftime("%a %b %-d %-I:%M %p CT")


def _now(D) -> dt.datetime:
    return D.get("now") or dt.datetime.now()


def _ctx(D) -> dict:
    return D.get("ctx") or {}


def members(D) -> list[str]:
    return [r["team"] for r in _ctx(D).get("standings_ytd") or []]


def _member(D, name) -> str | None:
    if not name or str(name).strip().lower() in ("", "none", "null"):
        return None
    n = str(name).strip().lower()
    ms = members(D)
    for t in ms:
        if t.lower() == n:
            return t
    hits = [t for t in ms if n in t.lower() or t.lower().split()[0] == n.split()[0]]
    return hits[0] if len(hits) == 1 else None


def _bad_member(D, name) -> dict:
    return {"error": f"unknown member {name!r}; valid: {', '.join(members(D))}. Call again with one of those, "
                     "or 'none' for everyone."}


def _blank(x) -> bool:
    return x is None or str(x).strip().lower() in ("", "none", "null", "any", "all")


def _feed(D) -> dict:
    return {str(g.get("id")): g for g in D.get("feed") or []}


def _live(D, gid) -> dict:
    f = _feed(D).get(str(gid)) or {}
    a, h = (f.get("away") or {}).get("score"), (f.get("home") or {}).get("score")
    return {"away_pts": int(float(a)) if a is not None else None, "home_pts": int(float(h)) if h is not None else None,
            "detail": f.get("detail"), "note": f.get("note")}


def _game_pts(D, g) -> tuple[int | None, int | None, str | None]:
    """(away, home, detail) from the game row's own live overlay or the title feed."""
    a, h = g.get("away_pts", g.get("away_score")), g.get("home_pts", g.get("home_score"))
    if a is not None and h is not None:
        return int(float(a)), int(float(h)), g.get("detail")
    lv = _live(D, g["id"])
    return lv["away_pts"], lv["home_pts"], lv["detail"]


def _score_pair(away, home, ap, hp, final: bool) -> str:
    """'Wake Forest won 34-31' / 'Indiana leads 17-14': the score as one token the number check can match."""
    if ap is None or hp is None:
        return ""
    if ap == hp:
        return f"tied {ap}-{hp}"
    w = home if hp > ap else away
    return f"{w} {'won' if final else 'leads'} {max(ap, hp)}-{min(ap, hp)}"


def _line_txt(home, away, line) -> str:
    if line is None:
        return "no league line"
    return f"{home} {float(line):+g} / {away} {-float(line):+g}"


def _cover(line, ap, hp, away, home) -> dict | None:
    cm = close_cover.cover_math(line, ap, hp)
    if not cm:
        return None
    side = home if cm["cov"] == "home" else away
    other = away if side == home else home
    return {"covering": side, "by_points": cm["margin"], "flips_if": f"{other} scores {cm['needs']} more unanswered",
            "needs": cm["needs"], "other": other}


def _kicked(D, g) -> bool:
    if _waiting(D, g):
        return False
    if (g.get("status") or "").lower() not in ("", "scheduled", "pre"):
        return True
    try:
        return dt.datetime.fromisoformat(str(g.get("start")).replace("Z", "")) <= _now(D)
    except ValueError:
        return False


def _waiting(D, g) -> bool:
    """A game that locks at its real kickoff, past its scheduled start and not locked yet (real_kick.py)."""
    return real_kick.waiting(g.get("id"), g.get("start"), "final" if g.get("winner") else g.get("status"), _now(D))


def _revealed(D) -> dict[str, list[dict]]:
    """Pool picks of this week for revealed games only (never the caller's or Picky's own hidden picks)."""
    c = _ctx(D)
    ok = set(c.get("revealed_game_ids") or [])
    out = {}
    for t, ps in (c.get("revealed_picks_this_week") or {}).items():
        keep = [p for p in ps if p.get("game_id") in ok]
        if keep:
            out[t] = keep
    return out


def _tb_games(D) -> dict:
    return {g["id"]: g for g in _ctx(D).get("tiebreaker_games") or []}


def _tb_picks(D) -> dict[str, list[dict]]:
    """Tiebreaker picks only for tiebreaker games that have kicked off (each locks at its own kickoff)."""
    tg = _tb_games(D)
    out = {}
    for t, ps in (_ctx(D).get("tiebreaker_picks") or {}).items():
        keep = [p for p in ps if p.get("game_id") in tg and _kicked(D, tg[p["game_id"]])]
        if keep:
            out[t] = keep
    return out


def _names(xs) -> str:
    xs = list(xs)
    if not xs:
        return "nobody"
    return xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + " and " + xs[-1]


def _points(D) -> dict[str, int]:
    return {r["team"]: r["w"] for r in _ctx(D).get("standings_ytd") or []}


# ---------------------------------------------------------------- week data
def _week_rows(D, week: int) -> list[dict]:
    c = _ctx(D)
    out = []
    if week == c.get("current_week"):
        rp = _revealed(D)
        for g in c.get("games_this_week") or []:
            if g.get("tiebreaker"):
                continue
            ap, hp, det = _game_pts(D, g)
            picks = {t: p["pick"] + (" (slots)" if p.get("by_slots") else "") for t, ps in rp.items()
                     for p in ps if p["game_id"] == g["id"]}
            row = {"game": f"{g['away']} at {g['home']}", "league_line": _line_txt(g["home"], g["away"], g["line"]),
                   "kickoff": _clock(g.get("start")), "status": g.get("status"),
                   "score": (f"{g['away']} {ap}, {g['home']} {hp} ({det or g.get('status')}; "
                             f"{_score_pair(g['away'], g['home'], ap, hp, (g.get('status') or '').lower() == 'final')})"
                             if ap is not None else None),
                   "picks": picks if picks else "hidden until kickoff" if not _kicked(D, g) else {}}
            if ap is not None and g.get("line") is not None:
                cv = _cover(g["line"], ap, hp, g["away"], g["home"])
                if (g.get("status") or "").lower() == "final":
                    row["covered"] = cv["covering"]
                else:
                    row["covering_right_now"] = cv["covering"]
                    row["cover_detail"] = f"{cv['covering']} covering by {cv['by_points']:g}; flips if {cv['flips_if']}"
            out.append(row)
        return out
    tid = {t["team_id"]: t["team_name"] for t in D.get("teams") or []}
    pk: dict = {}
    for p in D.get("season_picks") or []:
        if p["team_id"] not in tid:
            continue  # a team not in the member list (exhibition rows): never a '?' name
        pk.setdefault(p["game_id"], {})[tid[p["team_id"]]] = (
            (p.get("pick") or "slots") + (" (slots AUTO WIN)" if p.get("jackpot") else ""))
    for g in D.get("season_games") or []:
        if g.get("week") != week or g.get("tiebreaker"):
            continue
        out.append({"game": f"{g['Away']} at {g['Home']}", "league_line": _line_txt(g["Home"], g["Away"], g["line"]),
                    "final": f"{g['Away']} {g['AwayPts']}, {g['Home']} {g['HomePts']} "
                             f"({_score_pair(g['Away'], g['Home'], g['AwayPts'], g['HomePts'], True)})",
                    "covered": g["winner"],
                    "picks": pk.get(g["GameId"], {})})
    return out


def _hit(pick: str, covered: str | None) -> bool | None:
    if not covered or not pick:
        return None
    return pick.replace(" (slots)", "").replace(" (slots AUTO WIN)", "").strip() == covered or "AUTO WIN" in pick


# ---------------------------------------------------------------- tools
def get_standings(D, member: str = "none") -> dict:
    rows = _ctx(D).get("standings_ytd") or []
    if not rows:
        return {"error": "standings unavailable right now"}
    lead = max(r["w"] for r in rows)
    table = [f"{r['rank']}. {r['team']} {r['w']}-{r['l']} ({r['w']} pts, {lead - r['w']} back)" for r in rows]
    out = {"answer": "Standings (1 point per correct ATS pick): " + "; ".join(table[:6])
           + ("; ..." if len(table) > 6 else ""), "standings": table}
    if not _blank(member):
        t = _member(D, member)
        if not t:
            return _bad_member(D, member)
        r = next(x for x in rows if x["team"] == t)
        out["answer"] = (f"{t} is {r['rank']} at {r['w']}-{r['l']} ({r['w']} pts), "
                         + ("in first" if r["w"] == lead else f"{lead - r['w']} back of first") + ".")
    lp = league_playoff(D) if _seeds(D) else None
    if lp:  # postseason: the regular season table is final; the money now rides on the league playoff
        out["answer"] = "Final regular season: " + out["answer"]
        out["league_playoff"] = lp["answer"]
    return out


def first_kickoff(D) -> str | None:
    """'Fri Dec 4 5:00 PM CT (Jacksonville State at Liberty, a tiebreaker game)': the week's pool lock."""
    c = _ctx(D)
    gs = [g for g in (c.get("games_this_week") or []) + (c.get("tiebreaker_games") or []) if g.get("start")]
    if not gs:
        return None
    g = min(gs, key=lambda x: str(x["start"]))
    return (f"{_clock(g['start'])} ({g['away']} at {g['home']}"
            f"{', a tiebreaker game' if g.get('tiebreaker') else ''})")


def get_week_games(D, week: int | str = 0) -> dict:
    c = _ctx(D)
    try:
        w = int(week) if not _blank(week) and int(week) > 0 else c.get("current_week")
    except (TypeError, ValueError):
        return {"error": f"week must be a number like 13 (or 0 for this week), got {week!r}"}
    rows = _week_rows(D, w)
    if not rows:
        return {"error": f"no graded pool games for week {w}; this season's weeks run to {c.get('current_week')}"}
    lines = []
    for r in rows:
        bit = f"{r['game']} ({r['league_line']})"
        if r.get("final"):
            bit += f": final {r['final']}, {r['covered']} covered"
        elif r.get("score"):
            bit += f": {r['score']}" + (f", {r['covered']} covered" if r.get("covered") else
                                         f", {r.get('cover_detail')}" if r.get("cover_detail") else "")
        else:
            bit += f": kicks {r['kickoff']}"
        if isinstance(r.get("picks"), dict) and r["picks"]:
            sides: dict = {}
            for t, p in r["picks"].items():
                sides.setdefault(p, []).append(t)
            bit += " | picks: " + "; ".join(f"{p}: {_names(sorted(ts))} ({len(ts)})" for p, ts in sides.items())
        lines.append(bit)
    rec: dict = {}
    for r in rows:
        if not r.get("covered") or not isinstance(r.get("picks"), dict):
            continue
        for t, p in r["picks"].items():
            h = _hit(p, r["covered"])
            x = rec.setdefault(t, [0, 0])
            x[0 if h else 1] += 1
    if rec:
        best = sorted(rec.items(), key=lambda kv: (-kv[1][0], kv[1][1], kv[0]))
        graded = sum(1 for r in rows if r.get("covered"))
        perfect = [t for t, (wn, ls) in best if wn == graded and ls == 0]
        lines.append(f"Records in week {w} ({graded} graded game{'s' if graded != 1 else ''}): "
                     + ", ".join(f"{t} {wn}-{ls}" for t, (wn, ls) in best)
                     + (f". Perfect {graded}-0: {_names(perfect)}" if graded else ""))
    note = None
    if w == c.get("current_week") and c.get("week_unlock"):
        note = ("This week's pool picks lock at the week's first kickoff of ANY game, tiebreaker games included: "
                f"{first_kickoff(D) or _clock(c['week_unlock'])}.")
    return {"answer": f"Week {w} pool games: " + " || ".join(lines), "note": note}


def get_member(D, member: str, week: int | str = 0) -> dict:
    t = _member(D, member)
    if not t:
        return _bad_member(D, member)
    c = _ctx(D)
    r = next(x for x in c.get("standings_ytd") or [] if x["team"] == t)
    try:
        w = int(week) if not _blank(week) and int(week) > 0 else c.get("current_week")
    except (TypeError, ValueError):
        w = c.get("current_week")
    rows = _week_rows(D, w)
    picks = []
    for g in rows:
        p = g["picks"].get(t) if isinstance(g.get("picks"), dict) else None
        if not p:
            continue
        cov = g.get("covered")
        h = _hit(p, cov)
        res = "hit" if h else "miss" if h is False else (
            f"pending, covering right now: {g.get('covering_right_now')}" if g.get("covering_right_now") else "pending")
        picks.append(f"{g['game']}: took {p} -> {res}")
    wk = (c.get("weekly_records") or {}).get(t, {})
    wrec = wk.get(str(w)) or wk.get(w) if isinstance(wk, dict) else None
    tb = get_tiebreakers(D, t).get("member_answer")
    ans = f"{t}: {r['rank']} in the standings at {r['w']}-{r['l']}."
    if picks:
        ans += f" Week {w} picks: " + "; ".join(picks) + "."
    elif w == c.get("current_week"):
        ans += f" No revealed week {w} picks to show (picks show at each game's kickoff)."
    if isinstance(wrec, (list, tuple)) and len(wrec) == 2:
        ans += f" Week {w} record so far: {wrec[0]}-{wrec[1]}."
    elif wrec:
        ans += f" Week {w} record: {wrec}."
    if tb:
        ans += " " + tb
    return {"answer": ans}


def get_tiebreakers(D, member: str = "none") -> dict:
    c = _ctx(D)
    tg = c.get("tiebreaker_games") or []
    if not tg:
        return {"answer": "There are no tiebreaker games this week; tiebreaker picks only happen in conference title "
                          "week. Ties for the last playoff spot go: " + TB_ORDER
                          + (". Ties on league playoff (CFP) points go: 1) the Army-Navy pick, if it wasn't used to set "
                             "the field, 2) regular season points, 3) other bowl games." if _seeds(D) else "")}
    picks = _tb_picks(D)
    games, open_n = [], 0
    for g in tg:
        k = _kicked(D, g)
        open_n += 0 if k else 1
        ap, hp, det = _game_pts(D, g)
        conf = (_live(D, g["id"])["note"] or "").replace(" Championship", "")
        s = f"{g['away']} at {g['home']}{' (' + conf + ')' if conf else ''}, line {_line_txt(g['home'], g['away'], g.get('line'))}"
        if g.get("winner"):
            s += (f": final {g['away']} {ap}, {g['home']} {hp} ({_score_pair(g['away'], g['home'], ap, hp, True)}); "
                  f"correct pick (covered): {g['winner']}")
        elif ap is not None:
            s += (f": {g['away']} {ap}, {g['home']} {hp} ({det or 'in progress'}; "
                  f"{_score_pair(g['away'], g['home'], ap, hp, False)})")
        else:
            s += f": locks at kickoff {_clock(g.get('start'))}"
        games.append(s)
    wins = {t: sum(1 for p in ps if _tb_games(D)[p["game_id"]].get("winner") == p["pick"]) for t, ps in picks.items()}
    graded = sum(1 for g in tg if g.get("winner"))
    ans = (f"{open_n} tiebreaker slot{'s' if open_n != 1 else ''} still open of {len(tg)} "
           f"({len(tg) - open_n} locked at their kickoffs); {graded} of {len(tg)} graded. Tiebreaker picks are graded "
           "against the league line like a pool pick (the side that COVERS is right even if it lost), are worth zero "
           "points, and only break a tie for the last playoff spot.")
    if wins:
        ans += " Conference title tiebreakers right so far: " + ", ".join(
            f"{t} {n} for {sum(1 for p in picks[t] if _tb_games(D)[p['game_id']].get('winner'))}"
            for t, n in sorted(wins.items(), key=lambda x: (-x[1], x[0]))) + "."
    out = {"answer": ans, "games": games, "tiebreaker_order": TB_ORDER}
    if _seeds(D):  # postseason: the league playoff has its own order
        out["playoff_tiebreaker_order"] = ("ties on league playoff (CFP) points: 1) the Army-Navy pick, if it wasn't "
                                           "used to set the field, 2) regular season points, 3) other bowl games")
    if not _blank(member):
        t = _member(D, member)
        if not t:
            return _bad_member(D, member)
        ps = picks.get(t, [])
        done = [p for p in ps if _tb_games(D)[p["game_id"]].get("winner")]
        right = [p for p in done if _tb_games(D)[p["game_id"]]["winner"] == p["pick"]]
        pend = [p["pick"] for p in ps if not _tb_games(D)[p["game_id"]].get("winner")]
        ma = (f"{t}'s tiebreakers ('slots'): {len(right)} for {len(done)} graded"
              + (f", still going: {_names(pend)}" if pend else "")
              + (f"; {len(tg) - len(ps)} not visible yet (unlocked games)" if len(ps) < len(tg) and open_n else "") + ".")
        out["member_answer"] = ma
        out["answer"] = ma + " " + ans
    return out


def get_playoff_race(D, member: str = "none") -> dict:
    import playoff_race
    if _seeds(D):  # the field is set: the race is now the league playoff (CFP picks, scores reset) for the money
        lp = league_playoff(D, member)
        if "answer" in lp:
            lp["answer"] = "The regular season is over and the playoff field is set. " + lp["answer"]
        return lp
    res, meta = D.get("race") or {}, D.get("race_meta") or {}
    if not res:
        return {"error": "playoff race data unavailable right now"}
    by = {k: sorted((t for t, r in res.items() if r.get("status") == k), key=lambda t: -res[t]["points"])
          for k in ("clinched", "alive", "tiebreaker", "eliminated")}
    ans = (f"Top 4 make the league playoff; {meta.get('points_left')} pool point(s) left. Clinched: {_names(by['clinched'])}. "
           f"Still alive: {_names(by['alive'] + by['tiebreaker'])}. Eliminated: {_names(by['eliminated'])}.")
    try:
        verdict = race_verdict(D)
    except Exception:  # noqa: BLE001
        verdict = None
    if verdict:
        ans = "VERDICT: " + verdict + " " + ans
    out = {"answer": ans}
    pv = (_ctx(D).get("playoff_preview") or {})
    if pv and not verdict:  # the site's preview is a snapshot; the verdict already plays every outcome out
        out["site_preview"] = {k: pv.get(k) for k in ("qualifiers", "cut_tie", "holds") if pv.get(k)}
    if not _blank(member):
        t = _member(D, member)
        if not t or t not in res:
            return _bad_member(D, member)
        r = res[t]
        try:
            need = playoff_race.need_answer(t, t, res, meta, you=False)
        except Exception:  # noqa: BLE001
            need = None
        try:
            mv = member_verdict(D, t)
        except Exception:  # noqa: BLE001
            mv = None
        above = sorted(x for x, rr in res.items() if rr["points"] > r["max"])
        head = (f"{len(above)} member{'s are' if len(above) != 1 else ' is'} already above {t}'s max of {r['max']}"
                f"{': ' + _names(above) if above else ''}. ")
        out["answer"] = ((("VERDICT: " + mv + " ") if mv else "")
                         + f"{t}: {r['points']} pts, max possible {r['max']}, status {r['status']}. " + head
                         + ("" if mv else (need or "")) + " " + ans).strip()
    return out


def _undecided_pool(D) -> list[dict]:
    rp = _revealed(D)
    out = []
    for g in _ctx(D).get("games_this_week") or []:
        if g.get("tiebreaker") or (g.get("status") or "").lower() == "final" or g.get("winner"):
            continue
        picks = {t: p["pick"] for t, ps in rp.items() for p in ps if p["game_id"] == g["id"]}
        out.append({"id": g["id"], "away": g["away"], "home": g["home"], "line": g["line"], "picks": picks})
    return out


def _tb_wins(D, assume: dict) -> dict[str, int]:
    tg = _tb_games(D)
    return {t: sum(1 for p in ps if (tg[p["game_id"]].get("winner") or assume.get(p["game_id"])) == p["pick"])
            for t, ps in _tb_picks(D).items()}


def _final_table(D, cover: dict, assume: dict) -> dict:
    pts = dict(_points(D))
    for g in _undecided_pool(D):
        for t, p in g["picks"].items():
            if p == cover[g["id"]]:
                pts[t] = pts.get(t, 0) + 1
    order = sorted(pts, key=lambda t: -pts[t])
    if len(order) < 5:
        return {"final_points": pts, "playoff_teams": order[:4], "note": None}
    cut = pts[order[3]]
    safe = [t for t in order if pts[t] > cut]
    tied = [t for t in order if pts[t] == cut]
    slots = 4 - len(safe)
    note = None
    tbw = _tb_wins(D, assume)
    if len(tied) > slots:
        tg = _tb_games(D)
        undecided = [i for i, g in tg.items() if not g.get("winner") and i not in assume]
        tp = _tb_picks(D)
        split = any(len({p["pick"] for t in tied for p in tp.get(t, []) if p["game_id"] == i}) > 1 for i in undecided)
        ranked = sorted(tied, key=lambda t: -tbw.get(t, 0))
        if split:
            made = safe
            note = (f"tie at {cut} for {slots} spot(s) between {_names(tied)}; an undecided tiebreaker game splits them "
                    f"(conference title wins so far: " + ", ".join(f"{t} {tbw.get(t, 0)}" for t in tied) + ")")
        elif tbw.get(ranked[slots - 1], 0) != tbw.get(ranked[slots], 0):
            made = safe + ranked[:slots]
            note = f"tie at {cut} broken by conference title wins: " + ", ".join(f"{t} {tbw.get(t, 0)}" for t in tied)
        else:
            made = safe
            note = f"tie at {cut} still tied on conference title wins; Army v Navy picks break it next"
    else:
        made = safe + tied
    return {"final_points": dict(sorted(pts.items(), key=lambda x: -x[1])), "playoff_teams": made, "note": note}


def _pick_team(spec: str, g: dict) -> str | None:
    s = (spec or "").lower()
    for part in re.split(r"[;,]| and ", s):
        if g["home"].lower() in part or g["away"].lower() in part:
            # the team named LAST in the clause is the one assumed ('UCLA at Indiana: Indiana' / 'Indiana covers')
            m = [(part.rfind(x.lower()), x) for x in (g["home"], g["away"]) if x.lower() in part]
            return max(m)[1]
    return None


def _outcomes(D) -> tuple[list[dict], list[dict], list[dict], list[dict]]:
    """(revealed undecided pool games, hidden ones, undecided tiebreaker games, every full outcome
    {pool: {id: cover}, tb: {id: cover}, made: frozenset, note})."""
    pool = _undecided_pool(D)
    hidden = [g for g in pool if not g["picks"]]
    pool = [g for g in pool if g["picks"]]
    tbu = [g for g in _tb_games(D).values() if not g.get("winner")]
    outs = []
    for combo in itertools.product(*[[g["home"], g["away"]] for g in pool]):
        cov = {g["id"]: c for g, c in zip(pool, combo)}
        for tbc in itertools.product(*[[g["home"], g["away"]] for g in tbu]):
            tb = {g["id"]: c for g, c in zip(tbu, tbc)}
            ft = _final_table(D, cov, tb)
            outs.append({"pool": cov, "tb": tb, "made": frozenset(ft["playoff_teams"]), "note": ft["note"],
                         "pts": ft["final_points"]})
    return pool, hidden, tbu, outs


def _cond(pool: list[dict], cov: dict, inf: bool = False) -> str:
    return " and ".join(f"{cov[g['id']]} {'to cover' if inf else 'covers'}" for g in pool) or "nothing changes"


def _tbcond(tbu: list[dict], tb: dict) -> str:
    return " and ".join(f"{tb[g['id']]} covers {g['away']} at {g['home']}" for g in tbu)


def race_verdict(D) -> str | None:
    """The finished playoff verdict over every remaining outcome, in code."""
    pool, hidden, tbu, outs = _outcomes(D)
    if not outs or (not pool and not tbu):
        return None
    lock = frozenset.intersection(*[o["made"] for o in outs])
    by: dict = {}
    for o in outs:
        by.setdefault(tuple(sorted(o["pool"].items())), []).append(o)
    tb_matters = any(len({o["made"] for o in grp}) > 1 for grp in by.values())
    parts = []
    for key, grp in by.items():
        cov = dict(key)
        if len({o["made"] for o in grp}) == 1:
            new = sorted(grp[0]["made"] - lock)
            tie = any(o["note"] for o in grp)
            parts.append(f"{_cond(pool, cov)} -> {_names(new) if new else 'no change'} in"
                         + ("" if tie else ", no tie at the cut"))
        else:
            sub = []
            for o in grp:
                new = sorted(o["made"] - lock)
                sub.append(f"{_tbcond(tbu, o['tb'])}: {_names(new) if new else 'nobody new'} in")
            parts.append(f"{_cond(pool, cov)} -> it goes to the tiebreaker ({'; '.join(sub)})")
    head = f"Locked in no matter what: {_names(sorted(lock))}. " if lock else ""
    tbs = _names(f"{g['away']} at {g['home']}" for g in tbu)
    if tbu and not tb_matters:
        head += f"The {tbs} tiebreaker can't change the playoff. "
    elif tbu:
        head += f"The {tbs} tiebreaker can decide it. "
    cav = (f" (picks in {_names(g['away'] + ' at ' + g['home'] for g in hidden)} are hidden until kickoff, so that game "
           "is left out)") if hidden else ""
    return (head + "; ".join(parts) + "." + cav).strip()


def member_verdict(D, t: str) -> str | None:
    """What one member needs, over every remaining outcome, in code."""
    pool, hidden, tbu, outs = _outcomes(D)
    if not outs or (not pool and not tbu):
        return None
    ins = [o for o in outs if t in o["made"]]
    if len(ins) == len(outs):
        return f"{t} is in the playoff no matter what happens."
    if not ins:
        return f"{t} can't make the playoff: no remaining result gets {t} in."
    by: dict = {}
    for o in outs:
        by.setdefault(tuple(sorted(o["pool"].items())), []).append(o)
    full, partial = [], []
    for key, grp in by.items():
        n_in = sum(1 for o in grp if t in o["made"])
        if n_in == len(grp):
            full.append(_cond(pool, dict(key), inf=True))
        elif n_in:
            partial.append(f"{_cond(pool, dict(key), inf=True)} plus "
                           + " or ".join(_tbcond(tbu, o["tb"]) for o in grp if t in o["made"]))
    bits = []
    if full:
        bits.append(f"{t} needs {' or '.join(full)}; then {t} is in outright")
    if partial:
        bits.append(("otherwise " if full else f"{t} needs ") + "; or ".join(partial) + " (tiebreaker)")
    cav = " (a game with hidden picks is left out until kickoff)" if hidden else ""
    return ". ".join(bits) + "." + cav


def playoff_scenarios(D, pool_covers: str = "none", tiebreaker_winners: str = "none") -> dict:
    pool = _undecided_pool(D)
    tg = _tb_games(D)
    tbu = [g for g in tg.values() if not g.get("winner")]
    if not pool and not tbu:
        return {"answer": "Nothing left to play out: every pool and tiebreaker game is decided.",
                **{k: v for k, v in get_playoff_race(D).items() if k == "answer"}}
    hidden = [g for g in pool if not g["picks"]]
    pool = [g for g in pool if g["picks"]]
    if hidden and not pool and not tbu:
        return {"error": "the undecided pool games' picks aren't revealed yet (they show at kickoff), so no scenarios "
                         "until then; try get_playoff_race"}
    choices = []
    for g in pool:
        t = _pick_team(pool_covers, g) if not _blank(pool_covers) else None
        choices.append([t] if t else [g["home"], g["away"]])
    tb_choices = []
    for g in tbu:
        t = _pick_team(tiebreaker_winners, g) if not _blank(tiebreaker_winners) else None
        tb_choices.append([t] if t else [None, g["home"], g["away"]])
    outs = []
    for combo in itertools.product(*choices):
        cov = {g["id"]: c for g, c in zip(pool, combo)}
        for tbc in itertools.product(*tb_choices):
            assume = {g["id"]: c for g, c in zip(tbu, tbc) if c}
            ft = _final_table(D, cov, assume)
            cond = [f"{c} covers ({g['away']} at {g['home']}, line {g['home']} {float(g['line']):+g})"
                    for g, c in zip(pool, combo)]
            cond += [f"{c} covers the {g['away']} at {g['home']} tiebreaker" for g, c in zip(tbu, tbc) if c]
            top = list(ft["final_points"].items())[:6]
            outs.append(f"IF {' and '.join(cond) or 'nothing else changes'}: playoff = {_names(ft['playoff_teams'])}"
                        f"{' (' + ft['note'] + ')' if ft['note'] else ''}; top 6: "
                        + ", ".join(f"{t} {p}" for t, p in top))
            if len(outs) >= 12:
                break
    caveat = (f" (NOTE: picks in {_names(g['away'] + ' at ' + g['home'] for g in hidden)} are hidden until kickoff, "
              "so these outcomes leave that game out)") if hidden else ""
    v = race_verdict(D) if _blank(pool_covers) and _blank(tiebreaker_winners) else None
    return {"answer": (("VERDICT: " + v + " || DETAIL: ") if v else "") + " || ".join(outs) + caveat,
            "undecided_pool_games": [f"{g['away']} at {g['home']}, league line {g['home']} {float(g['line']):+g}; picks: "
                                     + "; ".join(f"{t}: {p}" for t, p in g["picks"].items()) for g in pool],
            "undecided_tiebreaker_games": [f"{g['away']} at {g['home']}" for g in tbu]}


def _all_games(D) -> list[dict]:
    c = _ctx(D)
    cands = []
    for g in (c.get("games_this_week") or []) + (c.get("tiebreaker_games") or []):
        ap, hp, _ = _game_pts(D, g)
        cands.append({"away": g["away"], "home": g["home"], "line": g.get("line"), "id": g["id"],
                      "week": c.get("current_week"), "status": g.get("status"), "away_pts": ap, "home_pts": hp,
                      "tiebreaker": bool(g.get("tiebreaker"))})
    for g in reversed(D.get("season_games") or []):
        cands.append({"away": g["Away"], "home": g["Home"], "line": g["line"], "id": g["GameId"], "week": g["week"],
                      "status": "final", "away_pts": g["AwayPts"], "home_pts": g["HomePts"],
                      "tiebreaker": bool(g.get("tiebreaker"))})
    return cands


def _find_game(D, game: str) -> dict | None:
    q = (game or "").lower()
    for g in _all_games(D):
        if g["home"].lower() in q or g["away"].lower() in q:
            return g
    return None


def _num(x):
    if _blank(x):
        return None
    try:
        return float(x)
    except (TypeError, ValueError):
        raise ValueError(f"{x!r} is not a number")


_GUESS = re.compile(r"([A-Za-z][\w'. ]{0,25}?)\s*[:=]?\s*(\d{1,3})\b")


def check_cover(D, game: str, away_score: int | str = "none", home_score: int | str = "none",
                home_line: float | str = "none", total_guesses: str = "none") -> dict:
    g = _find_game(D, game)
    if not g:
        this = [f"{x['away']} at {x['home']}" for x in _all_games(D)[:8]]
        return {"error": f"no league game matches {game!r}; try a team name from: {', '.join(this)}"}
    try:
        a_in, h_in, l_in = _num(away_score), _num(home_score), _num(home_line)
    except ValueError as e:
        return {"error": f"{e}; scores are whole numbers, home_line like -13.5, or 'none'"}
    hypo_score = a_in is not None and h_in is not None
    if (a_in is None) != (h_in is None):
        return {"error": "give both away_score and home_score for a hypothetical score, or 'none' for both"}
    ln = g["line"] if l_in is None else l_in
    a = g.get("away_pts") if not hypo_score else int(a_in)
    h = g.get("home_pts") if not hypo_score else int(h_in)
    tb = " (tiebreaker game: graded against this line like a pool pick, never counts as points)" if g["tiebreaker"] else ""
    line_txt = _line_txt(g["home"], g["away"], ln) + ("" if l_in is None else " (hypothetical line)")
    if ln is None:
        return {"error": f"{g['away']} at {g['home']} has no league line"}
    if a is None or h is None:
        return {"answer": f"{g['away']} at {g['home']}, line {line_txt}: no score yet.{tb} Home covers if home score + "
                          "line > away score; half-point lines mean no pushes."}
    cv = _cover(ln, a, h, g["away"], g["home"])
    su = g["home"] if h > a else g["away"] if a > h else "nobody (tie)"
    margin = abs(h - a)
    when = ("at a hypothetical" if hypo_score else "final" if (g["status"] or "").lower() == "final" else "right now at")
    hi, lo = max(a, h), min(a, h)
    won = (f"{su} won {hi}-{lo}, by {margin}" if when != "right now at" else
           f"{su} leads {hi}-{lo}, by {margin}" if margin else f"tied {hi}-{lo}")
    push = ""
    if float(ln) == int(float(ln)):
        push = " (whole-number line: landing exactly on it goes to the away side under league rules)"
    else:
        push = "; half-point line, so no push is possible"
    ans = (f"{cv['covering']} cover{'s' if when != 'right now at' else 'ing'} by {cv['by_points']:g} {when} "
           f"{g['away']} {a}, {g['home']} {h} (line {line_txt}; {won}){push}.")
    if when == "right now at":
        ans += f" It flips if {cv['flips_if']} points."
    ans += tb
    out = {"answer": ans, "total_points": a + h}
    if not _blank(total_guesses):
        gs = [(n.strip(), int(v)) for n, v in _GUESS.findall(str(total_guesses))]
        if len(gs) < 2:
            return {"error": "total_guesses must list at least two 'name number' pairs, e.g. 'Kevin 55, Clam 50'"}
        tot = a + h
        ok = [(n, v) for n, v in gs if v <= tot]
        over = [n for n, v in gs if v > tot]
        if not ok:
            out["closest_without_going_over"] = f"total {tot}: everybody went over, nobody wins it straight up."
        else:
            gap = min(tot - v for _, v in ok)
            win = [n for n, v in ok if tot - v == gap]
            out["closest_without_going_over"] = (f"total {tot}: {_names(win)} {'tie' if len(win) > 1 else 'wins'} at "
                                                 f"{tot - gap}, {gap} under" + (f"; {_names(over)} went over" if over else ""))
        out["answer"] = out["closest_without_going_over"] + ". " + ans
    return out


LEAGUE_TOPICS = {
    "rules": "rules", "payout": "payout", "lock": "lock", "weeks_left": "weeks_left", "casino": "blackjack",
    "jackpot": "jackpot_hit", "picky_record": "picky_record", "recap": "recap", "tiebreak_rules": "tb_cut",
    "strategy": "strategy", "picky_pick": "pick", "picky_why": "why", "slate": "slate",
}
TEAM_TOPICS = {
    "sched": "sched", "qb_status": "qb_status", "injury_impact": "injury_impact", "team_season": "team_season",
    "ats_profile": "ats_profile", "h2h": "h2h", "leaders": "leaders", "cfp_now": "cfp_now",
    "cfp_bracket": "cfp_bracket", "line_move": "line_move", "lines_now": "lines_now", "value": "value",
    "spread": "spread", "conf_race": "conf_race",
}


def _wrap(D, kind: str, question: str) -> dict:
    fa = D.get("fact_answer")
    if not fa:
        return {"error": "that lookup isn't available here"}
    try:
        out = fa(kind, question)
    except Exception as e:  # noqa: BLE001
        return {"error": f"lookup failed ({type(e).__name__}); try search_facts"}
    if not out:
        return {"error": f"no data for {kind} on that question; restate it with the team/member name, or try search_facts"}
    return {"answer": str(out)}


def league_info(D, topic: str, question: str) -> dict:
    if topic not in LEAGUE_TOPICS:
        return {"error": f"unknown topic {topic!r}; valid: {', '.join(LEAGUE_TOPICS)}"}
    if topic == "payout" and D.get("rules") and "buy" in D["rules"].lower():
        r = _wrap(D, "payout", question)
        pay = [ln.strip() for ln in D["rules"].splitlines() if re.search(r"payout|buy-?in|\$\d", ln, re.I)]
        if "error" not in r:
            math = [ln for ln in pay if ln.startswith(("PAYOUT MATH", "- Buy-in"))]
            if math:
                r["payout_rules"] = " ".join(math)[:700]
            return r
        return {"answer": " ".join(pay)[:800]} if pay else r
    if topic == "lock" and _ctx(D).get("week_unlock") and first_kickoff(D):
        fk = first_kickoff(D)
        when = "locked" if dt.datetime.fromisoformat(str(_ctx(D)["week_unlock"]).replace("Z", "")) <= _now(D) else "lock"
        tb = [g for g in _ctx(D).get("tiebreaker_games") or []]
        extra = (" Each tiebreaker pick locks at its own game's kickoff." if tb else "")
        return {"answer": f"This week's pool picks {when} at the first kickoff of any game, tiebreaker games included: "
                          f"{fk}.{extra}"}
    return _wrap(D, LEAGUE_TOPICS[topic], question)


def team_info(D, topic: str, team: str, question: str) -> dict:
    if topic not in TEAM_TOPICS:
        return {"error": f"unknown topic {topic!r}; valid: {', '.join(TEAM_TOPICS)}"}
    q = question if _blank(team) or team.lower() in (question or "").lower() else f"{question} ({team})"
    return _wrap(D, TEAM_TOPICS[topic], q)


# ---------------------------------------------------------------- postseason (2026-12-06)
# The league after the regular season: the 4 seeds pick every CFP game (scores reset) for the money, Army-Navy is a
# tiebreaker pick, other bowls only matter as the last playoff tiebreaker. Extra data keys:
#   post_games  all_games rows from the last regular week on (tiebreaker games + playoff pool games), tool_brain shape
#   post_picks  {game_id: {member: pick}}, loaded ONLY for games that have kicked off (and filtered again here)
#   schedule    the data_feed.json dict (ESPN schedule: bowls, CFP, Army-Navy); missing -> read the cache file
# Seeds and playoff records come from ctx["playoff_board"] (chat.compute_playoff_board, the site's Playoff board).
def _sched(D) -> dict:
    if "schedule" in D:
        return D.get("schedule") or {}
    try:
        import data_feed
        return data_feed.load() or {}
    except Exception:  # noqa: BLE001
        return {}


def _sched_games(D) -> list[dict]:
    return sorted(_sched(D).get("games") or [], key=lambda g: str(g.get("start") or ""))


def _reg_last() -> int:
    import league_rules
    return league_rules.REGULAR_SEASON_LAST_WEEK


def _post(D) -> list[dict]:
    return sorted(D.get("post_games") or [], key=lambda g: str(g.get("start") or ""))


def _post_picks(D, g) -> dict[str, str]:
    """{member: pick} for one postseason game, only once it has kicked off (each playoff/tiebreaker pick locks and
    shows at its own kickoff). Never anything for a game that hasn't started."""
    if not _kicked(D, g):
        return {}
    pp = D.get("post_picks") or {}
    return dict(pp.get(g["id"]) or pp.get(str(g["id"])) or {})


def _seeds(D) -> list[dict]:
    return sorted(_ctx(D).get("playoff_board") or [], key=lambda r: r["seed"])


def _is_an(a, h) -> bool:
    return {str(a).lower(), str(h).lower()} == {"army", "navy"}


def _an_row(D) -> dict | None:
    return next((g for g in _post(D) if _is_an(g["away"], g["home"])), None)


def _an_feed(D) -> dict | None:
    return next((g for g in _sched_games(D) if _is_an(g["away"]["name"], g["home"]["name"])), None)


def _ord(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


def _cfp_total() -> int:
    try:
        import cfp_rules
        return int(cfp_rules.load()["teams"]) - 1
    except Exception:  # noqa: BLE001
        return 11


def _money(D) -> dict | None:
    """{'1st': $, '2nd': $, '3rd': $, 'pot': $, 'n': teams} from the league rules, or None while the payout rules are
    flagged as changed (never the stale numbers)."""
    import league_rules
    if "PAYOUTS" in league_rules.flagged_sections():
        return None
    n = len(_ctx(D).get("teams") or []) or len(_ctx(D).get("standings_ytd") or [])
    if not n:
        return None
    m = league_rules.payout_math(n, league_rules.current_facts() or None)
    return {"1st": m["first"], "2nd": m["second"], "3rd": m["third"], "pot": m["pot"], "n": m["n"]}


def _money_txt(m: dict | None) -> str:
    if not m:
        return "the payout rules changed recently and aren't re-checked yet, so ask the commissioner for the amounts"
    return (f"1st: ${m['1st']:,}, 2nd: ${m['2nd']:,}, 3rd: ${m['3rd']:,}, 4th and everyone else: nothing "
            f"(${m['pot']:,} pot = {m['n']} players x ${m['pot'] // m['n']} buy-in; Picky isn't in it)")


def _an_used_for_field(D) -> bool | None:
    """False when the playoff field needed no tiebreaker at all (no tie at the cut), so Army-Navy is still 'unused'
    and is the league playoff's first tiebreaker; None when there was a tie at the cut (can't tell from here)."""
    import league_rules
    pts = sorted((r["w"] for r in _ctx(D).get("standings_ytd") or []), reverse=True)
    k = league_rules.PLAYOFF_SPOTS
    if len(pts) <= k:
        return False
    return False if pts[k - 1] > pts[k] else None


def _an_right(D) -> dict[str, bool]:
    """{member: got Army-Navy right} once it's graded (revealed picks only)."""
    g = _an_row(D)
    if not g or not g.get("winner"):
        return {}
    return {t: p == g["winner"] for t, p in _post_picks(D, g).items()}


def _po_rows(D) -> list[dict]:
    return [g for g in _post(D) if g.get("picked") and int(g.get("week") or 0) > _reg_last()]


def _po_left(D) -> tuple[int, int]:
    """(graded playoff pool games, CFP games left) - the league picks every CFP game (rules), 11 in a 12-team CFP."""
    if "post_games" in D:
        graded = sum(1 for g in _po_rows(D) if g.get("winner"))
    else:
        graded = max((r["w"] + r["l"] for r in _seeds(D)), default=0)
    return graded, max(0, _cfp_total() - graded)


def _po_groups(D, pts: dict[str, int]) -> list[list[str]]:
    """Seeds in finishing order for these playoff points, ties broken by the playoff cascade in code: Army-Navy
    pick (only if unused for the field and graded), then regular season points. A group of 2+ = still tied (other
    bowl games, the commissioner)."""
    an = _an_right(D) if _an_used_for_field(D) is False else {}
    reg = _points(D)

    def key(t):
        return (-pts[t], -int(an.get(t, False)), -reg.get(t, 0))
    groups: list[list[str]] = []
    for t in sorted(pts, key=lambda x: (key(x), x)):
        if groups and key(groups[-1][0]) == key(t):
            groups[-1].append(t)
        else:
            groups.append([t])
    return groups


def _places(groups: list[list[str]]) -> dict[str, tuple[int, int]]:
    """member -> (best place, worst place) of their tie group."""
    out, pos = {}, 1
    for g in groups:
        for t in g:
            out[t] = (pos, pos + len(g) - 1)
        pos += len(g)
    return out


def _po_open(D) -> list[dict]:
    """Playoff pool games kicked off but not graded, with their revealed picks (played out exactly)."""
    out = []
    for g in _po_rows(D):
        if not g.get("winner") and _kicked(D, g):
            out.append({**g, "picks": _post_picks(D, g)})
    return out


def _tb_cascade_txt(D) -> str:
    used = _an_used_for_field(D)
    an = ("the Army-Navy pick (it wasn't needed to set the field)" if used is False else
          "the Army-Navy pick if it wasn't already used to set the field")
    return f"ties on CFP points go to {an}, then regular season points, then other bowl games"


def league_playoff(D, member: str = "none") -> dict | None:
    """The league playoff money race as a finished answer, or None before the seeds exist."""
    seeds = _seeds(D)
    if not seeds:
        return None
    m = _money(D)
    pts = {r["team"]: int(r["w"]) for r in seeds}
    seed_of = {r["team"]: r["seed"] for r in seeds}
    rec = {r["team"]: f"{r['w']}-{r['l']}" for r in seeds}
    graded, left = _po_left(D)
    groups = _po_groups(D, pts)
    pl = _places(groups)
    reg = _points(D)
    rows = []
    for g in groups:
        for t in g:
            p = pl[t][0]
            tie = " (tied)" if len(g) > 1 else ""
            pay = f" (${m[_ord(p)]:,})" if m and _ord(p) in m and not tie else ""
            rows.append(f"{_ord(p)}{tie} {t} (No. {seed_of[t]} seed) {rec[t]}{pay}")
    field = ", ".join(f"No. {r['seed']} seed {r['team']}" for r in seeds)
    why = _seed_why(D, seeds)
    if graded == 0:
        state = (f"League playoff: {field}. Scores reset: they pick all {_cfp_total()} CFP games against the league "
                 f"line, 1 point per cover, and nobody has a playoff point yet ({left} games left). If it ended now "
                 "the tiebreakers would set it: " + "; ".join(rows) + ".")
    else:
        state = (f"League playoff after {graded} of {_cfp_total()} CFP games ({left} left): " + "; ".join(rows) + ".")
    miss = _just_missed(D, pts)
    ans = (f"{state} Payouts: {_money_txt(m)}. Playoff {_tb_cascade_txt(D)}. Only the 4 seeds can make playoff picks; "
           f"everyone else can still see every game and every pick once it locks.{why}{miss}")
    out = {"answer": ans}
    if _blank(member):
        return out
    t = _member(D, member)
    if not t:
        return _bad_member(D, member)
    if t not in pts:
        st = {r["team"]: r for r in _ctx(D).get("standings_ytd") or []}
        cut = min(reg.get(x, 0) for x in pts)
        r = st.get(t) or {}
        gap = cut - int(r.get("w", 0))
        close = (f"{t} finished {r.get('w')}-{r.get('l')} ({r.get('w')} pts), {gap} point{'s' if gap != 1 else ''} "
                 f"behind the last playoff spot ({_names(x for x in pts if reg.get(x) == cut)} at {cut}). "
                 if r else "")
        out["answer"] = (f"{t} didn't make the league playoff: {close}{t} can't make playoff picks or win money "
                         f"this season (the playoff is {field}). " + ans)
        return out
    out["answer"] = "VERDICT: " + _po_member_verdict(D, t, pts, left, m, reg) + " " + ans
    return out


def _just_missed(D, pts: dict[str, int]) -> str:
    reg = _points(D)
    if not pts:
        return ""
    cut = min(reg.get(x, 0) for x in pts)
    rest = [r for r in _ctx(D).get("standings_ytd") or [] if r["team"] not in pts]
    if not rest:
        return ""
    top = max(r["w"] for r in rest)
    who = sorted(r["team"] for r in rest if r["w"] == top)
    return (f" Just missed: {_names(who)} at {top}, {cut - top} point{'s' if cut - top != 1 else ''} behind the last "
            f"spot ({cut}).")


def _seed_why(D, seeds: list[dict]) -> str:
    """Seeds tied on regular season points: how the tie went (the site's playoff_preview 'decided_by', plus the
    conference title tiebreaker counts when they're visible)."""
    reg = _points(D)
    q = {x.get("team"): x.get("decided_by") for x in (_ctx(D).get("playoff_preview") or {}).get("qualifiers") or []}
    tg = _tb_games(D)
    wins = {t: sum(1 for p in ps if tg[p["game_id"]].get("winner") == p["pick"]) for t, ps in _tb_picks(D).items()}
    groups: dict = {}
    for r in seeds:
        groups.setdefault(reg.get(r["team"]), []).append(r)
    out = []
    for p, rs in groups.items():
        if len(rs) < 2 or p is None:
            continue
        how = next((q.get(r["team"]) for r in rs if q.get(r["team"]) and q.get(r["team"]) != "regular season points"),
                   None) or "the regular-season tiebreakers (conference championship game wins first)"
        cw = (" (conference title tiebreakers right: " + ", ".join(f"{r['team']} {wins[r['team']]}" for r in rs) + ")"
              if all(r["team"] in wins for r in rs) and tg and all(g.get("winner") for g in tg.values()) else "")
        out.append(f"{_names(r['team'] for r in rs)} both finished with {p} regular season points, so their seeds "
                   f"went by {how}{cw}: " + ", ".join(f"{r['team']} No. {r['seed']} seed" for r in rs) + ".")
    return (" " + " ".join(out)) if out else ""


def _po_member_verdict(D, t: str, pts: dict[str, int], left: int, m: dict | None, reg: dict[str, int]) -> str:
    """Best/worst finish for one seed over every remaining outcome, in code. Kicked-off games are played out with
    the real revealed picks; games not yet kicked off are hidden, so each counts as one t could hit and the others
    miss (best case) or the reverse (worst case)."""
    opn = _po_open(D)
    hidden = max(0, left - len(opn))
    best, worst = 99, 0
    for combo in itertools.product(*[[g["home"], g["away"]] for g in opn]):
        p = dict(pts)
        for g, c in zip(opn, combo):
            for who, side in g["picks"].items():
                if who in p and side == c:
                    p[who] += 1
        b = dict(p)
        b[t] += hidden
        w = {k: v + (hidden if k != t else 0) for k, v in p.items()}
        best = min(best, _places(_po_groups(D, b))[t][0])
        worst = max(worst, _places(_po_groups(D, w))[t][1])
    paid = [k for k in ("1st", "2nd", "3rd") if m and k in m]
    lead = max(pts.values())
    ahead = sorted((x for x in pts if pts[x] > pts[t]), key=lambda x: -pts[x])
    if worst == 1:
        v = f"{t} has clinched 1st" + (f" (${m['1st']:,})" if m else "") + "."
    elif best == worst:
        v = f"{t} is locked into {_ord(best)}" + (f" (${m[_ord(best)]:,})" if m and _ord(best) in paid else "") + "."
    else:
        v = f"{t} can finish anywhere from {_ord(best)} to {_ord(worst)}."
        if best > len(paid):
            v += f" {t} can't finish in the money any more."
        elif worst <= len(paid):
            v += f" {t} is guaranteed at least {_ord(worst)}" + (f" (${m[_ord(worst)]:,})" if m else "") + "."
    if ahead and best == 1:
        gap = lead - pts[t]
        v += (f" {t} is {gap} back of {_names(x for x in ahead if pts[x] == lead)} with {left} CFP game"
              f"{'s' if left != 1 else ''} left: {gap} more correct picks than the leader ties it, "
              f"{gap + 1} more passes outright.")
    elif not ahead and worst > 1 and left:
        tied = [x for x in pts if x != t and pts[x] == pts[t]]
        if len(tied) == len(pts) - 1:
            v += f" All {len(pts)} seeds are even at {pts[t]} playoff points with {left} CFP games left."
        elif tied:
            v += f" {t} is tied for the lead with {_names(sorted(tied))} at {pts[t]}, {left} CFP games left."
        else:
            second = max(pts[x] for x in pts if x != t)
            v += f" {t} leads by {pts[t] - second} with {left} CFP games left."
    if best < worst and left:
        low = [x for x in pts if x != t and reg.get(x, 0) > reg.get(t, 0)]
        v += (f" On a tie in CFP points " + ("the Army-Navy pick comes first, then " if _an_used_for_field(D) is False
                                              and not _an_right(D) else "")
              + "regular season points, where " + (f"{t} trails {_names(sorted(low))}." if low else
                                                  f"{t} has the most of the {len(pts)}."))
    if hidden and best != worst:
        v += (" (Picks for games that haven't kicked off are hidden, so the best/worst case counts each of those "
              "as one the others miss or hit.)")
    v += f" Regular season points for the tiebreak: " + ", ".join(f"{x} {reg.get(x, 0)}" for x in sorted(pts, key=lambda x: -reg.get(x, 0))) + "."
    return v


def get_payouts(D, member: str = "none") -> dict:
    lp = league_playoff(D, member)
    if lp:
        return lp
    if not _blank(member) and not _member(D, member):
        return _bad_member(D, member)
    return {"answer": (f"Payouts: {_money_txt(_money(D))}. The money goes by the league playoff: the top 4 in "
                       "regular season points become the seeds, scores reset and they pick every CFP game; the "
                       "playoff field isn't set yet. For who's in, use get_playoff_race.")}


def _feed_by_id(D) -> dict[str, dict]:
    return {str(g.get("id")): g for g in _sched_games(D)}


def _mkt(f: dict | None) -> str:
    """'market line Army -1.5 / Navy +1.5, total 38.5' (both sides, so either side's number is in the result)."""
    if not f or f.get("fav") not in ("home", "away", "even") or f.get("line") is None:
        return ""
    if f["fav"] == "even":
        s = "market line a pick'em"
    else:
        fav, dog = f[f["fav"]]["name"], f["away" if f["fav"] == "home" else "home"]["name"]
        s = f"market line {fav} {float(f['line']):+g} / {dog} {-float(f['line']):+g}"
    if f.get("total") is not None:
        s += f", total {float(f['total']):g}"
    return s


def _label(f: dict | None, g: dict | None = None) -> str:
    import data_lane
    if (f and _is_an(f["away"]["name"], f["home"]["name"])) or (g and _is_an(g["away"], g["home"])):
        return "Army-Navy"
    return data_lane._short_note(f.get("note") or "") if f else ""


def _where(f: dict | None) -> str:
    if not f:
        return ""
    import data_lane
    s = data_lane._place(f)
    if f.get("tv"):
        s += f" on {' / '.join(f['tv'][:2])}"
    return s


def _board_line(D, g: dict) -> str:
    """One postseason board game: league line, kickoff/score/cover, revealed picks."""
    f = _feed_by_id(D).get(str(g["id"]))
    lab = _label(f, g)
    s = (f"{lab + ': ' if lab else ''}{g['away']} at {g['home']} ({'tiebreaker pick' if not g.get('picked') else 'pool game'}"
         f", league line {_line_txt(g['home'], g['away'], g.get('line'))})")
    ap, hp = g.get("away_pts"), g.get("home_pts")
    if ap is None and f and f["away"].get("score") is not None and _kicked(D, g):
        ap, hp = int(f["away"]["score"]), int(f["home"]["score"])
    final = bool(g.get("winner")) or (g.get("status") or "").lower() == "final"
    if g.get("winner"):
        s += f": final {_score_pair(g['away'], g['home'], ap, hp, True) or 'graded'}, {g['winner']} covered"
    elif ap is not None and g.get("line") is not None:
        cv = _cover(g["line"], ap, hp, g["away"], g["home"])
        s += f": {_score_pair(g['away'], g['home'], ap, hp, final)}, {cv['covering']} covering by {cv['by_points']:g}"
    else:
        s += f": kicks {_clock(g.get('start'))}"
    if _kicked(D, g):
        sides: dict = {}
        for t, p in sorted(_post_picks(D, g).items()):
            sides.setdefault(p, []).append(t)
        s += (" | picks: " + "; ".join(f"{p}: {_names(ts)} ({len(ts)})" for p, ts in sides.items())) if sides else \
            " | no picks visible"
    else:
        s += " | picks hidden until kickoff" + (", which hasn't been confirmed yet: don't say this game is locked"
                                                if _waiting(D, g) else "")
    return s


def get_army_navy(D, member: str = "none") -> dict:
    g, f = _an_row(D), _an_feed(D)
    if not g and not f:
        return {"error": "Army-Navy isn't on the league board or ESPN's schedule right now; try get_postseason"}
    import data_feed
    away, home = (g["away"], g["home"]) if g else (f["away"]["name"], f["home"]["name"])
    kick = _clock(g["start"]) if g and g.get("start") else data_feed.kickoff_text(f)
    parts = [f"Army-Navy: {away} vs {home}, {kick}{_where(f)}."]
    mk = _mkt(f)
    if g:
        parts.append(f"League line: {_line_txt(home, away, g.get('line'))} (a tiebreaker pick, graded against the "
                     "league line like a pool pick)." if g.get("line") is not None else
                     "It's on the league board as a tiebreaker pick; no league line yet.")
        if _kicked(D, g):
            sides: dict = {}
            for t, p in sorted(_post_picks(D, g).items()):
                sides.setdefault(p, []).append(t)
            parts.append(("League picks: " + "; ".join(f"{p}: {_names(ts)} ({len(ts)})" for p, ts in sides.items())
                          + ".") if sides else "No league picks are visible for it.")
        else:
            parts.append(f"Everyone's pick is hidden until kickoff ({kick}); it locks then.")
        if g.get("winner"):
            ap, hp = g.get("away_pts"), g.get("home_pts")
            parts.append(f"Final: {_score_pair(away, home, ap, hp, True) or 'graded'}; {g['winner']} covered, so a "
                         f"{g['winner']} pick was right.")
    else:
        parts.append("It isn't on the league board yet (the commissioner adds it as a tiebreaker pick).")
    if mk:
        parts.append(mk[0].upper() + mk[1:] + " (ESPN).")
    seeds = _seeds(D)
    names = _names(r["team"] for r in seeds)
    if seeds:
        used = _an_used_for_field(D)
        parts.append("Army-Navy is a tiebreaker pick, not a points game (zero points either way). " + (
            f"The playoff field was set without it (no tie at the cut), so it's the league playoff's first "
            f"tiebreaker: if {names} finish tied on CFP points, the Army-Navy pick breaks it, then regular season "
            "points, then other bowl games. It only matters for those 4." if used is False else
            "In the league playoff it breaks a tie on CFP points only if it wasn't already used to set the field "
            "(then regular season points, then other bowl games)."))
    else:
        parts.append("Army-Navy is a tiebreaker pick, not a points game (zero points either way): it's tiebreaker #2 "
                     "for the last regular-season playoff spot (after the conference title tiebreakers), and the "
                     "playoff's first tiebreaker if it goes unused.")
    if not _blank(member):
        t = _member(D, member)
        if not t:
            return _bad_member(D, member)
        sd = {r["team"]: r["seed"] for r in seeds}
        if seeds and t not in sd:
            parts.insert(0, f"{t} isn't in the league playoff, so {t}'s Army-Navy pick can't change anything.")
        elif seeds:
            mine = _post_picks(D, g).get(t) if g else None
            res = ""
            if mine and g.get("winner"):
                res = f" {t} took {mine} and got it {'right' if mine == g['winner'] else 'wrong'}."
            elif mine:
                res = f" {t} took {mine}."
            parts.insert(0, f"{t} is the No. {sd[t]} seed: the Army-Navy pick only matters if {t} ends up tied on CFP "
                            f"points in the league playoff.{res}")
    return {"answer": " ".join(p for p in parts if p)}


def _match_sched(D, q: str) -> list[dict]:
    """Feed games a query names: a bowl name ('Rose Bowl', 'Sun'), 'army navy', or a team."""
    import cfbd
    s = re.sub(r"\b(the|game|bowl game)\b", " ", (q or "").lower()).strip()
    s = re.sub(r"\s+", " ", s)
    games = [g for g in _sched_games(D) if g.get("season_type") == 3 or _is_an(g["away"]["name"], g["home"]["name"])]
    if re.search(r"\barmy\b.*\bnavy\b|\bnavy\b.*\barmy\b", s):
        return [g for g in games if _is_an(g["away"]["name"], g["home"]["name"])]
    hit = [g for g in games if s and s in (g.get("note") or "").lower()]
    if not hit:
        words = [w for w in re.findall(r"[a-z0-9']+", s) if w not in ("bowl", "cfp", "college", "football", "playoff")]
        hit = [g for g in games if words and all(re.search(rf"\b{re.escape(w)}\b", (g.get("note") or "").lower())
                                                 for w in words)]
    if not hit:
        k = cfbd.norm(q)
        hit = [g for g in games if k and k in (cfbd.norm(g["away"]["name"]), cfbd.norm(g["home"]["name"]))]
    return hit


def get_postseason(D, game: str = "none") -> dict:
    import data_feed
    import data_lane
    seeds = _seeds(D)
    post = _post(D)
    on_board = {str(g["id"]): g for g in post}
    who = f" ({_names(r['team'] for r in seeds)})" if seeds else ""
    rule = (f"League postseason: the 4 playoff seeds{who} pick every College Football Playoff game against the league "
            "line, scores reset, 1 point per cover; each pick locks and shows at that game's own kickoff. Army-Navy is "
            "a tiebreaker pick. Other bowls aren't pool games; they only come in as the last playoff tiebreaker.")
    if not _blank(game):
        hit = _match_sched(D, game)
        if not hit:
            hit_b = [g for g in post if str(game).lower() in (g["away"] + " " + g["home"]).lower()]
            if hit_b:
                return {"answer": " || ".join(_board_line(D, g) for g in hit_b[:3]) + " || " + rule}
            return {"error": f"no bowl or CFP game matches {game!r}; give a bowl name like 'Rose Bowl' or a team, "
                             "or 'none' for the whole postseason"}
        lines = []
        for f in hit[:3]:
            b = on_board.get(str(f.get("id")))
            if b:
                lines.append(_board_line(D, b) + f" ({_where(f).strip() or 'site TBD'})")
                continue
            cfp = "College Football Playoff" in (f.get("note") or "")
            s = data_lane.game_text(f, _label(f), with_line=False).rstrip(".")
            mk = _mkt(f)
            s += (f"; {mk}" if mk else "") + ". "
            s += ("A CFP game: the league picks it once the commissioner puts it on the board (not there yet)."
                  if cfp else "Not a league pool game (only the CFP games are; other bowls only matter as the last "
                              "playoff tiebreaker).")
            lines.append(s)
        return {"answer": " || ".join(lines) + " || " + rule}
    board = [_board_line(D, g) for g in post]
    sched = _sched_games(D)
    up = [g for g in sched if g.get("season_type") == 3 and not g.get("final")]
    cfp_up = [g for g in up if "College Football Playoff" in (g.get("note") or "")]
    if board:
        head = "On the league board: " + " || ".join(board[:8])
    else:
        nxt = (f" The CFP starts {data_feed.kickoff_text(cfp_up[0]).split(',')[0]}." if cfp_up else "")
        head = ("Nothing is on the league board yet: the commissioner adds the CFP games (and Army-Navy as a tiebreaker "
                f"pick).{nxt}")
    bowls = [g for g in up if "College Football Playoff" not in (g.get("note") or "")]
    tbd = sum(1 for g in bowls if data_feed.is_tbd(g))

    def one(g):
        if data_feed.is_tbd(g):
            return f"{_label(g)} {data_feed.kickoff_text(g).split(',')[0]} (teams TBD)"
        mk = _mkt(g).replace("market line ", "")
        return f"{_label(g)}: {g['away']['name']} vs {g['home']['name']}, {data_feed.kickoff_text(g)}" + (
            f", {mk.split(',')[0]}" if mk else "")
    nb = (f" Bowl schedule: {len(bowls)} non-CFP bowl{'s' if len(bowls) != 1 else ''} left, next up: "
          + "; ".join(one(g) for g in bowls[:4]) + (f" ({tbd} still without teams)" if tbd else "") + ".") if bowls else ""
    return {"answer": f"{head} || {rule}{nb}"}


def _cfp_games(D) -> list[dict]:
    return [g for g in _sched_games(D) if "College Football Playoff" in (g.get("note") or "")]


def _span(gs: list[dict]) -> str:
    import data_feed
    if not gs:
        return "TBD"
    a, b = data_feed.kickoff_text(gs[0]).split(",")[0], data_feed.kickoff_text(gs[-1]).split(",")[0]
    return a if a == b else f"{a} to {b}"


def _bowl_of(g: dict) -> str:
    m = re.search(r" at the (.+?)(?: Presented by .*)?$", g.get("note") or "")
    if not m:
        return ""
    b = re.sub(r"^(Goodyear|Chick-fil-A|Capital One|Allstate|Vrbo|Playstation|PlayStation|Ford) ", "", m.group(1))
    return re.sub(r" Classic$", "", b)


def get_cfp_bracket(D, team: str = "none") -> dict:
    import data_feed
    games = _cfp_games(D)
    if not games:
        return {"error": "no CFP games in the ESPN schedule cache right now; try team_info with topic cfp_now"}
    try:
        import cfp_rules
        rules = cfp_rules.load()
    except Exception:  # noqa: BLE001
        rules = {}
    fr = [g for g in games if "First Round" in g["note"]]
    qf = [g for g in games if "Quarterfinal" in g["note"]]
    sf = [g for g in games if "Semifinal" in g["note"]]
    nc = [g for g in games if "National Championship" in g["note"]]
    ts = _sched(D).get("fetched_ts")
    stale = " (ESPN schedule may be out of date)" if ts and time.time() - float(ts) > data_feed.STALE_S else ""
    bowls = lambda gs: ", ".join(b for b in (_bowl_of(g) for g in gs) if b)  # noqa: E731
    fmt = (f"Format: 12 teams, seeds 1-4 get byes; first round ({_span(fr)}) is 5 vs 12, 6 vs 11, 7 vs 10, 8 vs 9 at "
           f"the higher seed's campus; quarterfinals ({_span(qf)}: {bowls(qf)}) put 1 vs the 8/9 winner, 2 vs 7/10, "
           f"3 vs 6/11, 4 vs 5/12; semifinals {_span(sf)} ({bowls(sf)}); title game {_span(nc)}"
           f"{(' in ' + (nc[0].get('city') or '')) if nc and nc[0].get('city') else ''}.")
    announced = any(not data_feed.is_tbd(g) for g in fr)
    if not announced:
        sel = str(rules.get("selection_day") or "")
        today = _now(D).date().isoformat()
        when = ("today (Selection Day)" if sel == today else f"on Selection Day, {sel}" if sel > today else
                "on Selection Day (it should be out; ESPN's schedule hasn't posted the teams yet)")
        ans = f"The CFP field isn't announced yet: the committee names the 12 teams and their seeds {when}. {fmt}"
        if not _blank(team):
            ans = f"No seeds yet, so {team} isn't placed in the bracket until the field is announced. " + ans
        return {"answer": ans + stale}
    seed: dict[str, int] = {}
    for g in games:
        for s in ("away", "home"):
            nm, rk = g[s]["name"], g[s].get("rank")
            if nm != "TBD" and isinstance(rk, int) and 1 <= rk <= 12:
                seed.setdefault(nm, rk)
    by = {v: k for k, v in seed.items()}
    sn = lambda n: f"No. {n} seed {by[n]}" if n in by else f"the No. {n} seed (not posted yet)"  # noqa: E731

    def res(g):
        a, h = g["away"], g["home"]
        if g.get("final") and a.get("score") is not None:
            w, l_ = (a, h) if (a.get("winner") or a["score"] > h["score"]) else (h, a)
            return f"{w['name']} won {int(w['score'])}-{int(l_['score'])}"
        if g.get("state") == "in":
            return f"{a['name']} {int(a['score'] or 0)}, {h['name']} {int(h['score'] or 0)} ({g.get('detail') or 'live'})"
        return data_feed.kickoff_text(g)

    lines = []
    byes = [by[n] for n in (rules.get("byes") or [1, 2, 3, 4]) if n in by]
    if byes:
        lines.append("Byes: " + ", ".join(f"No. {seed[t]} seed {t}" for t in byes))
    for g in fr:
        a, h = g["away"]["name"], g["home"]["name"]
        lines.append(f"First round: {sn(seed.get(a, 0)) if a in seed else a} at {sn(seed.get(h, 0)) if h in seed else h}"
                     f", {res(g)}{_where(g)}")
    for top, x, y in rules.get("quarterfinals") or []:
        if top not in by:
            continue
        g = next((q for q in qf if by[top] in (q["away"]["name"], q["home"]["name"])), None)
        opp = None
        if g:
            other = g["away"] if g["home"]["name"] == by[top] else g["home"]
            opp = other["name"] if other["name"] != "TBD" else None
        vs = sn(seed[opp]) if opp in seed else f"the winner of {sn(x)} / {sn(y)}"
        lines.append(f"Quarterfinal{' (' + _bowl_of(g) + ')' if g and _bowl_of(g) else ''}: {sn(top)} vs {vs}"
                     + (f", {res(g)}" if g else ""))
    for g in sf + nc:
        a, h = g["away"]["name"], g["home"]["name"]
        who = (f"{sn(seed[a]) if a in seed else a} vs {sn(seed[h]) if h in seed else h}" if not data_feed.is_tbd(g)
               else "teams TBD")
        lines.append(f"{'Semifinal' if g in sf else 'Title game'}{' (' + _bowl_of(g) + ')' if _bowl_of(g) else ''}: "
                     f"{who}, {res(g)}")
    lg = {str(g["id"]): g for g in _po_rows(D)}
    pool = sum(1 for g in games if str(g.get("id")) in lg)
    tail = (f" League: {pool} of these CFP games {'is' if pool == 1 else 'are'} on the league board so far (the 4 "
            "league seeds pick every CFP game)."
            if pool else " League: none of the CFP games are on the league board yet (the commissioner adds them).")
    ans = "CFP bracket (seeds from ESPN): " + " || ".join(lines) + "." + tail
    if not _blank(team):
        import cfbd
        k = cfbd.norm(team)
        t = next((x for x in seed if cfbd.norm(x) == k), None) or next((x for x in seed if k and k in cfbd.norm(x)), None)
        if not t:
            ans = f"{team} isn't in the 12-team CFP field. " + ans
        else:
            n = seed[t]
            g = next((x for x in fr if t in (x["away"]["name"], x["home"]["name"])), None)
            if n in (rules.get("byes") or [1, 2, 3, 4]):
                q = next((x for x in rules.get("quarterfinals") or [] if x[0] == n), None)
                qg = next((x for x in qf if t in (x["away"]["name"], x["home"]["name"])), None)
                role = (f"{t} is the No. {n} seed with a first-round bye; its quarterfinal"
                        f"{' is the ' + _bowl_of(qg) if qg and _bowl_of(qg) else ''}"
                        + (f", {data_feed.kickoff_text(qg)}" if qg else "")
                        + (f", against the winner of {sn(q[1])} / {sn(q[2])}" if q else "") + ".")
            elif g:
                o = g["home"]["name"] if g["away"]["name"] == t else g["away"]["name"]
                role = (f"{t} is the No. {n} seed: first round {'at home ' if g['home']['name'] == t else 'at '}"
                        f"{'vs ' if g['home']['name'] == t else ''}{sn(seed[o]) if o in seed else o}, {res(g)}"
                        f"{_where(g)}.")
            else:
                role = f"{t} is the No. {n} seed."
            ans = role + " " + ans
    return {"answer": ans + stale}


# ---------------------------------------------------------------- Picky's Losers Casino (2026-12-10)
# Picky Bucks: play money for everyone in the league. ctx["casino"] is the books (casino.fetch, loaded
# by chat.league_ctx for a casino ask). casino_balances is data in code; casino_lore is FACTS + TONE for the model to
# say in its own words (no template answer).
CASINO_VIEWS = ["balance", "leaderboard", "shortest_stacks", "broke", "tables", "who_can_play", "link"]


def casino_balances(D, member: str = "none", view: str = "balance") -> dict:
    c = _ctx(D)
    if not c.get("casino"):
        return {"error": "the casino books aren't loaded for this question; restate it with 'Picky Bucks' in it"}
    if view not in CASINO_VIEWS:
        return {"error": f"unknown view {view!r}; valid: {', '.join(CASINO_VIEWS)}"}
    m = None
    if not _blank(member):
        m = _member(D, member)
        if not m:
            return _bad_member(D, member)
    if view == "shortest_stacks":
        return {"answer": casino.answer(c, "poorest", view="leaderboard")}
    return {"answer": casino.answer(c, "", view=view, member=m)}


def casino_lore(D, question: str = "") -> dict:
    c = _ctx(D)
    orig = D.get("q") or ""
    if not casino.cheat_ask(orig) and casino.cheat_verb(orig) and casino.cheat_ask(question):
        # the cheat easter egg's model fallback: the member said 'cheat' with no casino word, the model picked the
        # casino and restated it as a casino cheat ask. The grant is still keyed on the member's own words.
        c = {**c, "casino_cheat_force": True}
        return {"facts": casino.lore_facts(c, orig), "link": casino.URL}
    if casino.cheat_ask(orig):
        return {"facts": casino.lore_facts(c, orig), "link": casino.URL}
    # never let the model's restatement alone trigger the egg ('how do I cheat on my picks' restated as a casino ask)
    return {"facts": casino.lore_facts({**c, "casino_cheat_off": True}, question), "link": casino.URL}


def search_facts(D, query: str) -> dict:
    import fact_bm25
    corpus = D.get("_corpus")
    if corpus is None:
        corpus = [ln.strip() for ln in ((D.get("facts") or "") + "\n" + (D.get("rules") or "")).splitlines()
                  if len(ln.strip()) > 20]
        D["_corpus"] = corpus
    if not corpus or not (query or "").strip():
        return {"error": "nothing to search; give a few keywords like 'Pit chips' or 'Army Navy'"}
    sc = fact_bm25.scores(corpus, query) or [0.0] * len(corpus)
    top = [i for i in sorted(range(len(corpus)), key=lambda i: -sc[i])[:8] if sc[i] > 0]
    if not top:
        return {"error": f"no facts match {query!r}; try other keywords"}
    return {"answer": "Matching facts: " + " | ".join(corpus[i][:400] for i in top)}


# ---------------------------------------------------------------- Picky's Bowl Mania (2026-12-12)
# The opt-in bowl pick'em (bowlmania.html). ctx["bowlmania"] is bowlmania_board() as the service role (chat.league_ctx
# loads it for a Bowl Mania ask): only picks on games that have kicked off are in it, so nothing secret can leak.
def bowl_mania(D, view: str = "standings", member: str = "none") -> dict:
    c = _ctx(D)
    if not c.get("bowlmania"):
        return {"error": "the Bowl Mania board isn't loaded for this question; restate it with 'Bowl Mania' in it"}
    if view not in bowlmania.VIEWS:
        return {"error": f"unknown view {view!r}; valid: {', '.join(bowlmania.VIEWS)}"}
    m = None
    if not _blank(member):
        m = _member(D, member) or str(member)
    if view == "member" and not m:
        view = "standings"
    return {"facts": bowlmania.facts(c, view, m), "link": bowlmania.URL}


# ---------------------------------------------------------------- schemas (canonical order, every field required)
ORDER = ["get_standings", "get_member", "get_week_games", "get_tiebreakers", "get_playoff_race", "playoff_scenarios",
         "get_payouts", "get_army_navy", "get_postseason", "get_cfp_bracket",
         "check_cover", "league_info", "team_info", "casino_balances", "casino_lore", "bowl_mania", "search_facts"]

IMPL = {"get_standings": get_standings, "get_member": get_member, "get_week_games": get_week_games,
        "get_tiebreakers": get_tiebreakers, "get_playoff_race": get_playoff_race,
        "playoff_scenarios": playoff_scenarios, "get_payouts": get_payouts, "get_army_navy": get_army_navy,
        "get_postseason": get_postseason, "get_cfp_bracket": get_cfp_bracket, "check_cover": check_cover,
        "league_info": league_info, "team_info": team_info, "casino_balances": casino_balances,
        "casino_lore": casino_lore, "bowl_mania": bowl_mania, "search_facts": search_facts}


def _s(desc, enum=None):
    d = {"type": "string", "description": desc}
    if enum:
        d["enum"] = enum
    return d


def schemas(D) -> dict[str, dict]:
    """name -> OpenAI/Ollama function schema. Member enums come from the standings (stable all season)."""
    ms = sorted(members(D)) + ["none"]
    mem = lambda req: _s("league member name" + ("" if req else ", or 'none' for everyone"), ms if not req else ms[:-1])  # noqa: E731
    wk = {"type": "integer", "description": "week number like 13; 0 = this week"}
    P = {
        "get_standings": ("Season standings: everyone's rank, record, points and points back; or one member's place.",
                          {"member": mem(False)}),
        "get_member": ("ONE member's rank and record plus their picks and results for a week (this week = revealed "
                       "picks only), and their tiebreaker record. For everyone at once use get_week_games.",
                       {"member": mem(True), "week": wk}),
        "get_week_games": ("A week's pool games: league line, kickoff, live/final score, who covered or is covering "
                           "right now, who picked each side, and EVERY member's record that week (who went 4-0).",
                           {"week": wk}),
        "get_tiebreakers": ("Tiebreaker picks (conference title games, called 'slots' in a record/odds ask): how many "
                            "are still open, lock times, results graded vs the line, each member's 'N for M' record, "
                            "and the tiebreaker order.", {"member": mem(False)}),
        "get_playoff_race": ("League playoff race (top 4): clinched / alive / eliminated, and for a member their max "
                             "points and exactly what they need.", {"member": mem(False)}),
        "playoff_scenarios": ("Play out the undecided games: final top 6 and the 4 playoff teams for every outcome, or "
                              "only the outcome you assume.",
                              {"pool_covers": _s("assumed pool covers like 'Indiana covers' or 'none' for every outcome"),
                               "tiebreaker_winners": _s("assumed tiebreaker covers like 'UTSA' or 'none'")}),
        "get_payouts": ("The money: payout per place (1st/2nd/3rd) and the league playoff standings (the 4 seeds "
                        "pick every CFP game, scores reset), exact places with ties broken by the playoff tiebreakers, "
                        "and for a member their best/worst finish and what they need to win it.",
                        {"member": mem(False)}),
        "get_army_navy": ("Army vs Navy: kickoff, site, league and market line, who in the league took each side "
                          "(only after kickoff), the result, and what it means for the league (a tiebreaker pick, "
                          "never points); for a member, whether it matters for them.", {"member": mem(False)}),
        "get_postseason": ("Bowl season and the league's postseason board: which games the league picks (the CFP "
                           "games; Army-Navy as a tiebreaker), league lines, kickoffs, results, who picked what (only "
                           "after kickoff), and any bowl's date, site, teams and line.",
                           {"game": _s("a bowl name like 'Rose Bowl' or a team, or 'none' for the whole postseason")}),
        "get_cfp_bracket": ("The College Football Playoff bracket: the 12 seeds, byes, first-round matchups, "
                            "quarterfinal bowls, sites and dates, results; says so if the field isn't announced yet. "
                            "For one team: its seed, opponent and path.",
                            {"team": _s("a team name, or 'none' for the whole bracket")}),
        "check_cover": ("ATS math with league rules for one game: who covers at the real live/final score or at a "
                        "hypothetical score or line, by how much, push or not; plus closest-to-the-total-without-"
                        "going-over side bets.",
                        {"game": _s("a team in the game, e.g. 'Indiana'"),
                         "away_score": _s("hypothetical away score, or 'none' for the real score"),
                         "home_score": _s("hypothetical home score, or 'none' for the real score"),
                         "home_line": _s("hypothetical home line like -14, or 'none' for the league line"),
                         "total_guesses": _s("side-bet guesses on the total like 'Kevin 55, Clam 50', or 'none'")}),
        "league_info": ("League facts written in code: rules, payouts/buy-in, pick lock time, weeks left, the site "
                        "casino (Pit, chips, blackjack, slot machine), jackpot, Picky's own record/picks, recaps, "
                        "tiebreak rules, strategy, this week's slate.",
                        {"topic": _s("which league fact", list(LEAGUE_TOPICS)),
                         "question": _s("the member's question restated plainly with names")}),
        "team_info": ("College football facts about a team or game: schedule, QB status, injuries, season record and "
                      "stats, ATS record, head-to-head, stat leaders, CFP rankings/bracket, line moves, market lines, "
                      "value, spread explained, conference races.",
                      {"topic": _s("which team fact", list(TEAM_TOPICS)), "team": _s("team name, or 'none'"),
                       "question": _s("the member's question restated plainly")}),
        "casino_balances": ("Picky's Losers Casino (Picky Bucks, play money for everyone in the league): "
                            "a member's balance (member 'none' = the person asking), the richest, the shortest "
                            "stacks, who went broke and how many times each typed the Chuck P phrase for a refill, "
                            "money riding on the tables now, who can get in, the casino link.",
                            {"member": mem(False), "view": _s("what to look up", CASINO_VIEWS)}),
        "casino_lore": ("Picky's Losers Casino facts and tone for questions like what the casino is, what a Picky Buck "
                        "is worth, how to get more, why someone can't get in, which games, or how to cheat at the "
                        "casino: answer in your own words from these facts.", {"question": _s("the member's question restated plainly")}),
        "bowl_mania": ("Picky's Bowl Mania, the separate opt-in bowl pick'em ($30 to Clam, winner take all, "
                       "picks AGAINST THE SPREAD on every non-CFP bowl, each line locking at noon CT the day before "
                       "its game): who's in, standings, a member's record and their picks on games that have kicked "
                       "off, latest results, what's next, every bowl's line (locked or not final yet), the rules and "
                       "tiebreaks, the link. Answer in your own words from the facts.",
                       {"view": _s("what to look up", bowlmania.VIEWS), "member": mem(False)}),
        "search_facts": ("Keyword search over Picky's fact pack (season results, league lore and history, The Pit, "
                         "head-to-head, rules). Use when no other tool fits.", {"query": _s("a few keywords")}),
    }
    out = {}
    for name in ORDER:
        desc, props = P[name]
        out[name] = {"type": "function", "function": {"name": name, "description": desc, "parameters": {
            "type": "object", "properties": props, "required": list(props), "additionalProperties": False}}}
    return out


def validate(name: str, args, sch: dict[str, dict]) -> tuple[dict | None, str | None]:
    """(clean args, None) or (None, error that says how to fix the call)."""
    if name not in sch:
        return None, f"unknown tool {name!r}; available: {', '.join(sch)}"
    if isinstance(args, str):
        try:
            args = json.loads(args or "{}")
        except json.JSONDecodeError:
            return None, "arguments were not valid JSON; send an object like {\"member\": \"none\"}"
    if not isinstance(args, dict):
        return None, "arguments must be a JSON object"
    p = sch[name]["function"]["parameters"]
    props = p["properties"]
    extra = [k for k in args if k not in props]
    if extra:
        return None, f"unknown argument(s) {extra} for {name}; allowed: {list(props)}"
    clean = {}
    for k, spec in props.items():
        v = args.get(k)
        if v is None:
            v = 0 if spec["type"] == "integer" else "none"  # small models drop 'none' fields: fill the sentinel
        if spec["type"] == "integer":
            try:
                v = int(v) if not _blank(v) else 0
            except (TypeError, ValueError):
                return None, f"{k} must be a whole number (0 = this week), got {v!r}"
        else:
            v = str(v)
            if spec.get("enum") and v not in spec["enum"]:
                low = {e.lower(): e for e in spec["enum"]}
                hit = low.get(v.lower()) or next((e for e in spec["enum"] if v.lower() and v.lower() in e.lower()), None)
                if not hit:
                    return None, f"{k}={v!r} is not valid for {name}; use one of: {', '.join(spec['enum'])}"
                v = hit
        clean[k] = v
    return clean, None


def run(D, name: str, args: dict) -> tuple[bool, str]:
    """(ok, result json text). args must already be validated."""
    try:
        res = IMPL[name](D, **args)
    except Exception as e:  # noqa: BLE001
        return False, json.dumps({"error": f"{type(e).__name__}: {str(e)[:200]}"})
    ok = not (isinstance(res, dict) and "error" in res)
    return ok, json.dumps({k: v for k, v in res.items() if v not in (None, "", [], {})}, ensure_ascii=False)
