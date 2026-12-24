// js/bugReport.js: "Report a bug", the sheet every page opens from the menu (js/nav.js) and the casino from under each
// game. Say what broke, add a picture if it helps, send. The bug desk checks it; a real, new bug pays 20,000 (decided in
// Postgres, docs/casino.md "Report a bug"). The list under the form shows what came of the player's own reports.
import { supabase } from './supabaseClient.js';
import { recentErrors } from './bugTrail.js';

const NEWS = 'cfb_bug_news';   // ids of my reports still waiting on an answer
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => Number(n || 0).toLocaleString('en-US');

// Why a report didn't pay. The desk only ever sends one of these keys, never its own words.
const WHY = {
  works_as_designed: "Not a bug: that's how it's meant to work.",
  bad_luck: "Not a bug: we checked, and that was just the cards. Picky sends his regards.",
  feature_request: 'Not a bug, but a fair idea. Rewards are for things that are broken.',
  couldnt_reproduce: "We tried it and it worked for us. If it happens again, send the exact steps and a picture.",
  needs_detail: "We couldn't tell what broke. Send it again with where you were and what you tapped.",
  duplicate: 'Good eye, but somebody beat you to that one. The first report gets the reward.',
  already_fixed: 'That one is already fixed. Refresh the page and it should be gone.',
  not_a_report: "That one didn't describe something broken on the site.",
  own_doing: 'Not a bug on our side: something on your end changed the page.',
  couldnt_check: "We couldn't finish checking this one. Please send it again.",
};
const STATE = {
  received: () => ['Received', 'In line to be checked.'],
  checking: () => ['Checking', 'Trying to make it happen right now.'],
  confirmed: r => ['Confirmed', r.held ? `A real bug. ${money(r.paid)} is yours. The fix needs a closer look.` : `A real bug. ${money(r.paid)} is yours. The fix is on the way.`],
  fixed: r => ['Fixed', `${money(r.paid)} paid, and the fix is live. Refresh to get it.`],
  closed: r => [r.reason === 'duplicate' ? 'Already reported' : r.reason === 'already_fixed' ? 'Already fixed' : r.reason === 'couldnt_check' ? 'Not checked' : 'Not a bug', WHY[r.reason] || ''],
};
export const describe = r => (STATE[r.status] || STATE.received)(r);

const CSS = `
.bgr{position:fixed;inset:0;z-index:420;display:flex;align-items:flex-end;justify-content:center;background:rgba(0,0,0,.65)}
.bgr[hidden]{display:none}
.bgr-card{box-sizing:border-box;width:min(34rem,100%);max-height:min(92vh,92dvh);overflow:auto;overscroll-behavior:contain;padding:1rem 1rem calc(1rem + env(safe-area-inset-bottom));
  background:#131815;color:#efe8d6;border:1px solid rgba(201,162,74,.6);border-bottom:0;border-radius:14px 14px 0 0;font:400 .95rem/1.4 'Roboto',sans-serif}
.bgr-head{display:flex;align-items:center;justify-content:space-between;gap:1rem}
.bgr h2{margin:0;font:600 1.15rem/1.2 'Oswald',sans-serif;letter-spacing:.04em;color:#dfbd6e}
.bgr h3{margin:1.1rem 0 .3rem;font:500 .85rem/1 'Oswald',sans-serif;letter-spacing:.06em;color:#a29d8e}
.bgr p{margin:.35rem 0 .7rem;color:#c9c3b2}
.bgr button{min-height:44px;cursor:pointer}
.bgr-x{width:44px;margin:-.4rem -.6rem -.4rem 0;border:0;background:none;color:#a29d8e;font-size:1.5rem;line-height:1}
.bgr textarea{box-sizing:border-box;display:block;width:100%;min-height:6.5rem;padding:.7rem;border:1px solid rgba(233,222,193,.24);border-radius:8px;background:#0a0c0b;color:#efe8d6;
  font:400 16px/1.4 'Roboto',sans-serif;resize:vertical}
.bgr textarea:focus,.bgr button:focus-visible,.bgr-pic:focus-within{outline:2px solid #c9a24a;outline-offset:1px}
.bgr-row{display:flex;gap:.6rem;margin-top:.7rem}
.bgr-pic{flex:1 1 0;min-width:0;display:flex;align-items:center;justify-content:center;min-height:46px;padding:0 .6rem;border:1px solid rgba(233,222,193,.24);border-radius:8px;cursor:pointer;
  overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
.bgr-pic input{position:absolute;opacity:0;width:1px;height:1px}
.bgr-go{flex:1 1 0;border:0;border-radius:8px;background:#c9a24a;color:#17130a;font:600 .95rem 'Oswald',sans-serif;letter-spacing:.06em}
.bgr-go[disabled]{opacity:.55;cursor:default}
.bgr-err{min-height:1.3em;margin-top:.5rem;color:#e07b6e}
.bgr-err.is-ok{color:#7cc48a}
.bgr-fine{font-size:.78rem;color:#a29d8e}
.bgr ul{list-style:none;margin:0;padding:0}
.bgr li{padding:.6rem 0;border-top:1px solid rgba(233,222,193,.14)}
.bgr li b{font:500 .9rem/1.2 'Oswald',sans-serif;letter-spacing:.03em}
.bgr li[data-s="confirmed"] b,.bgr li[data-s="fixed"] b{color:#7cc48a}
.bgr li q{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:#a29d8e;font-size:.82rem;quotes:none}
@media (min-width:640px){.bgr{align-items:center}.bgr-card{border-bottom:1px solid rgba(201,162,74,.6);border-radius:14px}}
`;

