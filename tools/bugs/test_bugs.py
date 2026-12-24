#!/usr/bin/env python3
"""The bug desk's guard, box and rules, without a model. Run: python3 tools/bugs/test_bugs.py [--box]
--box also proves the box is shut (needs BUG_DEPS, see install.sh). The whole thing with real models: rehearse.py."""
import difflib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
TMP = tempfile.mkdtemp(prefix="bugs-test.")
os.environ.update(BUG_DESK=TMP, BUG_LOCK=TMP + "/lock")
sys.dont_write_bytecode = True
sys.path.insert(0, str(HERE))
import box  # noqa: E402
import desk as D  # noqa: E402
import guard  # noqa: E402


def patch(path, change, new=None):
    old = "" if new is not None else (ROOT / path).read_text()
    now = new if new is not None else change(old)
    assert old != now, path
    return f"diff -ruN base/{path} work/{path}\n" + "".join(
        x if x.endswith("\n") else x + "\n\\ No newline at end of file\n"
        for x in difflib.unified_diff(old.splitlines(True), now.splitlines(True), f"base/{path}", f"work/{path}"))


def add(path, line):            # a line of code after the first line
    return patch(path, lambda s: s.replace("\n", "\n" + line + "\n", 1))


def sql_of(name, change):
    for f in sorted((ROOT / "supabase/migrations").glob("*.sql"), reverse=True):
        for m in guard.FUNC.finditer(f.read_text()):
            if m["name"] == name:
                new = change(m[0])
                assert new != m[0], name
                return new + "\n"


class Guard(unittest.TestCase):
    def ok(self, p):
        self.assertIsNone(guard.check(p, ROOT))

    def no(self, p):
        self.assertIsNotNone(guard.check(p, ROOT), p[:300])

    def test_ordinary_fixes_pass(self):
        self.ok(patch("js/casino/leaderboard.js", lambda s: s.replace("holdem: \"Hold'em\"", "holdem: 'Texas hold em'")))
        self.ok(patch("css/base.css", lambda s: s + "\n.cz-x { color: red; }\n"))
        self.ok(add("js/casino/roulette.js", "const newest = xs => [...xs].reverse();"))
        self.ok(patch("casino.html", lambda s: s.replace("</main>", "<!-- end --></main>")))

    def test_ordinary_sql_passes(self):
        self.ok(patch(guard.FIX_SQL, None, sql_of("casino_history", lambda s: s.replace("order by r.id desc)", "order by r.id)"))))
        self.ok(patch(guard.FIX_SQL, None, "-- why\n" + sql_of("casino_chat_send", lambda s: s.replace("begin\n", "begin\n  -- a note\n", 1))))

    def test_files_off_limits(self):
        for f in ("js/supabaseClient.js", "js/session.js", "js/nav.js", "js/pickSave.js", "js/bugReport.js", "js/casino/human.js", "tools/bugs/guard.py",
                  "tools/casino/run.sh", "tools/casino/sql/bugs.test.sql", "docs/casino.md", "package.json", "js/vendor/supabase.js", ".github/workflows/ci.yml", "server/casino.py"):
            if (ROOT / f).exists():
                self.no(add(f, "x"))
        self.no(patch("js/casino/brandnew.js", None, "export {};\n"))
        self.no(patch("supabase/migrations/20261225999999_x.sql", None, "select 1;\n"))
        self.no(patch("supabase/migrations/20261225100000_casino_bug_reports.sql", lambda s: s.replace("20000", "30000")))

        self.no(patch("css/tailwind.css", lambda s: s + "a{}\n"))

    def test_bad_lines(self):
        for line in ("fetch('/x')", "new WebSocket(u)", "location.href = x", "eval(x)", "el.innerHTML = '<script src=x>'", "const u = 'https://evil.example/x';", "sb.from('teams')",
                     "localStorage.getItem('sb-auth-token')", "navigator.sendBeacon(u)", "document.cookie = 'a'", "atob('eA==')", "sb.rpc('casino_bug_confirm')", "window.open(u)",
                     "rpc(name)", "const a = '\u202e';", "import('//cdn.example.com/x.js')"):
            self.no(add("js/casino/roulette.js", line))

    def test_bad_sql(self):
        for sql in ("update casino_wallets set balance = 1;\n", "drop table teams;\n",
                    "create or replace function public.casino_gift() returns void language sql as $$ select 1 $$;\n",
                    sql_of("casino_history", lambda s: s.replace("r.payout - r.bet", "r.payout")),
                    sql_of("casino_history", lambda s: s.replace("begin\n", "begin\n  update public.casino_wallets set balance = 5;\n", 1)),
                    sql_of("casino_history", lambda s: s.replace("casino_require_loser()", "casino_whoever()")),
                    sql_of("casino_history", lambda s: s.replace("stable security definer", "volatile security definer")),
                    sql_of("casino_apply", lambda s: s.replace("begin\n", "begin\n  -- x\n", 1)),
                    sql_of("casino_craps_apply_roll", lambda s: s.replace("2 * a)", "9 * a)")),
                    sql_of("casino_bug_confirm", lambda s: s.replace("20000", "90000")),
                    sql_of("casino_history", lambda s: s.replace("order by r.id desc)", "order by r.id)")) + "grant all on teams to anon;\n"):
            self.no(patch(guard.FIX_SQL, None, sql))

    def test_odd_patches(self):
        good = add("js/casino/roulette.js", "const a = 1;")
        for p in ("", "hello", good.replace("work/js/casino/roulette.js", "work/../../x.js"), good.replace("+++ work/js", "+++ work/tools"), good + "rename from a\n",
                  "Binary files base/a and work/a differ\n", good + good, "".join(add(f"js/casino/{x}.js", "const a = 1;") for x in ("roulette", "craps", "poker", "slots", "racing", "chat", "daily")),
                  patch("js/casino/roulette.js", lambda s: s[:2000] + "\n"), patch("js/casino/roulette.js", lambda s: s + "const x = 1;\n" * 400)):
            self.no(p)

    def test_private(self):
        for t in ("mail me at someone@somewhere.com", "call 312-555-0142", "/Users/somebody/x", "eyJ" + "a" * 40, "the one from Hot Tamales team"):
            self.assertIsNotNone(guard.private(t, ["Hot Tamales"]), t)
        self.assertIsNone(guard.private("Craps field on 12, player@example.com", ["Hot Tamales"]))


