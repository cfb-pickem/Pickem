"""The guard: plain code that decides what an automatic fix may touch (docs/casino.md, "Report a bug").

It reads the patch, never the reasons given for it. Anything outside the short list below is refused, and the bug
goes to a person. Adding to the list is a decision for a person too: the fixer can't touch tools/.
"""
from __future__ import annotations

import difflib
import re
from pathlib import Path

MAX_FILES, MAX_LINES = 6, 220
FIX_SQL = "supabase/migrations/99999999999999_casino_bug_fix.sql"      # the one new file a fix may add

ALLOWED = re.compile(r"^(js/[A-Za-z0-9]+\.js|js/(casino|bowlmania)/[A-Za-z0-9]+\.js|css/[a-z-]+\.css"
                     r"|(casino|index|stats|cfb-genius|bowlmania|404)\.html)$")
# sign-in, who may do what, picks, the bug desk itself, the bot checks
CLOSED = re.compile(r"^(js/(supabaseClient|session|nav|sandbox|pickSave|picky|playoffAutopilot|slots|jackpot|blackjack|scoutModel|bugReport|bugTrail)\.js"
                    r"|js/casino/(human|arrest|escape|standing)\.js|css/tailwind\.css)$")

# Never in an added line of page code.
JS_BAD = [
    (r"https?:|wss?:|(?<![:\w])//[a-z0-9-]+\.[a-z]{2,}", "a web address"),
    (r"\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts|\bWorker\s*\(", "a network call"),
    (r"\beval\b|\bFunction\s*\(|document\.write|srcdoc|<\s*(script|iframe|object|embed|form|meta|base|link)\b|javascript:", "code built from text"),
    (r"\bcookie\b|auth-token|access_token|refresh_token|\.auth\b|getSession|service_role|\bkeychain\b|password", "sign-in"),
    (r"\blocation\b\s*(=|\.(href|assign|replace)\s*[=(])|window\.open|postMessage|serviceWorker|\btop\.|\bparent\.", "leaving the page"),
    (r"\batob\b|fromCharCode|\\x[0-9a-f]{2}|\\u\{?[0-9a-f]", "hidden text"),
    (r"\.from\s*\(\s*['\"`]|\.(insert|upsert|delete|update)\s*\(\s*[\[{]", "a direct table call"),
    (r"Content-Security-Policy|\bon(error|load|click)\s*=", "page safety"),
    (r"\b(eslint-disable|test\.skip|skip\s*:\s*true)\b", "a skipped check"),
]
STRANGE = re.compile("[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\ufff9-\uffff\U000e0000-\U000e0fff]")

# A changed line of SQL with any of these is about money, luck, hidden cards or who may do what: a person's call.
SQL_BAD = re.compile(r"\w*(apply|take_bet|stake|bet|pay|paid|payout|odds|price|mult|pct|percent|delta|amount|balance|bonus|chip|cap|limit|max|min|reward|prize|jackpot"
                     r"|rand|shuffle|deck|shoe|hole|seed|winner|result|secret|wallet|ledger|grant|revoke|role|auth|uid|user_id|session|human|door|allowed|require"
                     r"|insert|delete|truncate|drop|alter|execute|copy|http|net|vault|pg_|dblink|current_setting|set_config)\w*", re.I)
SQL_CLOSED = re.compile(r"(apply|take_bet|require|allowed|standing|door|human|arrest|escape|seiz|lord|diamond|tier|pct|promo|offer|giveaway|daily|jackpot|rand|shuffle|bug|cheat"
                        r"|odds|sports|mkt|cash|title|vip|vegas|evil|tenm|club|broke|welcome|enter|admin|heist|nye|bowl|resolve|settle|pay|name|phrase"
                        r"|secure|stake|riding|_cap|_cfg|_jp_|multiplier|_rob|future|custody|price|equity"
                        # what a card, a hand, a line or a number is worth
                        r"|_value|_count|_soft|_natural|_total|_rank|_key|_row|_coin|_strip|_window|_line_win|_eval|_cover|_red|_frac|_prop|_norm|_pots|_can|_split|_pp|_t3"
                        r"|_draw|dealer_play|_play$|_net|_black|_high|_place|_finish|_spin|_rules|_view_cards)")
FUNC = re.compile(r"create or replace function (?:public\.)?(?P<name>casino_[a-z0-9_]+)\s*(?P<head>\(.*?)\bas\s*(?P<tag>\$[a-z_]*\$)(?P<body>.*?)(?P=tag)\s*;", re.I | re.S)


