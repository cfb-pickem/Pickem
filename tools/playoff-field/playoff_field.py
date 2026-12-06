"""Who made the league playoffs: one text from Picky right after the last pool game of the regular season goes final.
Plain code, no LLM (Charlie 2026-12-05: "after the night game he should immediately text who's in the playoffs and if
there is tiebreakers and who wins the tiebreakers and if they are tied still then say the two guys that will have to
pick army navy").

  playoff_field.py show                 live state: the message it would post now (or why not yet)
  playoff_field.py run [--dry-run]      the LaunchAgent (com.pickem.playoff-field, every minute): once every pool game
                                        is final, Picky posts the text to the league group and a copy to Charlie's DM.
                                        Once (state file), then the LaunchAgent unloads itself.

Rules (league_rules.md TIEBREAKERS; the site's playoff_compute, migration 20261205030000): top 4 in season points.
A tie across the cut goes, in order, to conference championship tiebreaker picks (count of correct ATS picks on the
flagged tiebreaker games through the last pool week, Army-Navy and the Celebration Bowl excluded), then Army v Navy,
then chips, then the Celebration Bowl, then win % over the last 8. Army-Navy (week 15, Dec 12) can't be played when
the last pool game ends, so anyone still tied after the conference tiebreakers has to pick Army-Navy; if that doesn't
split them, chips do. A tiebreaker game not final yet only matters if the tied teams picked it differently; this plays
out every way those games can go and waits only if the answer depends on them.

Data (read-only): playoff_lines.pull() for finals (ESPN, faster than the DB grading) and season points, the
site's playoff_compute RPC for the DB-graded numbers (cross-checked against pull), the picks on tiebreaker games
(only games that have kicked off are read; tiebreaker picks reveal at their own kickoff).

Private state (never in this public repo): /Users/Agent/cfb-pickem-private/playoff_field/
"""

from __future__ import annotations

import datetime as dt
import itertools
import json
import os
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
LINES = HERE.parent / "playoff-lines"
SERVER = HERE.parent.parent / "server"
sys.path.insert(0, str(LINES))
sys.path.insert(1, str(SERVER))

import playoff_lines as pl  # noqa: E402  (DB, pull, espn_game, nick, charlie_dm_chat)
import playoff_race  # noqa: E402  (same, last_pool_week, CT)

CT = playoff_race.CT
PRIVATE = Path(os.environ.get("PICKY_PRIVATE_DIR", "/Users/Agent/cfb-pickem-private"))
DIR = PRIVATE / "playoff_field"
LABEL = "com.pickem.playoff-field"
SPOTS = 4
ARMY_NAVY_DATE = "Dec 12"  # 2026 Army-Navy, week 15 (league_rules.md)


# -----------------------------------------------------------------------------
# pure rules
# -----------------------------------------------------------------------------


def resolve(points: dict[str, int], conf: dict[str, int], spots: int = SPOTS) -> dict:
    """The playoff field from final points and conference-tiebreaker wins. Returns
    {in: sure qualifiers, level: everyone tied at the cut (when the tie crosses it), slots: spots the level shares,
     army_navy: still tied after the conference tiebreakers (have to pick Army-Navy), an_slots: spots they share,
     out_by_conf: level teams the conference tiebreakers knocked out}."""
    order = sorted(points, key=lambda t: -points[t])
    cut = points[order[spots - 1]]
    above = sorted((t for t in points if points[t] > cut), key=lambda t: (-points[t], t))
    level = sorted(t for t in points if points[t] == cut)
    slots = spots - len(above)
    res = {"cut": cut, "in": list(above), "level": [], "slots": 0, "army_navy": [], "an_slots": 0, "out_by_conf": []}
    if len(level) <= slots:
        res["in"] += level
        return res
    res.update(level=level, slots=slots)
    left = slots
    for c in sorted({conf[t] for t in level}, reverse=True):
        grp = sorted(t for t in level if conf[t] == c)
        if left == 0:
            res["out_by_conf"] += grp
        elif len(grp) <= left:
            res["in"] += grp
            left -= len(grp)
        else:
            res["army_navy"], res["an_slots"] = grp, left
            left = 0
    return res


