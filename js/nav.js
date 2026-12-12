// /js/nav.js
import { supabase } from './supabaseClient.js';
import { sessionInfo } from './session.js';
import { initPrefetch } from './prefetch.js';
import { initSeasonalTreats } from './seasonalTreats.js';
import { LEAGUES_ON, currentLeague, myLeagues } from './league.js';

const LINKS = [
  { href: './index.html',        key: 'leaderboard',  label: 'Leaderboard' },
  { href: './picks.html',        key: 'picks',        label: 'Make Picks', authOnly: true, id: 'nav-picks' },
  { href: './cfb-genius.html',   key: 'genius',       label: 'League Info' },
  { href: './stats.html',        key: 'stats',        label: 'Stats' },
  // Picky's Losers Casino: open to every league member with a team (and the
  // commissioner). Postgres decides who that is (casino_status); see docs/casino.md.
  { href: './casino.html',       key: 'casino',       label: "Picky's Casino", authOnly: true, id: 'nav-casino', casinoOnly: true },
  { href: './commissioner.html', key: 'commissioner', label: 'Commissioner', authOnly: true, id: 'nav-commissioner', commissionerOnly: true },
  // The sandbox is index.html with an overlay switched on, not a second copy of
  // the leaderboard — see js/sandbox.js.
  { href: './index.html?sandbox=1', key: 'sandbox', label: 'Sandbox', authOnly: true, id: 'nav-sandbox', commissionerOnly: true }
];

function clsActive(isActive){
  return isActive
    ? 'text-[var(--cfp-gold-2)] border-b-2 border-[var(--cfp-gold)]'
    : 'text-gray-300 hover:text-[var(--cfp-ivory)] transition-colors';
}

let didSubscribe = false;

