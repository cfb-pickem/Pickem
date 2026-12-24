#!/usr/bin/env node
// tools/casino/e2e/lite-stack.mjs: one small, private casino stack per test run.
//
//   node tools/casino/e2e/lite-stack.mjs --port 8801 [--root <repo>]     (runs until killed)
//   source /tmp/czlite/8801/env.sh                                       (then run any e2e script "local")
//
// Its own throwaway Postgres (mirror.sql + every casino migration), a native PostgREST,
// and one node server for the site, the few auth calls the tests make, and Realtime
// broadcast + presence. About 150 MB and a few seconds, so several suites can run side by
// side: vegas.mjs and live-tables.mjs change shared database state, and here that stays
// inside one stack. env.sh puts a `supabase` and a `psql` in front of PATH that answer for
// this stack, so the scripts need no changes. NEVER production: everything is on 127.0.0.1.
//
// Needs /tmp/czlite/bin/postgrest (github.com/PostgREST/postgrest releases, macos-aarch64)
// and Homebrew postgresql@17. The site is served straight from --root, so an edit is live
// on the next page load. Migrations are applied once, at the start. CZLITE_HOME moves /tmp/czlite (tools/bugs/box.py).
import { execFileSync, spawn } from 'node:child_process';
import { createHmac, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const here = import.meta.dirname, root = path.resolve(arg('--root', path.join(here, '../../..')));
const PORT = Number(arg('--port', 8801)), PGPORT = PORT + 10000, RPORT = PORT + 20000;
const PGBIN = '/opt/homebrew/opt/postgresql@17/bin', HOME = process.env.CZLITE_HOME || '/tmp/czlite', dir = `${HOME}/${PORT}`, data = `${dir}/pg`;
const SECRET = 'casino-lite-stack-secret-with-32-characters-or-more', URL_ = `http://127.0.0.1:${PORT}`;
const { wsServer: WebSocketServer } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle');

const b64 = o => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');
const sign = c => { const h = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(c)}`; return `${h}.${createHmac('sha256', SECRET).update(h).digest('base64url')}`; };
const far = 4e9, anon = sign({ role: 'anon', exp: far }), service = sign({ role: 'service_role', exp: far });
const sh = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: 'utf8', env: { ...process.env, LC_ALL: 'en_US.UTF-8' }, stdio: ['ignore', 'pipe', 'inherit'], ...o });
const P = ['-h', '127.0.0.1', '-p', String(PGPORT), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-q', '-tA'];
const sql = s => sh(`${PGBIN}/psql`, [...P, '-c', s]).trim();

// ---- Postgres
if (fs.existsSync(`${data}/postmaster.pid`)) { try { sh(`${PGBIN}/pg_ctl`, ['-D', data, 'stop', '-m', 'immediate']); } catch { /* not running */ } }
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(`${dir}/bin`, { recursive: true });
sh(`${PGBIN}/initdb`, ['-D', data, '-U', 'postgres', '--auth=trust', '-E', 'UTF8']);
sh(`${PGBIN}/pg_ctl`, ['-D', data, '-w', '-l', `${dir}/pg.log`, '-o',
  `-p ${PGPORT} -k ${dir} -c listen_addresses=127.0.0.1 -c fsync=off -c synchronous_commit=off -c full_page_writes=off -c shared_buffers=24MB -c max_wal_size=96MB -c max_connections=60 -c autovacuum=off`, 'start'], { stdio: 'ignore' });
const mig = `${root}/supabase/migrations`;
const files = fs.readdirSync(mig).filter(f => /_picky_loser_casino\.sql$|_casino_.*\.sql$|_tiebreaker_blackjack_off_in_playoffs\.sql$/.test(f)).sort();
sh(`${PGBIN}/psql`, [...P, '-f', `${root}/tools/casino/mirror.sql`]);
// PostgREST hands the JWT over as one JSON setting; the SQL tests set the old single one.
sql(`create or replace function auth.uid() returns uuid language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), nullif(current_setting('request.jwt.claims', true), '')::jsonb->>'sub')::uuid $$;
  create role authenticator login noinherit; grant anon, authenticated, service_role to authenticator;
  create table auth.lite_pw (id uuid primary key, email text unique, pw text);
  alter table public.playoffs add foreign key (team_id) references public.teams;
  -- js/nav.js asks for this on every page; Bowl Mania itself isn't on this stack
  create function public.bowlmania_status() returns jsonb language sql stable as 'select null::jsonb';`);
for (const f of files) sh(`${PGBIN}/psql`, [...P, '-f', `${mig}/${f}`], { stdio: ['ignore', 'ignore', 'pipe'] });
sql('grant all on all tables in schema public to service_role');

// ---- PostgREST
fs.writeFileSync(`${dir}/pgrst.conf`, `db-uri = "postgres://authenticator@127.0.0.1:${PGPORT}/postgres"\ndb-schemas = "public"\ndb-anon-role = "anon"\ndb-pool = 12\njwt-secret = "${SECRET}"\nserver-host = "127.0.0.1"\nserver-port = ${RPORT}\nlog-level = "error"\n`);
const rest = spawn(`${HOME}/bin/postgrest`, [`${dir}/pgrst.conf`], { stdio: ['ignore', fs.openSync(`${dir}/pgrst.log`, 'w'), fs.openSync(`${dir}/pgrst.log`, 'a')] });

// ---- the site, auth, Realtime
const TYPES = { html: 'text/html', js: 'text/javascript', mjs: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4', woff2: 'font/woff2' };
const PROD = 'https://vopdioszofwdkwnujtiq.supabase.co';
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' };
const send = (res, code, body, h = {}) => { res.writeHead(code, { ...cors, 'content-type': 'application/json', 'cache-control': 'no-store', ...h }); res.end(body === undefined ? '' : Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body)); };
const q = s => `'${String(s).replaceAll("'", "''")}'`;
const userOf = (id, email) => ({ id, aud: 'authenticated', role: 'authenticated', email, app_metadata: {}, user_metadata: {}, created_at: '2026-01-01T00:00:00Z' });
const sess = (id, email, sid = randomUUID()) => { const exp = Math.floor(Date.now() / 1000) + 6 * 3600; return { access_token: sign({ sub: id, email, role: 'authenticated', aud: 'authenticated', session_id: sid, exp }), token_type: 'bearer', expires_in: 6 * 3600, expires_at: exp, refresh_token: b64({ id, email, sid }), user: userOf(id, email) }; };
const claims = req => { try { return JSON.parse(Buffer.from((req.headers.authorization || '').split('.')[1], 'base64url')); } catch { return {}; } };

