// js/casino/human.js: the door (Charlie, 2026-12-22): show Picky you're a person before you bet.
//
// The rule is the server's (casino_door, migration 20261223040000): a bet, spin or
// card from a login with no fresh human pass is refused with the hint "human_check"
// (and the widget's public key as the detail). The shell's rpc() then calls
// humanCheck(), which shows Cloudflare Turnstile in a small card, hands its token to
// casino_human_verify, and the shell repeats the move. Most people see it for a second
// or two and tap nothing; the pass lasts a couple of hours on that login and browser.
// No em dashes in copy.

const SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

const CSS = `
.czh{position:fixed;inset:0;z-index:410;display:grid;place-items:center;padding:1rem;background:rgba(5,6,5,.8)}
.czh-card{width:min(100%,21.5rem);padding:1.25rem 1rem 1rem;border-radius:var(--cz-r,10px);text-align:center;background:var(--cz-panel,#131815);
  border:1px solid var(--cz-line-strong,rgba(201,162,74,.6));box-shadow:var(--cz-shadow,0 8px 24px rgba(0,0,0,.4))}
.czh-h{margin:0 0 .35rem;font:600 1.3rem/1.1 'Oswald',sans-serif;letter-spacing:.04em;text-transform:uppercase;color:var(--cz-brass-hi,#dfbd6e)}
.czh-p{margin:0 0 .85rem;color:var(--cz-ivory,#efe8d6);font:400 .95rem/1.45 'Roboto',sans-serif}
.czh-w{min-height:65px;display:grid;place-items:center;color:var(--cz-muted,#a29d8e);font-size:.85rem}
.czh-e{min-height:1.2em;margin:.5rem 0 0;color:var(--cz-loss,#e07b6e);font-size:.85rem;line-height:1.35}
.czh-b{display:flex;gap:.5rem;justify-content:center;margin-top:.5rem}
.czh-b button{min-height:44px;padding:0 1rem;border-radius:var(--cz-r-sm,6px);cursor:pointer;font:600 .85rem 'Oswald',sans-serif;letter-spacing:.08em;text-transform:uppercase}
.czh-again{border:0;color:#17130a;background:var(--cz-brass,#c9a24a)}
.czh-no{color:var(--cz-ivory,#efe8d6);background:transparent;border:1px solid var(--cz-line,rgba(233,222,193,.14))}
.czh-again[hidden]{display:none}
`;

let lib = null;
function turnstile() {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  lib = lib || new Promise((ok, no) => {
    const s = document.createElement('script');
    s.src = SRC;
    s.async = true;
    s.onload = () => (window.turnstile ? ok(window.turnstile) : no(new Error('no turnstile')));
    s.onerror = () => { s.remove(); no(new Error('blocked')); };
    document.head.appendChild(s);
  }).catch(e => { lib = null; throw e; });
  return lib;
}

let open = null;
// verify(token) -> Promise (rejects with a sentence for the player). Resolves true with a
// pass, false if they closed it. Moves refused at the same moment share one card.
export function humanCheck(sitekey, verify, why = "Prove you're a person and your bet goes right in.") {
  open = open || ask(sitekey, verify, why).finally(() => { open = null; });
  return open;
}

function ask(sitekey, verify, why) {
  if (!document.getElementById('casino-human-css')) {
    const s = document.createElement('style');
    s.id = 'casino-human-css';
    s.textContent = CSS;
    document.head.appendChild(s);
  }
  return new Promise(resolve => {
    const el = document.createElement('div');
    el.className = 'czh';
    el.dataset.testid = 'casino-human';
    el.innerHTML = `<div class="czh-card" role="dialog" aria-modal="true" aria-labelledby="czh-h">
      <h2 class="czh-h" id="czh-h">ID check</h2>
      <p class="czh-p">Picky had a robot problem. ${why}</p>
      <div class="czh-w" data-testid="casino-human-widget">One second...</div>
      <p class="czh-e" aria-live="polite" data-testid="casino-human-error"></p>
      <div class="czh-b"><button type="button" class="czh-again" data-testid="casino-human-again" hidden>Try again</button>
        <button type="button" class="czh-no" data-testid="casino-human-cancel">Not now</button></div></div>`;
    document.body.appendChild(el);
    const err = el.querySelector('.czh-e'), again = el.querySelector('.czh-again'), box = el.querySelector('.czh-w');
    let id = null, over = false;
    const done = v => {
      if (over) return;
      over = true;
      try { if (id !== null) window.turnstile.remove(id); } catch (e) { /* gone already */ }
      el.remove();
      resolve(v);
    };
    const fail = text => { if (!over) { err.textContent = text; again.hidden = false; } };
    async function start() {
      err.textContent = '';
      again.hidden = true;
      try {
        const t = await turnstile();
        if (over) return;
        if (id !== null) { t.reset(id); return; }
        box.textContent = '';
        id = t.render(box, {
          sitekey, action: 'casino', theme: 'dark', size: 'flexible',
          callback: async token => {
            try { await verify(token); done(true); } catch (e) { fail(e.message); }
          },
          'error-callback': () => { fail("The check couldn't finish in this browser. Try again, or refresh the page."); return true; },
        });
      } catch (e) {
        fail("Couldn't load the check. Turn off your ad blocker or check your signal, then try again.");
      }
    }
    again.addEventListener('click', start);
    el.querySelector('.czh-no').addEventListener('click', () => done(false));
    start();
  });
}
