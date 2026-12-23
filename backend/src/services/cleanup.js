// Production clean-up: removes the test / demo accounts and test data before going live.
// Finds them by clear markers only (synthetic +91 5xxxxxxxxx numbers that cannot be real Indian mobiles, the staging admin
// +91 9700000099, the placeholder +91 1234567890, and names starting "TEST " or "Demo "). The main admin, the person running
// it and every real account are never touched. Each item is deleted when nothing points at it; when it has history
// (orders, payouts...) the database refuses the delete and the item is switched off instead, so order history stays intact.
// A full database backup is taken first; if the backup fails nothing is changed.
const TEST_PHONE = "(u.phone LIKE '+915%' OR u.phone IN ('+919700000099','+911234567890'))";
const TEST_NAME = "(u.name GLOB 'TEST *' OR u.name GLOB 'Demo *')";      // exact capitals: 'Test Kitchen' is not a test marker

export function cleanupPreview(db, { keepIds = [] } = {}) {
  const keep = new Set(keepIds.map(Number));
  const users = db.prepare(`SELECT u.id, u.role, u.name, u.phone, u.active FROM users u WHERE (${TEST_PHONE} OR ${TEST_NAME}) ORDER BY u.role, u.id`).all().filter((u) => !keep.has(u.id));
  const restaurants = db.prepare("SELECT id, name, admin_visible FROM restaurants WHERE name GLOB 'TEST *' OR name GLOB 'Demo Restaurant*' ORDER BY id").all();
  const places = db.prepare("SELECT id, name, active FROM delivery_locations WHERE name GLOB 'TEST *' ORDER BY id").all();
  // restaurant logins that belong only to test restaurants
  const rids = restaurants.map((r) => r.id);
  const owners = rids.length ? db.prepare(`SELECT u.id, u.role, u.name, u.phone, u.active FROM users u JOIN restaurant_users ru ON ru.user_id=u.id WHERE ru.restaurant_id IN (${rids.map(() => '?').join(',')})`).all(...rids) : [];
  for (const o of owners) if (!users.some((u) => u.id === o.id) && !keep.has(o.id)) users.push(o);
  // a login that belongs to a REAL restaurant (e.g. one that began as test data and was renamed) is never removed, even
  // with a test number: removing it would lock that restaurant out. It is listed so its number can be changed instead.
  const realLogin = db.prepare(`SELECT r.name FROM restaurant_users ru JOIN restaurants r ON r.id=ru.restaurant_id WHERE ru.user_id=? AND NOT (r.name GLOB 'TEST *' OR r.name GLOB 'Demo Restaurant*') LIMIT 1`);
  const kept = [];
  for (let k = users.length - 1; k >= 0; k--) { const u = users[k]; if (u.role !== 'restaurant') continue; const r = realLogin.get(u.id); if (r) { kept.push({ ...u, restaurant: r.name }); users.splice(k, 1); } }
  return { users, restaurants, places, kept };
}

function tryDelete(db, fn) { try { db.transaction(fn)(); return 'deleted'; } catch { return null; } }

