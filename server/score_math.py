"""
Score math in code: the model only phrases it.

The 12-05 side-by-side (cfb-pickem-private/qwen4-eval/side_by_side.md) had gemma miss the mechanical parts of
questions it otherwise understood: "Indiana 24, UCLA 10 at Indiana -14" came back "UCLA covers" (it's a push), an
over/under went "under... wait, let me re-calculate", and closest-without-going-over first named the wrong winner.
These are arithmetic, so code answers them:

- hypothetical (or given) final scores -> who covers, push, by how much, total points and over/under
- "closest without going over" (price is right) over a list of guesses -> the winner, with the gaps

The line comes from the text when it states one ("Indiana -14"), else the league line of the named game in ctx
(home line convention, league_rules.md: home covers if home + line > away; every league line is a half point, so
the pool never pushes). A stated whole-number line can push.

answer(ctx, q) returns None when it can't parse the question, so the full brain still gets it.
"""

from __future__ import annotations

import re

_NUM = r"\d{1,3}"
_LINE_NUM = r"[+-]\s?\d{1,2}(?:\.5|\.0)?"
_NAME = r"[A-Z][\w&'.]*(?:\s+(?:[A-Z][\w&'.]*|of|St\.?|State|A&M|Tech))*"
_ASK_WORDS = re.compile(r"\b(cover\w*|push\w*|spread|ats|against the (spread|number|line)|over|under|o/u|total|"
                        r"the line|who wins (the|that) bet|who cashes|beat the number)\b", re.I)
# 'if Indiana wins 24-10', 'final is Georgia 27, Texas 20', 'say it ends 31-17', 'Indiana 24 UCLA 10'
_SCORE_PAIR = re.compile(rf"\b({_NUM})\s*(?:-|–|to)\s*({_NUM})\b")
_TEAM_SCORE = re.compile(rf"({_NAME})\s+({_NUM})\b(?!\s*(?:-|–|to|%|pts?\b|points?\b|yards?\b))")
_HYPO = re.compile(r"\b(if|what if|say|suppose|assuming|final(ly)?|finals?|ends?|ended|ending|wins?|won|loses?|lost|"
                   r"beats?|beat)\b", re.I)
_BY = re.compile(rf"\b(wins?|won|loses?|lost|by)\s+(?:by\s+)?({_NUM})\b(?!\s*(?:-|–))", re.I)
_RECORD = re.compile(r"\b(go|goes|went|going|finish\w*|end up|be|am|at|was|record|sitting)\s+\d{1,2}\s*-\s*\d{1,2}\b",
                     re.I)
_TOTAL = re.compile(r"\b(?:o/u|over/under|over-under|over under|total|ou)\s*(?:of|is|was|at|:)?\s*(\d{2,3}(?:\.5)?)\b",
                    re.I)
_TOTAL_SIDE = re.compile(r"\b(?:over|under)\s+(\d{2,3}\.5)\b", re.I)
_FAV_BY = re.compile(rf"({_NAME})\s+(?:is |are |was |were )?(?:favored|favorites?|laying)\s+(?:by\s+)?(\d{{1,2}}(?:\.5)?)",
                     re.I)

PRICE = re.compile(r"\b(without going over|w/?o going over|not going over|price is right|closest)\b", re.I)
_GUESS = re.compile(r"\b([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)\s*(?:[:=(]|guessed|said|had|took|with)?\s*(\d{1,3})\b\)?")
_ACTUAL_TOTAL = re.compile(r"\b(?:total|actual|ended up|final total|combined)\D{0,20}?(\d{1,3})\b(?!\s*-)", re.I)

_STOP = {"If", "What", "Say", "Suppose", "Final", "The", "And", "But", "So", "Picky", "Then", "Who", "Does", "Did",
         "Do", "Is", "Would", "Will", "Ok", "Okay", "Assuming", "Line", "Spread", "Total", "Over", "Under", "It",
         "They", "Let", "Lets", "Let's", "Hey", "Yo", "Mr", "Ends", "Ended", "Score", "Scores", "When", "For", "At",
         "Wins", "Win", "Loses", "Lose", "In"}


