// js/casino/presence.js: "Playing now" and join a friend's table.
//
// Every few seconds the page checks in (casino_here) with the game tab it has
// open. The answer lists who else is playing what, any join requests waiting
// on me (the host banner: Let in / No thanks), and my own latest request. The
// server decides everything: who may join (room, seats, bots), when the seat is
// granted (between hands), and who may answer (only the host). This file only
// draws it and sends the taps.

const GAME = { blackjack: 'Blackjack', race: 'the races', holdem: "Hold'em", slots: 'the slots', poker: 'video poker' };
const TABLE = { blackjack: 'Blackjack table', race: 'race table', holdem: "Hold'em table" };
const TAB = { blackjack: 'blackjack', race: 'racing', holdem: 'poker/holdem', slots: 'slots', poker: 'poker/vp' };
const POLL_MS = 4000;

const CSS = `
.czj-strip{margin:.5rem 0 .2rem;display:flex;align-items:center;gap:.45rem;overflow-x:auto;scrollbar-width:none;padding-bottom:.15rem}
.czj-strip::-webkit-scrollbar{display:none}
.czj-label{flex:none;font:600 .68rem/1 'Oswald',sans-serif;letter-spacing:.16em;text-transform:uppercase;color:#b4b9c2}
.czj-dot{display:inline-block;width:.5rem;height:.5rem;border-radius:50%;background:#22c55e;margin-right:.35rem;box-shadow:0 0 6px #22c55e}
.czj-who{flex:none;display:flex;align-items:center;gap:.4rem;padding:.25rem .3rem .25rem .65rem;border-radius:999px;
  background:rgba(10,11,13,.92);border:1px solid rgba(218,165,32,.35);color:#e5e7eb;font-size:.82rem;white-space:nowrap}
.czj-who b{color:var(--cfp-gold-2,#F0C75E);font-weight:600}
.czj-who.is-high{border-color:#b91c1c}
.czj-join{min-height:36px;min-width:52px;padding:0 .7rem;border-radius:999px;border:0;cursor:pointer;
  background:var(--cfp-gold,#DAA520);color:#111;font:700 .75rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.czj-join[disabled]{opacity:.5;cursor:default}
.czj-none{color:#9ca3af;font-size:.8rem;white-space:nowrap}
.czj-banner{position:fixed;left:50%;top:max(.6rem,env(safe-area-inset-top));transform:translateX(-50%);z-index:9000;
  width:min(30rem,calc(100vw - 1rem));padding:.8rem .9rem;border-radius:.9rem;background:#111827;
  border:2px solid var(--cfp-gold,#DAA520);box-shadow:0 12px 40px rgba(0,0,0,.6);color:#f9fafb;
  display:flex;flex-wrap:wrap;align-items:center;gap:.5rem .6rem;animation:czj-in .25s ease-out}
@keyframes czj-in{from{transform:translate(-50%,-120%)}to{transform:translate(-50%,0)}}
@media (prefers-reduced-motion:reduce){.czj-banner{animation:none}}
.czj-banner p{flex:1 1 12rem;margin:0;font-size:.95rem;line-height:1.3}
.czj-banner p b{color:var(--cfp-gold-2,#F0C75E)}
.czj-banner .czj-left{font:600 .7rem 'Oswald',sans-serif;color:#9ca3af;letter-spacing:.1em}
.czj-banner button{min-height:44px;padding:0 1rem;border-radius:.6rem;cursor:pointer;font:700 .85rem 'Oswald',sans-serif;letter-spacing:.06em;text-transform:uppercase}
.czj-yes{background:#16a34a;color:#fff;border:0}
.czj-no{background:transparent;color:#e5e7eb;border:1px solid rgba(255,255,255,.35)}
`;

