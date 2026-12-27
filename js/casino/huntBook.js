// js/casino/huntBook.js: every word in Fourth and Long Island. The numbers are in storyOdds.js, the pictures in huntSets.js and huntActs.js.
// The oldest premise in the book (a 1924 short story): a hunter who is bored of animals. Everything else here is ours.
export const BOOK = {
  title: 'Fourth and Long Island',
  premise: 'You fall off a boat. A bored Count hunts his dinner guests, and dinner is you.',
  how: 'Your bet rides on you. Survive a scene and it grows. Take the money any time after the first choice, or push on for sunrise.',
  tip: 'Drag to look around. If something looks odd, tap it.',
  go: 'Fall off the boat', again: 'Fall off again',
  nights: { calm: ['Clear night', 'Nothing in your way but him.'], fog: ['Fog', 'He checks fewer hiding spots. Climbing is worse.'], moon: ['Full moon', 'Easier to climb. Easier to spot, too.'],
    storm: ['Storm', 'The water is mean. The dogs can\'t smell a thing.'], cold: ['Cold snap', 'He stays by the fire. Sneaking is easier.'], soup: ['Soup night', 'He is on seconds. Running is easier.'] },
  gear: { sandwich: 'His sandwich', rope: 'Forty feet of rope', knife: 'His butter knife', dog: 'A dachshund', iou: 'His IOU', guest: 'A guest' },
  lost: { hat: 'your hat', shoe: 'a shoe', pants: 'your pants' },
  scenes: {
    shore: { name: 'The Beach', ask: 'He is finishing his soup. Go.', o: {
      trees: ['Run for the trees', 'The classic. Everybody runs.'],
      swim: ['Swim around the point', 'Cold, dark, and something is nibbling.'],
      picnic: ['Rob his picnic first', 'He is right there. So is the sandwich.'] } },
    cliffs: { name: 'The Cliffs', ask: 'Water below. Footsteps behind.', o: {
      low: ['The low ledge', 'Wide, wet, boring.'],
      middle: ['The goat path', 'Built by goats. For goats.'],
      top: ['Straight up', 'No rope, no plan, great view.'],
      rope: ['Use the rope', 'Look who came prepared.'] } },
    cave: { name: 'The Cave', ask: 'His lantern is coming. So is the echo.', o: {
      tunnel: ['Pick a tunnel', 'He is waiting at the end of one of them.', 'Which tunnel?'],
      wait: ['Sit still in the dark', 'Be a rock. Think rock thoughts.'],
      idol: ['Grab the gold football', 'It is a trap. It is also gold.'],
      roll: ['Cut the boulder loose', 'Big rock, thin rope, butter knife.'],
      crack: ['Squeeze through the crack', 'Is somebody singing in there?'] } },
    lagoon: { name: 'The Lagoon', ask: 'He is on the bank with a lantern.', o: {
      reed: ['Breathe through a reed', 'It works in every cartoon.'],
      turtle: ['Ride the turtle', 'She has somewhere to be.'],
      breath: ['Hold your breath', 'He has all night. You have two lungs.'],
      bottle: ['Grab the bottle', 'There is a map in it.'] } },
    hide: { name: 'The Statue Garden', ask: 'He is counting to twenty. Out loud.', o: {
      spot: ['Hide', 'Pick a spot. He checks {k} of {n}.', 'Hide where?'],
      run: ['Just run', 'Cardio was a choice. Make it now.'],
      statue: ['Be a statue', 'Do not blink. Do not sneeze.'],
      decoy: ['Put your hat on the dog', 'He runs left. You run right.'],
      hatch: ['Open the hatch', 'Who puts a door in the dirt?'] } },
    dogs: { name: 'The Hounds', ask: 'He let the dogs out.', o: {
      creek: ['Walk down the creek', 'Dogs can\'t smell water. You think.'],
      pet: ['Pet them', 'They are wiener dogs. Be brave.'],
      fork: ['Take the fork', 'Five trails. The dogs are on {k}.', 'Which trail?'],
      feed: ['Give them the sandwich', 'You make a friend for life.'] } },
    swamp: { name: 'The Swamp', ask: 'Three logs. One of them just blinked.', o: {
      logs: ['Hop on a log', 'One has teeth and wants your pants.', 'Which log?'],
      around: ['Go around', 'Slow, safe, up to your knees.'],
      vine: ['Swing on the vine', 'You will yell. Everybody yells.'],
      croc: ['Feed the one with teeth', 'He loves ham.'],
      door: ['Knock on the tree', 'It has a doorknob.'] } },
    trap: { name: 'The Clearing', ask: 'His traps. His shovel. Your turn.', o: {
      pit: ['Dig him a pit', 'Three trails. He walks down one.', 'Which trail will he take?'],
      net: ['Rig his own net', 'A vine, a branch, a little revenge.'],
      slip: ['Slip away', 'Let him find an empty clearing.'],
      butter: ['Butter the path', 'His knife. His butter. His problem.'] } },
    bridge: { name: 'The Bridge', ask: 'He built it himself. It shows.', o: {
      plank: ['Cross the planks', 'One of the next {n} is cardboard.', 'Which plank?'],
      hang: ['Go under it', 'Hand over hand. Don\'t look down.'],
      wade: ['Wade the creek below', 'Cold, slow, leeches.'],
      tied: ['Tie on and cross', 'If it breaks, you only lose your dignity.'] } },
    bridge2: { name: 'Halfway Across', ask: 'Now he is at the other end.', o: {
      plank2: ['Keep walking', 'One of the next {n} is painted paper.', 'Which plank?'],
      leap: ['Jump for the far side', 'Hang time is a skill.'],
      crawl: ['Crawl', 'Not brave. Not dead, either.'] } },
    overlook: { name: 'The Overlook', ask: 'He is right there. He has not turned around.', o: {
      past: ['Sneak past him', 'Heel, toe, no breathing.'],
      lantern: ['Break his lantern', 'One rock. One throw.'],
      bees: ['Drop the beehive on him', 'He has a thing about bees.'],
      horse: ['Steal his horse', 'Her name is Biscuit. She has opinions.'],
      balloon: ['Steal his balloon', 'Why does he HAVE that?'] } },
    camp: { name: 'Dinner With the Count', ask: 'A truce. Four glasses. Sit.', o: {
      glass: ['Drink with him', 'One of the four puts you to sleep.', 'Which glass?'],
      cards: ['Play him for an IOU', 'He says he never bluffs. That is a bluff.'],
      silver: ['Pocket the silver', 'He counts it hourly.'],
      horse: ['Steal his horse', 'She is right behind the bear.'] } },
    lodge: { name: 'His Front Door', ask: 'Sunrise. The boat keys are on the wall.', o: {
      keys: ['Go for the boat keys', 'Past the bear. He played fullback.'],
      duel: ['Challenge him to a duel', 'Plungers at dawn. Winner gets the bed.'],
      count: ['Hunt HIM', 'Nobody has ever tried it.'],
      pack: ['Turn his dogs on him', 'They like you better.'],
      iou: ['Cash the IOU', 'It has his signature and a little heart.'],
      mob: ['Bring the guests', 'Gary has been waiting since 1987.'] } },
    wreck: { name: 'Gary\'s Place', ask: 'He has not had a visitor in a while.', o: {
      shortcut: ['Take his shortcut', 'He dug it himself. Then he got scared of it.'],
      trade: ['Trade for his rope', 'He only takes handshakes.'],
      raft: ['Take his raft', 'It is a door and some bamboo.'] } },
    cellar: { name: 'The Trophy Room', ask: 'The heads are alive. The heads are bored.', o: {
      ask: ['Ask a head for directions', '{k} of the {n} tell him everything.', 'Which head do you trust?'],
      free: ['Get one off the wall', 'He would like his legs back.'],
      barrel: ['Roll out in a barrel', 'Vintage: you.'] } },
    ride: { name: 'The Getaway', ask: 'You are on his horse. She is not slowing down.', o: {
      path: ['Stay on the trail', 'Duck. Duck. DUCK.'],
      surf: ['Into the surf', 'Can horses swim? Find out.'],
      gorge: ['Jump the gorge', 'She sees it. She does not care.'],
      charge: ['Charge him', 'Straight at the front door.'] } },
  },
  // the shelf: a name, and the line under the last picture
  ends: {
    left: ['Quit While You\'re Ahead', 'Picky came back for you. He charged you for gas.'],
    keys: ['Grand Theft Dinghy', 'You stole the boat, the keys, and his good parking spot.'],
    bed: ['Best Bed in the House', 'You won the duel. He is on the couch. He has a bad back.'],
    count: ['The Hunter Gets Mounted', 'He is up there next to the bass. He will not stop talking.'],
    pack: ['Who\'s a Good Boy', 'His own dogs. In matching sweaters. Licked into submission.'],
    iou: ['Paid in Full', 'You own the house now. The bear comes with it.'],
    mob: ['Guests\' Revenge', 'Everybody he ever mounted came down off the wall. He made them eggs.'],
    raft: ['Captain Garbage', 'You left on a door. Gary waved until you were a dot.'],
    balloon: ['Up, Up and Unpaid', 'You left in his balloon. He is still filling out the form.'],
    'x-shore': ['Soup of the Day', 'Caught before he finished his soup.'],
    'x-cliffs': ['Gravity 1, You 0', 'Scooped off the rocks with a very long net.'],
    'x-cave': ['Rock Bottom', 'Found in a cave, arguing with an echo.'],
    'x-lagoon': ['Catch of the Day', 'Hooked at 2 A.M. He says you were THIS big.'],
    'x-hide': ['Ready or Not', 'World\'s worst hider. He counted to twenty.'],
    'x-dogs': ['Death by Licking', 'Taken down by eleven pounds of wiener dog.'],
    'x-swamp': ['Up a Creek', 'Swamp, 1. Pants, 0.'],
    'x-trap': ['Hoist With Your Own', 'Built a trap. Stood in it.'],
    'x-bridge': ['Mind the Gap', 'Trusted a man who builds with cardboard.'],
    'x-bridge2': ['So Close', 'He waved from the other side.'],
    'x-overlook': ['Room With a View', 'He turned around.'],
    'x-camp': ['Dinner Is Served', 'Stayed for a drink. Stayed for good.'],
    'x-lodge': ['One Yard Line', 'Stopped on the doorstep, at sunrise.'],
    'x-wreck': ['Gary Told Him', 'Gary feels terrible about it. Gary has pudding.'],
    'x-cellar': ['Joined the Band', 'The heads voted. You sing tenor.'],
    'x-ride': ['Get Off My Horse', 'She always stops for him.'],
  },
  // what the page says out loud after each kind of break
  hurt: { shoe: 'You lost a shoe', hat: 'You lost your hat', pants: 'You lost your pants', '': 'The rope held. Barely' },
  // for a phone that can't draw it: one line instead of the scene
  flat: { win: 'You make it. He does not see you go.', hurt: 'It goes badly, but you are still moving.', caught: 'A net. A bear in a bow tie. "Wonderful," says the Count.' },
};
/** Odds of a way through, as the player would say it: "1 in 7". */
export const oneIn = p => (p >= .995 ? 'every time' : `1 in ${p > .28 ? (1 / p).toFixed(1).replace(/\.0$/, '') : Math.round(1 / p).toLocaleString('en-US')}`);
