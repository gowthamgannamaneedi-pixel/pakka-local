// Order feedback: food stars (feed the restaurant's rating, as before) and optional delivery stars for the partner (admins only).
// The customer app sends stars only; tags and a comment are still accepted from older app versions. One per delivered order. Admins see it all on Admin -> Feedback and mark low ratings handled.
export const FOOD_TAGS = ['Great taste', 'Good quantity', 'Well packed', 'Cold food', 'Wrong item', 'Missing item'];
export const RIDER_TAGS = ['On time', 'Polite', 'Late', 'Rude', 'Hard to reach'];
const tags = (s) => { try { return s ? JSON.parse(s) : []; } catch { return []; } };

export function customerFeedback(db, orderId) {
  const f = db.prepare('SELECT stars, rider_stars, food_tags, rider_tags, comment, created_at FROM order_ratings WHERE order_id=?').get(orderId);
  return f ? { stars: f.stars, rider_stars: f.rider_stars, food_tags: tags(f.food_tags), rider_tags: tags(f.rider_tags), comment: f.comment, created_at: f.created_at } : null;
}

const LOW = '(f.stars <= 2 OR f.rider_stars <= 2)';
// view: attention (low and not handled) | all | handled
export function adminList(db, { view = 'attention', restaurant_id, rider_id } = {}) {
  const w = [], a = [];
  if (view === 'attention') w.push(`${LOW} AND f.handled_at IS NULL`); else if (view === 'handled') w.push('f.handled_at IS NOT NULL');
  if (restaurant_id) { w.push('f.restaurant_id=?'); a.push(Number(restaurant_id)); }
  if (rider_id) { w.push('o.rider_id=?'); a.push(Number(rider_id)); }
  const rows = db.prepare(`SELECT f.order_id, f.stars, f.rider_stars, f.food_tags, f.rider_tags, f.comment, f.created_at, f.handled_at, f.handled_note,
      o.order_code, o.id AS oid, o.rider_id, r.name AS restaurant, ru.name AS rider, cu.name AS customer_name, cu.phone AS customer_phone, hu.name AS handled_by_name,
      ${LOW} AS low
    FROM order_ratings f JOIN orders o ON o.id=f.order_id JOIN restaurants r ON r.id=f.restaurant_id JOIN users cu ON cu.id=f.customer_id
    LEFT JOIN users ru ON ru.id=o.rider_id LEFT JOIN users hu ON hu.id=f.handled_by
    ${w.length ? 'WHERE ' + w.join(' AND ') : ''} ORDER BY ${view === 'all' ? '' : 'low DESC, '}f.created_at DESC LIMIT 300`).all(...a)
    .map((x) => ({ ...x, low: !!x.low, food_tags: tags(x.food_tags), rider_tags: tags(x.rider_tags) }));
  const since = new Date(Date.now() - 30 * 864e5).toISOString();
  const s = db.prepare('SELECT AVG(stars) AS food, AVG(rider_stars) AS rider, COUNT(*) AS n, COUNT(rider_stars) AS nr FROM order_ratings WHERE created_at>=?').get(since);
  const counts = {}; for (const t of db.prepare('SELECT food_tags, rider_tags FROM order_ratings WHERE created_at>=?').all(since)) for (const x of [...tags(t.food_tags), ...tags(t.rider_tags)]) counts[x] = (counts[x] || 0) + 1;
  const bad = ['Cold food', 'Wrong item', 'Missing item', 'Late', 'Rude', 'Hard to reach'].map((k) => [k, counts[k] || 0]).filter((x) => x[1]).sort((p, q) => q[1] - p[1])[0] || null;
  return { feedback: rows, summary: { food_avg: s.food ? Math.round(s.food * 10) / 10 : null, rider_avg: s.rider ? Math.round(s.rider * 10) / 10 : null, count_30d: s.n,
    attention: attentionCount(db), top_complaint: bad ? { tag: bad[0], n: bad[1] } : null },
    restaurants: db.prepare('SELECT DISTINCT r.id, r.name FROM order_ratings f JOIN restaurants r ON r.id=f.restaurant_id ORDER BY r.name').all(),
    riders: db.prepare('SELECT DISTINCT u.id, u.name FROM order_ratings f JOIN orders o ON o.id=f.order_id JOIN users u ON u.id=o.rider_id ORDER BY u.name').all() };
}

export const attentionCount = (db) => db.prepare(`SELECT COUNT(*) FROM order_ratings f WHERE ${LOW} AND f.handled_at IS NULL`).pluck().get();

export function markHandled(db, admin, orderId, note) {
  const f = db.prepare('SELECT handled_at FROM order_ratings WHERE order_id=?').get(orderId);
  if (!f) return { error: 'Feedback not found.', status: 404 };
  if (f.handled_at) return { error: 'Already marked as handled.', status: 409 };
  db.prepare('UPDATE order_ratings SET handled_at=?, handled_by=?, handled_note=? WHERE order_id=?').run(new Date().toISOString(), admin.id, String(note || '').trim().slice(0, 300) || null, orderId);
  return { ok: true };
}
