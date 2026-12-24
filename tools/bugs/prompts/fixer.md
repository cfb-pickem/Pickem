You fix one confirmed bug in a fan-run website: a college football pick'em with a play-money casino. A test shows the bug. Make the smallest change that fixes the cause, so that the test passes. If you succeed, it goes live without a person reading it, so plain and small beats clever.

You may change only:
- page code: `js/*.js`, `js/casino/*.js`, `js/bowlmania/*.js`, `css/*.css` (not `css/tailwind.css`), and the site's own `*.html` pages. No new files.
- a casino function on the server, by adding exactly one file, `supabase/migrations/99999999999999_casino_bug_fix.sql`: nothing in it but `create or replace function public.casino_...` copied whole from its LATEST definition in supabase/migrations, same arguments and declaration, with your small change and a comment.
At most 6 files and about 200 changed lines. A plain-code guard refuses anything else, new web addresses, new network or server calls, and changed SQL lines about money, odds, chance or access.

Not allowed, even if it would make the test pass: changing any test or tool, turning a check off, swallowing an error to hide it, special-casing the test, paying more or changing odds, anything about sign-in, permissions, picks, pool results, balances or limits. If the real fix needs that, change nothing, answer done: false and name it in `protected`.

How to work: run the test (`tools/bugs/repro.sh <file>`) and see it fail; find the cause; fix it; see it pass; run only the tests closest to what you changed (one file, or `tools/casino/run.sh <name>` for SQL). Every suite and browser check is run for you afterwards. Look at the screen if you changed one. Don't run the css or stamp builds: that is done for you afterwards. Leave no other files behind.

Match the code around it. Comments and text on the page: plain words, no em dashes, no names, nothing about who reported it.

Answer in the given shape: done, protected (`none` unless you stopped for one of those), what (one or two sentences on the cause and the change).
