// js/casino/storyMap.js: the map on the last page of a run. Your way across it, the trails you've found on other nights, and the places you
// haven't. Kept on this phone only (it's a keepsake, not a score).
const read = KEY => { try { const v = JSON.parse(localStorage.getItem(KEY)) || {}; return { p: v.p || [], w: v.w || [] }; } catch { return { p: [], w: [] }; } };
const save = (KEY, v) => { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* private mode */ } };
export function seePlaces(M, names) { const v = read(M.key), p = [...new Set([...v.p, ...names])]; if (p.length !== v.p.length) save(M.key, { ...v, p }); }
const bend = (a, b) => { const mx = (a[0] + b[0]) / 2 - (b[1] - a[1]) * .16, my = (a[1] + b[1]) / 2 + (b[0] - a[0]) * .16; return `M${a}Q${mx.toFixed(1)} ${my.toFixed(1)} ${b}`; };
/** path: [[scene, choice, k]]. */
export function mapSvg(M, path, won) {
  const { at: AT, name: NAME } = M;
  const v = read(M.key), way = path.map(p => p[0]), legs = way.slice(1).map((s, i) => `${way[i]}>${s}`), old = v.w.filter(x => !legs.includes(x)); seePlaces(M, way); save(M.key, { p: read(M.key).p, w: [...new Set([...v.w, ...legs])].slice(-60) }); const seen = new Set([...v.p, ...way]), line = (x, a) => { const [f, t] = x.split('>'); return AT[f] && AT[t] ? `<path d="${bend(AT[f], AT[t])}" ${a}/>` : ''; }, last = way[way.length - 1];
  return `<svg class="st-map" viewBox="0 0 345 172" role="img" aria-label="${M.label}: ${way.map(s => NAME[s] || NAME[M.half?.[s]]).join(', ')}">${M.ground}
  ${old.map(x => line(x, 'fill="none" stroke="#efe8d6" stroke-opacity=".35" stroke-width="1.500" stroke-dasharray="2 4"')).join('')}${legs.map(x => line(x, 'fill="none" stroke="#fff" stroke-width="2.600" stroke-linecap="round"')).join('')}
  ${Object.entries(AT).filter(([k]) => NAME[k]).map(([k, [x, y]]) => { const on = way.includes(k) || way.some(w => M.half?.[w] === k); return seen.has(k) ? `<circle cx="${x}" cy="${y}" r="${on ? 5 : 3.5}" fill="${on ? '#fff' : '#12303c'}" stroke="${on ? '#12303c' : '#efe8d6'}" stroke-width="1.500"/><text x="${x}" y="${y - 8}" text-anchor="middle" font-family="Oswald,sans-serif" font-size="9.500" font-weight="500" fill="#fff" stroke="#1c2c22" stroke-width="2.600" paint-order="stroke">${NAME[k]}</text>` : `<circle cx="${x}" cy="${y}" r="6" fill="#1c2c22" fill-opacity=".55"/><text x="${x}" y="${y + 3.5}" text-anchor="middle" font-family="Oswald,sans-serif" font-size="9.500" fill="#efe8d6" fill-opacity=".8">?</text>`; }).join('')}
  ${AT[last] ? (won ? `<circle cx="${AT[last][0]}" cy="${AT[last][1]}" r="9" fill="none" stroke="#fff" stroke-width="2"/>` : `<path d="M${AT[last][0] - 7} ${AT[last][1] - 7}l14 14m0-14l-14 14" stroke="#e0574a" stroke-width="4" stroke-linecap="round"/>`) : ''}</svg>`;
}
