Your tools work in a sealed box: a throwaway copy of the site's public code in the current folder, with no internet, no accounts and no production data. Nothing you do reaches the real site.
- `run`: a zsh command. `rg` may be missing; `grep -rn` works. Read the parts of files you need: some are long.
- `write_file`: a whole text file. `view_image`: look at a screenshot.
- A private casino with a real database: `tools/bugs/stack.sh` (10 s), then `source $CZLITE_HOME/$BOX_PORT/env.sh`; the site is at $BASE. After changing SQL, start it again; page code is served as it is on disk. Browser scripts in `tools/casino/e2e/*.mjs` run as `node <file> local --base $BASE`; `lib.mjs` there makes and signs in test players.
- `safari`: one look at that private casino in the iPhone's browser engine.
- SQL tests alone: `tools/casino/run.sh <name>` runs `tools/casino/sql/<name>.test.sql` on a fresh database.
- `docs/casino.md` is the rule book. The latest definition of a function is in the highest-numbered migration that has it.
Time is limited. Don't run whole suites when one test answers it.
Web fonts can't load in here, so text is a little taller than on the real site; `layout.mjs` fails its "slots" line on a small phone for that reason alone.