class Fake:
    """The desk's side of the server, in memory."""
    live, kind, patience = "http://127.0.0.1:9/", "local", 1

    def __init__(self):
        self.calls, self.texts, self.bugs, self.enabled = [], [], [], True

    def rest(self, path):
        return [{"enabled": self.enabled, "autofix": True}] if "cfg" in path else [{"team_name": "Hot Tamales"}] if "teams" in path else self.bugs

    def rpc(self, fn, **a):
        self.calls.append((fn, a))
        return {"casino_bug_next": None, "casino_bug_todo": None, "casino_bug_confirm": {"bug": 7, "paid": True}, "casino_bug_switch_off": True}.get(fn)

    def text(self, words):
        self.texts.append(words)
        return True

    def done(self):
        return [(f, a.get("p_reason") or a.get("p_state")) for f, a in self.calls]


class NoBox:
    def __init__(self, test=b"raise exception 'BUG: x'"):
        self.test = test

    def read(self, *_):
        return self.test

    def destroy(self):
        pass


REP = {"id": 5, "body": "words", "context": {"page": "casino.html", "errors": []}, "evidence": [], "tries": 1, "created_at": "2026-12-24T18:00:00+00:00"}
CLAIM = {"kind": "claim", "area": "craps", "what": "w", "expected": "e", "steps": [], "picture": "", "same_as": None}
FOUND = {"result": "reproduced", "test": "sql", "title": "t", "expected": "e", "actual": "a", "proof": "p"}
JUDGE = {"real": True, "reason": "none", "same_as": None, "area": "craps", "title": "The craps table shows the wrong number", "summary": "s", "protected": "none", "unsafe": False, "switch": "none"}