def decide(points: dict[str, int], conf: dict[str, int], pending: list[dict], spots: int = SPOTS) -> dict:
    """resolve() with tiebreaker games still undecided: every way they can go (a team scores one when its pick
    covers; no pick never scores). Same answer every way = settled now (counts shown only if nothing's pending
    for the tied teams); otherwise {"wait": [games]}."""
    base = resolve(points, conf, spots) | {"counts_final": not pending}
    if not base["level"]:
        return base | {"pending_for_tie": []}
    unseen = [g["game"] for g in pending if g["picks"] is None]  # not kicked off: picks hidden, could differ
    if unseen:
        return base | {"wait": unseen, "pending_for_tie": unseen}
    live = [g for g in pending if len({g["picks"].get(t) for t in base["level"]}) > 1]
    if not live:
        return base | {"pending_for_tie": []}
    branches = []
    for sides in itertools.product(("home", "away"), repeat=len(live)):
        c = dict(conf)  # (games every tied team picked the same way move them together: left out)
        for g, s in zip(live, sides):
            for t, p in g["picks"].items():
                if p == s and t in c:
                    c[t] += 1
        branches.append(resolve(points, c, spots))
    who = {repr((sorted(b["in"]), b["army_navy"], b["an_slots"], b["out_by_conf"])) for b in branches}
    games = [g["game"] for g in live]
    if len(who) > 1:
        return base | {"wait": games, "pending_for_tie": games}
    return branches[0] | {"pending_for_tie": games, "counts_final": False}  # same whatever they do


def _names(ts: list[str]) -> str:
    ts = [pl.nick(t) for t in ts]
    return ts[0] if len(ts) == 1 else ", ".join(ts[:-1]) + " and " + ts[-1]


def _spots(n: int) -> str:
    return "the last spot" if n == 1 else f"the last {n} spots"


def message(r: dict, conf: dict[str, int], points: dict[str, int]) -> str:
    """The group text, from decide()'s result only."""
    head = "That's the regular season."
    if not r["level"]:
        return f"{head} Your playoff field: {_names(r['in'])}. No tiebreakers needed."
    lvl, show = r["level"], r["counts_final"]  # counts only once every conference tiebreaker game is final
    counts = ", ".join(f"{pl.nick(t)} {conf[t]}" for t in sorted(lvl, key=lambda t: (-conf[t], t)))
    tie = f"{_names(lvl)} tied at {r['cut']} for {_spots(r['slots'])}"
    won = [t for t in r["in"] if t in lvl]
    if not r["army_navy"]:
        return (f"{head} Your playoff field: {_names(r['in'])}. {tie}, and the conference title tiebreaker picks "
                f"settled it" + (f" ({counts})" if show else "") + f": {_names(won)} {'is' if len(won) == 1 else 'are'}"
                f" in.")
    an = r["army_navy"]
    sure = [t for t in r["in"]]
    s = f"{head} {_names(sure)} {'is' if len(sure) == 1 else 'are'} in. {tie}."
    if won or r["out_by_conf"]:
        s += (" Conference title tiebreakers" + (f" ({counts})" if show else "")
              + (f" put {_names(won)} in" if won else "") + (" and" if won and r["out_by_conf"] else "")
              + (f" knocked out {_names(r['out_by_conf'])}" if r["out_by_conf"] else "") + ".")
        s += f" {_names(an)} are still tied, so they have to pick Army-Navy ({ARMY_NAVY_DATE}) for {_spots(r['an_slots'])}."
    else:
        s += (" They split the conference title tiebreakers" + (f" ({conf[an[0]]} each)" if show else "")
              + f", so {_names(an)} have to pick Army-Navy ({ARMY_NAVY_DATE}) to settle it.")
    return s + " If Army-Navy doesn't separate them, chips decide."


def check_message(text: str, r: dict, points: dict[str, int]) -> None:
    """Every name in the text comes from the result; no em/en dashes."""
    assert "—" not in text and "–" not in text, "dash"
    named = {t for t in points if pl.nick(t) in text}
    allowed = set(r["in"]) | set(r["level"]) | set(r["army_navy"])
    assert named <= allowed, ("unexpected names", named - allowed)
    assert set(r["in"]) <= named and set(r["army_navy"]) <= named, ("missing names", r)
    assert len(r["in"]) + r["an_slots"] == SPOTS, ("spots", r)
    if not r["army_navy"]:
        assert len(r["in"]) == SPOTS


# -----------------------------------------------------------------------------
# live data
# -----------------------------------------------------------------------------


def _cover(home_pts: int, away_pts: int, line: float) -> str:
    m = home_pts + line - away_pts
    assert m != 0, "push"  # every line is a half point
    return "home" if m > 0 else "away"


