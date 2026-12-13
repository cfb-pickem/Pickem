// js/bowlmania/nudge.js: "You're out of the playoffs. Get back in it: Bowl Mania".
// Shown by nav.js on the leaderboard and the casino to members eliminated from the
// pool playoffs who haven't joined Bowl Mania (bowlmania_status() decides). A pure
// addition: any failure just means no banner.
import { supabase } from '../supabaseClient.js';
import { pickyCostume } from './art.js';
import { NUDGE_TEXT, showNudge } from './logic.js';

export async function initBowlManiaNudge(navMount) {
  if (!navMount || document.getElementById('bm-nudge')) return;
  const { data, error } = await supabase.rpc('bowlmania_status');
  if (error || !showNudge(data)) return;
  if (!document.querySelector('link[href*="css/bowlmania.css"]')) {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = './css/bowlmania.css';
    document.head.appendChild(l);
  }
  const a = document.createElement('a');
  a.id = 'bm-nudge';
  a.className = 'bm-nudge';
  a.href = './bowlmania.html';
  a.dataset.testid = 'bm-nudge';
  const [lead, cta] = NUDGE_TEXT.split(': ');
  a.innerHTML = `<span class="bm-picky" aria-hidden="true">${pickyCostume({ hat: ['party'] })}</span>
    <span>${lead}.</span><b>${cta}</b>`;
  navMount.insertAdjacentElement('afterend', a);
}