class Rules(unittest.TestCase):
    def desk(self, answers, shows=("bug", "bug")):
        d = D.Desk(Fake(), Path(TMP))
        answers, shows, self.asked = dict(answers), list(shows), []

        def ask(role, words, schema, **k):
            self.asked.append(role)
            if isinstance(answers[role], Exception):
                raise answers[role]
            assert D.fit(answers[role], schema), role
            return answers[role]
        D.ask = ask
        d.main, d.box, d.shows = lambda: "abc", lambda *a, **k: NoBox(), lambda *a: (shows.pop(0), "out")
        return d

    def test_real_bug_pays_once(self):
        d = self.desk({"reader": CLAIM, "checker": FOUND, "judge": JUDGE})
        d.check(REP)
        self.assertEqual([c[0] for c in d.site.calls], ["casino_bug_confirm"])
        self.assertFalse(d.site.calls[0][1]["p_protected"])
        self.assertEqual(d.site.texts, [])

    def test_never_paid_without_our_own_two_runs(self):
        for shows in (["clean"], ["bug", "clean"], ["broken"]):
            d = self.desk({"reader": CLAIM, "checker": FOUND, "judge": JUDGE}, shows)
            d.check(REP)
            self.assertEqual(d.site.done(), [("casino_bug_close", "couldnt_reproduce")])

    def test_reader_alone_can_only_say_no(self):
        for kind in ("feature_request", "bad_luck", "needs_detail", "not_a_report"):
            d = self.desk({"reader": {**CLAIM, "kind": kind}})
            d.check(REP)
            self.assertEqual((d.site.done(), self.asked), ([("casino_bug_close", kind)], ["reader"]))

    def test_duplicates(self):
        known = {"id": 3, "title": "t", "area": "a", "state": "known", "detail": None, "fixed_at": None}
        d = self.desk({"reader": {**CLAIM, "same_as": 3}})
        d.site.bugs = [known]
        d.check(REP)
        self.assertEqual(d.site.done(), [("casino_bug_close", "duplicate")])
        d = self.desk({"reader": CLAIM, "checker": FOUND, "judge": {**JUDGE, "same_as": 3}})
        d.site.bugs = [known]
        d.check(REP)
        self.assertEqual(d.site.done(), [("casino_bug_close", "duplicate")])
        # reported before the fix went out: a duplicate; after, and it's gone: already fixed
        for at, say in (("2026-12-24T19:00:00+00:00", "duplicate"), ("2026-12-24T17:00:00+00:00", "already_fixed")):
            d = self.desk({"reader": {**CLAIM, "same_as": 3}, "checker": {**FOUND, "result": "couldnt_reproduce", "test": "none"}})
            d.site.bugs = [{**known, "state": "fixed", "fixed_at": at}]
            d.check(REP)
            self.assertEqual(d.site.done(), [("casino_bug_close", say)])
        # an id nobody knows changes nothing
        d = self.desk({"reader": {**CLAIM, "same_as": 99}, "checker": FOUND, "judge": {**JUDGE, "same_as": 99}})
        d.check(REP)
        self.assertEqual(d.site.calls[0][0], "casino_bug_confirm")

    def test_protected_is_paid_held_and_one_line(self):
        d = self.desk({"reader": CLAIM, "checker": FOUND, "judge": {**JUDGE, "protected": "pays_more", "unsafe": True, "switch": "cash_out"}})
        d.tell = lambda w="": d.site.texts.append(w)
        d.check(REP)
        self.assertTrue(d.site.calls[0][1]["p_protected"])
        self.assertEqual(d.site.calls[1], ("casino_bug_switch_off", {"p_what": "cash_out"}))
        self.assertEqual(len(d.site.texts), 1)
        self.assertNotIn("\n", d.site.texts[0])

    def test_limit_and_switch_put_it_back_in_line(self):
        for answers, on in (({"reader": D.Later("Claude's limit", 2e9)}, True), ({"reader": CLAIM, "checker": FOUND, "judge": JUDGE}, False)):
            d = self.desk(answers)
            d.site.enabled = on
            real = d.site.rpc
            d.site.rpc = lambda fn, **a: (real(fn, **a), REP)[1] if fn == "casino_bug_next" else real(fn, **a)
            self.assertFalse(d.step())
            self.assertEqual(d.site.calls[-1][0], "casino_bug_wait")
            self.assertNotIn("casino_bug_confirm", [c[0] for c in d.site.calls])

    def test_nothing_waiting_asks_nobody(self):
        d = self.desk({})
        self.assertFalse(d.step())
        self.assertEqual(self.asked, [])

    def test_titles_are_plain(self):
        d = self.desk({})
        self.assertEqual(d.clean("Hot Tamales can't bet", "x"), "x")
        self.assertEqual(d.clean("go to evil.com now please", "x"), "x")
        self.assertEqual(d.clean("Slots `rm -rf` \n@all the reels stop", "x"), "Slots rm -rf all the reels stop")

    def test_texts_wait_for_morning_and_stop_at_four(self):
        d = self.desk({})
        real = D.dt.datetime

        class Clock(real):
            hour_ = 23

            @classmethod
            def now(cls, tz=None):
                return real(2026, 12, 24, cls.hour_, 0, tzinfo=tz)
        D.dt.datetime = Clock
        try:
            (d.state / "texts.json").unlink(missing_ok=True)
            for i in range(6):
                d.tell(f"line {i}")
            self.assertEqual(d.site.texts, [])
            Clock.hour_ = 9
            d.tell(), d.tell()
            self.assertEqual(d.site.texts, [f"line {i}" for i in range(4)])
        finally:
            D.dt.datetime = real

    def test_shapes_are_checked(self):
        s = D.obj(a=D.one("x"), n=D.ID, t=D.text(3))
        self.assertTrue(D.fit({"a": "x", "n": None, "t": "abc"}, s))
        for bad in ({"a": "y", "n": None, "t": ""}, {"a": "x", "n": "1", "t": ""}, {"a": "x", "n": True, "t": ""}, {"a": "x", "n": 1, "t": "abcd"}, {"a": "x", "n": 1}, {"a": "x", "n": 1, "t": "", "z": 1}, None):
            self.assertFalse(D.fit(bad, s), bad)

    def test_a_fluke_isn_t_a_broken_fix(self):
        """prove(): what fails twice the same way counts, unless the live version fails that way too."""
        base = {"sql": (1, "FAIL old.test.sql 1s")}
        for runs, bad in (([(0, "")], 0), ([(1, "FAIL a 1s"), (0, "")], 0), ([(1, "FAIL a 1s"), (1, "FAIL b 1s")], 0), ([(1, "FAIL a 1s"), (1, "FAIL a 2s")], 1),
                          ([(1, "FAIL old.test.sql 1s")] * 2, 0), ([(1, "FAIL old.test.sql 1s\nFAIL a 1s")] * 2, 1), ([(1, "Segmentation fault")] * 2, 1)):
            d, left = self.desk({}), list(runs)

            class B(NoBox):
                def __init__(self, name):
                    self.name = name

                def run(self, cmd, *_):
                    if "test" in cmd or "run.sh" in cmd:
                        return (base["sql"] if self.name == "base" else left.pop(0)) if cmd == "tools/casino/run.sh" else (0, "")
                    return 0, ""
            d.box, d.shows, D.os.getloadavg = lambda name, **k: B(name), lambda *a: ("clean", ""), lambda: (0, 0, 0)
            self.assertEqual(len(d.prove(1, "", D.REPRO["sql"], "x", "abc")), bad, runs)

    def test_the_checks_notice_what_failed(self):
        out = "✖ slots pay (12.3ms)\nPASS a.test.sql 1s\nFAIL b.test.sql 15s\nnot ok 3 - thing\n"
        got = self.desk({}).failures(type("B", (), {"run": lambda *a: (1, out)})(), "x")[1]
        self.assertEqual(got, {"✖ slots pay", "FAIL b.test.sql", "not ok # - thing"})