def _clean_name(s: str) -> str:
    words = s.split()
    while words and words[0].strip(".,") in _STOP:
        words.pop(0)
    while words and words[-1].lower() in ("wins", "win", "won", "loses", "lose", "lost", "beats", "beat", "by"):
        words.pop()
    return " ".join(words).strip(" ,.")


def wants(q: str) -> bool:
    """A score-math ask: a hypothetical or given final score plus a cover/total word, or a closest-without-going-
    over list."""
    t = (q or "").replace("’", "'")
    if price_wants(t):
        return True
    if not _ASK_WORDS.search(t):
        return False
    if _RECORD.search(t) and not _TEAM_SCORE.search(t):
        return False  # 'if I go 4-0 do I make it': a pick record, the scenario lane
    if _SCORE_PAIR.search(t) and _HYPO.search(t):
        return True
    if len([m for m in _TEAM_SCORE.finditer(t) if _clean_name(m.group(1))]) >= 2:
        return True
    return bool(_BY.search(t) and re.search(r"\b(if|say|suppose|what if)\b", t, re.I))


def price_wants(t: str) -> bool:
    return bool(PRICE.search(t)) and len(_guesses(t)) >= 2


def _guesses(t: str) -> list[tuple[str, int]]:
    out = []
    score_spans = [m.span() for m in _SCORE_PAIR.finditer(t)]
    for m in _GUESS.finditer(t):
        if any(a <= m.start(2) < b for a, b in score_spans):
            continue
        name = _clean_name(m.group(1))
        if not name or name in ("Total", "Actual"):
            continue
        out.append((name, int(m.group(2))))
    return out


def _fmt(x: float) -> str:
    return f"{x:g}"


def _signed(x: float) -> str:
    return f"{x:+g}" if x else "pick'em"


def _pts(n: float) -> str:
    n = abs(n)
    if n == 0.5:
        return "half a point"
    return f"{_fmt(n)} point" + ("" if n == 1 else "s")


def _ctx_games(ctx: dict | None) -> list[dict]:
    """Every game Picky knows a league line for: this week's pool + tiebreaker games, then last week's."""
    ctx = ctx or {}
    out = []
    for g in (ctx.get("games_this_week") or []) + (ctx.get("tiebreaker_games") or []) + \
            ((ctx.get("last_week") or {}).get("games") or []):
        if g.get("away") and g.get("home"):
            out.append(g)
    return out


def _same(a: str, b: str) -> bool:
    try:
        import chat
        return chat.same_team(a, b)
    except Exception:  # noqa: BLE001
        return (a or "").strip().lower() == (b or "").strip().lower()


def _find_game(ctx: dict | None, names: list[str], q: str) -> dict | None:
    games = _ctx_games(ctx)
    if not games:
        return None
    for g in games:
        if names and all(any(_same(n, g[s]) for s in ("away", "home")) for n in names):
            return g
    for g in games:
        if any(any(_same(n, g[s]) for s in ("away", "home")) for n in names):
            return g
    try:
        import chat
        hit = chat.games_named(q, [{"Away": g["away"], "Home": g["home"], "_g": g} for g in games], cap=1)
        return hit[0]["_g"] if hit else None
    except Exception:  # noqa: BLE001
        return None


def _side(g: dict, name: str) -> str | None:
    if _same(name, g["home"]):
        return "home"
    if _same(name, g["away"]):
        return "away"
    return None


_ALIAS = {"iu": "Indiana", "uga": "Georgia", "ttu": "Texas Tech", "bama": "Alabama", "osu": "Ohio State",
          "nd": "Notre Dame", "psu": "Penn State", "fsu": "Florida State", "wake": "Wake Forest"}