let root = null, shot = null, back = null;
const $ = s => root.querySelector(s);

const clean = e => {
  const m = String(e?.message || e || '');
  return /failed to fetch|load failed|networkerror|fetch failed/i.test(m) ? 'Lost the connection. Check your signal and try again.' : m.replace(/^casino:\s*/i, '') || 'That didn\'t go through. Try again.';
};

// Where the player is: the page, the open game and room, the deploy, the browser and its size. No names, no address.
export function context() {
  const ua = navigator.userAgent, b = document.body.dataset;
  const panel = document.querySelector('.cz-panel:not([hidden])');
  const sub = panel?.querySelector('[data-sub][aria-pressed="true"]')?.dataset.sub;
  const os = (ua.match(/(?:iPhone )?OS [\d_]+|Android \d+|Mac OS X|Windows NT [\d.]+|Linux/) || ['?'])[0];
  const app = (ua.match(/(?:CriOS|FxiOS|EdgiOS|Edg|Firefox|Chrome|Version)\/\d+/) || ['?'])[0].replace('Version', 'Safari');
  return { page: b.page || location.pathname.split('/').pop(), game: b.czTab ? (sub ? `${b.czTab}/${sub}` : b.czTab) : undefined,
    room: document.querySelector('.cz-title')?.textContent, version: String(window.__czBuild || document.lastModified),
    browser: `${app} on ${os.replace(/_/g, '.')}`, screen: `${innerWidth}x${innerHeight} @${devicePixelRatio}`, errors: recentErrors() };
}

// A picture, made small enough to send. Drawn again on a canvas, so the photo's own data (place, time) stays behind.
async function shrink(file) {
  const img = await createImageBitmap(file);
  for (const max of [1400, 1000, 700]) {
    const k = Math.min(1, max / Math.max(img.width, img.height));
    const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    const url = c.toDataURL('image/jpeg', 0.75);
    if (url.length < 650000) return url;
  }
  throw new Error('That picture is too big. Try a screenshot.');
}

function remember(reports) {
  const wait = reports.filter(r => ['received', 'checking'].includes(r.status) || (r.status === 'confirmed' && !r.held)).map(r => `${r.id}:${r.status}`);
  try { wait.length ? localStorage.setItem(NEWS, JSON.stringify(wait)) : localStorage.removeItem(NEWS); } catch (e) { /* private mode */ }
}

function paint(m) {
  remember(m.reports);
  $('.bgr-form').hidden = !m.open || m.left < 1;
  $('.bgr-shut').hidden = m.open && m.left > 0;
  $('.bgr-shut').textContent = !m.open ? 'Bug reports are closed right now.' : "That's all your reports for today. More tomorrow.";
  $('.bgr-list').innerHTML = m.reports.length ? '<h3>Your reports</h3><ul>' + m.reports.map(r => {
    const [name, more] = describe(r);
    return `<li data-s="${esc(r.status)}" data-testid="bug-row"><b>${esc(name)}</b><q>${esc(r.text)}</q><span>${esc(more)}</span></li>`;
  }).join('') + '</ul>' : '';
}

