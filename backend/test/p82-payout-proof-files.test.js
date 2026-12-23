// Payout proof (owner, 23 Dec): up to 15 files per payout instead of one screenshot. Images are made small in the admin's
// browser (PL.readProof) and the server refuses any image over 700 KB or PDF over 2 MB, keeps the same file only once, and
// checks every file before anything is saved. The account (restaurant or delivery partner) and admins can see them all.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { makeWorld } from './helpers/world.js';
import { config } from '../src/config.js';
import { migrations } from '../src/db/migrations.js';
import { freshStart } from '../src/services/cleanup.js';

const W = await makeWorld('9686');
test.after(() => W.close());
const MAGIC = { png: [0x89, 0x50, 0x4e, 0x47], jpg: [0xff, 0xd8, 0xff, 0xe0] };
// a file with the right first bytes for its type and the given size (the server checks the type by its first bytes)
const file = (kind, bytes = 2000) => { const body = crypto.randomBytes(Math.max(16, bytes));
  if (kind === 'webp') { body.write('RIFF', 0); body.write('WEBP', 8); } else if (kind === 'pdf') body.write('%PDF-1.4', 0); else Buffer.from(MAGIC[kind]).copy(body, 0);
  return body.toString('base64'); };
const privDir = () => path.join(config.uploadDir, 'private');
// the upload folder is shared with other test files running at the same time (and keeps files from earlier runs), so only
// this test's own files are read: the ones its rows name, or the ones new since the test began
const sha = (b64) => crypto.createHash('sha1').update(Buffer.from(b64, 'base64')).digest('hex');
const names = () => new Set(fs.existsSync(privDir()) ? fs.readdirSync(privDir()) : []);
const shaOf = (n) => crypto.createHash('sha1').update(fs.readFileSync(path.join(privDir(), n))).digest('hex');
const restId = () => W.rest;
const newCashout = (amt = 1000) => { W.db.prepare("INSERT INTO platform_transactions (account_type,account_id,kind,amount_paise,note) VALUES ('restaurant',?,'adjustment',?,'test')").run(restId(), amt);
  return W.call('POST', '/api/restaurant/cashouts', { amount_paise: amt, payout_method: 'upi', beneficiary: 'kitchen@upi' }, W.owner).then((r) => { assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.id; }); };
const pay = (id, body, who = W.admin) => W.call('POST', `/api/admin/cashouts/${id}/pay`, { txn_reference: 'UTR998877', ...body }, who);
const add = (id, proofs, who = W.admin) => W.call('POST', `/api/admin/cashouts/${id}/proofs`, { proofs }, who);
// every answer is read to the end, so no connection is left half-used while many test files run at once
const get = async (u, token) => { const r = await fetch(`${W.base}${u}`, token ? { headers: { Authorization: `Bearer ${token}` } } : {}); const body = Buffer.from(await r.arrayBuffer());
  return { status: r.status, headers: r.headers, body, json: async () => JSON.parse(body.toString()) }; };
const status = (id) => W.db.prepare('SELECT status FROM cashout_requests WHERE id=?').pluck().get(id);
const rows = (id) => W.db.prepare('SELECT * FROM cashout_proof_files WHERE cashout_id=? ORDER BY id').all(id);

test('one payout, 12 proof files (photos, screenshots, a PDF): all kept once and shown to the account and admins', async () => {
  const id = await newCashout();
  const set = [file('webp', 120_000), file('jpg', 90_000), file('png', 40_000), file('pdf', 300_000), ...Array.from({ length: 7 }, () => file('webp', 60_000))];
  set.push(set[0]);                                      // the same screenshot picked twice: stored once
  const r = await pay(id, { proofs: set }); assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(status(id), 'PAID');
  const f = rows(id); assert.equal(f.length, 11, 'the duplicate is stored once');
  assert.ok(f.every((x) => shaOf(x.path) === x.sha1), 'every file is on disk as sent');
  assert.deepEqual(f.map((x) => x.sha1), [...new Set(set.map(sha))], 'in the order picked');
  assert.deepEqual(f.map((x) => x.kind), ['image', 'image', 'image', 'pdf', ...Array(7).fill('image')]);
  assert.ok(f.every((x) => x.sha1 && x.bytes > 0 && fs.existsSync(path.join(privDir(), x.path))));
  assert.equal(W.db.prepare('SELECT proof_path FROM cashout_proofs WHERE cashout_id=?').pluck().get(id), f[0].path, 'the first file is still the main proof');

  const list = (await W.call('GET', '/api/admin/cashouts', null, W.admin)).body.cashouts.find((c) => c.id === id);
  assert.equal(list.proof_count, 11); assert.equal(list.txn_reference, 'UTR998877');
  const mine = (await W.call('GET', '/api/restaurant/earnings', null, W.owner)).body.cashouts.find((c) => c.id === id);
  assert.equal(mine.proof_count, 11); assert.equal(mine.has_proof, 1);

  for (const who of [W.owner, W.admin]) {
    const l = await get(`/api/files/proof/${id}/list`, who); assert.equal(l.status, 200);
    const j = await l.json(); assert.equal(j.files.length, 11); assert.equal(j.files[3].kind, 'pdf'); assert.equal(j.files[10].n, 10);
    assert.equal((await get(`/api/files/proof/${id}`, who)).status, 200, 'first file (older apps)');
    const pdf = await get(`/api/files/proof/${id}/3`, who); assert.equal(pdf.status, 200); assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.equal((await get(`/api/files/proof/${id}/10`, who)).status, 200);
    assert.equal((await get(`/api/files/proof/${id}/11`, who)).status, 404);
  }
  for (const who of [W.cust, W.rider]) { assert.equal((await get(`/api/files/proof/${id}/list`, who)).status, 404); assert.equal((await get(`/api/files/proof/${id}/1`, who)).status, 404); }
  assert.equal((await get(`/api/files/proof/${id}/list`)).status, 401);
});

