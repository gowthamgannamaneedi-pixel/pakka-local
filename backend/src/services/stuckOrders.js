// Stuck-order alerts (owner, 16 Dec 2026): an urgent alert to every admin when a paid order stops moving, so nobody has to
// watch Live orders all day. It pops up on any open admin page, rings on the phone when the app is closed and is kept in the
// bell list (kind 'admin_alert', like "No delivery partner online").
//   accept  : paid, the restaurant has not accepted within stuck_accept_min
//   cooking : accepted, not ready stuck_late_min after the dish's cooking time + packing time
//   pickup  : ready, not picked up within stuck_pickup_min (when nobody is online the "No delivery partner" alert covers it)
//   delivery: picked up, not delivered stuck_late_min after the expected time
// Again every 10 minutes while it stays stuck, at most 3 alerts per step. Only orders from the last 6 hours.
import { getSetting, notifyAdmins, eligibleRiderCount } from './core.js';

export const STUCK_CHOICES = { stuck_accept_min: [3, 5, 10], stuck_pickup_min: [5, 10, 15, 20], stuck_late_min: [10, 15, 20, 30] };
const REPEAT_MIN = 10, MAX_ALERTS = 3;
const at = (t) => (t ? Date.parse(t) : NaN), minsAgo = (t, now) => Math.max(0, Math.round((now - at(t)) / 60000));
const rs = (p) => '₹' + Math.round(p / 100).toLocaleString('en-IN');
const first = (n) => String(n || '').trim().split(/\s+/)[0] || 'the partner';
const num = (db, k) => { const v = Number(getSetting(db, k)); return STUCK_CHOICES[k].includes(v) ? v : STUCK_CHOICES[k][1]; };

// What is wrong with this order right now, or null.
function problem(db, o, now) {
  const accept = num(db, 'stuck_accept_min'), pickup = num(db, 'stuck_pickup_min'), late = num(db, 'stuck_late_min');
  const rest = `${o.restaurant}${o.rphone ? ` (${o.rphone})` : ''}`, rider = o.rider_id ? `${first(o.rider_name)}${o.rider_phone ? ` (${o.rider_phone})` : ''}` : null;
  if (o.status === 'PLACED' && o.paid && now - at(o.paid) >= accept * 60_000)
    return { step: 'accept', title: 'Restaurant has not accepted', body: `${o.order_code}, ${rs(o.total_paise)}, was paid ${minsAgo(o.paid, now)} min ago and ${o.restaurant} has not accepted it. Call ${rest}.` };
  if (['ACCEPTED', 'PREPARING'].includes(o.status) && o.acc && o.plan != null && now - at(o.acc) >= (o.plan + late) * 60_000)
    return { step: 'cooking', title: 'Food is late at the restaurant', body: `${o.order_code}: ${o.restaurant} accepted it ${minsAgo(o.acc, now)} min ago (cooking time ${o.plan} min) and it is still not ready. Call ${rest}.` };
  if (o.status === 'READY' && o.ready && now - at(o.ready) >= pickup * 60_000 && (o.rider_id || eligibleRiderCount(db) > 0))
    return { step: 'pickup', title: 'Food ready, not picked up', body: `${o.order_code} has been ready at ${o.restaurant} for ${minsAgo(o.ready, now)} min. ${rider ? `${rider} took it but has not picked it up. Call ${first(o.rider_name)}.` : 'No delivery partner has taken it yet. Call a partner.'}` };
  if (o.status === 'PICKED_UP' && o.eta_at && now - at(o.eta_at) >= late * 60_000)
    return { step: 'delivery', title: 'Delivery is late', body: `${o.order_code} was picked up ${o.picked ? `${minsAgo(o.picked, now)} min ago` : 'earlier'} and is ${minsAgo(o.eta_at, now)} min past the expected time${o.place ? ` to ${o.place}` : ''}.${rider ? ` Call ${rider}.` : ''}` };
  return null;
}

const ev = (t) => `(SELECT MAX(e.created_at) FROM order_events e WHERE e.order_id=o.id AND e.event_type='${t}')`;
export function stuckWatch(db, now = Date.now()) {
  if (getSetting(db, 'stuck_alerts_on') === '0') return 0;
  const rows = db.prepare(`SELECT o.id, o.order_code, o.status, o.total_paise, o.rider_id, o.eta_at, r.name AS restaurant,
      COALESCE(NULLIF(r.phone,''), (SELECT u.phone FROM restaurant_users ru JOIN users u ON u.id=ru.user_id WHERE ru.restaurant_id=r.id LIMIT 1)) AS rphone,
      COALESCE(NULLIF(rd.legal_name,''), ru.name) AS rider_name, ru.phone AS rider_phone, COALESCE(o.dest_location_name, o.dest_place_name) AS place,
      ${ev('PAYMENT_SUCCESS')} AS paid, ${ev('RESTAURANT_ACCEPTED')} AS acc, ${ev('FOOD_READY')} AS ready, ${ev('PICKED_UP')} AS picked,
      (SELECT MAX(i.prep_time_min) FROM order_items i WHERE i.order_id=o.id) + COALESCE(r.packing_buffer_min,0) AS plan
    FROM orders o JOIN restaurants r ON r.id=o.restaurant_id LEFT JOIN users ru ON ru.id=o.rider_id LEFT JOIN riders rd ON rd.user_id=o.rider_id
    WHERE o.status IN ('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP') AND o.created_at>=?`).all(new Date(now - 6 * 3600_000).toISOString());
  // rounds already sent for this order and step: event ids stuck:<step>:<order>:<round>:<admin>
  const sent = db.prepare("SELECT MAX(created_at) FROM notifications WHERE kind='admin_alert' AND event_id LIKE ?").pluck();
  let n = 0;
  for (const o of rows) {
    const p = problem(db, o, now); if (!p) continue;
    const key = `stuck:${p.step}:${o.id}:`; let round = 1, t = null;
    for (; round <= MAX_ALERTS; round++) { const x = sent.get(`${key}${round}:%`); if (!x) break; t = x; }
    if (round > MAX_ALERTS || (t && now - Date.parse(t) < REPEAT_MIN * 60_000)) continue;
    notifyAdmins(db, p.title, p.body, o.id, `${key}${round}`, 'admin_alert', `/admin/#/search/${o.order_code}`); n++;
  }
  return n;
}