function build() {
  document.head.append(Object.assign(document.createElement('style'), { id: 'bgr-css', textContent: CSS }));
  root = Object.assign(document.createElement('div'), { className: 'bgr', hidden: true });
  root.dataset.testid = 'bug-sheet';
  root.innerHTML = `<div class="bgr-card" role="dialog" aria-modal="true" aria-labelledby="bgr-h">
    <div class="bgr-head"><h2 id="bgr-h">Report a bug</h2><button type="button" class="bgr-x" aria-label="Close" data-testid="bug-close">&times;</button></div>
    <form class="bgr-form" hidden>
      <p>Say what broke. If it's real and nobody reported it first, you get 20,000 Picky Bucks.</p>
      <label class="sr-only" for="bgr-text">What went wrong?</label>
      <textarea id="bgr-text" maxlength="1000" data-testid="bug-text" placeholder="What did you do, what happened, and what should have happened?"></textarea>
      <div class="bgr-row">
        <label class="bgr-pic"><input type="file" accept="image/*" data-testid="bug-pic"><span>Add a screenshot</span></label>
        <button type="submit" class="bgr-go" data-testid="bug-send">Send report</button>
      </div>
      <p class="bgr-fine">Sends the game you're on, your browser, recent errors and your last few plays with it.</p>
    </form>
    <p class="bgr-shut" hidden></p>
    <div class="bgr-err" role="status" data-testid="bug-msg"></div>
    <div class="bgr-list"></div></div>`;
  document.body.append(root);
  const err = (t, ok) => { $('.bgr-err').textContent = t; $('.bgr-err').classList.toggle('is-ok', !!ok); };
  root.addEventListener('click', e => { if (e.target === root) close(); });
  root.addEventListener('keydown', e => {
    if (e.key === 'Escape') { close(); return; }
    if (e.key !== 'Tab') return;
    const all = [...root.querySelectorAll('button, textarea, input')].filter(x => x.offsetParent && !x.disabled), at = all.indexOf(document.activeElement);
    if (e.shiftKey ? at <= 0 : at === all.length - 1) { e.preventDefault(); all.at(e.shiftKey ? -1 : 0)?.focus(); }
  });
  $('.bgr-x').addEventListener('click', close);
  $('.bgr-pic input').addEventListener('change', async e => {
    const f = e.target.files[0], tag = $('.bgr-pic span');
    shot = null; err('');
    if (!f) { tag.textContent = 'Add a screenshot'; return; }
    try { shot = await shrink(f); tag.textContent = 'Screenshot added'; } catch (x) { tag.textContent = 'Add a screenshot'; err(/too big/.test(x.message) ? x.message : "That file isn't a picture we can read."); }
  });
  $('.bgr-form').addEventListener('submit', async e => {
    e.preventDefault();
    const go = $('.bgr-go'), box = $('#bgr-text');
    if (go.disabled) return;
    if (box.value.trim().length < 10) { err('Say a little more about what went wrong.'); box.focus(); return; }
    go.disabled = true; err('');
    const { data, error } = await supabase.rpc('casino_bug_report', { p_text: box.value, p_context: context(), p_shot: shot }).then(r => r, x => ({ error: x }));
    go.disabled = false;
    if (error) { err(clean(error)); return; }
    box.value = ''; shot = null; $('.bgr-pic input').value = ''; $('.bgr-pic span').textContent = 'Add a screenshot';
    paint(data);
    err('Got it. The answer shows up right here, usually within a few hours.', true);
  });
}

function close() {
  root.hidden = true;
  document.documentElement.style.overflow = document.body.style.overflow = '';
  back?.focus?.();
}

export async function openBugReport() {
  if (!root) build();
  back = document.activeElement;
  root.hidden = false;
  document.documentElement.style.overflow = document.body.style.overflow = 'hidden';
  $('.bgr-err').textContent = '';
  $('.bgr-x').focus();
  const { data, error } = await supabase.rpc('casino_bug_mine').then(r => r, x => ({ error: x }));
  if (error) { $('.bgr-err').textContent = clean(error); return; }
  paint(data);
}

// The casino asks this once on the way in, only when a report of mine was still open: say what came of it.
export async function bugNews(casino) {
  let before = [];
  try { before = JSON.parse(localStorage.getItem(NEWS) || '[]'); } catch (e) { /* start over */ }
  const { data } = await supabase.rpc('casino_bug_mine');
  if (!data) return;
  for (const r of data.reports) {
    if (!before.some(x => x.startsWith(`${r.id}:`) && x !== `${r.id}:${r.status}`)) continue;
    const [name, more] = describe(r), wasPaid = before.includes(`${r.id}:confirmed`);
    if (r.status === 'checking') continue;
    casino.notify({ text: r.paid && !wasPaid ? 'Your bug was real' : `Your bug report: ${name.toLowerCase()}`, amount: r.paid && !wasPaid ? r.paid : undefined, detail: more, key: `bug-${r.id}`, testid: 'bug-news' });
  }
  remember(data.reports);
}
