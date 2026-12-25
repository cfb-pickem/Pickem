// tools/casino/cine/downssound.mjs: the game's own sound for a race, faster than real time, in step with downsframes.mjs films.
//   node tools/casino/cine/downssound.mjs out.wav [--shot car] [--from -4.6 --to 60] [--sky day] [--cam tv|horse|jockey|blimp] [--seed 7] [--photo] [--root dir] [--log]
// Seconds are the race's own, 0 at the break (so `--film car:0:12` goes with --from 0 --to 12); from -4.6 the horses are in the gate, and
// past the end the finale plays. --root: another checkout's sound. The page's code runs unchanged on an offline audio clock, a frame each 1/60 s.
import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pw from '../e2e/node_modules/playwright/index.js';
const args = process.argv.slice(2), opt = (k, d) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : d; }, here = dirname(fileURLToPath(import.meta.url));
const ROOT = opt('--root', join(here, '../../..')), HARNESS = join(here, 'downs3d-harness.html'), TYPE = { '.js': 'text/javascript', '.html': 'text/html', '.webp': 'image/webp', '.mp3': 'audio/mpeg' };
const srv = createServer(async (q, r) => { const p = decodeURIComponent(q.url.split('?')[0]); try { const b = await readFile(p.endsWith('downs3d-harness.html') ? HARNESS : join(ROOT, p.replace('tools/casino/cine/audio', 'audio'))); r.writeHead(200, { 'content-type': TYPE[extname(p)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(b); } catch { r.writeHead(404); r.end(); } });
await new Promise(f => srv.listen(0, '127.0.0.1', f));
const b = await pw.chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] }), page = await b.newPage({ viewport: { width: 375, height: 700 } });
page.on('pageerror', e => console.log('PAGEERROR', String(e)));
const from = Number(opt('--from', -4.6)), to = Number(opt('--to', 60)), RATE = 48000;
await page.addInitScript(([n, r]) => {
  localStorage.setItem('cfb-slots-sound', '1'); const off = new OfflineAudioContext(1, n, r); Object.defineProperty(off, 'state', { value: 'running' });
  window.AudioContext = function () { return off; }; window.__off = off; window.__said = [];
  const start = AudioBufferSourceNode.prototype.start; AudioBufferSourceNode.prototype.start = function (t, o, d) { if (d) window.__said.push([+(t || 0).toFixed(2), +o.toFixed(2), +d.toFixed(2)]); return start.apply(this, arguments); };
}, [Math.ceil((to - from) * RATE), RATE]);
await page.goto(`http://127.0.0.1:${srv.address().port}/tools/casino/cine/downs3d-harness.html`); await page.waitForFunction(() => window.ready);
const out = await page.evaluate(async ([o, from, to]) => {
  const { raceSound } = await import('/js/casino/raceSound.js'), L = await import('/js/casino/racingLogic.js'), info = await window.setup({ w: 375, ...o }), { A, v, plan, tv, intro } = window.race(), off = window.__off;
  const names = v.horses.map(h => h.name); raceSound.callers(names); await new Promise(r => setTimeout(r, 2500));   // everything is down before it starts, as it is by post time
  A.wire = L.wallTime(plan, plan.T[plan.order[0] - 1]); const mine = A.horsesMine, S = {}, log = [], NOW = new Set(['off', 'stretch', 'camera', 'photo', 'win']); let lastT = '';
  const calls = [{ t: -1.1, say: ['flag'] }, ...L.raceCalls(plan, v.horses, L.mulberry32(5)).map(c => ({ ...c, t: L.wallTime(plan, c.t) }))].filter(c => c.say); let said = calls.findIndex(c => c.t >= from); if (said < 0) said = calls.length;
  if (raceSound.race) A.talk = { done: { off: 1 } }; if (o.novoice) raceSound.say = () => 0;
  // a checkout from before raceSound.race: what its racing.js did each frame, for a before and after
  const H = await import('/js/casino/downsHorse.js'), M = 1200, old = rt => { const t = L.raceTime(plan, Math.min(rt, plan.total)), t1 = Math.max(0, t - .05), P = (i, x) => L.pos(plan, i, x), S = [0, 1, 2, 3, 4, 5].map(i => P(i, t) * M), st = L.standings(plan, t), own = tv.shot === 'jockey' || tv.shot === 'horse', ref = (own && st.find(n => mine.has(n)) || st[0]) - 1, lm = Math.min(M, S[st[0] - 1]);
    raceSound.pack(S.map((s, i) => ({ i, x: H.stepsOf(v.seed, i, s), f: (P(i, t + .05) - P(i, t1)) / (t + .05 - t1) * M / H.strideAt(s, H.lenOf(v.seed, i)), me: own && i === ref, g: own && i === ref ? 1.5 : 1 / (1 + Math.abs(s - S[ref]) * .09), whip: s > 905 && t < plan.T[i] && st.indexOf(i + 1) < 4 && Math.floor(s / 41 + i) % 3 === 0 })), tv.rate ?? 1, tv.shot);
    raceSound.crowd(rt >= A.wire ? 1 : rt < 1 ? .5 : .12 + .63 * Math.max(0, Math.min(1, (lm - 760) / 440))); };
  const tick = t => {
    for (; said < calls.length && calls[said].t <= t; said++) { const c = calls[said]; if (c.say[0] === 'win' || c.say[0] === 'photo') A.talk = { ...A.talk, over: 1 }; raceSound.say(c.say[0], c.say[1] && names[c.say[1] - 1], NOW.has(c.say[0])); }
    if (t < 0) { window.frame('gate', t + intro); if (raceSound.stalls) raceSound.stalls(t + intro); raceSound.crowd(.12); }
    else if (t < plan.total) { if (!S.bell) { S.bell = 1; if (t < 1.5) raceSound.bell(); } window.frame('race', t); if (raceSound.race) raceSound.race(A, t, v, plan, mine, tv); else old(t); }
    else { window.frame('final', t - plan.total); if (raceSound.quiet) raceSound.quiet(); raceSound.crowd(Math.max(0, .45 - (t - plan.total) / 9)); }
    const rt = L.raceTime(plan, Math.max(0, Math.min(t, plan.total))), st = L.standings(plan, rt), k = window.__said.length; if (t >= 0 && k !== lastT) { lastT = k; log.push([+t.toFixed(2), window.__said[k - 1], st.join(''), Math.round(L.pos(plan, st[0] - 1, rt) * 1200), tv.shot]); }
  };
  tick(from); let k = 1, next = off.suspend(k / 60); const done = off.startRendering();
  for (; ;) { await next; tick(from + k / 60); k++; const more = from + k / 60 < to - .02; if (more) next = off.suspend(k / 60); off.resume(); if (!more) break; }
  const d = (await done).getChannelData(0), i = new Int16Array(d.length); let peak = 0; for (let n = 0; n < d.length; n++) { peak = Math.max(peak, Math.abs(d[n])); i[n] = Math.max(-1, Math.min(1, d[n])) * 32767; }
  let s = ''; const u = new Uint8Array(i.buffer); for (let n = 0; n < u.length; n += 32768) s += String.fromCharCode(...u.subarray(n, n + 32768));
  return { wav: btoa(s), peak, log, wire: A.wire, total: plan.total, order: plan.order, names };
}, [{ seed: Number(opt('--seed', 7)), photo: args.includes('--photo'), novoice: args.includes('--novoice'), sky: opt('--sky', 'day'), cam: opt('--cam', 'tv') }, from, to]);
const pcm = Buffer.from(out.wav, 'base64'), h = Buffer.alloc(44); h.write('RIFF', 0); h.writeUInt32LE(36 + pcm.length, 4); h.write('WAVEfmt ', 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(pcm.length, 40);
await writeFile(args[0], Buffer.concat([h, pcm])); if (args.includes('--log')) for (const l of out.log) console.log(JSON.stringify(l));
console.log(JSON.stringify({ peak: out.peak, wire: out.wire, total: out.total, order: out.order })); await b.close(); srv.close();
