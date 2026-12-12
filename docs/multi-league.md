# Multi-league

The site and Picky can run more than one pick'em league. Today's league becomes **league 1** and nothing about it
changes. Everything is **off** until three switches are flipped (see "Turning it on"), so this branch can be merged
any time without a visible change.

## Architecture

### Data (Supabase, one project for every league)

| Piece | What it is |
|---|---|
| `leagues` | one row per league: `slug` (the web address), `name`, `commissioner_user_id`, `public_read`, `rules` / `payouts` / `settings` (jsonb). League 1 is `id 1, slug main`, public, every feature on. |
| `league_members` | `(league_id, user_id)`, `team_id`, `role` member / commissioner / bot. How leagues 2+ know who is in them. |
| `league_invites` | invite codes: `max_uses`, `expires_at`, `revoked`. Only the league's commissioner can see or make them. |
| `league_id` column | on every league-scoped table: `teams, picks, playoffs, playoff_autopilot(_log), reveal_overrides, slots_jackpot, blackjack_hands, blackjack_weeks, picky_pick_blurbs, site_flags` and the casino tables. `NOT NULL DEFAULT 1`, so every existing row and every existing insert is league 1. |
| shared | `all_games` (the weekly slate and lines), logos, scores. Every league picks the same games. |

League 1 still knows its members through `teams.user_id` (unique per user, so it can't hold a second league's
team). Leagues 2+ use `league_members`; their teams have `user_id` empty. `owns_team()` accepts either.

**RLS.** The new policies are `AS RESTRICTIVE`: they AND with the existing ones, so they can only take access away.
For league 1 the rows anyone can see are exactly what they saw before (checked in the isolation test). For other
leagues:

- a league is readable by its members, or by anyone if its commissioner made it public (`public_read`);
- picks stay hidden until kickoff for **everyone**, the commissioner included (league 1's commissioner exemption is
  league 1 only). A commissioner fixes a pick with the `league_set_pick` RPC, which checks the slate and the sides
  without showing anyone's picks;
- members can't claim teams, use the slots, or write playoff rows in a league whose feature flag is off.

**Features** (`leagues.settings.features`): `claim_teams, slots, playoffs, blackjack, casino, picky_player`.
League 1 has all of them; a new league has none. Only the operator can change them (the commissioner's
`update_league` keeps them as they were).

**RPCs** (all `security definer`, all check the caller): `create_league`, `create_league_invite`,
`revoke_league_invite`, `invite_preview`, `join_league`, `update_league`, `league_set_pick`, `my_leagues`,
`league_pick_progress`, `league_submission_status`. League 1's `pick_progress` / `submission_status` /
`playoff_compute` are now explicitly league 1.

Migrations, all additive (no DROP, DELETE or TRUNCATE):

1. `20261212120000_leagues.sql`: tables, the `league_id` columns, helper functions, triggers that copy
   `league_id` from `team_id` on insert.
2. `20261212120100_leagues_rls.sql`: the restrictive policies plus read policies for the new tables.
3. `20261212120200_leagues_rpcs.sql`: the RPCs, plus `site_flags.leagues_self_serve = false`.
4. `20261212120300_leagues_scope_league_one.sql`: league 1's progress, status and playoff functions.

### Site

- `js/league.js` resolves the league from `?league=<slug>` (or `/l/<slug>/<page>`, which `404.html` forwards),
  else the last league picked on that device, else league 1. Old links have no `?league=` and stay on league 1.
- `scopeClient()` wraps the Supabase client: every read, update or delete of a league-scoped table gets
  `league_id = <this league>`; "my team" lookups in leagues 2+ come from `my_leagues()`; the progress/status RPCs go
  to their `league_` versions. No page had to change its queries.
- League-1-only parts (slots lever, jackpot meter, blackjack, casino and commissioner links) hide in other leagues
  through `<html class="lg-other lg-no-slots ...">`.
- `league.html`: your leagues, join with a code, start a league, and for a league's commissioner: members, invite
  links, and the rules editor (buy-in, 2nd/3rd payout, tiebreakers, notes, public or private). League Info
  (`cfb-genius.html`) shows that league's rules from config.
- The nav gets a league switcher once someone is in more than one league.

### Picky