function injectOnce() {
  if (document.getElementById('casino-join-css')) return;
  const s = document.createElement('style');
  s.id = 'casino-join-css';
  s.textContent = CSS;
  document.head.appendChild(s);
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The game the open tab is showing, for casino_here.
function hereGame() {
  const h = location.hash.slice(1);
  if (h.startsWith('poker/vp')) return 'poker';
  if (h.startsWith('poker')) return 'holdem';
  return { blackjack: 'blackjack', racing: 'race', slots: 'slots', leaderboard: 'leaderboard' }[h] || 'lobby';
}

function whatLine(p) {
  const room = p.room === 'high' ? 'High Roller Room ' : '';
  if (p.game === 'race') return `is at the ${room}races`;
  if (p.game === 'slots') return `is at the ${room}slots`;
  return `is playing ${room}${GAME[p.game] || p.game}`;
}

export function startPresence(casino, { openTab }) {
  injectOnce();
  const strip = document.getElementById('cz-playing');
  let banner = null;
  let shownBanner = null;
  let busy = false;
  const seenKey = 'czj-seen';
  const seen = () => { try { return sessionStorage.getItem(seenKey) || ''; } catch (_) { return ''; } };
  const markSeen = k => { try { sessionStorage.setItem(seenKey, k); } catch (_) { /* private mode */ } };

  function drawStrip(v) {
    if (!strip) return;
    const others = (v.playing || []).filter(p => !p.me);
    const out = v.outgoing && (v.outgoing.status === 'pending' || v.outgoing.status === 'accepted') ? v.outgoing : null;
    strip.innerHTML = `<span class="czj-label"><span class="czj-dot" aria-hidden="true"></span>Playing now</span>` + (others.length
      ? others.map(p => {
        const asked = out && out.host === p.name;
        const btn = asked
          ? (out.status === 'pending'
            ? '<button type="button" class="czj-join" data-cancel="1" data-testid="casino-join-cancel" aria-label="Take back the request">Asked ✕</button>'
            : '<button type="button" class="czj-join" disabled>Next hand</button>')
          : p.joinable
            ? `<button type="button" class="czj-join" data-join="${p.id}" data-testid="casino-join" aria-label="Ask to join ${esc(p.name)}">Join</button>`
            : '';
        return `<span class="czj-who${p.room === 'high' ? ' is-high' : ''}" data-testid="casino-playing-row" data-name="${esc(p.name)}"`
          + `${p.why_not ? ` title="${esc(p.why_not)}"` : ''}><span><b>${esc(p.name)}</b> ${esc(whatLine(p))}</span>${btn}</span>`;
      }).join('')
      : '<span class="czj-none">Nobody else at the tables right now.</span>');
  }

  function drawBanner(v) {
    const req = (v.incoming || [])[0];
    if (!req) { if (banner) { banner.remove(); banner = null; shownBanner = null; } return; }
    if (shownBanner === req.id && banner) {
      banner.querySelector('.czj-left').textContent = `${req.expires_in}s`;
      return;
    }
    if (banner) banner.remove();
    shownBanner = req.id;
    banner = document.createElement('div');
    banner.className = 'czj-banner';
    banner.setAttribute('role', 'alertdialog');
    banner.setAttribute('aria-label', 'Join request');
    banner.dataset.testid = 'casino-join-banner';
    banner.innerHTML = `<p data-testid="casino-join-banner-text"><b>${esc(req.name)}</b> wants to join your ${esc(TABLE[req.game] || req.game)}</p>`
      + `<span class="czj-left" aria-hidden="true">${req.expires_in}s</span>`
      + `<button type="button" class="czj-yes" data-testid="casino-join-accept">Let in</button>`
      + `<button type="button" class="czj-no" data-testid="casino-join-decline">No thanks</button>`;
    const answer = async yes => {
      banner?.querySelectorAll('button').forEach(b => { b.disabled = true; });
      try {
        const r = await casino.rpc('casino_join_answer', { p_id: req.id, p_accept: yes });
        const st = r?.answered?.status;
        if (yes) casino.toast(st === 'seated' ? `${req.name} sat down at your table.` : `${req.name} sits down after this hand.`);
        apply(r);
      } catch (e) { casino.toast(e.message); }
      if (banner) { banner.remove(); banner = null; }
    };
    banner.querySelector('.czj-yes').addEventListener('click', () => answer(true));
    banner.querySelector('.czj-no').addEventListener('click', () => answer(false));
    document.body.appendChild(banner);
  }

  function noteOutgoing(o) {
    if (!o) return;
    const key = `${o.id}:${o.status}`;
    if (seen() === key) return;
    markSeen(key);
    if (o.status === 'pending') return;
    if (o.status === 'accepted') { casino.toast(`${o.host} let you in. You'll sit down after this hand.`); return; }
    if (o.status === 'seated') {
      casino.toast(`${o.host} let you in. Pull up a chair.`);
      casino.say(`Look at you, making friends. ${o.host} will take your Picky Bucks personally.`);
      openTab(TAB[o.game] || 'leaderboard');
      return;
    }
    if (o.status === 'declined' || (o.status === 'expired' && o.note === 'timeout')) {
      casino.toast(`${o.host} passed. Maybe next hand.`);
      return;
    }
    if (o.status === 'expired') casino.toast(`Couldn't seat you with ${o.host}: ${o.note || 'the table moved on'}.`);
  }

  function apply(v) {
    if (!v) return;
    drawStrip(v);
    drawBanner(v);
    noteOutgoing(v.outgoing);
  }

  async function tick() {
    if (busy || document.hidden) return;
    busy = true;
    try { apply(await casino.rpc('casino_here', { p_game: hereGame() })); } catch (_) { /* next tick */ }
    busy = false;
  }

  strip?.addEventListener('click', async e => {
    const j = e.target.closest('[data-join]');
    const c = e.target.closest('[data-cancel]');
    if (!j && !c) return;
    (j || c).disabled = true;
    try {
      const v = j ? await casino.rpc('casino_join_request', { p_presence: Number(j.dataset.join) })
                  : await casino.rpc('casino_join_cancel');
      if (j) {
        const who = j.closest('[data-name]')?.dataset.name;
        casino.toast(`Asked ${who} to let you in.`);
      }
      apply(v);
    } catch (err) {
      casino.toast(err.message);
      (j || c).disabled = false;
    }
  });

  tick();
  setInterval(tick, POLL_MS);
  addEventListener('hashchange', tick);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
}