def squash(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


def functions(sql: str) -> dict[str, tuple[str, str]]:
    """name + arguments -> (everything before the body, body)"""
    out = {}
    for m in FUNC.finditer(sql):
        head = squash(m["head"]).lower()
        out[m["name"].lower() + head.split(" returns ")[0].rstrip()] = (head, m["body"])
    return out


def latest(migrations: Path) -> dict[str, tuple[str, str]]:
    out: dict[str, tuple[str, str]] = {}
    for f in sorted(migrations.glob("*.sql")):
        if f.name != Path(FIX_SQL).name:
            out.update(functions(f.read_text()))
    return out


def names(sql: str) -> list[str]:
    return sorted({m["name"].lower() for m in FUNC.finditer(sql)})


def unsorted(line: str) -> str:
    """A list's order alone isn't about money. (With a limit it picks who's in, so that stays.)"""
    return line if re.search(r"\blimit\b", line, re.I) else re.sub(r"\border by [\w.]+( (asc|desc))?(?=\s*[),;]|$)", "order by", line, flags=re.I)


def check_sql(sql: str, migrations: Path) -> str | None:
    if STRANGE.search(sql) or len(sql) > 60_000:
        return "strange text in the SQL"
    bare = FUNC.sub("", sql)
    if re.sub(r"--[^\n]*", "", bare).strip():
        return "SQL that isn't replacing a casino function"
    new = functions(sql)
    if not new or len(new) != len(FUNC.findall(sql)):
        return "no function in the SQL"
    old = latest(migrations)
    for key, (head, body) in new.items():
        name = key.split("(")[0]
        if SQL_CLOSED.search(name):
            return f"{name} is about money, odds or who gets in"
        if key not in old or old[key][0] != head:
            return f"{name} is new or its declaration changed"
        a, b = ([unsorted(squash(x)) for x in t.splitlines() if x.strip()] for t in (old[key][1], body))
        for line in difflib.ndiff(a, b):
            if line[:2] in ("+ ", "- ") and SQL_BAD.search(re.sub(r"--.*", "", line[2:]) if "'" not in line else line[2:]):
                return f"{name}: a changed line is about money, luck or access"
    return None


def files(patch: str) -> dict[str, list[str]]:
    """path -> changed lines ('+...' / '-...') from `diff -ruN base work`. Raises ValueError if it can't tell."""
    out: dict[str, list[str]] = {}
    path, prev, left = None, "", (0, 0)
    for line in patch.split("\n"):
        if line.startswith("\\"):      # "\ No newline at end of file"
            continue
        if left != (0, 0):
            if line[:1] not in ("+", "-", " ", ""):
                raise ValueError("odd patch")
            if line[:1] in ("+", "-"):
                out[path].append(line)
            left = (left[0] - (line[:1] != "+"), left[1] - (line[:1] != "-"))
            if min(left) < 0:
                raise ValueError("odd patch")
        elif line.startswith("--- "):
            prev = line[4:].split("\t")[0]
        elif line.startswith("+++ "):
            path = line[4:].split("\t")[0]
            if not (prev.startswith("base/") and path == "work/" + prev[5:]) or not re.fullmatch(r"[\w./-]+", path) or ".." in path:
                raise ValueError("odd path")
            path = path[5:]
            if path in out:
                raise ValueError("odd patch")
            out[path] = []
        elif line.startswith("@@ "):
            m = re.match(r"@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@", line)
            if not m or path is None:
                raise ValueError("odd hunk")
            left = (int(m[1] or 1), int(m[2] or 1))
        elif line and not line.startswith("diff "):
            raise ValueError("not a text change")
    if left != (0, 0):
        raise ValueError("odd patch")
    return out


def check(patch: str, base: Path) -> str | None:
    """None = an automatic fix may ship this. Otherwise the reason it may not."""
    try:
        changed = files(patch)
    except ValueError as e:
        return str(e)
    if not changed:
        return "nothing changed"
    if len(changed) > MAX_FILES or sum(len(x) for p, x in changed.items() if p != FIX_SQL) > MAX_LINES:
        return "too big for an automatic fix"
    for path, lines in changed.items():
        added = [x[1:] for x in lines if x[0] == "+"]
        if path == FIX_SQL:
            why = "it takes lines out" if len(added) != len(lines) else check_sql("\n".join(added), base / "supabase/migrations")
            if why:
                return why
            continue
        if not ALLOWED.match(path) or CLOSED.match(path):
            return f"{path} is off limits"
        if not (base / path).is_file():
            return f"{path} is a new file"
        if len(lines) - len(added) > 60 + len(added):
            return f"{path}: mostly takes code out"
        before = (base / path).read_text()
        flat = squash(before)
        for line in added:
            if STRANGE.search(line) or len(line) > 2000:
                return f"{path}: strange text"
            for bad, what in JS_BAD:
                hits = {m.group(0).lower() for m in re.finditer(bad, line, re.I)}
                if hits and squash(line) not in flat and not was_there(line, lines, bad):
                    return f"{path}: {what}"
            for fn in re.findall(r"rpc\s*\(\s*['\"`]?([\w$.]*)", line):
                if not re.search(rf"rpc\s*\(\s*['\"`]?{re.escape(fn)}(?![\w$.])", before):
                    return f"{path}: calls a server function it didn't before"
    return None


def was_there(line: str, lines: list[str], bad: str) -> bool:
    """An edited line may keep what the line it replaces already had, no more of it."""
    count = lambda s: sorted(m.group(0).lower() for m in re.finditer(bad, s, re.I))
    return any(x[0] == "-" and count(x[1:]) == count(line) and difflib.SequenceMatcher(None, x[1:], line).ratio() > 0.6
               and all(a in x[1:] for a in re.findall(r"(?:https?|wss?):[^\s'\"`)]*", line)) for x in lines)


def private(text: str, words: list[str] = ()) -> str | None:
    """Something that must never leave this Mac in a public commit."""
    if re.search(r"[\w.+-]+@(?!example\.(com|invalid)\b)[\w-]+\.[a-z]{2,}", text, re.I):
        return "an email address"
    if re.search(r"(?<!\d)(\+?1[ .-]?)?\(?[2-9]\d{2}\)?[ .-]\d{3}[ .-]\d{4}(?!\d)", text):
        return "a phone number"
    if re.search(r"eyJ[\w-]{20,}|sbp_[0-9a-f]{20,}|sk-[\w-]{20,}|/Users/\w+", text):
        return "a key or a path on this Mac"
    for w in words:
        if len(w) > 3 and re.search(rf"(?<!\w){re.escape(w)}(?!\w)", text, re.I):
            return "a member's name"
    return None