def _side(pick, g) -> str | None:
    if playoff_race.same(pick, g["Home"]):
        return "home"
    if playoff_race.same(pick, g["Away"]):
        return "away"
    return None


def gather(db, now: dt.datetime, espn=pl.espn_game) -> dict:
    """Live facts. {"ready": False, why} until every pool game of the last pool week is final."""
    d = pl.pull(db, now, espn=espn)  # raises pl.NotRevealed before the week's first kickoff
    if not all(g["final"] for g in d["games"]):
        n = sum(g["final"] for g in d["games"])
        return {"ready": False, "why": f"{n}/{len(d['games'])} pool games final", "d": d}
    season, week = d["season"], d["week"]
    r = db.c.post(f"{pl.SUPABASE}/rpc/playoff_compute", headers=db.h, json={"p_season": season})
    r.raise_for_status()
    std = {s["team_name"]: s for s in r.json()["standings"]}

    # points: DB-graded (RPC) + pool games final on ESPN but not graded yet == pull()'s own count
    points = {t: int(s["points"]) for t, s in std.items()}
    for g in d["games"]:
        if not g["db_winner"]:
            for t, s in g["picks"].items():
                if s == "any" or s == g["covered"]:
                    points[t] = points.get(t, 0) + 1
    bad = {t: (points.get(t), p) for t, p in d["points"].items() if points.get(t) != p}
    assert not bad, ("season points: RPC + ESPN finals vs pull()", bad)

    # conference tiebreaker games: flagged, through the last pool week, not Army-Navy / Celebration Bowl
    tgs = db.get_all('all_games?select=GameId,week,winner,Home,Away,line,"Start (CT)",HomePts,AwayPts'
                     f"&cfb_season=eq.{season}&tiebreaker=eq.true&order=GameId.asc")
    conf_games = [g for g in tgs if (g["week"] is None or g["week"] <= week)
                  and not ({g["Home"].lower(), g["Away"].lower()} <= {"army", "navy"})]
    tid = {t["team_id"]: t["team_name"] for t in db.get_all("teams?select=team_id,team_name&is_exhibition=is.false")}
    conf_db = {t: 0 for t in std}
    conf = {t: 0 for t in std}
    pending, notes = [], []
    for g in conf_games:
        kicked = pl._kick(g) <= now
        picks = {}
        if kicked:  # tiebreaker picks reveal at their own kickoff; never read one before
            for p in db.get_all(f"picks?select=team_id,pick&game_id=eq.{g['GameId']}&order=id.asc"):
                if tid.get(p["team_id"]) in std:
                    picks[tid[p["team_id"]]] = _side(p.get("pick"), g)
        if g.get("winner"):
            cv = "home" if playoff_race.same(g["winner"], g["Home"]) else "away"
            assert playoff_race.same(g["winner"], g["Home" if cv == "home" else "Away"]), ("winner", g)
            if g.get("HomePts") is not None and (g["HomePts"] or g["AwayPts"]):
                assert _cover(int(g["HomePts"]), int(g["AwayPts"]), float(g["line"])) == cv, ("DB grade vs score", g)
            for t, s in picks.items():
                if s == cv:
                    conf[t] += 1
                    conf_db[t] += 1
            continue
        e = espn(g["GameId"]) if kicked else None
        label = f"{g['Away']} at {g['Home']}"
        if e and e["done"]:
            assert playoff_race.same(e["home"][0], g["Home"]) and playoff_race.same(e["away"][0], g["Away"]), \
                ("ESPN home/away differs from the DB", g["GameId"], e)
            cv = _cover(e["home"][1], e["away"][1], float(g["line"]))
            notes.append(f"{label} final on ESPN, not graded yet: {g['Home' if cv == 'home' else 'Away']} covered")
            for t, s in picks.items():
                if s == cv:
                    conf[t] += 1
        else:
            pending.append({"game": label, "picks": picks if kicked else None})  # None: not kicked off, hidden
    bad = {t: (conf_db[t], int(s["conf"])) for t, s in std.items() if conf_db[t] != int(s["conf"])}
    assert not bad, ("conference tiebreaker wins: mine vs playoff_compute", bad)
    return {"ready": True, "season": season, "week": week, "points": points, "conf": conf, "pending": pending,
            "notes": notes, "chips": {t: s.get("chips") for t, s in std.items()},
            "last_kick": max(dt.datetime.fromisoformat(g["kick"]) for g in d["games"]).isoformat()}


