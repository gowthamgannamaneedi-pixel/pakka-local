// Request limits per person, not per Wi-Fi (owner's request 2026-12-05): many students on one hostel / college Wi-Fi
// (one public address) each get their own allowance when signed in; visitors share one per address; every address
// still has an overall ceiling; a made-up token does not get its own allowance.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import jwt from 'jsonwebtoken';
import { apiLimiters } from '../src/limits.js';

const SECRET = 'test-secret-for-limits';
const app = express();
app.use('/api', ...apiLimiters({ jwtSecret: SECRET, perUser: 3, perGuest: 2, perNetwork: 10 }));
app.get('/api/x', (req, res) => res.json({ ok: true }));
const server = app.listen(0); const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => server.close());
const hit = async (tok) => (await fetch(base + '/api/x', { headers: tok ? { Authorization: 'Bearer ' + tok } : {} })).status;
const tokFor = (id) => jwt.sign({ sub: id, role: 'customer' }, SECRET, { algorithm: 'HS256' });

test('signed-in people on one Wi-Fi each get their own allowance; guests share; the address has a ceiling', async () => {
  const a = tokFor(1), b = tokFor(2), c = tokFor(3);
  for (let i = 0; i < 3; i++) assert.equal(await hit(a), 200);
  assert.equal(await hit(a), 429, 'person A used their own allowance');
  for (let i = 0; i < 3; i++) assert.equal(await hit(b), 200, 'person B on the same address is not affected by A');
  assert.equal(await hit(), 200); assert.equal(await hit(), 200);
  assert.equal(await hit(), 429, 'visitors without sign-in share one allowance per address');
  assert.equal(await hit('not-a-real-token'), 429, 'a made-up token counts as a visitor');
  // 3 + 1 + 3 + 3 + 1 = 11 requests from this address: past the address ceiling of 10, even a fresh person is refused
  assert.equal(await hit(c), 429, 'one address cannot flood the server with many accounts');
});
