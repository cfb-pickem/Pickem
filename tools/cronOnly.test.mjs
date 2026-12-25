// The scheduled edge functions run for the scheduler's service key and nobody else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cronOnly } from '../supabase/functions/_shared/cronOnly.js';

const jwt = claims => ['{"alg":"HS256"}', JSON.stringify(claims), 'sig'].map(s => Buffer.from(s).toString('base64url')).join('.');
const req = auth => new Request('https://x.test/', { method: 'POST', headers: auth ? { Authorization: auth } : {} });

test('the service role gets through', () => {
  assert.equal(cronOnly(req('Bearer ' + jwt({ role: 'service_role' }))), null);
});

test('everybody else gets a 403', () => {
  for (const auth of [null, 'Bearer ', 'Bearer x.y.z', 'Bearer sb_publishable_abc', 'Bearer ' + jwt({}), 'Bearer ' + jwt({ role: 'anon' }),
    'Bearer ' + jwt({ role: 'authenticated', user_metadata: { role: 'service_role' } })]) {
    assert.equal(cronOnly(req(auth))?.status, 403, String(auth));
  }
});

test('both writers check before they do anything', () => {
  for (const f of ['dynamic-worker', 'update-final-scores']) {
    const src = readFileSync(new URL(`../supabase/functions/${f}/index.ts`, import.meta.url), 'utf8');
    assert.match(src, /\nserve\(async \(req(: Request)?\) => \{\r?\n  const no = cronOnly\(req\);\r?\n  if \(no\) return no;/, f);
  }
});