def _caps(q: str, ctx: dict | None) -> str:
    """The text with the known games' team names (and a few short aliases) written the way _NAME reads them:
    'if texas wins 27-24' -> 'if Texas wins 27-24'. Longest names first ('texas tech' before 'texas')."""
    t = (q or "").replace("’", "'").replace("–", "-")
    names = {x for g in _ctx_games(ctx) for x in (g["away"], g["home"])}
    for n in sorted(names, key=len, reverse=True):
        t = re.sub(rf"(?<![\w-]){re.escape(n)}(?!\w)", n, t, flags=re.I)
    for a, full in _ALIAS.items():
        if full in names:
            t = re.sub(rf"(?<![\w-]){a}(?!\w)", full, t, flags=re.I)
    return t


def parse(q: str, ctx: dict | None = None) -> dict | None:
    """{a, b, pa, pb, line_team, line, line_src, total} or None. a/b are the two sides as written; pa/pb points;
    line is line_team's own spread (negative = favored)."""
    t = _caps(q, ctx)
    a = b = None
    pa = pb = None
    pairs = [(_clean_name(m.group(1)), int(m.group(2)), m.span()) for m in _TEAM_SCORE.finditer(t)]
    pairs = [p for p in pairs if p[0] and not re.fullmatch(r"(o/u|ou|total|over|under)", p[0], re.I)]
    lines_spans = [m.span() for m in re.finditer(rf"{_LINE_NUM}", t)]
    pairs = [p for p in pairs if not any(s[0] <= p[2][1] - 1 < s[1] and t[s[0]] in "+-" for s in lines_spans)]
    if len(pairs) >= 2:
        (a, pa, _), (b, pb, _) = pairs[0], pairs[1]
    sp = _SCORE_PAIR.search(t)
    if a is None and sp and not _RECORD.search(t[max(0, sp.start() - 12):sp.end()]):
        x, y = int(sp.group(1)), int(sp.group(2))
        before = t[:sp.start()]
        m = re.search(rf"({_NAME}|they|we)\s+(wins?|won|beats?|beat|loses?|lost|falls?|fell)\b[^.?!]*$", before)
        hi, lo = max(x, y), min(x, y)
        subj = _clean_name(m.group(1)) if m else ""
        if m and subj.lower() in ("they", "we", ""):  # 'Alabama -3 and they win 24-21'
            subj = next((n for n in (_clean_name(x.group(0)) for x in re.finditer(_NAME, t)) if n), "")
        if m and subj:
            a = subj
            win = m.group(2).lower().startswith(("win", "won", "beat"))
            pa, pb = (hi, lo) if win else (lo, hi)
            m2 = re.search(rf"\b(?:beats?|beat|over|against|vs\.?|to)\s+({_NAME})", t[m.end(1):])
            if m2 and _clean_name(m2.group(1)):
                b = _clean_name(m2.group(1))
        else:
            names = [n for n in (_clean_name(x.group(0)) for x in re.finditer(_NAME, before)) if n]
            if names:
                a = names[-1]
                pa, pb = x, y
    if a is None:
        mb = _BY.search(t)
        if mb:
            m = re.search(rf"({_NAME}|they|we|he)\s+(wins?|won|loses?|lost)\s+by\s+{mb.group(2)}\b", t)
            subj = _clean_name(m.group(1)) if m else ""
            if m and subj.lower() in ("they", "we", "he", ""):  # 'does UCLA cover if they lose by 14'
                subj = next((n for n in (_clean_name(x.group(1)) for x in re.finditer(f"({_NAME})", t)) if n), "")
            if m and subj:
                a = subj
                n = int(mb.group(2))
                pa, pb = (n, 0) if m.group(2).lower().startswith(("win", "won")) else (0, n)
                margin_only = True
            else:
                return None
        else:
            return None
    else:
        margin_only = False
    g = _find_game(ctx, [n for n in (a, b) if n], t)
    if g and not b:
        sa = _side(g, a)
        if sa:
            b = g["away"] if sa == "home" else g["home"]
    if not b:
        b = OTHER
    # the line: stated, else the league line of the game
    line_team, line, src = None, None, ""
    for m in re.finditer(rf"({_NAME})\s*\(?\s*({_LINE_NUM})\b", t):
        nm = _clean_name(m.group(1))
        if nm and (_same(nm, a) or _same(nm, b) or (g and _side(g, nm))):
            line_team, line, src = nm, float(m.group(2).replace(" ", "")), "stated"
            break
    if line is None and (mf := _FAV_BY.search(t)) and _clean_name(mf.group(1)):
        line_team, line, src = _clean_name(mf.group(1)), -float(mf.group(2)), "stated"
    if line is None:
        m = re.search(rf"(?:line|spread|at|laying|getting|covers?|with)\s*(?:is|of|was|:)?\s*({_LINE_NUM})(?![\d.])", t, re.I)
        if m and a:
            line_team, line, src = a, float(m.group(1).replace(" ", "")), "stated"
    if line is None and a and (md := re.search(r"\b(\d{1,2}(?:\.5)?)[- ]?(?:point|pt)s?\s*(dog|underdog|fav\w*)\b", t, re.I)):
        n = float(md.group(1))  # 'as a 2.5 point dog' / '3-point favorite': the subject's own number
        line_team, line, src = a, (n if md.group(2).lower().endswith("dog") else -n), "stated"
    if line is None and g and g.get("line") is not None:
        line_team, line, src = g["home"], float(g["line"]), "league"
    total = None
    mt = _TOTAL.search(t) or _TOTAL_SIDE.search(t)
    if mt:
        total = float(mt.group(1))
    return {"a": a, "b": b, "pa": pa, "pb": pb, "line_team": line_team, "line": line, "line_src": src,
            "total": total, "margin_only": margin_only, "game": g}


