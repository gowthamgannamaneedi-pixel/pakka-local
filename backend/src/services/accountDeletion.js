// A customer deletes their own Pakka Local account (Google Play's account-deletion rule).
// No order, payment or support record is removed: the account and everything that identifies the person is wiped in place
// (name, mobile number, e-mail, saved addresses, exact drop-off details and location, refund UPI details), the account
// is closed and signed out everywhere, and its push subscriptions stop. Order, payment and refund amounts stay (without
// the person's details) because tax and accounting rules require them. Signing in again with the same number starts
// a new, empty account.
import { iso } from './core.js';

const ACTIVE = "('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP')";
const REFUND_OPEN = "('awaiting_details','requested','approved','processing','failed')";
export const DELETED_NAME = 'Deleted customer';

// what stops a deletion right now (an order on its way, or a refund we still have to pay out)
export function deletionBlockers(db, userId) {
  const out = [];
  const active = db.prepare(`SELECT order_code FROM orders WHERE customer_id=? AND status IN ${ACTIVE} ORDER BY id DESC LIMIT 1`).get(userId);
  if (active) out.push({ key: 'active_order', text: `Your order ${active.order_code} is still in progress. You can delete your account after it is delivered.` });
  const refund = db.prepare(`SELECT o.order_code FROM refunds f JOIN orders o ON o.id=f.order_id WHERE o.customer_id=? AND f.stage IN ${REFUND_OPEN} LIMIT 1`).get(userId);
  if (refund) out.push({ key: 'open_refund', text: `A refund for order ${refund.order_code} is still being processed. Once you have received it, you can delete your account.` });
  return out;
}

// by: the admin who did it for a customer who asked by e-mail (otherwise the customer did it in the app)
export function deleteCustomerAccount(db, user, reason, by = null) {
  if (user.role !== 'customer') return { error: 'Only customer accounts can be deleted here.', status: 403 };
  const blockers = deletionBlockers(db, user.id);
  if (blockers.length) return { error: blockers[0].text, status: 409, blockers };
  const now = iso(), id = user.id;
  const stats = db.transaction(() => {
    const s = {};
    s.user = db.prepare(`UPDATE users SET name=?, phone=?, email=NULL, username=NULL, active=0, token_version=token_version+1,
      email_verified_at=NULL, phone_verified_at=NULL WHERE id=? AND role='customer'`).run(DELETED_NAME, `deleted-${id}-${Date.now()}`, id).changes;
    db.prepare('UPDATE customers SET promo_opt_in=0, txn_push_opt_in=0, default_location_id=NULL, gender=NULL WHERE user_id=?').run(id);
    s.addresses = db.prepare(`UPDATE customer_addresses SET label='other', place_name=NULL, building=NULL, block=NULL, floor=NULL, room=NULL, entrance=NULL,
      landmark=NULL, instructions=NULL, lat=NULL, lng=NULL, accuracy_m=NULL, captured_at=NULL, is_default=0, active=0, updated_at=? WHERE customer_id=?`).run(now, id).changes;
    // past orders keep amounts and the public delivery place (a hostel or PG on our list), not the person's room or exact spot
    s.orders = db.prepare(`UPDATE orders SET customer_name=?, customer_phone=NULL, instructions=NULL,
      dest_text=COALESCE(dest_location_name, 'Removed (account deleted)'), dest_lat=NULL, dest_lng=NULL, dest_maps_link=NULL, dest_label=NULL, dest_place_name=NULL,
      dest_building=NULL, dest_block=NULL, dest_floor=NULL, dest_room=NULL, dest_entrance=NULL, dest_landmark=NULL, dest_accuracy_m=NULL, updated_at=? WHERE customer_id=?`).run(DELETED_NAME, now, id).changes;
    db.prepare(`UPDATE refunds SET upi_id=NULL, upi_name=NULL WHERE order_id IN (SELECT id FROM orders WHERE customer_id=?)`).run(id);
    // notifications stop: this device list belongs to the closed account
    s.devices = db.prepare('DELETE FROM push_subscriptions WHERE user_id=?').run(id).changes;
    return s;
  })();
  db.prepare(`INSERT INTO audit_logs (actor_user_id, actor_role, action, target_type, target_id, metadata) VALUES (?,?,?,?,?,?)`)
    .run(by ? by.id : id, by ? 'admin' : 'customer', 'customer.account_deleted', 'user', String(id), JSON.stringify({ reason: String(reason || '').slice(0, 200) || null, by: by ? 'admin' : 'customer', ...stats }));
  return { ok: true };
}