# -----------------------------------------------------------------------------
# state + send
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


def alert_charlie(st: dict, key: str, text: str) -> None:
    if st.setdefault("alerts", {}).get(key):
        return
    import group_outbox as go
    go.post_dm(pl.CHARLIE_TEAM, pl.charlie_dm_chat().split(";")[-1], [text], key=f"playoff-field:{key}")
    st["alerts"][key] = dt.datetime.now(CT).isoformat()


def unload() -> None:
    subprocess.run(["launchctl", "bootout", f"gui/{os.getuid()}/{LABEL}"], capture_output=True)


def compose(f: dict) -> tuple[dict, str | None]:
    r = decide(f["points"], f["conf"], f["pending"])
    if r.get("wait"):
        return r, None
    text = message(r, f["conf"], f["points"])
    check_message(text, r, f["points"])
    return r, text


def run(dry: bool = False, now: dt.datetime | None = None, espn=pl.espn_game, db=None) -> int:
    now = now or dt.datetime.now(CT)
    db = db or pl.DB()
    try:
        f = gather(db, now, espn)
    except pl.NotRevealed as e:
        print("not yet:", e)
        return 0
    if not f["ready"]:
        last = max(dt.datetime.fromisoformat(g["kick"]) for g in f["d"]["games"])
        if now > last + dt.timedelta(hours=18):  # a postponed or never-final game must not keep this running
            log(f"pool games still not all final 18 h after the last kickoff ({f['why']}); unloading")
            if not dry:
                alert_charlie({}, "stale", f"Playoff field text never went out: {f['why']} 18 h after the last kickoff.")
                unload()
            return 0
        print("not yet:", f["why"])
        return 0
    sp = state_path(f["season"], f["week"])
    st = load_state(sp)
    if st.get("group"):
        print("already sent")
        return 0
    r, text = compose(f)
    if text is None:
        st.setdefault("waiting_since", now.isoformat())
        log(f"all pool games final; the tie at the cut still hangs on {r['wait']}; waiting")
        if not dry:
            if now - dt.datetime.fromisoformat(st["waiting_since"]) > dt.timedelta(minutes=90):
                alert_charlie(st, "wait", f"Playoff field text is still waiting on {', '.join(r['wait'])} "
                                          f"(tiebreaker game, the tie at the cut depends on it). Nothing posted yet.")
            save_state(sp, st)
        return 0
    log(f"facts: points {f['points']} conf {f['conf']} pending {[g['game'] for g in f['pending']]} notes {f['notes']}")
    log(f"result: {r}")
    import group_outbox as go
    group, dm = go.config().get("group_guid"), pl.charlie_dm_chat()
    if dry:
        log(f"DRY RUN would post to group ...{(group or '')[-6:]} and DM ...{dm[-4:]}: {text}")
        return 0
    assert group, "no league group guid in picky_group_config.json"
    st["text"] = text
    # Charlie 2026-12-05: "Picky doesnt need to text me first every time": no DM copy
    for name, chat, body in (("group", group, text),):
        if st.get(name):
            continue
        res = go.post_picture(chat, body, None, expires_s=6 * 3600)  # text only, Picky's watcher sends it
        if res != "queued":  # paused (kill switch) or empty: try again next run
            log(f"{name} not queued: {res}")
            st.setdefault("hold_since", now.isoformat())
            if now - dt.datetime.fromisoformat(st["hold_since"]) > dt.timedelta(minutes=15):
                alert_charlie(st, "hold", f"Playoff field text is ready but Picky can't post it ({res}).")
            save_state(sp, st)
            return 0
        st[name] = {"ts": now.isoformat(), "result": res}
        save_state(sp, st)  # right after each queue, so a crash can't double post
        log(f"queued to {name}: {body}")
    st["done"] = True
    save_state(sp, st)
    log("sent; unloading the LaunchAgent")
    unload()
    return 0


