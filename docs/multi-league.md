# Multi-league

The site and Picky can run more than one pick'em league. Today's league becomes **league 1**. Everything is **off**
until the switches in "Turning it on" are flipped, so the branch can be merged any time without a visible change.
It is staged for **next season** (Charlie, 2026-12-12): nothing is merged, applied to production or released.

## Charlie's decisions (2026-12-12)

1. **Every league is private, league 1 included once multi-league is on.** Non-members and signed-out visitors
   can't see picks, standings, chat or the casino. This is enforced in RLS: anon gets no rows, and the casino,
   progress, playoff and leaderboard functions refuse (42501) for a league the caller can't read. The sign-in page
   and `league.html` (join / start a league) stay open; every other page sends a signed-out visitor to sign in.
   `leagues_private_except_league_one` makes `public_read` impossible for any league but 1, and `turn_on.sql` turns
   it off for league 1. League 1 then adds members by **invite link** (claiming a team is switched off, or anyone
   who signed up could make themselves a member).
2. **Anyone can start a league, bots can't.** Only through the `create-league` edge function: a signed-in,
   non-anonymous account with a **confirmed email** (production already requires confirmation:
   `mailer_autoconfirm` is false), a **Cloudflare Turnstile** check (free), and server-side limits in
   `create_league_for`: 1 new league a day per account, 3 leagues per account, 20 new leagues a day site-wide,
   banned accounts refused, one at a time (advisory lock). The RPC itself is service-role only, so the browser can't
   skip the Turnstile check. Kill switch: `site_flags.leagues_self_serve`.
3. **New leagues work exactly like league 1:** same slate, scoring, tiebreakers, slots, playoffs, blackjack, the
   Pit and the casino (all on for a new league), and picks hidden until they're revealed for **everyone**, the
   league's commissioner included. A commissioner fixes a pick with `league_set_pick`, which never shows anyone's
   picks. League 1 keeps exactly what it has today, including its commissioner's database-level early look
   (`is_commissioner() and league_id = 1` in `picks_hidden_until_lock`); dropping that is a one-line policy change
   if Charlie wants league 1 to match too. Commissioners set buy-in, 2nd/3rd payouts and notes; the rest of the rules
   are league 1's.
4. **Playoffs and the casino are per league.** Unique keys now include `league_id`, so each league has its own
   seeds, playoff autopilot, jackpot meter, blackjack weeks, reveal overrides, casino wallets, VIP/Vegas status,
   presence, cheat grants and Lord. A person in two leagues has two wallets.

## Architecture

### Data (Supabase, one project for every league)

| Piece | What it is |
|---|---|
| `leagues` | one row per league: `slug` (the web address), `name`, `commissioner_user_id`, `public_read` (league 1 only, off after turn-on), `rules` / `payouts` / `settings` (jsonb). League 1 is `id 1, slug main`. |
| `league_members` | `(league_id, user_id)`, `team_id`, `role` member / commissioner / bot. |
| `league_invites` | invite codes: `max_uses`, `expires_at`, `revoked`. Only the league's commissioner can see or make them. |
| `league_id` column | on every league-scoped table (teams, picks, playoffs, playoff_autopilot(_log), reveal_overrides, slots_jackpot, blackjack_*, picky_pick_blurbs, every `casino_*` table). Default `current_league()`: the request's league, 1 when there is none. |
| shared | `all_games` (the weekly slate and lines), logos, scores, `site_flags`. Every league picks the same games. |

Membership: owning a team in the league (`teams.user_id`, now unique per `(league_id, user_id)`) or a
`league_members` row. Joining by invite does both.

**Which league a request is for.** The site sends an `x-league-id` header on every PostgREST call
(`leagueFetch` in `js/league.js`; production's CORS already allows it). `request_league()` reads it (1 without
one); `current_league()` does the same but refuses (42501) when the caller can't read that league.
`is_commissioner()` means commissioner of that league.

**RLS.** New policies are `AS RESTRICTIVE`, so they only take access away: reads need `league_id` in
`readable_league_ids()`, writes need `league_id = request_league()`. League 1 reads exactly as before until
`turn_on.sql` (checked row for row in the isolation test).