export function runCleanup(db, { keepIds = [] } = {}) {
  const p = cleanupPreview(db, { keepIds }), out = [];
  const off = (id) => db.prepare('UPDATE users SET active = 0, token_version = token_version + 1 WHERE id = ?').run(id);
  for (const u of p.users) {
    const done = tryDelete(db, () => {
      for (const sql of ['DELETE FROM push_subscriptions WHERE user_id = ?', 'DELETE FROM notifications WHERE user_id = ?', 'DELETE FROM customer_addresses WHERE customer_id = ?',
        'DELETE FROM customers WHERE user_id = ?', 'DELETE FROM rider_verification_history WHERE rider_id = ?', 'DELETE FROM rider_phone_otps WHERE rider_id = ?',
        'DELETE FROM riders WHERE user_id = ?', 'DELETE FROM restaurant_users WHERE user_id = ?', 'DELETE FROM admin_verify_codes WHERE user_id = ?']) {
        try { db.prepare(sql).run(u.id); } catch (e) { if (!/no such (table|column)/.test(e.message)) throw e; }
      }
      db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
    });
    if (!done) off(u.id);
    out.push({ kind: u.role, name: u.name, phone: u.phone, result: done || 'switched off (has history)' });
  }
  for (const r of p.restaurants) {
    const done = tryDelete(db, () => {
      for (const t of ['food_items', 'food_categories', 'restaurant_operating_status', 'restaurant_users']) { try { db.prepare(`DELETE FROM ${t} WHERE restaurant_id = ?`).run(r.id); } catch (e) { if (!/no such (table|column)/.test(e.message)) throw e; } }
      db.prepare('DELETE FROM restaurants WHERE id = ?').run(r.id);
    });
    if (!done) db.prepare('UPDATE restaurants SET admin_visible = 0 WHERE id = ?').run(r.id);
    out.push({ kind: 'restaurant', name: r.name, result: done || 'hidden (has orders)' });
  }
  for (const l of p.places) {
    const done = tryDelete(db, () => db.prepare('DELETE FROM delivery_locations WHERE id = ?').run(l.id));
    if (!done) db.prepare('UPDATE delivery_locations SET active = 0 WHERE id = ?').run(l.id);
    out.push({ kind: 'delivery place', name: l.name, result: done || 'switched off (has orders)' });
  }
  return out;
}

// ---------- full removal (asked for by the owner, 2026-12-04) ----------
// Removes the listed test items completely, together with every order they are part of: orders placed by a test customer
// or at a test restaurant are deleted with all their records (items, payments, refunds, ledger entries, ratings...), so
// restaurant and rider balances change. Real orders that a test rider delivered stay; only the rider is taken off them.
// Records that are append-only by design (the admin action log, rider verification history) are never deleted: an
// account whose verification history must stay is emptied instead (name and number removed, switched off).
// Runs in one transaction; dryRun rolls it back and only reports what would change.
const PK = (db, t) => (db.prepare(`PRAGMA table_info("${t}")`).all().find((c) => c.pk === 1) || {}).name || 'rowid';
const APPEND_ONLY = new Set(['audit_logs', 'rider_verification_history']);
function fkMap(db) {
  const kids = {};
  for (const t of db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").pluck().all()) {
    const cols = db.prepare(`PRAGMA table_info("${t}")`).all();
    for (const f of db.prepare(`PRAGMA foreign_key_list("${t}")`).all()) {
      const c = cols.find((x) => x.name === f.from);
      (kids[f.table] ||= []).push({ table: t, from: f.from, to: f.to, nullable: !c.notnull && !c.pk });
    }
  }
  return kids;
}
const chunks = (a, n = 400) => { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };
const qs = (a) => a.map(() => '?').join(',');

