# Design principles

The bar: it looks like one designed product a person made. Charlie's words for the failure: "AI slop mess".
Product calls: [PRODUCT.md](PRODUCT.md).

## Everywhere

- **iPhone first.** Works at 375 px wide with no sideways scroll, controls 44 px or bigger, no accidental double-tap
  zoom. Then check desktop.
- **Use the tokens.** Site: `css/base.css`. Seasonal looks are theme files on top (`css/theme-*.css`), never one-off
  colors. The playoff board looks like the regular board with a little gold.
- **Plain words.** Short, human copy; no em dashes; no hype words. Copy Charlie wrote stays word for word.
- **Respect `prefers-reduced-motion`.** Every animation has a still version.

## Casino

The full rules (tokens, fonts, buttons, tags, chips) are in [casino.md](casino.md), "Look: one visual system". In short:

- Dark panels, one accent (brass), two fonts, one shadow, one primary button per screen.
- No glows, neon, purple gradients, sparkles, looping shine or emoji as icons.
- Motion belongs to real things: cards, chips, wheel, dice, horses, reels. It never hints at a result early or hides it.
- The whole game fits one phone screen: table, result and every control, without scrolling.
- **Nothing covers the game.** Messages use the one notice line (`casino.notify`), and routine bonuses don't
  announce themselves every hand.
- The balance is always readable and changes only when the round is over on screen.

## Picky

- In text: one or two lines, casual, specific. Never a report, a list, a template or a repeated opener.
- R-rated trash talk is fine about picks and records. Off limits, even if asked: slurs, race, religion, sexuality,
  gender, disability, looks, bodies, family, jobs, money, health, tragedy.
- Facts in a joke are true.

## Checking a design

Look at screenshots at phone and desktop size before shipping a new screen. `tools/casino/e2e/layout.mjs` and
`notice.mjs` hold the casino's fit and notice rules; the rest is in the [verify skill](../.claude/skills/verify/SKILL.md).
