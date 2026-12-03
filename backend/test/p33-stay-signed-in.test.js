// Riders and kitchens stay signed in: a token lasts 90 days and is renewed daily while used; a server restart (same secret,
// same database) never signs anyone out. When a sign-in really ends, the reply says why, so a sign-out can be explained.
import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { makeWorld } from './helpers/world.js';
import { config } from '../src/config.js';
import { createApp } from '../src/app.js';

const W = await makeWorld('9533');
test.after(() => W.close());
const me = (tok) => W.call('GET', '/api/auth/me', null, tok);

test('a rider sign-in lasts 90 days', () => {
  const p = jwt.decode(W.rider); assert.equal(p.role, 'rider');
  assert.ok(p.exp - p.iat >= 89 * 86400, `token lasts ${(p.exp - p.iat) / 86400} days`);
});

test('a restarted server (same secret and database) keeps the rider signed in', async () => {
  const app2 = createApp(W.db).listen(0); await new Promise((r) => app2.once('listening', r));
  try {
    const r = await fetch(`http://127.0.0.1:${app2.address().port}/api/auth/me`, { headers: { Authorization: 'Bearer ' + W.rider } });
    assert.equal(r.status, 200);
  } finally { app2.close(); }
});

test('an old token is renewed while the rider keeps using the app', async () => {
  const id = jwt.decode(W.rider).sub, tv = W.db.prepare('SELECT token_version FROM users WHERE id=?').pluck().get(id);
  const old = jwt.sign({ sub: id, role: 'rider', tv, iat: Math.floor(Date.now() / 1000) - 2 * 86400 }, config.jwtSecret, { expiresIn: '90d', algorithm: 'HS256' });
  const r = await fetch(`${W.base}/api/auth/me`, { headers: { Authorization: 'Bearer ' + old } });
  assert.equal(r.status, 200); assert.ok(r.headers.get('x-renew-token'), 'fresh token handed back');
});

test('when a sign-in really ends the reply says why', async () => {
  const id = jwt.decode(W.rider).sub, tv = W.db.prepare('SELECT token_version FROM users WHERE id=?').pluck().get(id);
  const expired = jwt.sign({ sub: id, role: 'rider', tv, iat: Math.floor(Date.now() / 1000) - 100 }, config.jwtSecret, { expiresIn: 1, algorithm: 'HS256' });
  await new Promise((r) => setTimeout(r, 1100));
  assert.equal((await me(expired)).body.code, 'SESSION_EXPIRED');
  assert.equal((await me('not-a-token')).body.code, 'SESSION_BAD_TOKEN');
  W.db.prepare('UPDATE users SET token_version=token_version+1 WHERE id=?').run(id);
  const r = await me(W.rider); assert.equal(r.status, 401); assert.equal(r.body.code, 'SESSION_SIGNED_OUT_BY_CHANGE');
  W.db.prepare('UPDATE users SET token_version=token_version-1 WHERE id=?').run(id);
  assert.equal((await me(W.rider)).status, 200);
});
