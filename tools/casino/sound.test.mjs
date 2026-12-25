// node --test tools/casino/sound.test.mjs: the casino's sound switch on an iPhone (js/slotsound.js, raceSound.js)
import test from 'node:test';
import assert from 'node:assert/strict';

let ctx;
const node = () => new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'connect' ? x => x : k === 'gain' ? { value: 0 } : () => {}) });
class AC {
  constructor() { ctx = this; this.state = 'suspended'; this.sampleRate = 10; this.currentTime = 0; }
  resume() { this.state = 'running'; return Promise.resolve(); }
  suspend() { this.state = 'suspended'; return Promise.resolve(); }
  createGain() { return node(); }
  createBuffer() { return { getChannelData: () => new Float32Array(20) }; }
  decodeAudioData(b, ok) { ok({}); }
}
const audioSession = { type: 'auto' };
globalThis.window = { AudioContext: AC };
globalThis.document = { dispatchEvent() {} };
const store = {}; globalThis.localStorage = { getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; } };
Object.defineProperty(globalThis, 'navigator', { value: { audioSession }, configurable: true });
const { setSoundEnabled, unlock } = await import('../../js/slotsound.js');
const { raceSound } = await import('../../js/casino/raceSound.js');

test('sound on plays through the silent switch, sound off gives the audio back', () => {
  unlock(); assert.equal(audioSession.type, 'auto', 'nothing claimed while sound is off');
  setSoundEnabled(true); assert.equal(audioSession.type, 'playback'); assert.equal(ctx.state, 'running');
  setSoundEnabled(false); assert.equal(audioSession.type, 'auto'); assert.equal(ctx.state, 'suspended');
});

test('audio the phone interrupted (a call, the lock screen) comes back', () => {
  setSoundEnabled(true); ctx.state = 'interrupted';
  unlock(); assert.equal(ctx.state, 'running');
});

test('an announcer clip that failed is asked for again, not at once', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1e12 });
  let asked = 0; globalThis.fetch = async () => { asked++; throw new Error('offline'); };
  const settle = () => new Promise(r => setImmediate(r));
  raceSound.callers([]); await settle(); raceSound.callers([]); await settle(); assert.equal(asked, 3, 'the field, the crowd and his own lines');
  t.mock.timers.tick(3001); raceSound.callers([]); await settle(); assert.equal(asked, 6);
});