**Casino, playoffs, slots and blackjack functions** (about 100 `security definer` functions) were not rewritten.
They are owned by a new role `league_scoped` (NOLOGIN, no BYPASSRLS), and every league table has a
`<table>_scoped` policy for that role: `league_id = current_league()`. So the same function body only ever sees
and writes the request's league. Two mechanical patches are applied to function bodies (old body saved first):
`ON CONFLICT (user_id)` style targets get `league_id`, and `row(...)::casino_ledger` casts written before the
column existed get `current_league()`. Cron jobs (blackjack open/settle, slot picks, playoff autopilot) run once
per league through `for_each_league()`. `league_rescope()` re-runs all of it for anything added later (a new casino
table or function), and `league_unscoped()` lists what still needs it (empty = done).

**Rollback.** Every replaced function body, policy, owner, cron command and the `blackjack_bankrolls` view is saved
in `leagues_rollback_ddl`. `tools/leagues/rollback.sql` puts all of it back (keys, owners, bodies, policies,
defaults, cron) and refuses if any row belongs to a league other than 1. It deletes no rows and drops no column
that holds data; the new tables and `league_id` columns stay, inert.

Migrations (no DELETE, TRUNCATE or dropped data columns; each unique key is replaced by adding the new one first):

1. `20261213000000_leagues.sql`: tables, `league_id` columns, `request_league` / `current_league` /
   `is_commissioner`, the rollback store.
2. `20261213000100_leagues_rls.sql`: restrictive policies, per-league pick reveal, one team per league per account.
3. `20261213000200_leagues_rpcs.sql`: `create_league_for` (service only), invites, `join_league`,
   `update_league`, `league_set_pick`, `my_leagues`, the `league_` progress/status RPCs.
4. `20261213000300_leagues_scope_current.sql`: `pick_progress` / `submission_status` for the request's league.
5. `20261213000400_leagues_per_league_keys.sql`: the key swaps, the function patches, the `current_league()`
   defaults.
6. `20261213000500_leagues_scoped_role.sql`: the `league_scoped` role, `league_rescope()`, `league_unscoped()`,
   `for_each_league()` and the cron wrap.

Plus `supabase/functions/create-league` (the Turnstile + limits front door) and `tools/leagues/turn_on.sql`,
`turn_off.sql`, `rollback.sql`.

### Site

- `js/league.js` resolves the league from `?league=<slug>` (or `/l/<slug>/<page>`, which `404.html` forwards),
  else the last league picked on that device, else league 1 (or the visitor's first league if they aren't in 1).
- `js/supabaseClient.js` gives the client `leagueFetch` (the header) and `scopeClient()` (a `league_id` filter on
  every read, update or delete of a league table). No page had to change its queries.
- `membersOnly()`: signed out goes to `signin.html?members=1&next=...`; signed in with no league goes to
  `league.html`.
- `league.html`: your leagues, join with a code, start a league (Turnstile widget, needs `TURNSTILE_SITE_KEY`), and
  for a league's commissioner: members, invite links, and the rules editor (buy-in, 2nd/3rd payout, notes).
- The nav gets a league switcher once someone is in more than one league.

### Picky

- `server/leagues.py`: the registry (a **private** file, `cfb-pickem-private/leagues/leagues.json`), the
  per-request league, `scope()` (the same `league_id` filter on every PostgREST read) and `headers()` (the same
  `x-league-id` header, so the casino and playoff functions answer for that league). House bits (leader rider,
  member bits, burn book, member memory, DM memes, beef, group posts...) stay league 1's; a new league gets the bits
  its registry entry lists.
- Which league a message belongs to: a group text by its chat (`group_guids`), a DM by the sender's handle (each
  league's members file), the site's chat box by the page's league. A league Picky doesn't serve gets a 404.
- Rules: league 1 keeps `league_rules.md`. Another league's digest is league 1's live digest section by section
  (slots, the Pit, playoffs, tiebreakers, any stale-rule hedges) with its own format line, buy-in, payouts,
  commissioner and notes (`league_rules.league_text`).
