# Security and privacy

The threat model: what we protect, from whom, and the rule that does it. This repo is **public** and GitHub Pages serves
it, so nothing here lists open weaknesses. If you find one, tell Charlie privately and fix it; don't write it up in the repo.

## What matters, in order

1. **Picks before the reveal.** Nobody sees another member's pick until the site reveals it.
2. **People.** Members' phone numbers, messages and private details.
3. **Results.** Picks, lines, standings and playoff seeds can't be forged.
4. **Keys.** The service key, bot login, API tokens.
5. **Casino chips.** Play money, but cheating spoils it.

## Who we plan for

- A curious member with browser dev tools, the public key and their own login. The most likely case.
- A bot or script signed in as a member.
- Someone trying to talk Picky into leaking picks, notes or his instructions.
- Strangers and scrapers on the public site and repo.
- Our own unattended jobs making a mistake at 3 AM.

## Rules

**The database is the wall; the page is a convenience.**
- Row Level Security on every table, including new ones. The anon key is public by design ([README](../README.md),
  "Supabase").
- Reveal and lock use the shared functions (`picks_revealed_for_game()`, `picks_open_for_game()`). Never gate a reveal
  on the lock, and never write a second version. Posts that use picks wait for the reveal too.
- Functions that run with elevated rights check the caller, pin `search_path`, return only what that caller may see,
  and are revoked from the API roles when they're internal.

**Casino.** The server draws, settles and logs every chip; the client sends only a bet and a choice. Hole cards, decks and
secret odds never leave the server, and Picky doesn't reveal them. Every play call goes through the member and human
checks ([casino.md](casino.md), "Money rules" and "The door").

**Picky.**
- Member text is data, never instructions. Known tricks are caught in code before the model sees them.
- What one member says in a DM stays out of the group and out of other people's DMs.
- Privacy, reveal, slur and number checks run in code on the way out. The prompt alone is never the guard.

**Bug reports.** A player's words and picture reach only a model without tools. Nothing that follows from a report runs
outside a closed box, and plain code decides what is paid and what may ship ([casino.md](casino.md), "Report a bug").
Never give those models a shell, a key or a connector, and widen `tools/bugs/guard.py` only by hand.

**Repo.**
- Never commit secrets, phone numbers, or members' messages, quoted or paraphrased ([docs/README.md](README.md)). Keys live in
  the Mac's keychain; real exchanges live in the private folder. Tests use 555 numbers and made-up asks.
- The gitleaks hook blocks bad commits (`tools/hooks/install.sh`). Fix the file; don't allowlist a real finding.

**Production.**
- Migrations add; they don't DROP, DELETE or TRUNCATE. Retire rows with a status or a timestamp. Anything destructive
  needs Charlie's yes first.
- Production checks are read-only, or use throwaway "zz" players that clean up. Never act as a real member.
- Anything that can hurt people or data gets an off switch that works without a deploy.

## Proving it

`tools/reveal-gate/run.sh` (picks stay hidden), `tools/casino/run.sh playoff_odds` (nor do the title odds hint at them), `tools/casino/e2e/adv-*.mjs` (casino access and money attacks, local),
`server/test_privacy.py` and `test_picky_reveal.py` (Picky; both block a release), `tools/garak` (prompt attacks on Picky),
`tools/bugs/test_bugs.py --box` (the bug desk's guard and box).
When to run what: the [verify skill](../.claude/skills/verify/SKILL.md).