OTHER = "the other side"


def _solo_cover(p: dict) -> str | None:
    """One team named ('if LSU loses 20-17 as a 2.5 point dog'): the call from that team's side."""
    a, pa, pb = p["a"], p["pa"], p["pb"]
    if p["line"] is None or not _same(p["line_team"], a):
        return None
    m, spread = pa - pb, p["line"]
    res = m + spread
    how = f"{a} {'wins' if m > 0 else 'loses' if m < 0 else 'ties'}" + (f" by {_fmt(abs(m))}" if m else "")
    at = f"at {_signed(spread)}"
    if res == 0:
        return f"{how} {at}: right on the number, that's a push."
    if res > 0:
        return f"{how} {at}: {a} covers (by {_pts(res)})."
    return f"{how} {at}: {a} doesn't cover, the other side does (by {_pts(res)})."


def cover_line(p: dict) -> str | None:
    """'Indiana wins by 14: at Indiana -14 that's a push.' from a parse."""
    a, b, pa, pb = p["a"], p["b"], p["pa"], p["pb"]
    if p["line"] is None:
        return None
    if b == OTHER:
        return _solo_cover(p)
    lt = p["line_team"]
    if _same(lt, a):
        m, me, opp = pa - pb, a, b
    elif _same(lt, b):
        m, me, opp = pb - pa, b, a
    else:
        return None
    spread = p["line"]
    res = m + spread
    lit = f"{me} {_signed(spread)}"
    if spread > 0:  # name the favorite's number: 'Indiana -14' reads better than 'UCLA +14'
        lit = f"{opp} {_signed(-spread)}"
    margin = (f"{me if m > 0 else opp} wins by {_fmt(abs(m))}" if m else "a tie")
    where = "the league line" if p["line_src"] == "league" else lit
    if res == 0:
        tail = ""
        if p["line_src"] == "league":  # league_rules.md: a score on the number goes to the away team
            g = p.get("game") or {}
            return f"{margin}, exactly on {lit}: league grading gives a score on the number to the away team, {g.get('away', 'the road team')}."
        return f"{margin}, right on the number at {lit}: that's a push, nobody covers.{tail}"
    winner = me if res > 0 else opp
    wl = f"{winner} {_signed(spread if winner == me else -spread)}"
    return f"{margin}, so {wl} covers (by {_pts(res)}){' on the league line' if where == 'the league line' else ''}."