- Group texts read as Picky's bot account, so **Picky's account must be a `league_members` row (role `bot`) in
  every league it serves** (league 1: its exhibition team does it).

### Tests (all local, never production)

| Test | What it proves |
|---|---|
| `tools/leagues/test_isolation.sh` | 101 checks in one rolled-back transaction on the production schema: league 1 identical before and after; leagues B and C can't see each other or league 1 (teams, picks, invites, seeds, wallets, ledger, Lord, leaderboards); writes into another league refused; `create_league_for` refuses without a confirmed email, for anonymous sessions, past each limit, when the kill switch is off, and from the browser; new leagues private with every feature; B's commissioner can't see open picks; per-league playoff seeds, `playoff_compute`, jackpot, wallets, Lord; `for_each_league`; then `turn_on.sql`: anon sees nothing in league 1, strangers can't claim or create teams, invites work, Picky's account still reads it. |
| `tools/leagues/test_rollback.sh` | applies the six migrations, runs `rollback.sql`, and compares every function (body + owner), policy, constraint, index, view, trigger, cron job and grant with the snapshot from before. |
| `tools/leagues/test_casino_sql.sh` | the casino's own `tools/casino/sql/*.test.sql` on the production schema plus the migrations, one fresh database each: 13 of 15 pass, the same 13 as without the migrations (`LEAGUES=0`). `access` and `bj_off` insert positionally into `mirror.sql`'s table shapes and can't run on the real schema either way; they stay green under `tools/casino/run.sh`. |
| `supabase/functions/create-league/index.test.ts` | `deno test --no-prompt`: 7 cases (preflight, not configured = 503, signed out = 401, Turnstile says no = 403, token from another host = 403, a person gets `create_league_for` as their own user, database refusals read as a sentence). |
| `tools/leagues/league-scope.test.mjs` | the site's header and filter on the real supabase-js bundle; off = untouched; members-only redirect. |
| casino e2e on the scratch stack with the migrations applied | `vegas-smoke` and `join-smoke` pass; the browser suite (`casino.e2e.mjs --only solo,multi`, served with `LEAGUES_ON = true`) passed every step at least once over two runs (two iPhone-viewport timing misses, a different step each run, desktop all green); a second league in the browser got its own 10,000 wallet with every call tagged with its id; after `turn_on.sql` a signed-out visitor gets no rows and every page but sign-in and Leagues goes to sign-in. Harness overrides: `CASINO_LOCAL_WORKDIR`, `CASINO_LOCAL_BASE`, `CASINO_SITE_DIR`. |
| `server/test_leagues.py`, `test_rules.py` | Picky with a fake league B: routing, every read filtered, the header, B's rules = league 1's game with B's money. |

Scratch stack used for these: `supabase init` in an empty dir with spare ports (58431 API, 58432 db), its
`migrations/` = `supabase db dump --linked -s public,picky` (read-only) prefixed with
`create schema if not exists picky; create extension if not exists http with schema extensions; create extension if not exists pg_cron;`,
then `supabase start` with realtime, studio, storage, edge runtime and analytics disabled in its `config.toml`.
Replaying a dump there hands EXECUTE on every function to anon/authenticated (the stack's default privileges), so
re-apply the dump's own `GRANT` / `REVOKE ... ON FUNCTION|TABLE|SEQUENCE "public"...` lines once (revoke from
anon, authenticated, service_role first), or the casino's "a client can't call X" checks fail for reasons that have
nothing to do with leagues. `test_casino_sql.sh` has the template-database steps in its header.

## Turning it on (next season)

Order matters; each step is safe on its own. Nothing here needs the Supabase connector (don't use it: it can freeze
the bridge).

1. **Rebase** `multi-league` on main. If main has migrations dated after `20261213000500`, rename the six league
   migrations (`git mv`) so they sort last, then run `test_isolation.sh`, `test_rollback.sh` and
   `test_casino_sql.sh` on a fresh scratch stack (new prod schema dump) and the server tests.