export function purgeTestData(db, { keepIds = [], dryRun = false } = {}) {
  const p = cleanupPreview(db, { keepIds });
  const U = p.users.map((u) => u.id), R = p.restaurants.map((r) => r.id), L = p.places.map((l) => l.id);
  const kids = fkMap(db), counts = {}, bump = (k, n) => { if (n) counts[k] = (counts[k] || 0) + n; };
  const blocked = new Set();                                            // users kept (emptied) because append-only rows need them
  if (U.length) for (const id of db.prepare(`SELECT rider_id FROM rider_verification_history WHERE rider_id IN (${qs(U)}) UNION SELECT admin_id FROM rider_verification_history WHERE admin_id IN (${qs(U)})`).pluck().all(...U, ...U)) blocked.add(id);
  const del = (table, keys) => {
    if (!keys.length) return;
    if (APPEND_ONLY.has(table)) throw new Error(`refusing to delete from ${table}`);
    const pk = PK(db, table);
    for (const ch of kids[table] || []) {
      const to = ch.to || pk;
      for (const part of chunks(keys)) {
        const vals = to === pk ? part : db.prepare(`SELECT "${to}" FROM "${table}" WHERE "${pk}" IN (${qs(part)})`).pluck().all(...part);
        if (!vals.length) continue;
        // (a saved address of a test place goes with the place: a place-address cannot exist without its place)
        // a test person's link on someone else's record is cleared (e.g. the rider on a real order); everything else that
        // belongs to a deleted row goes with it
        if ((table === 'users' || (table === 'delivery_locations' && ch.table !== 'customer_addresses')) && ch.nullable) { bump(`${ch.table}.${ch.from} cleared`, db.prepare(`UPDATE "${ch.table}" SET "${ch.from}"=NULL WHERE "${ch.from}" IN (${qs(vals)})`).run(...vals).changes); continue; }
        const cpk = PK(db, ch.table);
        del(ch.table, db.prepare(`SELECT "${cpk}" FROM "${ch.table}" WHERE "${ch.from}" IN (${qs(vals)})`).pluck().all(...vals));
      }
    }
    for (const part of chunks(keys)) bump(table, db.prepare(`DELETE FROM "${table}" WHERE "${pk}" IN (${qs(part)})`).run(...part).changes);
  };
  const balancesOf = () => {
    const rows = db.prepare("SELECT account_type t, account_id id, SUM(amount_paise) s FROM platform_transactions WHERE account_type IN ('restaurant','rider') GROUP BY 1,2").all();
    return Object.fromEntries(rows.map((r) => [`${r.t}:${r.id}`, r.s]));
  };
  const nameOf = (t, id) => (t === 'restaurant' ? db.prepare('SELECT name FROM restaurants WHERE id=?').pluck().get(id) : db.prepare('SELECT name FROM users WHERE id=?').pluck().get(id)) || `#${id}`;
  let out, keptPlaces = [];
  const run = db.transaction(() => {
    const before = balancesOf(), names = {};
    for (const k of Object.keys(before)) { const [t, id] = k.split(':'); names[k] = nameOf(t, Number(id)); }
    // 1. orders of test customers and test restaurants, with all their records (notifications point at orders without a key)
    const O = [...new Set([...(U.length ? db.prepare(`SELECT id FROM orders WHERE customer_id IN (${qs(U)})`).pluck().all(...U) : []),
      ...(R.length ? db.prepare(`SELECT id FROM orders WHERE restaurant_id IN (${qs(R)})`).pluck().all(...R) : [])])];
    for (const part of chunks(O)) del('notifications', db.prepare(`SELECT id FROM notifications WHERE order_id IN (${qs(part)})`).pluck().all(...part));
    del('orders', O);
    // 2. money and links kept by number (no key): ledger and cash-outs of test riders/restaurants, other references cleared
    const riders = p.users.filter((u) => u.role === 'rider').map((u) => u.id);
    for (const [t, ids] of [['rider', riders], ['restaurant', R]]) if (ids.length) {
      del('cashout_requests', db.prepare(`SELECT id FROM cashout_requests WHERE account_type=? AND account_id IN (${qs(ids)})`).pluck().all(t, ...ids));
      bump('platform_transactions', db.prepare(`DELETE FROM platform_transactions WHERE account_type=? AND account_id IN (${qs(ids)})`).run(t, ...ids).changes);
    }
    if (U.length) {
      bump('coupon_redemptions', db.prepare(`DELETE FROM coupon_redemptions WHERE customer_id IN (${qs(U)})`).run(...U).changes);
      for (const [t, c] of [['order_events', 'actor_user_id'], ['refund_events', 'actor_user_id'], ['refunds', 'reviewed_by'], ['coupons', 'created_by'], ['restaurants', 'location_confirmed_by']])
        bump(`${t}.${c} cleared`, db.prepare(`UPDATE ${t} SET ${c}=NULL WHERE ${c} IN (${qs(U)})`).run(...U).changes);
    }
    if (L.length) bump('customers.default_location_id cleared', db.prepare(`UPDATE customers SET default_location_id=NULL WHERE default_location_id IN (${qs(L)})`).run(...L).changes);
    // 3. the restaurants, places and accounts themselves
    // a place that real orders were delivered to stays (switched off): an order's destination is fixed once it is paid
    keptPlaces = L.length ? db.prepare(`SELECT DISTINCT delivery_location_id FROM orders WHERE delivery_location_id IN (${qs(L)})`).pluck().all(...L) : [];
    del('restaurants', R); del('delivery_locations', L.filter((id) => !keptPlaces.includes(id)));
    const camps = U.length ? db.prepare(`SELECT id FROM campaigns WHERE created_by IN (${qs(U)})`).pluck().all(...U) : [];
    if (camps.length) bump('notifications.campaign_id cleared', db.prepare(`UPDATE notifications SET campaign_id=NULL WHERE campaign_id IN (${qs(camps)})`).run(...camps).changes);
    const gone = U.filter((id) => !blocked.has(id));
    del('users', gone);
    // accounts whose verification history must stay: emptied, switched off, number freed
    for (const id of blocked) {
      for (const [t, c] of [['push_subscriptions', 'user_id'], ['notifications', 'user_id'], ['rider_phone_otps', 'rider_id'], ['rider_earnings', 'rider_id'], ['rider_assignments', 'rider_id'], ['rider_payouts', 'rider_id'], ['restaurant_users', 'user_id'], ['rider_locations', 'rider_id'], ['customer_addresses', 'customer_id']])
        del(t, db.prepare(`SELECT "${PK(db, t)}" FROM ${t} WHERE ${c}=?`).pluck().all(id));
      bump('orders.rider_id cleared', db.prepare('UPDATE orders SET rider_id=NULL WHERE rider_id=?').run(id).changes);
      db.prepare("UPDATE users SET name='Removed test account', phone='removed-'||id, email=NULL, password_hash=NULL, active=0, token_version=token_version+1 WHERE id=?").run(id);
    }
    const after = balancesOf();
    const changed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => (before[k] || 0) !== (after[k] || 0) && names[k] && !(k.startsWith('rider:') && riders.includes(Number(k.split(':')[1]))) && !(k.startsWith('restaurant:') && R.includes(Number(k.split(':')[1]))))
      .map((k) => ({ account: names[k], type: k.split(':')[0], before_paise: before[k] || 0, after_paise: after[k] || 0 }));
    out = { orders: O.length, deleted_accounts: p.users.filter((u) => !blocked.has(u.id)).map((u) => ({ role: u.role, name: u.name, phone: u.phone })),
      emptied_accounts: p.users.filter((u) => blocked.has(u.id)).map((u) => ({ role: u.role, name: u.name, phone: u.phone })),
      restaurants: p.restaurants.map((r) => r.name), places: p.places.filter((l) => !keptPlaces.includes(l.id)).map((l) => l.name), kept_places: p.places.filter((l) => keptPlaces.includes(l.id)).map((l) => l.name), counts, balance_changes: changed };
    if (dryRun) throw Object.assign(new Error('dry run'), { dry: true });
  });
  try { run(); } catch (e) { if (!e.dry) throw Object.assign(new Error('Nothing was changed. The database refused one step: ' + e.message), { status: 500 }); }
  return out;
}
// ---------- fresh start (asked for by the owner, 2026-12-04, before launch) ----------
// Deletes only the orders from the testing period and everything that is part of them or counts money from them: order
// items, status steps, chats, ratings, payments, refunds, pickup/delivery codes, delivery offers, ledger entries (all
// balances), earnings, payouts, cash-outs and coupon uses, plus the order updates in everyone's notifications and the
// GPS points of past deliveries. Restaurant ratings go back to none. Nothing else is touched: every login (admins,
// restaurants, customers, delivery partners) and their details, restaurants, menus, saved addresses, delivery places,
// notification devices, coupons, campaigns, support tickets, expenses and settings stay. The append-only records (admin
// action log, rider verification history) are never touched. One transaction; dryRun rolls back and only reports.
export const FRESH_WIPE = ['orders', 'order_items', 'order_events', 'order_messages', 'order_ratings', 'payments', 'refunds', 'refund_events',
  'pickup_otps', 'delivery_verifications', 'rider_assignments', 'rider_earnings', 'rider_payouts', 'restaurant_payouts', 'restaurant_commissions',
  'platform_transactions', 'cashout_requests', 'cashout_proof_files', 'cashout_proofs', 'coupon_redemptions'];
