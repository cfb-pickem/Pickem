// js/casino/storyOdds.js: every number in the story games (docs/story-games.md). The words are in huntBook.js, the pictures in
// huntSets.js. Postgres plays from its own copy: after a change here run  node tools/casino/gen-story.mjs
//
// HOW IT STAYS FAIR. A choice only names its chances and what a bad break leaves you with. What a win pays is never typed in: it is
// worked out so the choice is worth exactly what you're holding (casino_story_options). The house takes `cut` once, on the first
// choice, so every way through a story, careful or crazy, gives back the same share in the long run.
//
// An option:  w      chances in 100 that it works
//             h      chances in 100 of a bad break: you keep `keep` percent, may `lose` something, and the story goes on
//             (rest) it's over
//             spots  instead of w: {n places, the hunter picks k of them}. You name one. Hit it = caught, or a bad break with h: true.
//                    want: true turns it round: you need him to pick yours. k can depend on the night: {fog: 1, else: 2}
//             tag    the night can make it easier or harder (twists)
//             need / uses / gives   things you carry
//             way    where it leads: a pool, or one scene by name (still the same leg)
//             end    the story ends here, well
// `first` is where your first run ever begins; after that a story with `starts` opens in any of those, drawn when you bet.
//             when   only on these nights
//             rare   a secret: it is only there on this many arrivals in 100 (the server rolls when you get there). The page doesn't list
//                    it, it shows a clue in the picture. Worth what every other choice is worth, so missing one costs nothing but the story
export const STORIES = {
  hunt: {
    legs: 6, cut: 96, first: 'shore', last: 'lodge',
    pools: { coast: ['cliffs', 'cave', 'lagoon'], jungle: ['hide', 'dogs', 'swamp', 'trap'], hills: ['bridge', 'overlook', 'camp'] },
    twists: {
      calm: {}, fog: { sneak: 6, climb: -6 }, moon: { sneak: -6, climb: 6 }, storm: { water: -8, scent: 8 }, cold: { sneak: 6, climb: -2 }, soup: { run: 8 },
    },
    scenes: {
      shore: [
        { id: 'trees', w: 82, tag: 'run', way: 'jungle' },
        { id: 'swim', w: 70, h: 18, keep: 50, lose: 'shoe', tag: 'water', way: 'coast', when: ['calm', 'moon', 'soup'] },
        { id: 'picnic', w: 48, tag: 'sneak', gives: 'sandwich', way: 'hills', when: ['calm', 'fog', 'storm'] },
        { id: 'sand', w: 60, tag: 'sneak', way: 'coast', when: ['fog', 'moon', 'cold'] },
        { id: 'napkin', w: 36, way: 'hills', when: ['storm', 'cold', 'soup'] }],
      cliffs: [
        { id: 'low', w: 86, tag: 'climb', way: 'jungle' },
        { id: 'middle', w: 60, tag: 'climb', way: 'coast' },
        { id: 'top', w: 32, tag: 'climb', way: 'hills' },
        { id: 'rope', w: 93, need: 'rope', uses: 'rope', way: 'jungle' }],
      cave: [
        { id: 'tunnel', spots: { n: 4, k: 1 }, way: 'hills' },
        { id: 'wait', w: 88, tag: 'sneak', way: 'jungle' },
        { id: 'idol', w: 34, way: 'hills' },
        { id: 'roll', w: 92, need: 'knife', uses: 'knife', way: 'hills' },
        { id: 'crack', rare: 25, w: 90, tag: 'climb', way: 'wreck' }],
      lagoon: [
        { id: 'reed', w: 78, tag: 'water', way: 'jungle' },
        { id: 'turtle', w: 68, h: 32, keep: 45, lose: 'hat', way: 'coast' },
        { id: 'breath', w: 48, tag: 'water', way: 'hills' },
        { id: 'bottle', rare: 25, w: 88, tag: 'water', way: 'wreck' }],
      hide: [
        { id: 'spot', spots: { n: 5, k: { fog: 1, moon: 3, else: 2 } }, way: 'jungle' },
        { id: 'run', w: 82, tag: 'run', way: 'hills' },
        { id: 'statue', w: 30, tag: 'sneak', way: 'hills' },
        { id: 'decoy', w: 90, need: 'dog', way: 'coast' },
        { id: 'hatch', rare: 20, w: 86, tag: 'sneak', way: 'cellar' }],
      dogs: [
        { id: 'creek', w: 80, tag: 'scent', way: 'coast' },
        { id: 'pet', w: 50, gives: 'dog', way: 'jungle' },
        { id: 'fork', spots: { n: 5, k: 3 }, way: 'hills' },
        { id: 'feed', w: 94, need: 'sandwich', uses: 'sandwich', gives: 'dog', way: 'jungle' }],
      swamp: [
        { id: 'logs', spots: { n: 3, k: 1, h: true }, keep: 40, lose: 'pants', way: 'jungle' },
        { id: 'around', w: 86, tag: 'sneak', way: 'hills' },
        { id: 'vine', w: 56, tag: 'climb', gives: 'rope', way: 'hills' },
        { id: 'croc', w: 92, need: 'sandwich', uses: 'sandwich', way: 'coast' },
        { id: 'door', rare: 20, w: 86, tag: 'sneak', way: 'cellar' }],
      trap: [
        { id: 'pit', spots: { n: 3, k: 1, want: true, h: true }, keep: 50, way: 'hills' },
        { id: 'net', w: 66, way: 'coast' },
        { id: 'slip', w: 85, tag: 'run', way: 'jungle' },
        { id: 'butter', w: 90, need: 'knife', uses: 'knife', way: 'hills' }],
      bridge: [
        { id: 'plank', spots: { n: 4, k: 1 }, way: 'bridge2' },
        { id: 'hang', w: 58, h: 24, keep: 50, lose: 'shoe', tag: 'climb', way: 'coast' },
        { id: 'wade', w: 87, tag: 'water', way: 'jungle' },
        { id: 'tied', w: 80, h: 20, keep: 60, need: 'rope', uses: 'rope', way: 'coast' }],
      bridge2: [
        { id: 'plank2', spots: { n: 3, k: 1 }, way: 'hills' },
        { id: 'leap', w: 45, tag: 'climb', way: 'jungle' },
        { id: 'crawl', w: 82, h: 12, keep: 50, lose: 'hat', way: 'coast' }],
      overlook: [
        { id: 'past', w: 88, tag: 'sneak', way: 'jungle' },
        { id: 'lantern', w: 52, way: 'coast' },
        { id: 'bees', w: 25, way: 'hills' },
        { id: 'horse', rare: 25, w: 72, way: 'ride' },
        { id: 'balloon', rare: 8, w: 12, end: 'balloon' }],
      camp: [
        { id: 'glass', spots: { n: 4, k: 1 }, way: 'jungle' },
        { id: 'cards', w: 50, gives: 'iou', way: 'coast' },
        { id: 'silver', w: 64, tag: 'sneak', gives: 'knife', way: 'hills' },
        { id: 'horse', rare: 25, w: 72, way: 'ride' }],
      lodge: [
        { id: 'keys', w: 76, end: 'keys' },
        { id: 'duel', w: 50, end: 'bed' },
        { id: 'count', w: 22, end: 'count' },
        { id: 'pack', w: 66, need: 'dog', end: 'pack' },
        { id: 'iou', w: 40, need: 'iou', end: 'iou' },
        { id: 'mob', w: 57, need: 'guest', end: 'mob' }],
      // ---- secrets: only a rare choice leads here
      wreck: [
        { id: 'shortcut', w: 84, tag: 'run', way: 'hills' },
        { id: 'trade', w: 58, gives: 'rope', way: 'jungle' },
        { id: 'raft', w: 35, end: 'raft' }],
      cellar: [
        { id: 'ask', spots: { n: 5, k: 2 }, way: 'hills' },
        { id: 'free', w: 52, tag: 'sneak', gives: 'guest', way: 'jungle' },
        { id: 'barrel', w: 87, tag: 'sneak', way: 'coast' }],
      ride: [
        { id: 'path', w: 85, tag: 'run', way: 'jungle' },
        { id: 'surf', w: 60, h: 26, keep: 50, lose: 'hat', tag: 'water', way: 'coast' },
        { id: 'gorge', w: 38, way: 'hills' },
        { id: 'charge', w: 24, way: 'lodge' }],
    },
  },
  // Creative Accounting: midnight to nine, the audit is at the end. Tags: sneak, talk, paper, run.
  caper: {
    legs: 5, cut: 96, first: 'countroom', starts: ['countroom', 'shredder', 'meeting', 'laundry'], last: 'audit',
    pools: { paper: ['shredder', 'meeting', 'board'], town: ['laundry', 'airport', 'gala'], island: ['bank', 'yacht'] },
    twists: { calm: {}, dark: { sneak: 8, paper: -6 }, party: { talk: 6, sneak: -6 }, coffee: { paper: 6, talk: -6 }, early: { run: 6, sneak: -4 } },
    scenes: {
      countroom: [
        { id: 'cook', w: 82, tag: 'paper', way: 'paper' },
        { id: 'shells', spots: { n: 4, k: 1 }, way: 'island' },
        { id: 'wear', w: 54, tag: 'talk', gives: 'cash', way: 'town', when: ['calm', 'party', 'early'] },
        { id: 'vent', w: 62, tag: 'sneak', way: 'town', when: ['dark', 'coffee'] },
        { id: 'blame', w: 35, way: 'island', when: ['coffee', 'early', 'party'] }],
      shredder: [
        { id: 'shred', w: 80, h: 14, keep: 60, lose: 'tie', way: 'town' },
        { id: 'box', spots: { n: 5, k: 2 }, way: 'town' },
        { id: 'eat', w: 42, tag: 'paper', way: 'island' },
        { id: 'safe', rare: 25, w: 88, tag: 'sneak', way: 'office' }],
      meeting: [
        { id: 'chart', w: 78, tag: 'talk', way: 'town' },
        { id: 'jargon', w: 55, tag: 'talk', way: 'island' },
        { id: 'faint', w: 32, way: 'island' },
        { id: 'crab', w: 90, need: 'crab', way: 'town' }],
      board: [
        { id: 'seat', spots: { n: 5, k: { party: 1, else: 2 } }, way: 'town' },
        { id: 'merge', w: 85, tag: 'paper', way: 'paper' },
        { id: 'hire', w: 50, gives: 'crab', way: 'island' }],
      laundry: [
        { id: 'machine', spots: { n: 5, k: 2 }, way: 'island' },
        { id: 'dry', w: 84, tag: 'sneak', way: 'town' },
        { id: 'soap', w: 46, h: 20, keep: 50, lose: 'pants', way: 'island' },
        { id: 'suit', w: 92, need: 'cash', way: 'island' },
        { id: 'dryer', rare: 25, w: 85, tag: 'sneak', way: 'office' }],
      airport: [
        { id: 'line', w: 80, tag: 'talk', way: 'island' },
        { id: 'belt', w: 58, h: 24, keep: 50, lose: 'hat', tag: 'run', way: 'island' },
        { id: 'pet', w: 48, gives: 'dog', way: 'town' },
        { id: 'pilot', w: 28, tag: 'talk', way: 'island' }],
      gala: [
        { id: 'toast', w: 82, tag: 'talk', way: 'town' },
        { id: 'bid', w: 62, way: 'island' },
        { id: 'tango', w: 38, tag: 'run', way: 'island' },
        { id: 'sit', rare: 20, w: 86, tag: 'talk', way: 'office' }],
      bank: [
        { id: 'sign', w: 86, tag: 'paper', way: 'paper' },
        { id: 'box', spots: { n: 4, k: 1 }, way: 'town' },
        { id: 'cards', w: 48, gives: 'deed', way: 'paper' }],
      yacht: [
        { id: 'rename', w: 72, h: 18, keep: 50, lose: 'shoe', way: 'town' },
        { id: 'lifeboat', w: 87, tag: 'sneak', way: 'paper' },
        { id: 'captain', w: 40, tag: 'talk', way: 'town' }],
      audit: [
        { id: 'books', w: 76, tag: 'paper', end: 'books' },
        { id: 'norman', w: 48, end: 'norman' },
        { id: 'truth', w: 18, end: 'truth' },
        { id: 'ceo', w: 64, need: 'crab', end: 'ceo' },
        { id: 'dog', w: 57, need: 'dog', end: 'dog' },
        { id: 'deed', w: 40, need: 'deed', end: 'deed' },
        { id: 'his', w: 68, need: 'ledger', end: 'his' }],
      // ---- the secret: whose casino is it, anyway
      office: [
        { id: 'copy', w: 84, tag: 'sneak', way: 'town' },
        { id: 'ledger', w: 56, tag: 'sneak', gives: 'ledger', way: 'island' },
        { id: 'deal', w: 30, end: 'deal' }],
    },
  },
};
