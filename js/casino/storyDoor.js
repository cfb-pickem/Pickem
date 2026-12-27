// js/casino/storyDoor.js: the story games' card in the lobby (docs/story-games.md). Small on purpose: the game itself (story.js) and everything
// it draws load on the first tap. Members get in; everybody else gets the preview, the price of admission and the survival board to envy.
// Switched off (tools/casino/story.sh): the server says nothing about it, so there is no card.
import './rank.js';

const fmt = n => Number(n || 0).toLocaleString('en-US');
export const STORY = {
  hunt: { name: 'Fourth and Long Island', line: 'A Count hunts his dinner guests. Tonight that\'s you.', tier: 'tenm', club: '$10 Million Club', at: 10000000, art: 'door-hunt' },
  caper: { name: 'Creative Accounting', line: 'Four shell companies, one nervous accountant, zero receipts.', tier: 'club100', club: '$100 Million Club', at: 100000000, art: 'door-caper' },
};
const CSS = `
.st-door{border:1px solid var(--tier);border-radius:var(--cz-r,10px);background:linear-gradient(90deg,rgba(8,10,14,.94) 40%,rgba(8,10,14,.25) 80%),var(--st-art) 78% 40%/auto 118% no-repeat,var(--tier-ink);cursor:pointer;width:100%;text-align:left;font:inherit;color:var(--cz-ivory,#efe8d6)}
.st-door>div{flex:1 1 auto;min-width:0;padding:.35rem .2rem .35rem .45rem}.st-door h2{font:600 1rem/1.15 'Oswald',sans-serif;letter-spacing:.05em;color:var(--tier-hi);text-transform:uppercase}
.st-door p{margin:.15rem 0 0;font-size:.8rem;line-height:1.3}.st-door .rk-plate{margin-top:.35rem;font-size:.66rem}.st-door em{font:500 .8rem/1 'Oswald',sans-serif;font-style:normal;letter-spacing:.06em;text-transform:uppercase;color:var(--tier-hi);flex:0 0 auto;padding:.75rem .7rem;border:1px solid var(--tier);border-radius:6px;background:rgba(8,10,14,.82)}
.st-door:focus-visible{outline:2px solid var(--tier-hi);outline-offset:2px}
`;

export default function start(casino, el) {
  if (!el) return; const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  let view = {}, busy = null, opened = false;
  const load = () => (busy = busy || casino.rpc('casino_story_state').then(v => { view = v || {}; draw(); return view; }, () => view).finally(() => { busy = null; }));
  const open = async (game, more) => { try { const m = await import('./story.js'); if (!view[game]) await load(); if (view[game]) await m.openStory(casino, game, view[game], { reload: async () => (await load())[game], ...more }); } catch (e) { console.error('story failed to open', e); casino.notify('The boat would not start. Try again.'); } finally { load(); } };
  function draw() {
    const games = Object.keys(STORY).filter(g => view[g]); el.hidden = !games.length;
    el.innerHTML = games.map(g => { const s = STORY[g], v = view[g], run = v.run; return `<button type="button" class="st-door is-door${v.in || run ? '' : ' is-locked'}" data-tier="${s.tier}" data-story="${g}" data-testid="casino-story-${g}" style="--st-art:url('${new URL(`../../img/story/${s.art}.webp`, import.meta.url).href}')"><div><h2>${s.name}</h2><p>${run ? `Your run is waiting, with ${fmt(run.holds)} on you.` : s.line}</p>${v.in ? '' : `<span class="rk-plate" data-tier="${s.tier}">${v.can ? `Inside the ${s.club}` : `${s.club} only`}</span>`}</div><em>${run ? 'Go on' : v.in ? 'Play' : 'Look'}</em></button>`; }).join('');
    el.querySelectorAll('[data-story]').forEach(b => b.addEventListener('click', () => open(b.dataset.story)));
    const h = location.hash.slice(1); if (!opened && view[h]) { opened = true; open(h); }
  }
  document.addEventListener('casino:room', () => load()); load();
}
