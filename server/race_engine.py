# Copied from /Users/Agent/sandbox/weekend-preview/engine.py (2026-12-04: the weekend-preview video's engine; its tests
# are that dir's test_engine.py). router.scenario_text plays this week's revealed pool picks out with it.
"""Weekend-preview scenario engine. Deterministic, no LLM, no network.

Given the standings and the revealed pool picks for the last pool week, enumerate every way the
undecided pool games can go (each game: home covers / away covers against the LEAGUE line), apply the
league's playoff rules and report, per player: clinched / eliminated / alive, playoff % weighted by the
market lines, and plain-English "needs" (minimal conditions as readable OR-of-AND rules).

Rules used (cited in PREP.md):
  - top 4 in season points after the last pool week make the league playoffs
    (cfb-pickem/server/league_rules.md STANDINGS AND PLAYOFFS; playoff_race.SPOTS = 4)
  - 1 point per correct pick against the league line; a popped jackpot ("any") scores either way;
    no pick = no point; tiebreaker games never score (league_rules.md FORMAT / LET THE SLOTS DECIDE)
  - a tie across the cut goes to the regular-season tiebreakers (conference championship tiebreaker
    picks first, then Army-Navy, chips, Celebration Bowl, last-8 win %, coin flip). Those picks are
    hidden until each game kicks, so the engine can't resolve them: a tie across the cut is SHARED
    (3 players level for 2 spots get 2/3 each), the same convention the site uses (js/playoffOdds.js).

Probability: P(home covers the league line) = Phi((league_line - market_line) / SD). Equal lines -> 50%.
"""

from __future__ import annotations

import itertools
import math
from fractions import Fraction

SPOTS = 4
SD = 14.0  # CFB margin-vs-spread standard deviation (points)


