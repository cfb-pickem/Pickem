// js/holidayVideo.js — Santa Picky's Christmas video, featured on the leaderboard and the casino
// from Dec 23 through Dec 25, 2026 (America/Chicago). Charlie 2026-12-13: "a featured holiday spot
// ... It disappears automatically after Dec 25; date-gated in code, no manual step."
//
// Outside the window this module does nothing but one date check. Inside it, a card goes in right
// under the nav: the video starts muted and looping (unless the visitor prefers reduced motion,
// then it waits for a tap on its poster), and tapping it plays it from the top with sound.
// Any failure leaves the page untouched.
// after: where the card goes instead of under the nav (the casino on a phone puts it under its tabs).

export const HOLIDAY_VIDEO = {
  // ?v= is bumped with each new cut, so nobody gets the old one from cache
  src: './media/santa-picky-2026.mp4?v=2',
  poster: './media/santa-picky-2026.jpg?v=2',
  // inclusive Chicago calendar days
  from: '2026-12-23',
  to: '2026-12-25',
};

// 'YYYY-MM-DD' for `now` in America/Chicago (en-CA formats as ISO).
export function chicagoDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now);
}

export function holidayActive(now = new Date(), cfg = HOLIDAY_VIDEO) {
  const d = chicagoDay(now);
  return d >= cfg.from && d <= cfg.to;
}

const CSS = `
.hv-card { position: relative; margin: 0 auto 14px; max-width: 760px; display: flex; gap: 14px; align-items: center;
  background: linear-gradient(135deg, #3a0d12 0%, #12301c 100%); border: 2px solid #daa520; border-radius: 14px;
  padding: 10px; box-shadow: 0 8px 24px rgba(0,0,0,.35); color: #fff; }
.hv-vid { flex: 0 0 auto; width: 132px; aspect-ratio: 9 / 16; border-radius: 10px; overflow: hidden; background: #000;
  cursor: pointer; position: relative; }
.hv-vid video { width: 100%; height: 100%; object-fit: cover; display: block; }
.hv-play { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; }
.hv-play span { width: 44px; height: 44px; border-radius: 50%; background: rgba(0,0,0,.55); border: 2px solid #fff;
  display: flex; align-items: center; justify-content: center; font-size: 18px; padding-left: 3px; }
.hv-card.hv-on .hv-play { display: none; }
.hv-text h2 { margin: 0 0 4px; font-size: 20px; font-weight: 800; color: #f6c445; letter-spacing: .5px; }
.hv-text p { margin: 0; font-size: 14px; line-height: 1.35; color: #f1ece0; }
.hv-text .hv-tap { margin-top: 6px; font-size: 12px; color: #c9c2b0; }
.hv-card.hv-big { flex-direction: column; align-items: stretch; }
.hv-card.hv-big .hv-vid { width: min(100%, 360px); margin: 0 auto; }
@media (min-width: 640px) { .hv-vid { width: 160px; } }
`;

export function initHolidayVideo({ now = new Date(), force = false, after = null } = {}) {
  try {
    if (!force && !holidayActive(now)) return null;
    const nav = document.getElementById('site-nav');
    if (!nav || document.querySelector('.hv-card')) return null;
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const card = document.createElement('section');
    card.className = 'hv-card';
    card.setAttribute('aria-label', "Santa Picky's Christmas video");
    card.dataset.testid = 'holiday-video';
    card.innerHTML = `
      <div class="hv-vid" role="button" tabindex="0" aria-label="Play Santa Picky's Christmas video with sound">
        <video playsinline muted preload="${reduced ? 'none' : 'metadata'}" poster="${HOLIDAY_VIDEO.poster}"
               src="${HOLIDAY_VIDEO.src}"></video>
        <div class="hv-play" aria-hidden="true"><span>&#9654;</span></div>
      </div>
      <div class="hv-text">
        <h2>Merry Christmas from Santa Picky</h2>
        <p>The reindeer couldn't handle the hills of Italy, so Dominick stepped in. Buon Natale!</p>
        <p class="hv-tap">Tap the video to watch with sound.</p>
      </div>`;
    (after || nav).insertAdjacentElement('afterend', card);
    // off to a game: a card that isn't on the page any more doesn't keep talking
    if (after) new IntersectionObserver(() => { if (!card.offsetParent && !v.muted) v.pause(); }).observe(card);

    const box = card.querySelector('.hv-vid');
    const v = card.querySelector('video');
    if (!reduced) {  // muted, looping preview
      v.loop = true;
      v.autoplay = true;
      v.play()?.then(() => card.classList.add('hv-on')).catch(() => {});
    }
    const watch = () => {  // tap: from the top, with sound, controls on, a bigger player
      v.loop = false;
      v.muted = false;
      v.controls = true;
      v.currentTime = 0;
      card.classList.add('hv-on', 'hv-big');
      box.removeAttribute('role');
      box.removeAttribute('tabindex');
      box.removeEventListener('click', watch);
      box.removeEventListener('keydown', key);
      v.play()?.catch(() => {});
    };
    const key = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); watch(); } };
    box.addEventListener('click', watch);
    box.addEventListener('keydown', key);
    return card;
  } catch (e) {
    console.warn('holiday video failed:', e);
    return null;
  }
}