test('limits: 15 files at most, images up to 700 KB, PDFs up to 2 MB, only pictures and PDFs; nothing saved when one is wrong', async () => {
  const id = await newCashout(); const sent = [], was = names();
  const bad = async (proofs, re) => { sent.push(...proofs.filter(Boolean)); const r = await pay(id, { proofs }); assert.equal(r.status, 400, JSON.stringify(r.body)); if (re) assert.match(r.body.error, re); };
  await bad(Array.from({ length: 16 }, () => file('webp')), /Up to 15/);
  await bad([file('webp'), file('png'), file('jpg', 720_000)], /File 3 is too big/);
  await bad([file('pdf', 2_100_000)], /File 1 is too big.*PDF/);
  await bad([file('png'), Buffer.from('just some text, not a picture').toString('base64')], /File 2: allowed file types/);
  await bad([], /payment screenshot/);
  await bad(['', file('png')], /File 1/);
  assert.equal((await pay(id, {})).status, 400, 'proof needed');
  assert.equal(status(id), 'PENDING', 'a refused upload does not mark it paid'); assert.equal(rows(id).length, 0); const fresh = new Set([...names()].filter((n) => !was.has(n)).map(shaOf)); assert.ok(sent.every((b) => !fresh.has(sha(b))), 'no file left behind');
  // exactly 15, with images just under the limit (about 6.4 MB in one request): fine
  const r = await pay(id, { proofs: [...Array.from({ length: 7 }, () => file('jpg', 690_000)), ...Array.from({ length: 8 }, () => file('webp', 5000))] });
  assert.equal(r.status, 200, JSON.stringify(r.body)); assert.equal(rows(id).length, 15);
  assert.equal((await add(id, [file('png')])).status, 400, 'already 15');
  // the old single "proof" still works (older admin page in a browser cache)
  const old = await newCashout(); assert.equal((await pay(old, { proof: file('png') })).status, 200); assert.equal(rows(old).length, 1);
  assert.equal((await pay(old, { proofs: [file('png')] })).status, 409, 'no double pay');
});

test('add proof later: only to a paid payout, admins only, no copies, 15 in all; recorded in the admin log', async () => {
  const id = await newCashout();
  assert.equal((await add(id, [file('png')])).status, 409, 'not paid yet');
  const first = file('webp', 30_000);
  assert.equal((await pay(id, { proofs: [first] })).status, 200);
  for (const who of [W.owner, W.rider, W.cust]) assert.equal((await add(id, [file('png')], who)).status, 403);
  const r = await add(id, [file('png'), file('pdf', 50_000), first]); assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.added, 2, 'the copy of the first file is not stored again'); assert.equal(r.body.total, 3);
  assert.equal((await add(id, [first])).status, 409, 'only copies');
  assert.equal((await add(id, Array.from({ length: 13 }, () => file('webp')))).status, 400, '3 + 13 is over 15');
  assert.equal(rows(id).length, 3);
  assert.equal((await add(id, Array.from({ length: 12 }, () => file('webp')))).status, 200); assert.equal(rows(id).length, 15);
  assert.equal((await add(99999, [file('png')])).status, 404);
  const au = W.db.prepare("SELECT metadata FROM audit_logs WHERE action='cashout.proof_add' AND target_id=? ORDER BY id").pluck().all(String(id));
  assert.equal(au.length, 2); assert.match(au[0], /"added":2/);
});

test('payouts paid before this change: their one proof is copied in and still shown', async () => {
  const id = await newCashout(); assert.equal((await pay(id, { proofs: [file('png')] })).status, 200);
  const keep = rows(id)[0];
  W.db.prepare('DELETE FROM cashout_proof_files WHERE cashout_id=?').run(id);     // as before the update
  const l = await (await get(`/api/files/proof/${id}/list`, W.owner)).json(); assert.equal(l.files.length, 1, 'shown from the old record');
  assert.equal((await get(`/api/files/proof/${id}/0`, W.owner)).status, 200);
  const copy = migrations.find((m) => m.id === 'p82_001_cashout_proof_files').sql.split(';').find((s) => s.includes('INSERT INTO cashout_proof_files'));
  W.db.prepare(`${copy.trim()} WHERE cashout_id=${id}`).run();
  const back = rows(id); assert.equal(back.length, 1); assert.equal(back[0].path, keep.path); assert.equal(back[0].kind, 'image');
  assert.equal(freshStart(W.db, { dryRun: true }).counts.cashout_proof_files > 0, true, 'fresh start knows the new table');
});

test('screens: admin picks many files, they are made small first, viewers show every file', () => {
  const read = (p) => fs.readFileSync(new URL(`../../frontend/public/${p}`, import.meta.url), 'utf8');
  const admin = read('admin/app.js'), pl = read('shared/pl.js'), earn = read('shared/earn.js');
  assert.ok(admin.includes('multiple data-pf') && admin.includes('PF_MAX = 15'), 'pick many');
  assert.ok(admin.includes("data-act=\"co-proof-add\"") && admin.includes("PL.forms['co-proof-add']"), 'add proof later');
  assert.ok(admin.includes('5_000_000'), 'sent in parts under the size limit');
  assert.ok(pl.includes('PL.readProof') && pl.includes('1600 / L, 900 / S') && pl.includes("'image/webp', q"), 'made small');
  assert.ok(earn.includes('/list`') && earn.includes("data-act=\"proof-pdf\""), 'every file shown');
});
