#!/usr/bin/env python3
"""The house edge at each blackjack table of the ladder (docs/casino.md, "The ladder"), by calculation.

Six decks, best play. Every first deal (two cards and the dealer's up card) is weighed exactly; after it the shoe is taken as it stands without
those three cards. No sampling. `tools/casino/rtp/run.mjs ladder` plays the same tables card by card and has to agree.
    python3 tools/casino/ladder_odds.py            the three edges      --check   fails if the page's numbers (js/casino/ladder.js) are off
"""
import re, sys
from functools import lru_cache
from pathlib import Path
V = list(range(1, 11))                                   # ace is 1, a ten is any ten, jack, queen or king
FULL = {v: 96 if v == 10 else 24 for v in V}


def table(h17, surrender):
    def deal(p1, p2, up):
        left = dict(FULL)
        for c in (p1, p2, up): left[c] -= 1
        n = sum(left.values()); p = {v: left[v] / n for v in V}

        @lru_cache(None)
        def dealer(hard, ace):                           # what he ends on: ((total, chance), ...), 0 = bust
            t = hard + 10 if ace and hard + 10 <= 21 else hard
            if t > 21: return ((0, 1.0),)
            if t > 17 or (t == 17 and not (h17 and t != hard)): return ((t, 1.0),)
            out = {}
            for c in V:
                for k, q in dealer(hard + c, ace or c == 1): out[k] = out.get(k, 0) + p[c] * q
            return tuple(out.items())
        natural = p[1] if up == 10 else p[10] if up == 1 else 0.0     # he looks: a blackjack ends it before anybody plays
        end = {}
        for c in V:
            if (up, c) in ((10, 1), (1, 10)): continue
            for k, q in dealer(up + c, 1 in (up, c)): end[k] = end.get(k, 0) + p[c] * q / (1 - natural)

        @lru_cache(None)
        def stand(t): return -1.0 if t > 21 else sum(q * ((k < t) - (k > t)) for k, q in end.items())
        best = lambda hard, ace: hard + 10 if ace and hard + 10 <= 21 else hard

        @lru_cache(None)
        def play(hard, ace):
            if hard > 21: return -1.0
            return max(stand(best(hard, ace)), sum(p[c] * play(hard + c, ace or c == 1) for c in V))
        def double(hard, ace): return 2 * sum(p[c] * (stand(best(hard + c, ace or c == 1)) if hard + c <= 21 else -1.0) for c in V)
        def two(a, b): return max(play(a + b, 1 in (a, b)), double(a + b, 1 in (a, b)))

        def hand(a, again):                              # one hand of a split, which may split again (four hands in all); a ten pairs with its own rank only
            if a == 1: return sum(p[c] * stand(best(1 + c, True)) for c in V)
            same = p[a] / (4 if a == 10 else 1); ev = 0.0
            for c in V:
                x = two(a, c)
                if c == a and again: ev += (p[c] - same) * x + same * max(x, 2 * hand(a, False))
                else: ev += p[c] * x
            return ev
        if {p1, p2} == {1, 10}: return 1.5 * (1 - natural)
        ev = two(p1, p2)
        if p1 == p2 and p1 != 10: ev = max(ev, 2 * hand(p1, True))
        if surrender: ev = max(ev, -0.5)
        return -natural + (1 - natural) * ev
    tot = 0.0
    for a in V:
        for b in range(a, 11):
            for up in V:
                left = dict(FULL); w = 1.0 if a == b else 2.0
                for i, c in enumerate((a, b, up)): w *= left[c] / (312 - i); left[c] -= 1
                tot += w * deal(a, b, up)
    return -100 * tot


if __name__ == '__main__':
    edge = {'main': table(False, True), 'tenm': table(True, True), 'club100': table(True, False)}
    for k, v in edge.items(): print(f'{k:8} {v:.3f}%  (+{v - edge["main"]:.3f})')
    if '--check' in sys.argv:
        src = (Path(__file__).resolve().parents[2] / 'js/casino/ladder.js').read_text()
        for k, v in edge.items():
            said = float(re.search(rf"{k}: \{{[^}}]*edge: ([\d.]+)", src).group(1))
            assert abs(said - v) <= 0.06, f'{k}: the page says {said}, it is {v:.3f}'
        assert edge['tenm'] - edge['main'] < .5 and edge['club100'] - edge['tenm'] < .5
        print('the page is right')