function auth(req, res, p, u, body) {
  const j = body.length ? JSON.parse(body) : {};
  if (p === '/admin/users' && req.method === 'POST') { const id = randomUUID(); sql(`insert into auth.users (id, email) values ('${id}', ${q(j.email)}); insert into auth.lite_pw values ('${id}', ${q(j.email)}, ${q(j.password)})`); return send(res, 200, userOf(id, j.email)); }
  if (p.startsWith('/admin/users/') && req.method === 'DELETE') { const id = p.split('/')[3]; sql(`delete from auth.lite_pw where id = ${q(id)}; delete from auth.users where id = ${q(id)}`); return send(res, 200, {}); }
  if (p === '/token') {
    if (u.searchParams.get('grant_type') === 'refresh_token') { const r = JSON.parse(Buffer.from(j.refresh_token, 'base64url')); return send(res, 200, sess(r.id, r.email, r.sid)); }
    const id = sql(`select id from auth.lite_pw where email = ${q(j.email)} and pw = ${q(j.password)}`);
    return id ? send(res, 200, sess(id, j.email)) : send(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials' });
  }
  if (p === '/user') { const c = claims(req); return c.sub ? send(res, 200, userOf(c.sub, c.email)) : send(res, 401, {}); }
  if (p === '/logout') return send(res, 204);
  return send(res, 200, {});
}

const server = http.createServer((req, res) => {
  const u = new URL(req.url, URL_), chunks = [];
  if (req.method === 'OPTIONS') return send(res, 204);
  req.on('data', c => chunks.push(c)).on('end', () => {
    const body = Buffer.concat(chunks);
    try {
      if (u.pathname.startsWith('/auth/v1')) return auth(req, res, u.pathname.slice(8), u, body);
      if (u.pathname.startsWith('/rest/v1')) {
        const h = { ...req.headers, host: `127.0.0.1:${RPORT}` }; if (!h.authorization && h.apikey) h.authorization = `Bearer ${h.apikey}`; delete h.apikey;
        const r = http.request({ host: '127.0.0.1', port: RPORT, method: req.method, path: u.pathname.slice(8) + u.search, headers: h }, x => { res.writeHead(x.statusCode, { ...x.headers, ...cors }); x.pipe(res); });
        r.on('error', e => send(res, 502, { message: String(e) })); return r.end(body);
      }
      const file = path.join(root, path.normalize(decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname)));
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'not found', { 'content-type': 'text/plain' });
      let out = fs.readFileSync(file); const ext = file.split('.').pop();
      if (file.endsWith('js/supabaseClient.js')) out = String(out).replace(`'${PROD}'`, `'${URL_}'`).replace(/'eyJ[^']+'/, `'${anon}'`);
      if (ext === 'html') out = String(out).replaceAll(PROD, URL_).replaceAll(PROD.replace('https', 'wss'), URL_.replace('http', 'ws'));
      const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
      if (m) { const a = +m[1], b = m[2] ? +m[2] : out.length - 1; return send(res, 206, Buffer.from(out).subarray(a, b + 1), { 'content-type': TYPES[ext] || 'application/octet-stream', 'content-range': `bytes ${a}-${b}/${out.length}`, 'accept-ranges': 'bytes' }); }
      send(res, 200, out, { 'content-type': TYPES[ext] || 'application/octet-stream', 'accept-ranges': 'bytes' });
    } catch (e) { send(res, 500, { message: String(e) }); }
  });
});