def total_line(p: dict) -> str | None:
    if p.get("margin_only"):
        return None
    tot = p["pa"] + p["pb"]
    if p["total"] is None:
        return f"{tot} total points."
    if tot == p["total"]:
        return f"{tot} total points, right on {_fmt(p['total'])}: push on the total."
    return f"{tot} total points, {'over' if tot > p['total'] else 'under'} {_fmt(p['total'])}."


def hypo_answer(ctx: dict | None, q: str) -> str | None:
    p = parse(q, ctx)
    if not p:
        return None
    t = (q or "")
    wants_cover = re.search(r"\b(cover\w*|push\w*|spread|ats|against the|line|bet|cashes|number)\b", t, re.I)
    wants_total = re.search(r"\b(over|under|o/u|total|ou)\b", t, re.I)
    parts = []
    if p["margin_only"] or p["b"] == OTHER:
        head = ""
    else:
        hi, lo = (p["a"], p["b"]) if p["pa"] >= p["pb"] else (p["b"], p["a"])
        head = f"{hi} {max(p['pa'], p['pb'])}, {lo} {min(p['pa'], p['pb'])}: "
    if wants_cover or not wants_total:
        c = cover_line(p)
        if c is None and wants_cover:
            return None  # no line we can trust: the full brain
        if c:
            parts.append(c)
    if wants_total or (p["total"] is not None and not p["margin_only"]):
        tl = total_line(p)
        if tl:
            parts.append(tl)
    if not parts:
        return None
    s = head + " ".join(parts)
    return s[0].upper() + s[1:]


def price_answer(q: str) -> str | None:
    """Closest without going over (or plain closest) over the guesses in the text."""
    t = (q or "").replace("’", "'")
    gs = _guesses(t)
    actual = None
    sp = _SCORE_PAIR.search(t)
    if sp:
        actual = int(sp.group(1)) + int(sp.group(2))
    elif (m := _ACTUAL_TOTAL.search(t)):
        actual = int(m.group(1))
        gs = [x for x in gs if not (x[1] == actual and re.search(rf"\b{x[0]}\b", m.group(0)))]
    if actual is None or len(gs) < 2:
        return None
    strict = bool(re.search(r"\b(without going over|w/?o going over|not going over|price is right)\b", t, re.I))
    how = f"{actual} total" + (f" ({sp.group(1)}-{sp.group(2)})" if sp else "")
    if strict:
        ok = [(n, v) for n, v in gs if v <= actual]
        over = [n for n, v in gs if v > actual]
        if not ok:
            best = min(gs, key=lambda x: abs(x[1] - actual))
            return (f"{how}: everybody went over, so nobody wins it straight up. Closest overall was {best[0]} "
                    f"({best[1]}, {abs(best[1] - actual)} over).")
        gap = min(actual - v for _, v in ok)
        win = [n for n, v in ok if actual - v == gap]
        bust = f" {_and(over)} went over." if over else ""
        lead = f"{_and(win)} {'tie' if len(win) > 1 else 'wins'}"
        return f"{how}: {lead} at {actual - gap}, {gap} under without going over.{bust}"
    gap = min(abs(v - actual) for _, v in gs)
    win = [n for n, v in gs if abs(v - actual) == gap]
    return f"{how}: {_and(win)} {'tie' if len(win) > 1 else 'is'} closest, {gap} off."


def _and(xs: list[str]) -> str:
    xs = list(xs)
    return xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + " and " + xs[-1]


def answer(ctx: dict | None, q: str) -> str | None:
    t = (q or "").split(" ||| ")[0]
    if price_wants(t):
        return price_answer(t)
    return hypo_answer(ctx, t)