def main(argv: list[str]) -> int:
    cmd = argv[1] if len(argv) > 1 else "show"
    if cmd == "run":
        now = dt.datetime.now(CT)
        try:
            rc = run(dry="--dry-run" in argv, now=now)
            (DIR / "errors.json").unlink(missing_ok=True)  # a clean run resets the 15-minute error clock
            return rc
        except Exception as e:  # noqa: BLE001 - a wrong text is worse than a late one: no post, alert once
            log(f"ERROR: {e!r}")
            if "--dry-run" not in argv:
                sp = DIR / "errors.json"
                st = load_state(sp)
                st.setdefault("fail_since", now.isoformat())
                if now - dt.datetime.fromisoformat(st["fail_since"]) > dt.timedelta(minutes=15):
                    alert_charlie(st, "error", f"Playoff field text failed, nothing posted: {str(e)[:160]}")
                save_state(sp, st)
            raise
    if cmd == "show":
        f = gather(pl.DB(), dt.datetime.now(CT))
        if not f["ready"]:
            print("not yet:", f["why"])
            return 0
        r, text = compose(f)
        print(json.dumps({k: v for k, v in f.items() if k != "chips"}, indent=1, default=str))
        print(r)
        print(text or f"waiting on {r['wait']}")
        return 0
    if cmd == "simulate":
        return simulate()
    print(__doc__)
    return 2


def simulate() -> int:
    """Every outcome of the pool games not final yet (and of the conference tiebreaker games not final yet), fed
    through the real gather() path as fake ESPN finals at tomorrow 00:30 CT. Reads hidden tiebreaker picks, so the
    output is private: run it by hand, never post it."""
    db = pl.DB()
    now = dt.datetime.now(CT)
    season = db.get_all("all_games?select=cfb_season&order=cfb_season.desc")[0]["cfb_season"]
    week = playoff_race.last_pool_week(season)
    gs = db.get_all('all_games?select=GameId,week,winner,tiebreaker,picked,Home,Away,line,"Start (CT)"'
                    f"&cfb_season=eq.{season}&week=eq.{week}&order=GameId.asc")
    pool = sorted((g for g in gs if g["picked"] and not g["tiebreaker"]), key=pl._kick)
    tbs = [g for g in gs if g["tiebreaker"]]
    real = {}
    for g in pool + tbs:
        if g.get("winner"):
            continue
        e = pl.espn_game(g["GameId"]) if pl._kick(g) <= now else None
        if e and e["done"]:
            real[g["GameId"]] = e
    open_pool = [g for g in pool if not g.get("winner") and g["GameId"] not in real]
    open_tb = [g for g in tbs if not g.get("winner") and g["GameId"] not in real]
    at = (max(pl._kick(g) for g in pool) + dt.timedelta(hours=5, minutes=30))

    def fake(sides: dict):
        def espn(gid):
            if gid in real:
                return real[gid]
            g = next(x for x in pool + tbs if x["GameId"] == gid)
            if gid not in sides:
                return {"state": "in", "done": False, "home": (g["Home"], 0), "away": (g["Away"], 0)}
            ln = float(g["line"])
            hp = int(20 - ln + (0.5 if sides[gid] == "home" else -0.5))
            return {"state": "post", "done": True, "home": (g["Home"], hp), "away": (g["Away"], 20)}
        return espn

    def lab(g, s):
        return (g["Home"] if s == "home" else g["Away"]) + " covers"
    print("open pool games:", [f"{g['Away']} at {g['Home']} {float(g['line']):+g}" for g in open_pool])
    print("open tiebreaker games:", [f"{g['Away']} at {g['Home']} {float(g['line']):+g}" for g in open_tb])
    for ps in itertools.product(("home", "away"), repeat=len(open_pool)):
        print("\n=== " + " / ".join(lab(g, s) for g, s in zip(open_pool, ps)))
        texts = {}
        for ts in [None] + list(itertools.product(("home", "away"), repeat=len(open_tb))):
            sides = {g["GameId"]: s for g, s in zip(open_pool, ps)}
            if ts:
                sides |= {g["GameId"]: s for g, s in zip(open_tb, ts)}
            f = gather(db, at, fake(sides))
            r, text = compose(f)
            key = "tiebreakers still playing" if ts is None else " / ".join(lab(g, s) for g, s in zip(open_tb, ts))
            if ts is None:
                top = sorted(f["points"], key=lambda t: -f["points"][t])[:8]
                print("  points:", ", ".join(f"{pl.nick(t)} {f['points'][t]}" for t in top))
                print("  conf (final tiebreakers only):", {pl.nick(t): f["conf"][t] for t in r["level"]} or "no tie")
            texts.setdefault(text or f"(waits for {r['wait']})", []).append(key)
        for t, ks in texts.items():
            print(f"  [{'; '.join(ks)}]\n    {t}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