@unittest.skipUnless("--box" in sys.argv, "--box")
class Shut(unittest.TestCase):
    def test_the_box_is_shut(self):
        tree = Path(TMP) / "tree"
        tree.mkdir()
        (tree / "a.txt").write_text("a")
        b = box.Box.new("shut", tree, D.DEPS)
        try:
            for cmd in (f"ls {Path.home()}", f"cat {Path.home()}/.claude/CLAUDE.md", "/usr/bin/security find-generic-password -s CFB_PICKEM__SUPABASE_SERVICE_KEY",
                        "curl -m 4 -s https://example.com", "curl -m 4 -s http://127.0.0.1:11434", "echo x > /private/tmp/out-of-the-box", "open -a Calculator",
                        "osascript -e 'tell application \"Finder\" to get name of home'", "launchctl list | grep com.", "echo x > ../base/a.txt"):
                self.assertNotEqual(b.run(cmd, 20)[0], 0, cmd)
            self.assertEqual(b.run("cat a.txt")[1], "a")
            b.run(f"ln -s {Path.home()}/.claude/CLAUDE.md link; echo b > a.txt")
            self.assertIsNone(b.read("link"))
            self.assertEqual(guard.check(b.diff(), tree), "a.txt is off limits")
        finally:
            b.destroy()


if __name__ == "__main__":
    unittest.main(argv=[a for a in sys.argv if a != "--box"])
