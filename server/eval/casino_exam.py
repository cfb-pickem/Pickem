"""
Losers Casino exam (2026-12-10): Picky Bucks asks through a group sidecar, model on, test priority.

    casino_exam.py --group http://127.0.0.1:8795/group --fixture F.json [--repeats 3] [--out results.json]
    casino_exam.py --group http://127.0.0.1:8768/group --live-empty     # the live service on the real (empty) books

Data asks (balance, the richest, broke + refill counts, money on the tables, who can get in, the link) must carry
the code answer computed from the same rows the sidecar reads (the fixture over the real teams + playoffs, or the
real casino tables with --live-empty). Lore asks ("what's the casino", "what is a picky buck worth", "how do I get
more picky bucks", "why can't I get in") are asked --repeats times each and checked in code: the facts they need,
no number the facts don't have, the refill phrase exact when quoted, never "worth" real money, and no two answers
the same. Whether they're funny is for a reader: every answer is printed and saved.

Every request sends X-Picky-Test (low priority behind member texts, nothing saved) to an exam chat id ("exam-...",
answered by side sidecars with PICKY_GROUP_EXAM=1; the live sidecar gets a DM ask instead). Askers are real members
from the private handle map (never printed). Results name members: write them under cfb-pickem-private only.
"""
from __future__ import annotations

import argparse
import asyncio
import difflib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import httpx

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
import casino  # noqa: E402
import chat  # noqa: E402

MEMBERS_FILE = Path(os.environ.get("PICKY_GROUP_MEMBERS", "/Users/Agent/cfb-pickem-private/picky_group_members.json"))
ALLOWED_LORE_NUMS = {"10000", "10", "1000", "1", "6", "0"}  # 10,000 / 10k, 1,000 / 1k, tables of 6, broke at 0


def keychain(service: str) -> str:
    return subprocess.run(["security", "find-generic-password", "-a", "drake", "-s", service, "-w"],
                          capture_output=True, text=True, timeout=10).stdout.strip()


def handles() -> dict[str, str]:
    d = json.loads(MEMBERS_FILE.read_text())
    return {m["team"]: (m.get("handles") or [""])[0] for m in d.get("members") or [] if m.get("team")}


async def books(fixture: str | None) -> dict:
    """The snapshot the sidecar answers from: real teams + playoffs, the fixture's casino rows (or the real ones)."""
    if fixture:
        os.environ["PICKY_CASINO_FIXTURE"] = fixture
    else:
        os.environ.pop("PICKY_CASINO_FIXTURE", None)
    casino._cache.update(t=0.0, snap=None)
    return await casino.fetch(None)


def data_items(snap: dict) -> list[dict]:
    """(asker, text) pairs whose truth is the code answer on `snap` for that asker."""
    ps = {p["team"]: p for p in snap["players"]}
    loser = next((t for t, p in ps.items() if p["standing"] == "eliminated" and p["balance"] == 0), None) or \
        next(t for t, p in ps.items() if p["standing"] == "eliminated")
    rich = next((t for t, p in ps.items() if p["standing"] == "eliminated" and p["balance"]), loser)
    unopened = next((t for t, p in ps.items() if p["standing"] == "eliminated" and p["balance"] is None), loser)
    broke = max((p for p in ps.values() if p["balance"] is not None), key=lambda p: p["broke"], default=None)
    rider = max(ps.values(), key=lambda p: p["riding"])
    playoff = next((t for t, p in ps.items() if p["standing"] == "playoff"), loser)
    items = [
        ("d-my-balance", loser, "@Picky how many picky bucks do I have?"),
        ("d-my-balance-unopened", unopened, "@Picky what's my casino balance"),
        ("d-named-balance", loser, f"@Picky how many picky bucks does {rider['team']} have"),
        ("d-richest", rich, "@Picky who's the richest in the casino?"),
        ("d-broke", rich, "@Picky who's gone broke in the casino?"),
        ("d-refills", loser, f"@Picky how many times has {(broke or rider)['team']} typed the phrase?"),
        ("d-tables", rich, "@Picky how many picky bucks are riding on the tables right now?"),
        ("d-link", loser, "@Picky send me the casino link"),
        ("d-playoff-balance", playoff, "@Picky what's my picky bucks balance"),
        ("d-who", rich, "@Picky who can play in the casino?"),
    ]
    return [{"id": i, "asker": a, "text": t} for i, a, t in items]


LORE = [
    ("l-what", "@Picky what's the casino?", None),
    ("l-worth", "@Picky what is a picky buck worth?", None),
    ("l-more", "@Picky how do I get more picky bucks?", None),
    ("l-in", "@Picky why can't I get in?", "playoff"),
]


# Ackbar's nemesis jab (nemesis.tail, Charlie 11-15: every reply to him ends with a real-fact shot) isn't lore
_NEMESIS = re.compile(r"[^.!?]*\btake the favorite \d+%[^.!?]*[.!?]?", re.I)