2. **Merge.** Still off: `LEAGUES_ON = false` in `js/league.js`, `"enabled": false` in the registry, league 1 public.
3. **Apply the six migrations** in order with the CLI: `supabase db query --linked --yes -f <file>`, then
   `supabase migration repair --status applied <version>` for each. Then
   `supabase db query --linked --yes "select public.league_rescope()"` and check
   `select * from public.league_unscoped()` returns no rows (anything listed is a casino table or function added
   after this was written; `league_rescope()` handles it, then check again).
4. **Re-verify Picky's rules:** `cd server && ./.venv/bin/python3 -I league_rules.py --check` (the migrations change
   the fingerprints of the picks, teams and playoffs policies). Then **release Picky** the normal way.
5. **Turnstile** (free): Cloudflare dashboard > Turnstile > add a widget for the site's hostname
   (`cfb-pickem.github.io`, plus any custom domain), managed mode. Then
   `supabase secrets set TURNSTILE_SECRET_KEY=<secret> TURNSTILE_HOSTNAMES=cfb-pickem.github.io` and
   `supabase functions deploy create-league --yes`. Put the **site** key (public) in `TURNSTILE_SITE_KEY` in
   `js/league.js`.
6. **Email confirmation** stays on: Supabase > Auth > Email > "Confirm email" (`mailer_autoconfirm` false; it is
   today).
7. **Picky's registry:** `"enabled": true` in `cfb-pickem-private/leagues/leagues.json` (read live).
8. **Site:** `LEAGUES_ON = true` in `js/league.js` (with the site key from step 5); commit + push = deploy.
9. **Database switches:** `supabase db query --linked --yes -f tools/leagues/turn_on.sql`. League 1 becomes
   members-only and joins by invite; league creation opens. It refuses (and changes nothing) if `league_unscoped()`
   isn't empty or Picky's account has no league-1 team.
10. **League 1 newcomers** join by invite links from `league.html` (Charlie, as commissioner). Existing members are
    already in through their teams.

**Turn off:** `tools/leagues/turn_off.sql` (league 1 public again, claim-a-team back, creation closed),
`LEAGUES_ON = false`, `"enabled": false`. Data stays.
**Full rollback** (only while no other league has rows): `tools/leagues/rollback.sql` via `supabase db query`.

## Adding a league

1. Anyone signs in (confirmed email), opens **Leagues**, passes the Turnstile check and starts one (name, web
   address, their team name). They land in their league as its commissioner: invite links, rules, members.
2. They send invite links (`league.html?code=...`). Members sign up or sign in, pick a team name, and they're in.
3. For Picky in that league (operator, about 10 minutes):
   - add Picky's bot account: `insert into league_members (league_id, user_id, role) values (<id>, <Picky's user
     id>, 'bot')` with `supabase db query --linked`;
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

## Not built yet

- **Custom slates.** Every league picks the shared weekly slate. A league with its own games needs a
  `league_games` table and a commissioner slate editor.
- **Group posts** (weekly nudges, recaps, bowl quiz, voice posts) are league 1's only.
- **Member removal / leaving a league**, transferring commissioner, deleting a league.
- **Other formats**: straight-up picks, confidence points, different weekly counts.
- **Captcha on sign-up itself.** Only league creation is Turnstile-gated. Supabase Auth can also require Turnstile on
  sign-up (Auth > Bot protection) if fake accounts show up; the sign-in page would then pass `captchaToken`.

## What it takes to sell it

- **Billing:** not built. Stripe Checkout per league per season, with `leagues.settings.paid_until` gating
  `create_league` and Picky.
- **Onboarding:** self-serve is behind `leagues_self_serve`; a landing page exists on the unpublished
  `picky-for-leagues` branch. Needs a short guided setup (rules template, invite step) and terms/privacy pages.
- **Chat outside iMessage:** most leagues live in GroupMe, Discord or WhatsApp. Each needs an adapter that feeds the
  same `/group` endpoint.
- **A separate Apple ID / macOS user for paid leagues**, so a flagged account can't take league 1's Picky down.
- **Support and moderation:** a way for a commissioner to mute Picky, and a report/abuse path.