server.keepAliveTimeout = 120000;   // the suites' blocking psql calls outlast Node's 5 s, then fetch reuses a dead socket

// Phoenix channels, the two parts the page uses: broadcast and presence.
const topics = new Map();   // topic -> Map(ws -> { join, key, meta })
new WebSocketServer({ server, path: '/realtime/v1/websocket' }).on('connection', ws => {
  const out = (w, a) => { if (w.readyState === 1) w.send(JSON.stringify(a)); };
  const others = (t, a, me) => { for (const w of (topics.get(t) || new Map()).keys()) if (w !== me) out(w, a); };
  const gone = t => { const m = topics.get(t), s = m && m.get(ws); if (!s) return; m.delete(ws); if (s.meta) others(t, [null, null, t, 'presence_diff', { joins: {}, leaves: { [s.key]: { metas: [s.meta] } } }]); };
  ws.on('message', (buf, isBinary) => {
    let join, ref, topic, event, payload;
    if (isBinary) {   // a user broadcast push: kind, 6 lengths, then the strings
      const [, jl, rl, tl, el, ml] = buf; let i = 7; const cut = n => String(buf.subarray(i, i += n));
      join = cut(jl); ref = cut(rl); topic = cut(tl); const ev = cut(el); cut(ml);
      event = 'broadcast'; payload = { type: 'broadcast', event: ev, payload: JSON.parse(String(buf.subarray(i)) || '{}') };
    } else [join, ref, topic, event, payload] = JSON.parse(String(buf));
    const ok = (response = {}) => out(ws, [join, ref, topic, 'phx_reply', { status: 'ok', response }]);
    if (event === 'heartbeat') return ok();
    if (event === 'phx_join') {
      if (!topics.has(topic)) topics.set(topic, new Map());
      const m = topics.get(topic); m.set(ws, { key: payload.config?.presence?.key || randomUUID() });
      ok({ postgres_changes: [] });
      const st = {}; for (const s of m.values()) if (s.meta) (st[s.key] ||= { metas: [] }).metas.push(s.meta);
      return out(ws, [null, null, topic, 'presence_state', st]);
    }
    const s = topics.get(topic)?.get(ws); if (!s) return;
    if (event === 'phx_leave') { gone(topic); return ok(); }
    if (event === 'broadcast') { others(topic, [null, null, topic, 'broadcast', payload], ws); return; }
    if (event === 'presence') {
      const old = s.meta; s.meta = payload.event === 'track' ? { phx_ref: randomUUID().slice(0, 8), ...payload.payload } : null;
      const m = x => (x ? { [s.key]: { metas: [x] } } : {});
      others(topic, [null, null, topic, 'presence_diff', { joins: m(s.meta), leaves: m(old) }]); ok();
    }
  });
  ws.on('close', () => { for (const t of topics.keys()) gone(t); });
});

server.listen(PORT, '127.0.0.1', () => {
  const exe = (n, s) => fs.writeFileSync(`${dir}/bin/${n}`, s, { mode: 0o755 });
  exe('supabase', `#!/bin/sh\necho '${JSON.stringify({ API_URL: URL_, ANON_KEY: anon, SERVICE_ROLE_KEY: service, DB_URL: `postgresql://postgres@127.0.0.1:${PGPORT}/postgres` })}'\n`);
  exe('psql', `#!/bin/zsh\na=("\${(@)argv//57622/${PGPORT}}")\nexec ${PGBIN}/psql "\${a[@]}"\n`);
  fs.writeFileSync(`${dir}/env.sh`, `export PATH=${dir}/bin:$PATH BASE=${URL_}/ PGPASSWORD=postgres CASINO_PG=postgresql://postgres:postgres@127.0.0.1:${PGPORT}/postgres CASINO_PG_URL=postgresql://postgres:postgres@127.0.0.1:${PGPORT}/postgres\n`);
  console.log(`lite stack ready: ${URL_}/ (postgres ${PGPORT}); source ${dir}/env.sh`);
});
let down = false;
const stop = () => { if (down) return; down = true; rest.kill(); try { sh(`${PGBIN}/pg_ctl`, ['-D', data, 'stop', '-m', 'immediate']); } catch { /* gone */ } fs.rmSync(dir, { recursive: true, force: true }); process.exit(0); };
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, stop);
