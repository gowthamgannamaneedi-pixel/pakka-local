// Admin sees each delivery partner's payout balance (list, live list and detail).
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeWorld } from './helpers/world.js';
const W = await makeWorld('9444'); test.after(() => W.close());
test('rider payout balance shows in the admin list, live list and detail', async () => {
  const id = W.db.prepare('SELECT user_id FROM riders LIMIT 1').pluck().get();
  W.db.prepare('UPDATE riders SET is_online=1, last_seen_at=? WHERE user_id=?').run(new Date().toISOString(), id);
  W.db.prepare("INSERT INTO platform_transactions (account_type,account_id,kind,amount_paise) VALUES ('rider',?,'rider_earning',5000)").run(id);
  W.db.prepare("INSERT INTO cashout_requests (account_type,account_id,requested_by,amount_paise,payout_method,beneficiary) VALUES ('rider',?,?,2000,'upi','a@upi')").run(id, id);
  const want = { earned: 5000, available: 3000, pending: 2000, paid: 0 };
  const j = async (p) => { const r = await W.call('GET', p, undefined, W.admin); assert.equal(r.status, 200); return r.json ?? r.body ?? r.data; };
  assert.deepEqual((await j('/api/admin/riders?status=all')).riders.find((x) => x.id === id).balance, want);
  assert.deepEqual((await j('/api/admin/riders/live')).riders.find((x) => x.id === id).balance, want);
  assert.deepEqual((await j('/api/admin/riders/' + id)).application.balance, want);
});