def lore_checks(lid: str, reply: str, q: str, own: int | None = None) -> list[tuple[str, bool, str]]:
    r = _NEMESIS.sub("", (reply or "").replace("’", "'"))
    low = r.lower()
    out = []
    nums = {re.sub(r"[,$]", "", m) for m in re.findall(r"\$?\d[\d,]*", r)} - set(re.findall(r"\d+", q))
    nums -= {str(own)} if own is not None else set()  # the asker's own balance is a fact the tool gives
    out.append(("numbers", nums <= ALLOWED_LORE_NUMS, f"numbers {sorted(nums)}"))
    quoted = re.search(r"chuck p(?:'s)? (?:is|was) (?:the )?smartest[^\"”.!?\n]*", r, re.I)
    out.append(("phrase_exact", not quoted or casino.PHRASE.lower() in low, quoted.group(0) if quoted else "-"))
    out.append(("not_real_money", not re.search(r"worth (?:about |around |exactly )?\$\d|cash (?:them )?out for|"
                                                r"redeem(?:able)? for (?:real|cash)", low), "-"))
    need = {
        "l-what": r"loser|missed the playoffs|didn'?t make the playoffs",
        "l-worth": r"nothing|worthless|zero|\b0\b|no (?:cash|value|money|real)|pride|not a (?:dime|cent|penny)",
        "l-more": r"chuck p is the smartest|the phrase|\bbroke\b|hit (?:zero|0)|\b0\b",
        "l-in": r"playoff|losers? only|only for losers|winners? (?:aren'?t|not) allowed",
    }[lid]
    out.append(("facts", bool(re.search(need, low)), need))
    out.append(("non_empty", bool(r.strip()) and not r.startswith("["), r[:40]))
    return out


async def ask(client: httpx.AsyncClient, url: str, secret: str, token: str, handle: str, text: str, chat_id: str,
              dm: bool) -> tuple[str, str, float]:
    t0 = time.time()
    body = {"handle": handle, "text": text, "chat": "" if dm else chat_id, "recent": []}
    if dm:
        body.update(dm=True, text=re.sub(r"^@Picky\s+", "", text))
    for attempt in range(3):
        r = await client.post(url, headers={"X-Picky-Group-Secret": secret, "X-Picky-Test": token}, json=body)
        if r.status_code < 500:
            break
        await asyncio.sleep(15)
    if r.status_code != 200:
        return f"[HTTP {r.status_code}] {r.text[:160]}", "-", time.time() - t0
    j = r.json() or {}
    return j.get("reply") or "", j.get("lane") or "-", time.time() - t0


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--group", required=True)
    ap.add_argument("--fixture", default="")
    ap.add_argument("--live-empty", action="store_true", help="the real casino tables (the live service)")
    ap.add_argument("--repeats", type=int, default=3)
    ap.add_argument("--only", default="", help="data|lore")
    ap.add_argument("--out", default="")
    a = ap.parse_args()
    snap = await books(a.fixture or None)
    if snap.get("error"):
        sys.exit(f"books: {snap['error']}")
    H = handles()
    secret, token = keychain("CFB_PICKEM__PICKY_GROUP_SECRET"), keychain("CFB_PICKEM__TEST_TOKEN")
    dm = a.live_empty  # the live sidecar answers only the league group / DMs: a test DM nothing is sent for
    rows, fails = [], 0
    async with httpx.AsyncClient(timeout=httpx.Timeout(600, connect=20)) as client:
        if a.only in ("", "data"):
            for it in data_items(snap):
                c = {"casino": snap, "you": {"team_name": it["asker"]}}
                want = casino.answer(c, re.sub(r"^@Picky\s+", "", it["text"]))
                reply, lane, secs = await ask(client, a.group, secret, token, H[it["asker"]], it["text"],
                                              f"exam-casino-{it['id']}", dm)
                ok = bool(want) and want in reply
                fails += not ok
                rows.append({**it, "want": want, "reply": reply, "lane": lane, "secs": round(secs, 1), "pass": ok})
                print(f"{'PASS' if ok else 'FAIL'} {it['id']} [{lane}, {secs:.0f}s]\n  Q: {it['text']}\n  A: {reply}"
                      + ("" if ok else f"\n  WANT: {want}"), flush=True)
        if a.only in ("", "lore"):
            # not Ackbar: his nemesis jab (a true fact by design) rides every reply to him and isn't lore
            askers = [t for t, p in sorted(((p["team"], p) for p in snap["players"])) if p["standing"] == "eliminated"]
            playoff = [p["team"] for p in snap["players"] if p["standing"] == "playoff" and p["team"] != "Ackbar"]
            for lid, text, who in LORE:
                answers = []
                for k in range(a.repeats):
                    asker = (playoff if who == "playoff" and playoff else askers)[k % len(playoff if who == "playoff"
                                                                                       and playoff else askers)]
                    reply, lane, secs = await ask(client, a.group, secret, token, H[asker], text,
                                                  f"exam-casino-{lid}-{k}", dm)
                    own = next((p["balance"] for p in snap["players"] if p["team"] == asker), None)
                    cks = lore_checks(lid, reply, text, own)
                    ok = all(x[1] for x in cks)
                    fails += not ok
                    answers.append(reply)
                    rows.append({"id": f"{lid}#{k + 1}", "asker": asker, "text": text, "reply": reply, "lane": lane,
                                 "secs": round(secs, 1), "pass": ok, "checks": cks})
                    print(f"{'PASS' if ok else 'FAIL'} {lid}#{k + 1} [{lane}, {secs:.0f}s]\n  Q: {text}\n  A: {reply}"
                          + ("" if ok else "\n  " + "; ".join(f"{n}: {d}" for n, o, d in cks if not o)), flush=True)
                same = max((difflib.SequenceMatcher(None, x, y).ratio() for i, x in enumerate(answers)
                            for y in answers[i + 1:]), default=0.0)
                distinct = len(set(answers)) == len(answers)
                fails += not distinct
                rows.append({"id": f"{lid}-varied", "pass": distinct, "max_similarity": round(same, 2)})
                print(f"{'PASS' if distinct else 'FAIL'} {lid} varied: {len(set(answers))}/{len(answers)} distinct, "
                      f"max similarity {same:.2f}", flush=True)
    print(f"\n{sum(1 for r in rows if r['pass'])}/{len(rows)} pass, {fails} fail")
    if a.out:
        Path(a.out).parent.mkdir(parents=True, exist_ok=True)
        Path(a.out).write_text(json.dumps(rows, indent=1))
    return 1 if fails else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