export function freshStart(db, { dryRun = false } = {}) {
  const have = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").pluck().all());
  const wipe = FRESH_WIPE.filter((t) => have.has(t));
  for (const t of wipe) if (APPEND_ONLY.has(t)) throw new Error(`refusing to delete from ${t}`);
  const kids = fkMap(db), inWipe = new Set(wipe);
  const cnt = (sql) => db.prepare(sql).pluck().get();
  const counts = Object.fromEntries(wipe.map((t) => [t, cnt(`SELECT COUNT(*) FROM "${t}"`)]));
  counts.order_notifications = have.has('notifications') ? cnt('SELECT COUNT(*) FROM notifications WHERE order_id IS NOT NULL') : 0;
  counts.delivery_gps = have.has('rider_locations') ? cnt('SELECT COUNT(*) FROM rider_locations WHERE order_id IS NOT NULL') : 0;
  const kept = Object.fromEntries(['users', 'restaurants', 'food_items', 'customer_addresses', 'delivery_locations', 'push_subscriptions', 'coupons', 'campaigns', 'support_tickets', 'operating_expenses', 'audit_logs']
    .filter((t) => have.has(t)).map((t) => [t, cnt(`SELECT COUNT(*) FROM "${t}"`)]));
  const out = { counts, kept, total: Object.values(counts).reduce((a, b) => a + b, 0) };
  const run = db.transaction(() => {
    if (counts.order_notifications) {      // order updates in the notification lists (and their push send records)
      if (have.has('push_deliveries')) db.prepare('DELETE FROM push_deliveries WHERE notification_id IN (SELECT id FROM notifications WHERE order_id IS NOT NULL)').run();
      db.prepare('DELETE FROM notifications WHERE order_id IS NOT NULL').run();
    }
    if (counts.delivery_gps) db.prepare('DELETE FROM rider_locations WHERE order_id IS NOT NULL').run();
    // any other kept table still pointing at an order record: a clear error, nothing changed
    for (const t of wipe) for (const k of kids[t] || []) if (!inWipe.has(k.table)) {
      const n = cnt(`SELECT COUNT(*) FROM "${k.table}" WHERE "${k.from}" IS NOT NULL`);
      if (n) throw Object.assign(new Error(`${k.table}.${k.from} still points at ${t}`), { status: 500 });
    }
    const left = new Set(wipe);
    while (left.size) {      // children first: a table goes once no other remaining table points at it
      const next = [...left].find((t) => !(kids[t] || []).some((k) => k.table !== t && left.has(k.table)));
      if (!next) throw new Error('circular references between tables');
      for (const k of (kids[next] || []).filter((x) => x.table === next)) if (k.nullable) db.prepare(`UPDATE "${next}" SET "${k.from}" = NULL`).run();
      db.prepare(`DELETE FROM "${next}"`).run(); left.delete(next);
    }
    if (have.has('sqlite_sequence')) db.prepare(`DELETE FROM sqlite_sequence WHERE name IN (${qs(wipe)})`).run(...wipe);      // order numbers start again
    const rc = db.prepare('PRAGMA table_info(restaurants)').all(); const dflt = (c) => rc.find((x) => x.name === c)?.dflt_value ?? 'NULL';
    db.prepare(`UPDATE restaurants SET rating = ${dflt('rating')}, rating_count = ${dflt('rating_count')}`).run();      // ratings came from test orders
    if (dryRun) throw Object.assign(new Error('dry run'), { dry: true });
  });
  try { run(); } catch (e) { if (!e.dry) throw Object.assign(new Error('Nothing was changed. The database refused one step: ' + e.message), { status: e.status || 500 }); }
  return out;
}
