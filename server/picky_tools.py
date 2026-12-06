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

import close_cover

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


def _final(g) -> bool:
    """Graded: status final or a winner set (the row's winner is the ATS cover side that feeds standings/records)."""
    return (g.get("status") or "").lower() == "final" or bool(g.get("winner"))


def _game_pts(D, g) -> tuple[int | None, int | None, str | None]:
    """(away, home, detail) from the game row's own live overlay, the title feed, or (final rows only) the graded
    all_games row in season_games. ctx rows carry no score and the feed only has Saturday's games (12-06)."""
    a, h = g.get("away_pts", g.get("away_score")), g.get("home_pts", g.get("home_score"))
    if a is not None and h is not None:
        return int(float(a)), int(float(h)), g.get("detail")
    lv = _live(D, g["id"])
    if (lv["away_pts"] is None or lv["home_pts"] is None) and _final(g):
        s = next((x for x in D.get("season_games") or [] if str(x.get("GameId")) == str(g["id"])), None)
        if s and s.get("AwayPts") is not None and s.get("HomePts") is not None:
            return int(float(s["AwayPts"])), int(float(s["HomePts"])), "final"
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
    if (g.get("status") or "").lower() not in ("", "scheduled", "pre"):
        return True
    try:
        return dt.datetime.fromisoformat(str(g.get("start")).replace("Z", "")) <= _now(D)
    except ValueError:
        return False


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
            fin = _final(g)
            picks = {t: p["pick"] + (" (slots)" if p.get("by_slots") else "") for t, ps in rp.items()
                     for p in ps if p["game_id"] == g["id"]}
            row = {"game": f"{g['away']} at {g['home']}", "league_line": _line_txt(g["home"], g["away"], g["line"]),
                   "kickoff": _clock(g.get("start")), "status": "final" if fin else g.get("status"),
                   "score": (f"{g['away']} {ap}, {g['home']} {hp} ({det or g.get('status')}; "
                             f"{_score_pair(g['away'], g['home'], ap, hp, fin)})"
                             if ap is not None and hp is not None else None),
                   "picks": picks if picks else "hidden until kickoff" if not _kicked(D, g) else {}}
            if fin and g.get("winner"):
                row["covered"] = g["winner"]
            elif ap is not None and hp is not None and g.get("line") is not None:
                cv = _cover(g["line"], ap, hp, g["away"], g["home"])
                if fin:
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
        elif r.get("status") == "final":
            bit += ": final (score not in my data)" + (f", {r['covered']} covered" if r.get("covered") else "")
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
                          "week. Ties for the last playoff spot go: " + TB_ORDER}
    picks = _tb_picks(D)
    games, open_n = [], 0
    for g in tg:
        k = _kicked(D, g)
        open_n += 0 if k else 1
        ap, hp, det = _game_pts(D, g)
        conf = (_live(D, g["id"])["note"] or "").replace(" Championship", "")
        s = f"{g['away']} at {g['home']}{' (' + conf + ')' if conf else ''}, line {_line_txt(g['home'], g['away'], g.get('line'))}"
        if g.get("winner"):
            s += ((f": final {g['away']} {ap}, {g['home']} {hp} ({_score_pair(g['away'], g['home'], ap, hp, True)})"
                   if ap is not None and hp is not None else ": final (score not in my data)")
                  + f"; correct pick (covered): {g['winner']}")
        elif ap is not None and hp is not None:
            s += (f": {g['away']} {ap}, {g['home']} {hp} ({det or 'in progress'}; "
                  f"{_score_pair(g['away'], g['home'], ap, hp, False)})")
        else:
            s += f": locks at kickoff {_clock(g.get('start'))}"
        games.append(s)
    wins = {t: sum(1 for p in ps if _tb_games(D)[p["game_id"]].get("winner") == p["pick"]) for t, ps in picks.items()}
    graded = sum(1 for g in tg if g.get("winner"))
    ans = (f"{open_n} tiebreaker slot{'s' if open_n != 1 else ''} still open of {len(tg)} "
           f"({len(tg) - open_n} locked at their kickoffs); {graded} of {len(tg)} graded. Tiebreaker picks are graded "
           "against the league line like a pool pick (the side that COVERS is right even if it lost), never count as "
           "points, and only break a tie for the last playoff spot.")
    if wins:
        ans += " Conference title tiebreakers right so far: " + ", ".join(
            f"{t} {n} for {sum(1 for p in picks[t] if _tb_games(D)[p['game_id']].get('winner'))}"
            for t, n in sorted(wins.items(), key=lambda x: (-x[1], x[0]))) + "."
    out = {"answer": ans, "games": games, "tiebreaker_order": TB_ORDER}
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
                      "week": c.get("current_week"), "status": "final" if _final(g) else g.get("status"),
                      "away_pts": ap, "home_pts": hp, "tiebreaker": bool(g.get("tiebreaker")), "winner": g.get("winner")})
    for g in reversed(D.get("season_games") or []):
        cands.append({"away": g["Away"], "home": g["Home"], "line": g["line"], "id": g["GameId"], "week": g["week"],
                      "status": "final", "away_pts": g["AwayPts"], "home_pts": g["HomePts"],
                      "tiebreaker": bool(g.get("tiebreaker")), "winner": g.get("winner")})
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
    if (a is None or h is None) and g["status"] == "final":
        return {"answer": f"{g['away']} at {g['home']}, line {line_txt}: final, score not in my data"
                          + (f"; {g['winner']} covered." if g.get("winner") else ".") + tb}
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


# ---------------------------------------------------------------- schemas (canonical order, every field required)
ORDER = ["get_standings", "get_member", "get_week_games", "get_tiebreakers", "get_playoff_race", "playoff_scenarios",
         "check_cover", "league_info", "team_info", "search_facts"]

IMPL = {"get_standings": get_standings, "get_member": get_member, "get_week_games": get_week_games,
        "get_tiebreakers": get_tiebreakers, "get_playoff_race": get_playoff_race,
        "playoff_scenarios": playoff_scenarios, "check_cover": check_cover, "league_info": league_info,
        "team_info": team_info, "search_facts": search_facts}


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
