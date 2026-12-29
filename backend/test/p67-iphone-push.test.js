// iPhone notifications (owner, 16 Dec 2026): iPhone users must get notifications like Android, also with the app closed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { makeWorld } from './helpers/world.js';
import { vapidSubject } from '../src/config.js';

const W = await makeWorld('9567');
test.after(() => W.close());
const read = (f) => fs.readFileSync(new URL(`../../frontend/public/${f}`, import.meta.url), 'utf8');

test('the Web Push subject is one Apple accepts (otherwise every iPhone push is refused)', () => {
  assert.equal(vapidSubject('mailto:ops@pakkalocal.online'), 'mailto:ops@pakkalocal.online');
  assert.equal(vapidSubject('https://pakkalocal.online'), 'https://pakkalocal.online');
  for (const bad of [undefined, '', 'mailto:admin@pakkalocal.example', 'mailto: <ops@pakkalocal.online>', 'https://localhost', 'admin@pakkalocal.online', 'mailto:a@b.test'])
    assert.equal(vapidSubject(bad), 'mailto:care@pakkalocal.online', String(bad));
});

// runs the real service worker's push handler with a fake browser
const runPush = async (ua, data, visibleUrl) => {
  const on = {}, shown = [], posted = [];
  const self = { navigator: { userAgent: ua }, location: { origin: 'https://pakkalocal.online' }, addEventListener: (t, f) => { on[t] = f; },
    registration: { showNotification: async (t, o) => { shown.push({ t, o }); } }, skipWaiting() {},
    clients: { matchAll: async () => (visibleUrl ? [{ url: visibleUrl, visibilityState: 'visible', postMessage: (m) => posted.push(m) }] : []), claim() {} } };
  const ctx = vm.createContext({ self, URL, Response, Promise, setTimeout, clearTimeout, console, JSON, fetch: async () => ({}), caches: {} });
  vm.runInContext(read('sw.js'), ctx);
  const waits = []; on.push({ data: { json: () => { if (data === 'bad') throw new Error('x'); return data; } }, waitUntil: (p) => waits.push(p) });
  for (let i = 0; i < waits.length; i++) await waits[i];
  return { shown, posted };
};
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const alert = { title: 'Restaurant has not accepted', body: 'PL1 …', url: '/admin/#/search/PL1', tag: 'stuck:accept:1:1:1', kind: 'admin_alert', urgent: true };

test('iPhone: every push is shown, also with the app open (iPhone stops notifications of an app that hides pushes)', async () => {
  const i = await runPush(IPHONE, alert, 'https://pakkalocal.online/admin/#/live');
  assert.equal(i.shown.length, 1); assert.equal(i.shown[0].t, 'Restaurant has not accepted');
  const a = await runPush(ANDROID, alert, 'https://pakkalocal.online/admin/#/live');
  assert.equal(a.shown.length, 0, 'Android with the admin page open: the in-app pop-up handles it'); assert.equal(a.posted.length, 1);
  assert.equal((await runPush(IPHONE, alert, null)).shown.length, 1, 'app closed');
  const bad = await runPush(IPHONE, 'bad', null); assert.equal(bad.shown.length, 1, 'an unreadable push still shows something'); assert.equal(bad.shown[0].t, 'Pakka Local');
});

test('notifications never carry a photo, on any phone (owner, 28 Dec); an offer photo stays in the banner inside the app', async () => {
  for (const ua of [IPHONE, ANDROID]) {
    const r = await runPush(ua, { title: 'Biryani weekend', body: 'x', url: '/user/#/home', kind: 'promo', image: 'https://pakkalocal.online/api/files/public/offer.png' }, null);
    assert.equal(r.shown.length, 1); assert.equal(r.shown[0].o.image, undefined); assert.equal(r.shown[0].o.icon, '/assets/icon-192.png', 'the logo stays');
  }
  assert.doesNotMatch(read('../../backend/src/services/push.js'), /image_path/, 'the server does not send one either');
});

test('iPhone app: the notification question comes from a real tap, with a Turn on sheet; install guide knows Safari 26', () => {
  const p = read('shared/push.js'), pl = read('shared/pl.js');
  assert.match(p, /ios \? \['touchend', 'click', 'keydown'\]/, 'a touch pointerdown does not count as a tap on iPhone');
  assert.match(p, /const ios = \/iphone\|ipad\|ipod\/i\.test\(navigator\.userAgent\) \|\| \(navigator\.platform === 'MacIntel' && navigator\.maxTouchPoints > 1\)/, 'newer iPads (they say Mac) count as iPad');
  assert.match(p, /data-act="push-ios-on"/); assert.match(p, /const p = P\.enable\(\); PL\.closeModal\(\)/, 'asked inside the tap');
  assert.match(pl, /Open as Web App/); assert.match(pl, /Version\\\/\(\\d\+\)/);
});

test('admin sees how many iPhones get notifications and whether pushes to them fail', async () => {
  const admin = W.db.prepare("SELECT id FROM users WHERE role='admin' AND active=1 ORDER BY id").pluck().get();
  const sid = W.db.prepare("INSERT INTO push_subscriptions (user_id,endpoint,keys_json,device_label) VALUES (?,?,?,?)").run(admin, 'https://web.push.apple.com/QTest1', '{"p256dh":"x","auth":"y"}', 'iPhone/iPad app').lastInsertRowid;
  const nid = W.db.prepare("INSERT INTO notifications (user_id,title,body,kind,category,event_id) VALUES (?,?,?,?,'transactional',?)").run(admin, 't', 'b', 'admin_alert', 'p67:1').lastInsertRowid;
  W.db.prepare("INSERT INTO push_deliveries (notification_id,subscription_id,status,sent_at) VALUES (?,?,'sent',?)").run(nid, sid, new Date().toISOString());
  const nid2 = W.db.prepare("INSERT INTO notifications (user_id,title,body,kind,category,event_id) VALUES (?,?,?,?,'transactional',?)").run(admin, 't', 'b', 'admin_alert', 'p67:2').lastInsertRowid;
  W.db.prepare("INSERT INTO push_deliveries (notification_id,subscription_id,status,last_error) VALUES (?,?,'failed','403')").run(nid2, sid);
  const h = (await W.call('GET', '/api/admin/alerts-health', null, W.admin)).body;
  assert.deepEqual(h.ios, { devices: 1, sent_7d: 1, failed_7d: 1, last_error: '403' });
});