def phi(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def p_home_cover(league_line, market_line, sd: float = SD) -> float:
    if league_line is None or market_line is None:
        return 0.5
    return phi((float(league_line) - float(market_line)) / sd)


def p_home_win(market_line, sd: float = SD) -> float | None:
    """Straight-up win chance implied by the market spread (negative line = home favored)."""
    if market_line is None:
        return None
    return phi(-float(market_line) / sd)


# -----------------------------------------------------------------------------
# outcomes
# -----------------------------------------------------------------------------


def shares(final: dict[str, int], spots: int = SPOTS) -> dict[str, Fraction]:
    """Playoff share per team for one final standings: 1 = in, 0 = out, a fraction = tied across the cut."""
    teams = sorted(final, key=lambda t: -final[t])
    if len(teams) <= spots:
        return {t: Fraction(1) for t in teams}
    cut = final[teams[spots - 1]]
    above = [t for t in teams if final[t] > cut]
    level = [t for t in teams if final[t] == cut]
    left = spots - len(above)
    out = {t: Fraction(0) for t in teams}
    for t in above:
        out[t] = Fraction(1)
    for t in level:
        out[t] = Fraction(left, len(level))
    return out


def finals(points: dict[str, int], games: list[dict], outcome: tuple[str, ...]) -> dict[str, int]:
    """games[k]["picks"]: {team: 'home'|'away'|'any'|None}; outcome[k]: 'home' | 'away' (who covers)."""
    f = dict(points)
    for g, side in zip(games, outcome):
        for t, sd in (g.get("picks") or {}).items():
            if t in f and (sd == "any" or sd == side):
                f[t] += 1
    return f


def enumerate_outcomes(points: dict[str, int], games: list[dict], spots: int = SPOTS) -> list[dict]:
    """Every outcome of the undecided games: {outcome, weight, final, share}."""
    probs = [g.get("p_home", 0.5) for g in games]
    out = []
    for oc in itertools.product(("home", "away"), repeat=len(games)):
        w = 1.0
        for p, sd in zip(probs, oc):
            w *= p if sd == "home" else 1.0 - p
        f = finals(points, games, oc)
        out.append({"outcome": oc, "weight": w, "final": f, "share": shares(f, spots)})
    return out


# -----------------------------------------------------------------------------
# minimal conditions (prime implicants + smallest cover; n games is small)
# -----------------------------------------------------------------------------


def _covers(term: tuple, oc: tuple) -> bool:
    return all(t is None or t == o for t, o in zip(term, oc))


def minimal_dnf(true_set: set[tuple], n: int, dont_care: set[tuple] = frozenset()) -> list[tuple]:
    """Smallest OR-of-ANDs over game literals ('home'/'away'/None per game) that is true on every outcome
    in true_set, false on every outcome outside true_set | dont_care. [] = never; [(None,)*n] = always."""
    if not true_set:
        return []
    allowed = true_set | set(dont_care)
    universe = list(itertools.product(("home", "away"), repeat=n))
    if all(oc in allowed for oc in universe):
        return [tuple([None] * n)]
    terms = [t for t in itertools.product(("home", "away", None), repeat=n)
             if all(oc in allowed for oc in universe if _covers(t, oc))]
    # prime = not covered by a strictly more general valid term
    def more_general(a, b):  # a generalizes b
        return a != b and all(x is None or x == y for x, y in zip(a, b))
    primes = [t for t in terms if not any(more_general(u, t) for u in terms)]
    primes = [t for t in primes if any(_covers(t, oc) for oc in true_set)]
    primes.sort(key=lambda t: (sum(x is not None for x in t), t.__repr__()))
    targets = sorted(true_set)
    cov = {p: frozenset(oc for oc in targets if _covers(p, oc)) for p in primes}
    # essential primes: the only prime covering some target
    chosen = []
    for oc in targets:
        only = [p for p in primes if oc in cov[p]]
        if len(only) == 1 and only[0] not in chosen:
            chosen.append(only[0])
    left = set(targets) - set().union(*(cov[p] for p in chosen)) if chosen else set(targets)
    rest = [p for p in primes if p not in chosen and cov[p] & left]

    def lits(ts):
        return sum(sum(x is not None for x in t) for t in ts)
    if left:
        found = None
        if len(rest) <= 16:  # exact smallest cover of what's left
            for k in range(1, min(len(rest), 6) + 1):
                best = None
                for combo in itertools.combinations(rest, k):
                    if left <= set().union(*(cov[p] for p in combo)):
                        if best is None or lits(combo) < lits(best):
                            best = combo
                if best:
                    found = list(best)
                    break
        if found is None:  # greedy fallback (big, messy sets only)
            found, need = [], set(left)
            while need:
                p = max(rest, key=lambda p: (len(cov[p] & need), -lits([p])))
                found.append(p)
                need -= cov[p]
        chosen += found
    chosen.sort(key=lambda t: (sum(x is not None for x in t), t.__repr__()))
    return chosen


def literal_text(g: dict, side: str) -> str:
    team = g["home"] if side == "home" else g["away"]
    line = g["league_line"] if side == "home" else -g["league_line"]
    return f"{team} covers {line:+g}"


def dnf_text(terms: list[tuple], games: list[dict]) -> str:
    if not terms:
        return "no way"
    if all(x is None for x in terms[0]) and len(terms) == 1:
        return "no matter what"
    parts = []
    for t in terms:
        lits = [literal_text(g, s) for g, s in zip(games, t) if s is not None]
        parts.append(" AND ".join(lits))
    if len(parts) == 1:
        return parts[0]
    return " OR ".join(f"({p})" if " AND " in p else p for p in parts)


# -----------------------------------------------------------------------------
# the report
# -----------------------------------------------------------------------------


def analyze(points: dict[str, int], games: list[dict], spots: int = SPOTS) -> dict:
    """points: standings before the week's undecided games. games: undecided pool games, each
    {id, home, away, league_line, market_line?, p_home?, picks:{team: side}}."""
    games = [dict(g, p_home=g.get("p_home", p_home_cover(g.get("league_line"), g.get("market_line"))))
             for g in games]
    n = len(games)
    outs = enumerate_outcomes(points, games, spots)
    teams = sorted(points, key=lambda t: (-points[t], t))
    players = {}
    for t in teams:
        in_set = {o["outcome"] for o in outs if o["share"][t] == 1}
        tie_set = {o["outcome"] for o in outs if 0 < o["share"][t] < 1}
        pct = sum(o["weight"] * float(o["share"][t]) for o in outs)
        pct_outright = sum(o["weight"] for o in outs if o["share"][t] == 1)
        pct_tie = sum(o["weight"] for o in outs if 0 < o["share"][t] < 1)
        if len(in_set) == len(outs):
            status = "clinched"
        elif not in_set and not tie_set:
            status = "eliminated"
        elif not in_set:
            status = "tiebreaker_only"
        else:
            status = "alive"
        need_in = minimal_dnf(in_set, n)
        need_tie_or_in = minimal_dnf(in_set | tie_set, n)
        best = max(o["final"][t] for o in outs)
        worst = min(o["final"][t] for o in outs)
        players[t] = {
            "team": t, "points": points[t], "best": best, "worst": worst, "status": status,
            "playoff_pct": round(100 * pct, 1), "outright_pct": round(100 * pct_outright, 1),
            "tie_pct": round(100 * pct_tie, 1),
            "outcomes_in": len(in_set), "outcomes_tie": len(tie_set), "outcomes_total": len(outs),
            "needs_in": dnf_text(need_in, games) if status not in ("clinched", "eliminated") else None,
            "needs_tie_or_better": (dnf_text(need_tie_or_in, games)
                                    if status not in ("clinched", "eliminated") and tie_set else None),
            "picks": {g["id"]: (g.get("picks") or {}).get(t) for g in games},
        }
    # swing: how much each game's result moves the race (sum over players of |P(in | home) - P(in | away)|)
    swing = []
    for k, g in enumerate(games):
        by = {}
        for side in ("home", "away"):
            sub = [o for o in outs if o["outcome"][k] == side]
            tot = sum(o["weight"] for o in sub) or 1.0
            by[side] = {t: sum(o["weight"] * float(o["share"][t]) for o in sub) / tot for t in teams}
        moves = {t: round(100 * (by["home"][t] - by["away"][t]), 1) for t in teams}
        picks = g.get("picks") or {}
        split = {"home": sorted(t for t in teams if picks.get(t) == "home"),
                 "away": sorted(t for t in teams if picks.get(t) == "away"),
                 "any": sorted(t for t in teams if picks.get(t) == "any"),
                 "none": sorted(t for t in teams if not picks.get(t))}
        swing.append({"id": g["id"], "home": g["home"], "away": g["away"], "league_line": g["league_line"],
                      "p_home_cover": round(100 * g["p_home"], 1),
                      "swing": round(sum(abs(v) for v in moves.values()), 1),
                      "moves_if_home_covers_vs_away": {t: v for t, v in moves.items() if abs(v) >= 0.05},
                      "split": split})
    swing.sort(key=lambda s: -s["swing"])
    total = sum(o["weight"] for o in outs)
    return {"spots": spots, "n_games": n, "n_outcomes": len(outs), "weight_check": round(total, 6),
            "players": players, "swing": swing,
            "clinched": [t for t in teams if players[t]["status"] == "clinched"],
            "eliminated": [t for t in teams if players[t]["status"] == "eliminated"],
            "alive": [t for t in teams if players[t]["status"] in ("alive", "tiebreaker_only")],
            "expected_spots": round(sum(p["playoff_pct"] for p in players.values()) / 100, 3)}