export default async function initNav(){
  initSeasonalTreats();
  const mount = document.getElementById('site-nav');
  if (!mount) return;

  // Asked alongside sessionInfo, not after it, so the casino check costs no
  // extra round trip. Fails closed: any error means no casino link.
  const casinoCheck = (async () => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return false;
    const { data, error } = await supabase.rpc('casino_status');
    return !error && !!data?.allowed;
  })().catch(() => false);
  const [{ signedIn, isCommissioner }, casinoAllowed] = await Promise.all([sessionInfo(), casinoCheck]);

  // WHICH PAGE ARE WE ON. The sandbox has no page of its own: it is index.html
  // with an overlay switched on, so the body still reports "leaderboard". Relabel
  // it here so the nav highlights Sandbox and the mobile bar names the mode you
  // are actually in — which matters precisely because the two look alike.
  //
  // Gated on isCommissioner deliberately. Somebody else arriving with the
  // parameter gets an ordinary leaderboard, nav included, with nothing to notice.
  const rawPage = document.body?.dataset?.page || '';
  const inSandbox = rawPage === 'leaderboard'
    && isCommissioner
    && new URLSearchParams(location.search).has('sandbox');
  const current = inSandbox ? 'sandbox' : rawPage;

  const PAGE_LABELS = {
    leaderboard: 'Leaderboard', picks: 'Make Picks', genius: 'League Info',
    stats: 'Stats', commissioner: 'Commissioner', tiebreakers: 'Tiebreakers',
    sandbox: 'Sandbox', casino: "Picky's Casino"
  };
  const currentLabel = PAGE_LABELS[current] || 'CFB Pick&rsquo;em';

  // Build nav items
  const visibleLinks = LINKS.filter(l => {
    if (l.commissionerOnly && !isCommissioner) return false;
    if (l.casinoOnly && !casinoAllowed) return false;
    return !l.authOnly || signedIn;
  });

  const items = visibleLinks.map(l => {
    const active = l.key === current;
    const idAttr = l.id ? ` id="${l.id}"` : '';
    return `<li${idAttr}><a href="${l.href}" class="block px-4 py-3 ${clsActive(active)}">${l.label}</a></li>`;
  }).join('');

  mount.innerHTML = `
    <nav class="mb-5 text-sm font-semibold tracking-wider uppercase font-['Oswald',_sans-serif]">
      <!-- Mobile bar. The page name lives here on purpose: a hamburger and a
           Sign out button told you nothing about where you were. -->
      <div class="navbar md:hidden">
        <button id="nav-toggle" class="navbar-burger" aria-label="Open menu"
                aria-expanded="false" aria-controls="nav-mobile-menu">
          <svg id="nav-icon-open" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" d="M4 6h16M4 12h16M4 18h16"/>
          </svg>
          <svg id="nav-icon-close" class="hidden" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path stroke-linecap="round" d="M6 18L18 6M6 6l12 12"/>
          </svg>
        </button>
        <span class="navbar-where">${currentLabel}</span>
        ${signedIn
          ? `<button id="nav-signout-mobile" class="navbar-auth">Sign out</button>`
          : `<a href="./signin.html" class="navbar-auth">Sign In</a>`
        }
      </div>

      <!-- Mobile menu: a sheet over the page rather than a block that shoves it
           down. Backdrop closes it, so does Escape. -->
      <div id="nav-scrim" class="nav-scrim md:hidden" hidden></div>
      <ul id="nav-mobile-menu" class="nav-sheet md:hidden" hidden>
        ${visibleLinks.map(l => {
          const active = l.key === current;
          return `<li><a href="${l.href}" class="nav-sheet-link${active ? ' is-active' : ''}">
            <span>${l.label}</span>
            ${active ? '<span class="nav-sheet-dot" aria-hidden="true"></span>' : ''}
          </a></li>`;
        }).join('')}
      </ul>

      <!-- Desktop: horizontal nav (hidden on mobile) -->
      <ul class="hidden md:flex flex-wrap items-center gap-2 border-b border-[rgba(231,231,231,.08)]">
        ${items}
        <li class="ml-auto ${signedIn ? 'hidden' : ''}" id="nav-signin">
          <a href="./signin.html" class="block px-4 py-3 text-gray-300 hover:text-[var(--cfp-ivory)] transition-colors">Sign Up / Sign In</a>
        </li>
        <li class="ml-auto ${signedIn ? '' : 'hidden'}" id="nav-signout">
          <button id="sign-out-btn" class="block px-4 py-3 text-gray-300 hover:text-[var(--cfp-ivory)] transition-colors">Sign out</button>
        </li>
      </ul>
    </nav>
  `;

  // Multi-league (js/league.js): which league this is, a switcher, the league page. Nothing while it's off.
  if (LEAGUES_ON) mountLeagueBar(mount, signedIn).catch(() => {});

  // Redirect if user is not commissioner but tries to access commissioner.html
  if (current === 'commissioner' && !isCommissioner) {
    window.location.href = './index.html';
  }

  // Wire hamburger toggle
  const toggle = document.getElementById('nav-toggle');
  const mobileMenu = document.getElementById('nav-mobile-menu');
  const iconOpen = document.getElementById('nav-icon-open');
  const iconClose = document.getElementById('nav-icon-close');

  const scrim = document.getElementById('nav-scrim');
  const bar = mount.querySelector('.navbar');

  if (toggle && mobileMenu) {
    let menuOpen = false;

    // WHERE THE SHEET STARTS.
    //
    // The sheet is fixed to the top of the viewport and clears the bar with top
    // padding, and that padding used to be a hard-coded 49px - the bar's height.
    // But the bar is sticky, not fixed: it only sits at y=0 once the page has
    // scrolled past it. At the top of the page - which is exactly where you are
    // when you first reach for the menu - it sits at y=16, below the 1rem of
    // padding every page wraps its content in. So the sheet opened 16px too high
    // and the first item, always the page you are on, was clipped behind the bar
    // with its highlight half hidden.
    //
    // Measuring instead of assuming fixes both positions with one rule, and
    // keeps working if the page padding or the bar's height ever changes.
    const seatBelowBar = () => {
      if (!bar) return;
      mobileMenu.style.paddingTop = Math.round(bar.getBoundingClientRect().bottom) + 'px';
    };

    const setOpen = open => {
      menuOpen = open;
      // `hidden` first so the sheet is out of the tab order when closed, then a
      // class on the next frame so the transition actually runs.
      if (open) {
        mobileMenu.hidden = false;
        if (scrim) scrim.hidden = false;
        seatBelowBar();
        requestAnimationFrame(() => {
          mobileMenu.classList.add('is-open');
          scrim?.classList.add('is-open');
        });
        document.body.style.overflow = 'hidden';
      } else {
        mobileMenu.classList.remove('is-open');
        scrim?.classList.remove('is-open');
        document.body.style.overflow = '';
        setTimeout(() => {
          if (!menuOpen) { mobileMenu.hidden = true; if (scrim) scrim.hidden = true; }
        }, 200);
      }
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
      iconOpen?.classList.toggle('hidden', open);
      iconClose?.classList.toggle('hidden', !open);
    };

    toggle.addEventListener('click', () => setOpen(!menuOpen));
    scrim?.addEventListener('click', () => setOpen(false));
    // Turning the phone over with the menu open moves the bar under it. The page
    // itself cannot scroll while the sheet is up, so this is the only way the
    // measurement goes stale.
    window.addEventListener('resize', () => { if (menuOpen) seatBelowBar(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && menuOpen) setOpen(false); });
    // Tapping a link navigates, but close anyway so a cached back-nav is tidy.
    mobileMenu.querySelectorAll('a').forEach(a => a.addEventListener('click', () => setOpen(false)));
  }

  // Wire sign-out (desktop)
  const signOutBtn = document.getElementById('sign-out-btn');
  signOutBtn?.addEventListener('click', async () => {
    await supabase.auth.signOut();
    window.location.href = './index.html';
  });

  // Wire sign-out (mobile)
  const signOutMobile = document.getElementById('nav-signout-mobile');
  signOutMobile?.addEventListener('click', async () => {
    await supabase.auth.signOut();
    window.location.href = './index.html';
  });

  function setAuthButtons(isSignedIn){
    const signInLi = document.getElementById('nav-signin');
    const signOutLi = document.getElementById('nav-signout');
    if (signInLi)  signInLi.classList.toggle('hidden',  isSignedIn);
    if (signOutLi) signOutLi.classList.toggle('hidden', !isSignedIn);
  }

  function redirectIfOnAuthOnlyPage(isSignedIn){
    if (isSignedIn) return;
    const onAuthOnlyPage = LINKS.some(l => l.authOnly && l.key === current);
    if (onAuthOnlyPage) window.location.href = './index.html';
  }

  // Links exist now, so hover/tap prefetching can be wired up.
  initPrefetch();

  if (!didSubscribe) {
    didSubscribe = true;

    supabase.auth.onAuthStateChange((event, newSession) => {
      if (event === 'SIGNED_IN') {
        setAuthButtons(true);
      } else if (event === 'SIGNED_OUT') {
        setAuthButtons(false);
        redirectIfOnAuthOnlyPage(false);
      }
    });
  }
}

