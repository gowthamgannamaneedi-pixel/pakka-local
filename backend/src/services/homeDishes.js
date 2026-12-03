// Customer home rows, from real data only.
//  - budget: every dish up to Rs 199 that can be ordered now (open kitchen, available), with how many paid orders it had in
//    the last 14 days; the app splits it into price bands and mixes the kitchens.
//  - suggest: "Recommended for you". Every orderable dish gets a score from what is true about it:
//      the customer ordered this dish before (strongest), ordered from this kitchen before, likes this kind of dish
//      (menu category of dishes they ordered), how many paid orders it had in the last 14 days, the kitchen's rating.
//    Guests (and new customers) get the popular / well-rated part only. At most 2 dishes per kitchen first, then 4, so with
//    several kitchens the row mixes them; with few kitchens open the row is still filled (up to 12). Each dish carries the
//    true reason it is shown.
//  - popular: dishes in 2+ paid orders of the last 7 days (kept for older app versions).
import { availability } from './hours.js';

const PAID = "('PLACED','ACCEPTED','PREPARING','READY','PICKED_UP','DELIVERED')";
const DAY = 864e5;
// small stable tie-breaker that changes once a day (the home refreshes every few seconds: the order must not jump around)
const jitter = (id) => { const d = Math.floor(Date.now() / DAY); let h = (id * 2654435761 + d * 40503) >>> 0; h ^= h >>> 15; return (h % 1000) / 1000; };

export function homeDishes(db, { customerId = null, veg = false } = {}) {
  const open = new Set(db.prepare('SELECT id FROM restaurants WHERE approved=1 AND admin_visible=1').pluck().all().filter((id) => availability(db, id).open));
  // home rows are picture cards: a dish set to show without a picture (and with no photo of its own) is left out of them
  const items = db.prepare(`SELECT f.id, f.restaurant_id, r.name AS restaurant, r.rating, f.name, f.diet, f.image_path, f.prep_time_min, c.name AS category,
      f.base_price_paise + COALESCE(f.markup_paise, r.markup_paise) AS price_paise
    FROM food_items f JOIN restaurants r ON r.id=f.restaurant_id LEFT JOIN food_categories c ON c.id=f.category_id
    WHERE f.deleted=0 AND f.available=1 AND r.approved=1 AND r.admin_visible=1 AND NOT (f.no_photo=1 AND f.image_path IS NULL) ORDER BY price_paise, f.name`).all()
    .filter((x) => open.has(x.restaurant_id) && (!veg || x.diet === 'veg'));
  const since = (days) => new Date(Date.now() - days * DAY).toISOString();
  const countSince = (days) => new Map(db.prepare(`SELECT oi.food_item_id AS id, COUNT(DISTINCT oi.order_id) AS n FROM order_items oi JOIN orders o ON o.id=oi.order_id
      WHERE o.created_at >= ? AND o.status IN ${PAID} AND oi.food_item_id IS NOT NULL GROUP BY oi.food_item_id`).all(since(days)).map((r) => [r.id, r.n]));
  const n14 = countSince(14), n7 = countSince(7);
  const pub = ({ rating, category, ...x }) => x;

  const budget = items.filter((x) => x.price_paise <= 19900).slice(0, 300).map((x) => ({ ...pub(x), orders_14d: n14.get(x.id) || 0 }));
  const popular = items.filter((x) => (n7.get(x.id) || 0) >= 2).sort((a, b) => n7.get(b.id) - n7.get(a.id)).slice(0, 8).map((x) => ({ ...pub(x), orders_7d: n7.get(x.id) }));

  // what this customer has ordered (paid orders, last 180 days)
  const mine = customerId ? db.prepare(`SELECT oi.food_item_id AS id, o.restaurant_id AS rid, c.name AS category, COUNT(DISTINCT o.id) AS n
      FROM orders o JOIN order_items oi ON oi.order_id=o.id LEFT JOIN food_items f ON f.id=oi.food_item_id LEFT JOIN food_categories c ON c.id=f.category_id
      WHERE o.customer_id=? AND o.status IN ${PAID} AND o.created_at >= ? GROUP BY oi.food_item_id, o.restaurant_id`).all(customerId, since(180)) : [];
  const myDish = new Map(), myRest = new Map(), myCat = new Map();
  for (const m of mine) { if (m.id) myDish.set(m.id, (myDish.get(m.id) || 0) + m.n); myRest.set(m.rid, (myRest.get(m.rid) || 0) + m.n);
    const k = (m.category || '').trim().toLowerCase(); if (k) myCat.set(k, (myCat.get(k) || 0) + m.n); }

  const scored = items.map((x) => {
    const pop = n14.get(x.id) || 0, again = myDish.get(x.id) || 0, here = myRest.get(x.restaurant_id) || 0, cat = (x.category || '').trim().toLowerCase(), likes = cat && myCat.get(cat);
    const score = 4 * Math.min(again, 3) + (here ? 1.5 : 0) + (likes ? 1.2 : 0) + Math.log2(1 + pop) + (Number(x.rating) || 0) / 5 + (x.image_path ? 0.4 : 0) + jitter(x.id) * 0.3;
    const reason = again ? { code: 'again', text: again > 1 ? `You ordered this ${again} times` : 'You ordered this before' }
      : pop >= 3 ? { code: 'popular', text: `${pop} orders in the last 2 weeks` }
      : likes ? { code: 'likes', text: `You like ${x.category}` }
      : here ? { code: 'kitchen', text: 'From a kitchen you order from' }
      : Number(x.rating) >= 4 ? { code: 'rated', text: `★ ${Number(x.rating).toFixed(1)} rated kitchen` }
      : { code: 'fresh', text: 'Fresh from a kitchen near you' };
    return { x, score, reason, pop };
  }).sort((a, b) => b.score - a.score);
  // mix the kitchens: up to 2 per kitchen first, then up to 4, then fill the row (so one open kitchen still gives a full row);
  // never the same dish name twice
  const out = [], per = new Map(), names = new Set();
  for (const cap of [2, 4, 12]) for (const s of scored) {
    if (out.length >= 12) break; const k = s.x.name.trim().toLowerCase();
    if (out.includes(s) || names.has(k) || (per.get(s.x.restaurant_id) || 0) >= cap) continue;
    out.push(s); names.add(k); per.set(s.x.restaurant_id, (per.get(s.x.restaurant_id) || 0) + 1);
  }
  const suggest = out.map(({ x, reason, pop }) => ({ ...pub(x), orders_14d: pop, reason: reason.text, reason_code: reason.code }));
  return { budget, popular, suggest, personal: !!mine.length };
}
