# LaunchAgent changes waiting for the integration lead

Nothing below has been loaded, unloaded or copied on the live box. Apply after the release that carries the
branch. Each entry says which phase it came from.

## phase-8-zero-maintenance (2026-11-18)

No new LaunchAgent. The Supabase keepalive rides `com.pickem.feed-monitor` (already loaded, every 15 min), and
every other change is code that release.sh ships and reloads.

1. **Copy two plists (comment-only change, no reload needed).** The header comments now describe the capped
   Claude booster gate, and the old comments held `--` (invalid XML for strict parsers like Python's plistlib).
   ```
   cp server/com.pickem.game-cards.plist server/com.pickem.picky-dossier.plist ~/Library/LaunchAgents/
   ```
2. **Keep the hot-takes refresher loaded** (`com.charlie.picky-hottakes`, Sun + Wed 10:00, runs
   `/Users/Agent/cfb-pickem-private/refresh_hot_takes.sh`). It's a Claude booster now: `picky_claude.py run` goes
   through the capped gate and exits 3 when the gate is shut (the script logs SKIP and keeps the bank). Optional
   one-line tidy in that private script (not in this repo): line 46's log text says "PICKY_NO_ANTHROPIC set"; exit 3
   now also means logged out / cap hit / no binary.
3. **Unload `com.pickem.news-qa`** (daily 06:40), optional. It only feeds code repair, which is hand-only now, so
   every scheduled run logs `"result": "skipped"`; news.py logs feed health itself.
   ```
   launchctl bootout gui/$(id -u)/com.pickem.news-qa
   mkdir -p ~/Library/LaunchAgents/disabled && mv ~/Library/LaunchAgents/com.pickem.news-qa.plist ~/Library/LaunchAgents/disabled/
   ```
4. **Keep loaded, no change:** every other `com.pickem.*` job. The boosters (slate-intel, picky-dossier,
   game-cards, insider-refresh, picky-burn-book, league-material's banter, rules-watch, flub-nightly) use Claude
   only through the gate and fall back to code / gemma by themselves. `com.pickem.genius-nightly` /
   `com.pickem.genius-refresh` are exam tooling and need Claude: unload them if the subscription is ever cancelled.
5. **After release.sh reloads the sidecars**, check:
   - the keepalive ran once: `cat server/cache/supabase_keepalive.json` shows `"last_status": 200` within 15 minutes
     of feed_monitor's next pass;
   - the booster gate: `server/.venv/bin/python3 -I server/picky_claude.py usage --days 1` ends with
     `booster gate now: open` (or the reason it's shut).

## hybrid fact pack ON in live (2026-12-02, Charlie: brains over speed)

APPLIED on the live box (not waiting): `PICKY_FACT_PACK=1`, `PICKY_FACT_EMBED=1`, `PICKY_FACT_BM25=1` added to
EnvironmentVariables in `~/Library/LaunchAgents/com.pickem.picky-group.plist` and `com.pickem.chat.plist` (the
repo copy of picky-group carries them too). This is the scorecard's arm H (12.3% vs 8.9%, p95 +35%).
`PICKY_FACT_CHECK` (LettuceDetect) and `PICKY_FACT_RERANK` (FlashRank) stay off. To turn it off: delete the three
keys from both plists and reload both services (bootout + bootstrap), or re-run release.sh.

## agentic tool path ON in live (2026-12-06, Charlie: "Make it live")

APPLIED on the live box: `PICKY_ARCH=tools` in EnvironmentVariables of `~/Library/LaunchAgents/com.pickem.picky-group.plist`
(repo copy too). Only group_chat.py reads it, and only the picky-group sidecar runs group_chat for live asks
(group, DMs, and web asks forwarded by chat.py to /web). It is deliberately NOT in `com.pickem.chat.plist`: group_chat
and eval/run.py copy that plist's env into tests, side sidecars and the nightly replay, which would put the suite and
picky-night's replay (already ~1 h a pass) on the tool path. Scope is the code default `PICKY_TOOLS_SCOPE`: `gap`, then
`gap+` from branch picky-tools-scope (gap plus tool_brain.MISSES: cover_who / tb_left / sched_line; revert those with
`PICKY_TOOLS_SCOPE=gap` in the picky-group plist);
any miss/error/budget falls back to the classic brain. To turn it off: delete the key and reload
(`launchctl bootout gui/$(id -u)/com.pickem.picky-group; launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.pickem.picky-group.plist`).

## Picky's Bowl Trivia, live in-game quiz (2026-12-09, Charlie: one MC question during every bowl game)

New LaunchAgent `com.pickem.bowl-quiz` (server/com.pickem.bowl-quiz.plist, `bowl_quiz.py tick` every 60 s from
/Users/Agent/picky-live). Applied by the job that shipped it, right after its release:
```
cp server/com.pickem.bowl-quiz.plist ~/Library/LaunchAgents/
launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/com.pickem.bowl-quiz.plist
```
It only reads the data feed cache + Picky's chat.db and queues outbox posts (kinds trivia_q / trivia_reveal); the
picky-group sidecar must run the release that knows those kinds (no daily cap, no coach rewrite, 450-char text).
Log: server/logs/bowl_quiz.log. State: cfb-pickem-private/picky_bowl_quiz.json. Off: `launchctl bootout
gui/$(id -u)/com.pickem.bowl-quiz` (or PICKY_BOWL_TRIVIA=0 in its plist). The old once-a-day trivia post in
group_posts.py is gone.
