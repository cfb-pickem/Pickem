// tools/casino/cine/flatsheet.mjs: the horse and rider of the flat picture (js/casino/downs2d.js), photographed from our own 3D ones.
// Needs a real GPU (PW_WS = the PC) and a static server of the repo:
//   node tools/casino/cine/flatsheet.mjs <outdir> --base http://127.0.0.1:8809/      then flatsheet.py <outdir>
// Every pose is drawn once in plain colors on black and on white (= its cut-out) and once more for each thing that gets a color of
// its own (coat, legs and hair, silks, sleeves, cap, cloth) with that thing black: what got darker is that thing.
import { mkdirSync, writeFileSync } from 'node:fs';
import pw from '../e2e/node_modules/playwright/index.js';
const dir = process.argv[2], base = process.argv[process.argv.indexOf('--base') + 1]; mkdirSync(dir, { recursive: true });
const gpu = ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'];
const b = process.env.PW_WS ? await pw.chromium.connect(process.env.PW_WS, { headers: { 'x-playwright-launch-options': JSON.stringify({ args: gpu }) } }) : await pw.chromium.launch({ args: ['--use-angle=metal', ...gpu.slice(1)] });
const page = await (await b.newContext({ viewport: { width: 700, height: 700 }, deviceScaleFactor: 2 })).newPage();
page.on('pageerror', e => console.log('PAGEERROR', String(e)));
await page.goto(base + 'tools/casino/cine/downs3d-harness.html'); await page.waitForFunction(() => window.ready); await page.evaluate(async () => { await window.setup({ w: 700, sky: 'gray' }); window.shot('race', 5); });
const info = await page.evaluate(() => {
  const gl = tv.gl, draw = gl.drawArrays.bind(gl), use = gl.useProgram.bind(gl), clear = gl.clearColor.bind(gl), out = [tv.prog.sky.p, tv.prog.touch.p, tv.prog.print && tv.prog.print.p]; let cur = null;
  window.bg = 0; gl.useProgram = p => { cur = p; use(p); }; gl.drawArrays = (...a) => { if (!out.includes(cur)) draw(...a); }; gl.clearColor = (r, g, bl, a) => clear(bg, bg, bg, a);
  tv.cells = () => {}; tv.folk = null; tv.woods = 0; tv.breath = () => {}; tv.puffs = () => {}; tv.kick = () => {}; tv.fresh = 0;
  const S = 1150, W = 4; window.stand = { S, W };
  window.pic = ({ bg: B, off = '', h }) => {
    window.bg = B; tv.last = 1e6; tv.dt = 0; tv.shake = tv.jolt = 0; tv.roll = 0; tv.shot = `f${Math.random()}`; tv.big = true;
    Object.assign(tv.sky, { dof: 0, snow: 0, fogD: 0, grade: { ...tv.sky.grade, vig: 0, grain: 0, glow: 0 } });
    const c = tv.coats[0], k = tv.silkK, on = n => (off === n ? 0 : 1), set = (j, v) => c.c.set(v, j * 3), w = v => [v, v, v];
    set(0, w(.16 * on('body'))); set(1, w(.235 * on('body'))); set(2, w(.05 * on('hair'))); set(3, w(.05 * on('hair'))); set(4, w(.8)); set(5, w(.1)); set(6, w(.6)); set(7, w(.8));
    c.pal.set([...w(.8 * on('sleeve')), ...w(.8 * on('cap')), .46, .26, .18]); Object.assign(c, { roll: null, legs: [0, 0, 0, 0], sock: [0, 0, 0, 0], blaze: 0, dapple: 0, hood: 0 });
    k.fillStyle = on('silk') ? '#e7e7e7' : '#000'; k.fillRect(0, 0, 256, 128); k.fillStyle = on('cloth') ? '#e7e7e7' : '#000'; k.fillRect(256, 0, 256, 128); tv.up(4, tv.silkT, tv.silkC, true);
    const m = tv.model(S, W, 0), side = [m[8], 0, m[10]], at = [m[12], 0, m[14]], f = [m[0], 0, m[2]], mid = -1.35, D = 60, s = window.flip ? -1 : 1;
    const tgt = [at[0] + f[0] * mid, 1.1, at[2] + f[2] * mid], eye = [tgt[0] + side[0] * D * s, 6.5, tgt[2] + side[2] * D * s]; tv.look(eye, tgt, 2 * Math.atan(1.95 / D) * 57.2958);
    tv.draw({ horses: [{ i: 0, n: 1, s: S, w: W, sp: 17, dust: 0, mud: 0, wet: 0, ...h }], gate: -1, tote: null, roar: 0 });
    const H = tv.glcv.height, a = tv.scr([at[0] - f[0] * 1.944, 0, at[2] - f[2] * 1.944]), z = tv.scr([at[0] - f[0] * .944, 0, at[2] - f[2] * .944]), r = tv.glcv.width / tv.W;
    window.where = { ax: a[0] * r, ay: a[1] * r, ppm: (z[0] - a[0]) * r, w: tv.glcv.width, h: H }; return tv.glcv.toDataURL('image/png');
  };
  window.pic({ bg: 0, h: { gait: 'stand', p: 0, crouch: .2 } }); if (window.where.ppm < 0) { window.flip = true; window.pic({ bg: 0, h: { gait: 'stand', p: 0 } }); }
  return window.where;
});
console.log(JSON.stringify(info));
const cells = [...Array(12)].map((_, k) => ({ gait: 'gallop', p: k / 12, crouch: 1, push: .5 })).concat([...Array(7)].map((_, k) => ({ gait: 'walk', p: k / 7, crouch: .15 })), { gait: 'stand', p: .2, crouch: .3 });
for (const [k, h] of cells.entries()) for (const [n, o] of [['b', { bg: 0 }], ['w', { bg: 1 }], ...['body', 'hair', 'silk', 'sleeve', 'cap', 'cloth'].map(off => [off, { bg: 0, off }])]) {
  const d = await page.evaluate(o => window.pic(o), { ...o, h }); writeFileSync(`${dir}/${String(k).padStart(2, '0')}-${n}.png`, Buffer.from(d.split(',')[1], 'base64'));
}
writeFileSync(`${dir}/info.json`, JSON.stringify({ ...info, cells: cells.length })); await b.close();
