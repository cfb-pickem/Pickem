# Product principles

What this is for and the calls Charlie has already made, so nobody has to ask twice or undo one by accident. How
things work lives in the linked docs. Look and feel: [DESIGN.md](DESIGN.md). Threat model: [SECURITY.md](SECURITY.md).

**Who it's for:** one private college football pick'em league of friends, mostly on iPhones and in one group text.

## The pick'em

- Everything is against the spread. "The whole league is about covering, we don't care who won."
- It has to be right and fair: money and bragging rights ride on lines, grading, standings, tiebreakers and playoffs.
  These are computed in the database, never by hand or by a model.
- Picks stay hidden until the site's own reveal, the first pool kickoff. The lock is earlier and isn't the reveal.
- Playoff odds weight each remaining game by its betting line, not 50/50.
- One rule, one place. Side contests reuse the pool's lock, reveal and line code ("reuse, don't diverge").
  Bowl Mania: [bowlmania.md](bowlmania.md).

## Picky, the league's bot

In this order: **answer the question and be reliable, then sound like a friend in the group text, then be funny.**
Never trade usefulness for a joke.

- Brains over speed. A slow right answer beats a fast wrong one; only timeouts and dropped replies block a release.
- Never invent. Numbers, records, lines and results come from code, and code checks the reply before it goes out.
- Runs free, on a local model, on his own. Claude is an optional, capped helper he never depends on:
  [picky-zero-maintenance.md](picky-zero-maintenance.md).
- He owns his posts: no preview or approval step. Safety comes from checks in code.
- Don't spam. Post caps and quiet hours hold, he quiets down in the offseason, and running bits are rationed.
- He replies only in the league's groups and to people he knows.
- Ideas already tried and dropped: [picky-tried-ledger.md](picky-tried-ledger.md). Read it before proposing one.

## The casino

- Play money for every league member. It never touches picks, standings or points.
- It should feel like sitting at a real casino with friends: dealers, shared tables, a readable pace, results you get
  to see, one tap to join someone.
- Fair by construction: the server draws every outcome and the page only shows it.
- Free chips stay modest, all from one budget. Offers can be claimed any time; a clock starts only after the claim.
- The commissioner can win or lose the crown like anyone else, with no edge.
- Rules and mechanics: [casino.md](casino.md).

## How we ship

- New features aren't announced to the group until Charlie says go.
- Small visual tweaks go out fast. Money, privacy, league data and Picky get the full
  [verify](../.claude/skills/verify/SKILL.md) pass.
- Prefer code and a scheduled job over a model call, and an off switch over a rewrite.
- $0 running cost: free tiers and the Mac. Don't propose paid plans.
- When something breaks, fix it without waiting to be told.
