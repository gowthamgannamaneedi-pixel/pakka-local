import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { authenticate } from '../auth.js';
import { config } from '../config.js';
import { pushEnabled, webPushEnabled, verifyClick } from '../services/push.js';
import { fcmEnabled } from '../services/fcm.js';
import { parse } from './util.js';

export function pushRoutes(db) {
  const r = Router(), auth = authenticate(db);
  const lim = rateLimit({ windowMs: 60_000, max: config.isTest ? 1000 : 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests.' } });
  r.get('/key', (req, res) => res.json({ enabled: webPushEnabled(), publicKey: webPushEnabled() ? config.vapid.publicKey || null : null, fcm: fcmEnabled() }));
  // Pakka Rider Android app: register / remove this phone's Firebase token for the signed-in account (max 8 devices per account).
  r.post('/fcm', lim, auth, (req, res) => {
    const d = parse(z.object({ token: z.string().min(20).max(4096).regex(/^[\w:.-]+$/), label: z.string().max(60).optional() }), req, res); if (!d) return;
    db.transaction(() => {
      db.prepare(`INSERT INTO push_subscriptions (user_id,channel,endpoint,keys_json,device_label) VALUES (?,'fcm',?,'{}',?)
        ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, channel='fcm', device_label=excluded.device_label, failures=0`).run(req.user.id, d.token, d.label ?? 'Android app');
      const extra = db.prepare('SELECT id FROM push_subscriptions WHERE user_id=? ORDER BY id DESC LIMIT -1 OFFSET 8').pluck().all(req.user.id);
      for (const id of extra) db.prepare('DELETE FROM push_subscriptions WHERE id=?').run(id);
    })();
    res.status(201).json({ ok: true, enabled: fcmEnabled() });
  });
  r.post('/fcm/remove', lim, auth, (req, res) => {
    const d = parse(z.object({ token: z.string().max(4096) }), req, res); if (!d) return;
    db.prepare("DELETE FROM push_subscriptions WHERE endpoint=? AND user_id=? AND channel='fcm'").run(d.token, req.user.id); res.json({ ok: true });
  });
  r.post('/subscribe', lim, auth, (req, res) => {
    const d = parse(z.object({ endpoint: z.string().url().max(600).startsWith('https://'), keys: z.object({ p256dh: z.string().min(10).max(200), auth: z.string().min(6).max(100) }), label: z.string().max(60).optional() }), req, res); if (!d) return;
    db.transaction(() => {
      db.prepare(`INSERT INTO push_subscriptions (user_id,endpoint,keys_json,device_label) VALUES (?,?,?,?)
        ON CONFLICT(endpoint) DO UPDATE SET user_id=excluded.user_id, keys_json=excluded.keys_json, device_label=excluded.device_label, failures=0`).run(req.user.id, d.endpoint, JSON.stringify(d.keys), d.label ?? null);
      const extra = db.prepare('SELECT id FROM push_subscriptions WHERE user_id=? ORDER BY id DESC LIMIT -1 OFFSET 8').pluck().all(req.user.id);      // keep the 8 newest devices
      for (const id of extra) db.prepare('DELETE FROM push_subscriptions WHERE id=?').run(id);
    })();
    res.status(201).json({ ok: true });
  });
  r.post('/unsubscribe', lim, auth, (req, res) => {
    const d = parse(z.object({ endpoint: z.string().max(600) }), req, res); if (!d) return;
    db.prepare('DELETE FROM push_subscriptions WHERE endpoint=? AND user_id=?').run(d.endpoint, req.user.id); res.json({ ok: true });     // only your own devices
  });
  // Sends a real push to the caller's own devices so staff can check a phone or tablet end to end.
  r.post('/test', lim, auth, (req, res) => {
    const devices = db.prepare('SELECT COUNT(*) FROM push_subscriptions WHERE user_id=?').pluck().get(req.user.id);
    if (!pushEnabled()) return res.status(503).json({ error: 'Notifications are not switched on for this server yet.' });
    if (!devices) return res.status(409).json({ error: 'This account has no device with notifications enabled.' });
    const link = { customer: '/user/', restaurant: '/restaurant/#/orders', rider: '/rider/#/jobs', admin: '/admin/' }[req.user.role];
    db.prepare("INSERT INTO notifications (event_id,user_id,category,title,body,deep_link,kind) VALUES (?,?,'transactional','Pakka Local test','Notifications are working on this device.',?,'test')").run(`test:${req.user.id}:${Date.now()}`, req.user.id, link);
    res.status(202).json({ queued: true, devices });
  });
  // In-app notification centre for every portal: the caller's own notifications only (read-only, plus "mark all read").
  // the bell's number: for customers only messages from the last 7 days count (older unread ones stay in the list, nothing is
  // deleted or marked read), so a customer is not greeted by "9+" from old updates; staff portals count everything unread
  const unreadOf = (u) => (u.role === 'customer'
    ? db.prepare('SELECT COUNT(*) FROM notifications WHERE user_id=? AND read_at IS NULL AND created_at>=?').pluck().get(u.id, new Date(Date.now() - 7 * 864e5).toISOString())
    : db.prepare('SELECT COUNT(*) FROM notifications WHERE user_id=? AND read_at IS NULL').pluck().get(u.id));
  r.get('/inbox', auth, (req, res) => res.json({
    // with the order's code and restaurant, so the list can group one order's updates and show the code as a small tag
    notifications: db.prepare('SELECT n.id,n.event_id,n.title,n.body,n.deep_link,n.kind,n.created_at,n.read_at,n.order_id,o.order_code,r.name AS restaurant FROM notifications n LEFT JOIN orders o ON o.id=n.order_id LEFT JOIN restaurants r ON r.id=o.restaurant_id WHERE n.user_id=? ORDER BY n.id DESC LIMIT 40').all(req.user.id),
    unread: unreadOf(req.user) }));
  // one notification, opened from the in-app list: the caller's own only
  r.post('/inbox/:id(\\d+)/read', lim, auth, (req, res) => { const c = db.prepare('UPDATE notifications SET read_at=COALESCE(read_at, ?) WHERE id=? AND user_id=?').run(new Date().toISOString(), Number(req.params.id), req.user.id).changes;
    c ? res.json({ ok: true, unread: unreadOf(req.user) }) : res.status(404).json({ error: 'Not found.' }); });
  // latest unread offer/announcement for the in-app banner (customers; promotional notifications from the last 7 days)
  // includes the campaign's picture (public file) so the app can show the offer as a full banner
  r.get('/banner', auth, (req, res) => { const b = db.prepare("SELECT n.id,n.title,n.body,n.deep_link,n.created_at,c.image_path FROM notifications n LEFT JOIN campaigns c ON c.id=n.campaign_id WHERE n.user_id=? AND n.kind='promo' AND n.read_at IS NULL AND n.created_at>=? ORDER BY n.id DESC LIMIT 1")
    .get(req.user.id, new Date(Date.now() - 7 * 864e5).toISOString());
    res.json({ banner: b ? { id: b.id, title: b.title, body: b.body, deep_link: b.deep_link, created_at: b.created_at, image: b.image_path ? `/api/files/public/${b.image_path}` : null } : null }); });
  r.post('/inbox/read', lim, auth, (req, res) => { db.prepare('UPDATE notifications SET read_at=? WHERE user_id=? AND read_at IS NULL').run(new Date().toISOString(), req.user.id); res.json({ ok: true }); });
  r.get('/devices', auth,(req, res) => res.json({ devices: db.prepare('SELECT id,device_label,created_at FROM push_subscriptions WHERE user_id=?').all(req.user.id) }));
  // delivery tracking: the service worker reports the moment a phone received the notification (same signed token as clicks)
  r.post('/seen', lim, (req, res) => {
    const nid = Number(req.body?.nid);
    if (!Number.isInteger(nid) || !verifyClick(nid, req.body?.t)) return res.status(400).json({ error: 'Invalid request.' });
    const at = new Date().toISOString(); db.prepare('UPDATE notifications SET seen_at=COALESCE(seen_at, ?) WHERE id=?').run(at, nid);
    // which device got it when: the delivery must belong to this same (signed) notification
    if (Number.isInteger(Number(req.body?.did))) db.prepare('UPDATE push_deliveries SET seen_at=COALESCE(seen_at, ?) WHERE id=? AND notification_id=?').run(at, Number(req.body.did), nid);
    res.json({ ok: true });
  });
  // click tracking: called by the service worker, authenticated by a signed per-notification token
  r.post('/click', lim, (req, res) => {
    const nid = Number(req.body?.nid);
    if (!Number.isInteger(nid) || !verifyClick(nid, req.body?.t)) return res.status(400).json({ error: 'Invalid request.' });
    const now = new Date().toISOString(); db.prepare('UPDATE notifications SET clicked_at=COALESCE(clicked_at, ?), read_at=COALESCE(read_at, ?) WHERE id=?').run(now, now, nid); res.json({ ok: true });      // opening it from the phone also marks it read
  });
  return r;
}
