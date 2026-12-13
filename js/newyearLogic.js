// js/newyearLogic.js: when the New Year's party is on. Pure (no DOM), so
// tools/newyear.test.mjs can pin every edge.
//
// Charlie's setting: Picky rings in 2027 on a beach in ARUBA (UTC-4, no DST),
// where midnight is 10:00 PM Central, so the league can party with him and
// still be awake. Every time here is America/Chicago wall time, worked out
// through Intl, never the viewer's own zone.
//
//   'nye'           2026-12-31 00:00 CT  countdown to midnight in Aruba
//   'nye-midnight'  2026-12-31 22:00 CT  Happy New Year from Aruba (casino bonus 22:00-22:30)
//   'hangover'      2027-01-01 05:00 CT  Picky is... recovering
//   'off'           before, and from 2027-01-02 00:00 CT on

export const TZ = 'America/Chicago';

const wallFmt = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
  hour: 'numeric', minute: 'numeric', second: 'numeric',
});

/** Chicago wall clock at instant t (ms): { y, mo, d, h, mi, s }. */
export function chicagoParts(t) {
  const p = {};
  for (const { type, value } of wallFmt.formatToParts(new Date(t))) p[type] = Number(value);
  return { y: p.year, mo: p.month, d: p.day, h: p.hour % 24, mi: p.minute, s: p.second };
}

// How far Chicago's wall clock runs from UTC at instant t (ms; -6 h in winter, -5 h in summer).
function offsetAt(t) {
  const w = chicagoParts(t);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - Math.floor(t / 1000) * 1000;
}

/** The instant (ms) the Chicago wall clock reads y-mo-d h:mi:s. DST-proof. */
export function chicagoTime(y, mo, d, h = 0, mi = 0, s = 0) {
  const wall = Date.UTC(y, mo - 1, d, h, mi, s);
  let t = wall - offsetAt(wall);
  t = wall - offsetAt(t);   // second pass settles a guess that landed across a DST switch
  return t;
}

export const PARTY_START = chicagoTime(2026, 12, 31, 0, 0);
export const MIDNIGHT_ARUBA = chicagoTime(2026, 12, 31, 22, 0);   // = 2027-01-01 00:00 in Aruba
export const BONUS_END = MIDNIGHT_ARUBA + 30 * 60 * 1000;          // the casino bonus: 22:00-22:30 CT
export const HANGOVER_START = chicagoTime(2027, 1, 1, 5, 0);
export const PARTY_END = chicagoTime(2027, 1, 2, 0, 0);

export const BONUS_CHIPS = 2027;

/** 'off' | 'nye' | 'nye-midnight' | 'hangover' at instant t (ms). */
export function phaseAt(t) {
  if (!Number.isFinite(t) || t < PARTY_START || t >= PARTY_END) return 'off';
  if (t < MIDNIGHT_ARUBA) return 'nye';
  if (t < HANGOVER_START) return 'nye-midnight';
  return 'hangover';
}

/** The casino's Midnight in Aruba bonus window (the server enforces the same one). */
export const bonusOpenAt = t => t >= MIDNIGHT_ARUBA && t < BONUS_END;

/** "1:23:45" until midnight in Aruba (0:00:00 once it's here). */
export function countdownText(t) {
  const left = Math.max(0, Math.ceil((MIDNIGHT_ARUBA - t) / 1000));
  const h = Math.floor(left / 3600);
  const m = Math.floor(left / 60) % 60;
  const s = left % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** ms until the phase next changes (null once it's all over). */
export function nextChangeIn(t) {
  for (const edge of [PARTY_START, MIDNIGHT_ARUBA, HANGOVER_START, PARTY_END]) if (t < edge) return edge - t;
  return null;
}

// Previews. ?ny=nye | nye-midnight | hangover | off starts a clock at a
// fixed moment of that phase; ?ny_now=<ISO time> starts it anywhere. The clock
// then ticks with real time. Without either parameter this returns null and the
// page uses the real clock, so a normal visitor is never affected. (Not ?holiday=:
// js/holidayVideo.js shows the Christmas card for any ?holiday.)
export const PREVIEW_AT = {
  nye: chicagoTime(2026, 12, 31, 14, 36, 15),
  'nye-midnight': chicagoTime(2026, 12, 31, 22, 1, 0),
  hangover: chicagoTime(2027, 1, 1, 10, 30, 0),
  off: chicagoTime(2026, 12, 13, 12, 0, 0),
};

/** A now() for a preview URL, or null for everyone else. */
export function previewClock(search, realNow = Date.now) {
  let q;
  try { q = new URLSearchParams(search || ''); } catch (e) { return null; }
  let base = null;
  if (q.has('ny_now')) {
    const t = Date.parse(q.get('ny_now'));
    if (Number.isFinite(t)) base = t;
  } else if (q.has('ny') && Object.prototype.hasOwnProperty.call(PREVIEW_AT, q.get('ny'))) {
    base = PREVIEW_AT[q.get('ny')];
  }
  if (base === null) return null;
  const started = realNow();
  return () => base + (realNow() - started);
}
