// js/bugTrail.js: the last few things that went wrong on this page, kept only in memory. They leave the phone only
// inside a bug report the player sends (js/bugReport.js). Anything that could name a person or a login is cut.
const lines = [];

export const scrub = s => String(s ?? '')
  .replace(/eyJ[\w-]+(\.[\w-]+)*/g, '[key]')
  .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
  .replace(/[0-9a-f]{8}-[0-9a-f-]{27}/gi, '[id]')
  .replace(/https?:\/\/[^/\s]+(\/[^\s?#:)]*)?([?#][^\s:)]*)?/g, (_, path) => (path || '').split('/').pop() || '[link]')
  .replace(/\+?\d[\d\s().-]{8,}\d/g, '[number]')
  .replace(/\s+/g, ' ').slice(0, 200);

export function trail(text) {
  const t = scrub(text);
  if (!t || lines[lines.length - 1] === t) return;
  lines.push(t);
  if (lines.length > 6) lines.shift();
}
export const recentErrors = () => [...lines];

if (typeof addEventListener === 'function') {
  addEventListener('error', e => trail(e.message ? `${e.message} at ${String(e.filename || '').split(/[?#]/)[0].split('/').pop()}:${e.lineno || 0}` : ''));
  addEventListener('unhandledrejection', e => trail(e.reason && (e.reason.message || e.reason)));
}