async function mountLeagueBar(mount, signedIn){
  const [lg, mine] = await Promise.all([currentLeague(), signedIn ? myLeagues() : Promise.resolve([])]);
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const seen = new Map([[1, { slug: 'main', name: "CFB Pick'em" }]]);
  for (const m of mine) if (!seen.has(Number(m.league_id))) seen.set(Number(m.league_id), { slug: m.slug, name: m.name });
  if (lg.id !== 1) seen.set(lg.id, { slug: lg.slug, name: lg.name });
  if (seen.size < 2 && !signedIn && !lg.missing) return;
  const bar = document.createElement('div');
  bar.className = 'league-bar';
  bar.style.cssText = 'display:flex;flex-wrap:wrap;gap:.75rem;align-items:center;justify-content:flex-end;'
    + 'margin:-.75rem 0 1rem;font-size:.8rem;font-family:Oswald,sans-serif;letter-spacing:.06em;text-transform:uppercase';
  const opts = [...seen].map(([id, l]) =>
    `<option value="${esc(l.slug)}"${id === lg.id ? ' selected' : ''}>${esc(l.name)}</option>`).join('');
  bar.innerHTML = (lg.missing
      ? `<span style="color:#f0b46a">That league is private. Sign in with an account that's in it.</span>` : '')
    + (seen.size > 1
      ? `<label style="color:#d1d5db">League <select id="league-switch" style="background:transparent;color:var(--cfp-ivory);`
        + `border:1px solid rgba(233,185,73,.35);padding:.2rem .4rem">${opts}</select></label>` : '')
    + (signedIn ? `<a href="./league.html${lg.id === 1 ? '' : `?league=${encodeURIComponent(lg.slug)}`}"`
        + ` style="color:var(--cfp-gold-2)">Leagues</a>` : '');
  mount.appendChild(bar);
  bar.querySelector('#league-switch')?.addEventListener('change', e => {
    const u = new URL(location.href);
    u.searchParams.set('league', e.target.value);
    location.href = u.toString();
  });
}
