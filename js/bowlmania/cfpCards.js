// js/bowlmania/cfpCards.js: Picky in costume on the main pick'em cards for the CFP bowl games
// (Peach = Picky as a peach, Orange = juggling oranges, Rose = rose in his teeth...).
// The CFP games are not part of Bowl Mania; this is decoration only. bowlmania_games
// (kind 'cfp', kept fresh by tools/bowlmania/sync.py) says which game ids are playoff
// bowls. A strip goes at the top of the card, under nothing the pick itself needs;
// tapping Picky plays the bowl's gag. Any failure just means no strip.
import { supabase } from '../supabaseClient.js';
import { themeFor } from './themes.js';
import { pickyCostume } from './art.js';
import { playGag } from './page.js';

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let cache = null;
async function cfpGames() {
  if (!cache) {
    cache = supabase.from('bowlmania_games').select('game_id,bowl').eq('kind', 'cfp')
      .then(({ data, error }) => { if (error) throw error; return data || []; })
      .catch(() => { cache = null; return []; });
  }
  return cache;
}

export function stripHtml(bowl) {
  const th = themeFor(bowl, { cfp: true });
  return `<div class="bm-cfp bm-cfp-strip" data-testid="bm-cfp-strip" data-theme="${th.key}" style="--bm-a:${th.bg[0]};--bm-b:${th.bg[1]};--bm-ink:${th.ink}">
    <button type="button" class="bm-picky" aria-label="Picky's ${esc(th.short)} bit">${pickyCostume(th.costume, { title: `Picky dressed for the ${th.short}` })}</button>
    <div><h3>${esc(th.short)}</h3><p class="bm-tag">${esc(th.tag)}</p></div>
    <div class="bm-gag" aria-hidden="true"></div></div>`;
}

export async function decorateCfpCards(root = document) {
  const games = await cfpGames();
  if (!games.length) return;
  let css = false;
  for (const g of games) {
    const card = root.querySelector(`.pick-game[data-game-id="${Number(g.game_id)}"]`);
    const body = card?.querySelector('.pick-body');
    if (!body || card.querySelector('.bm-cfp-strip')) continue;
    if (!css) { css = true; ensureCss(); }
    body.insertAdjacentHTML('afterbegin', stripHtml(g.bowl));
    const strip = body.firstElementChild;
    strip.querySelector('.bm-picky').addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      playGag(strip, themeFor(g.bowl, { cfp: true }));
    });
  }
}

function ensureCss() {
  if (document.querySelector('link[href*="css/bowlmania.css"]')) return;
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  l.href = './css/bowlmania.css';
  document.head.appendChild(l);
}