- `server/leagues.py`: the registry (a **private** file, `cfb-pickem-private/leagues/leagues.json`), the
  per-request league (a contextvar), `scope()` (the same league filter on every PostgREST read), and the
  **house bits**: everything specific to league 1 (the leader rider, member bits, burn book, member memory, opinions,
  DM memes, beef, casino, slots, blackjack, playoffs, Picky's own picks, group posts). League 1 has all of them; a new
  league gets only what its registry entry lists (`bits`), so by default it gets a neutral Picky with the same brain
  and rails.
- Which league a message belongs to: a group text goes by the chat it came from (`group_guids`), a DM by the sender's
  handle (each league's members file), the site's chat box by the page's league (`league_id` in the request). A
  league Picky doesn't serve gets a 404, never league 1's answer.
- Rules: league 1 keeps `league_rules.md`. Another league's digest is built from the same engine facts with that
  league's buy-in, payouts, tiebreakers and notes (`league_rules.league_text`). The site's copy (`leagues.rules`) wins
  over the registry's and is re-read every 5 minutes.
- Group texts build their context as Picky's bot account, so **Picky's account must be a `league_members` row
  (role `bot`) in every league it serves**, or it sees nothing there.

### Tests

- `tools/leagues/test_isolation.sh`: runs the four migrations inside one transaction on a scratch database, makes a
  fake league 1 plus leagues B and C, runs about 57 checks and rolls back. Covers: league 1 identical before and after
  for anon, member and commissioner; B can't see A's teams, picks or invites (and the other way round); no claiming,
  slots or playoff writes in B; feature flags can't be changed by a commissioner; `league_set_pick`.
  `tools/leagues/test_isolation.sh postgresql://...` against a local stack (`supabase start`). Never production.
- `server/test_leagues.py`: Picky with a fake league B. Off = no change; routing by chat and handle; every
  league-table read filtered; B's context holds only B's teams and picks (and league 1's only league 1's); house bits,
  leader and league-1 rules stay out of B; payouts from B's config.
- `tools/leagues/league-scope.test.mjs`: the site's filter on the real supabase-js bundle (off = untouched; on =
  filtered, "my team" via `my_leagues`, league RPCs; old links = league 1).

## Turning it on

Order matters. Each step is safe on its own.

1. **Merge** the branch. Still off: `LEAGUES_ON = false` in `js/league.js`, `"enabled": false` in the registry.
2. **Apply the four migrations** to production with the Supabase CLI (`supabase db query --linked --yes -f <file>` per
   file, in order, then `supabase migration repair --status applied <version>`), the same way the casino migrations went in.
   Don't use the Supabase connector. Then run `tools/leagues/test_isolation.sh` against a local stack once more if
   anything changed in between.
3. **Re-verify Picky's rules.** The migrations change fingerprints of `playoff_compute`, `playoff_pick_blocked` and
   the picks/teams/playoffs policies, so the rules watcher flags those sections until it re-checks them:
   `cd server && ./.venv/bin/python3 -I league_rules.py --check`. Until it does, Picky hedges on those rules (it
   never states stale ones).
4. **Release Picky** the normal way (`release.sh`). `server/leagues.py` with the registry off is a no-op.
5. **Switch it on:** `"enabled": true` in `cfb-pickem-private/leagues/leagues.json` (Picky reads it live), and
   `LEAGUES_ON = true` in `js/league.js` (commit + push = deploy).
6. Optional: let anyone start a league: `update site_flags set enabled = true where name = 'leagues_self_serve'`
   (until then only league 1's commissioner can create leagues; joining by invite works either way).

To turn it off again: `LEAGUES_ON = false`, `"enabled": false`. The data stays; league 1 is unaffected either way.

## Adding a league

1. The commissioner signs in, opens **Leagues**, and starts one (name, web address, their team name). They land in
   their league and get a commissioner panel: invite links, rules, public/private.
2. They send invite links (`league.html?code=...`). Members sign up or sign in, pick a team name, and they're in.
3. For Picky in that league (operator, about 10 minutes):
   - add Picky's bot account to the league: `insert into league_members (league_id, user_id, role) values (<id>,
     <Picky's user id>, 'bot')` with the service key or the SQL editor;
   - copy `_template_new_league` in the private registry: id and slug from the site, its group chat guid, a
     `<slug>-members.json` (handle -> team, like `picky_group_members.json`), and any bits it should get;
   - add Picky's iMessage account to the group chat.
   Without step 3 the league still works on the site; Picky just isn't in it.

## What a second league costs

- **Supabase:** nothing extra. One project, one league is about 65 MB of the free tier's 500 MB; dozens of small
  leagues fit.
- **GitHub Pages:** nothing.
- **Picky's brain is one local model on the Mac mini** (one model in memory at a time; the two candidate models don't
  fit together). Every league shares it through the same queue. Today's league: about 2 organic asks a day off-peak,
  reply p50 about 30 s and p90 about 110 s on Saturdays. A small league roughly doubles Saturday-peak demand per
  10-15 active members. Rough capacity: **3 to 5 more small leagues** before Saturday waits get noticeably longer;
  past that, either a second machine or a cloud model for the overflow (a small hosted model would be a few dollars
  per league per season, but it means league texts leave the Mac, which is a policy call).
- **Claude-written extras** (dossiers, hot takes, weekly posts) run on a personal plan and stay league 1's. Other
  leagues get the code-built answers only.
- **iMessage:** one Apple ID serves every group. More groups and more volume raise the chance Apple flags the
  account, and if it's flagged league 1's Picky goes dark too (see below).

## Not built yet (phase 2)

- **Custom slates.** Every league picks the shared weekly slate. A league with its own games needs a
  `league_games` table and a commissioner slate editor.
- **Playoffs, the casino, slots and blackjack per league.** Their data is keyed for one league
  (`playoffs (season, seed)`, `playoff_autopilot` by season, casino wallets by user, `teams.user_id` unique).
  Making them per league means swapping those unique keys, which needs `DROP CONSTRAINT`: a deliberate, reviewed
  migration, not part of this additive one.
- **Group posts** (weekly nudges, recaps, bowl quiz, voice posts) are league 1's only.
- **Member removal / leaving a league**, transferring commissioner, deleting a league.
- **Other formats**: straight-up picks, confidence points, different weekly counts.

## What it takes to sell it

- **Billing:** not built. Stripe Checkout per league per season, with `leagues.settings.paid_until` gating
  `create_league` and Picky.
- **Onboarding:** self-serve is behind `leagues_self_serve`; a landing page exists on the unpublished
  `picky-for-leagues` branch. Needs a short guided setup (rules template, invite step) and terms/privacy pages.
- **Chat outside iMessage:** most leagues live in GroupMe, Discord or WhatsApp. Each needs an adapter that feeds the
  same `/group` endpoint.
- **A separate Apple ID / macOS user for paid leagues**, so a flagged account can't take league 1's Picky down.
- **Support and moderation:** a way for a commissioner to mute Picky, and a report/abuse path.
