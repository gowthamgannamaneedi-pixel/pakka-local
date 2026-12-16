/* Web Push client. Permission is only ever requested from a user tap. Subscriptions are per device and tied to the signed-in account. */
(function () {
  const S = PL.state; S.push = 'unknown';
  const tr = (s) => (PL.tr ? PL.tr(s) : s);      // the rider app translates (rider/i18n.js); other portals stay in English
  // iPhone or iPad (newer iPads call themselves a Mac: a "Mac" with a touch screen is an iPad); same check as PL.isIOS
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const u8 = (b64) => { const p = '='.repeat((4 - (b64.length % 4)) % 4), r = atob((b64 + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from([...r].map((c) => c.charCodeAt(0))); };
  const label = () => (/Android/.test(navigator.userAgent) ? 'Android' : ios ? 'iPhone/iPad' : /Windows/.test(navigator.userAgent) ? 'Windows' : /Mac/.test(navigator.userAgent) ? 'Mac' : 'Browser') + (standalone ? ' app' : '');
  // never wait forever: if the service worker can't start (blocked, private mode, some WebViews), fail after 4 s instead of hanging sign-out
  const ready = async () => { const sc = PL.swScope(); if (sc === '/') return navigator.serviceWorker.ready;
    for (let i = 0; i < 50; i++) { const r = await navigator.serviceWorker.getRegistration(sc); if (r && r.active && new URL(r.scope).pathname === sc) return r; await new Promise((ok) => setTimeout(ok, 200)); }
    throw new Error('Notifications are not available in this browser right now.'); };
  // this account's older shared registration, once the portal's own one is in place (otherwise every alert would come twice)
  const dropShared = async () => { if (PL.swScope() === '/') return; const r = await navigator.serviceWorker.getRegistration('/'); const s = r && new URL(r.scope).pathname === '/' && await r.pushManager.getSubscription(); if (s) await PL.post('/api/push/unsubscribe', { endpoint: s.endpoint }); };
  const reg = () => Promise.race([ready(), new Promise((_, no) => setTimeout(() => no(new Error('Notifications are not available in this browser right now.')), PL.swScope() === '/' ? 4000 : 10_000))]);
  const P = (PL.push = {
    async refresh() {
      if (!supported) S.push = ios && !standalone ? 'ios-install' : 'unsupported';
      else if (ios && !standalone) S.push = 'ios-install';
      else if (Notification.permission === 'denied') S.push = 'denied';
      else { try { const sub = await (await reg()).pushManager.getSubscription(); S.push = sub && Notification.permission === 'granted' ? 'on' : 'off'; } catch { S.push = 'unsupported'; } }
      return S.push;
    },
    async enable() {
      // the permission question must be the first thing after the tap: phones (iPhone especially) ignore it after any network wait
      const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (perm !== 'granted') { await P.refresh(); throw new Error('Notifications were blocked. You can allow them in your browser or phone settings.'); }
      const k = await PL.api('/api/push/key'); if (!k.enabled) throw new Error('Notifications are not switched on for this server yet.');
      const r = await reg(); const sub = (await r.pushManager.getSubscription()) || (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(k.publicKey) }));
      const j = sub.toJSON(); await PL.post('/api/push/subscribe', { endpoint: j.endpoint, keys: j.keys, label: label() }); await dropShared().catch(() => {}); await P.refresh();
    },
    async disable() { const sub = await (await reg()).pushManager.getSubscription(); if (sub) { await PL.post('/api/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); } await P.refresh(); },
    // on every app open: silently re-register if the browser rotated/expired the subscription (never prompts)
    async boot() { try { if (supported && Notification.permission === 'granted' && PL.session()) { const k = await PL.api('/api/push/key'); if (k.enabled) { const r = await reg(); const sub = (await r.pushManager.getSubscription()) || (await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: u8(k.publicKey) })); const j = sub.toJSON(); await PL.post('/api/push/subscribe', { endpoint: j.endpoint, keys: j.keys, label: label() }); await dropShared(); } } } catch {} await P.refresh(); PL.rerender && PL.$('#view') && PL.rerender(); },
    // compact status card; `who` tunes the wording
    card(who) {
      const t = { restaurant: ['New-order alerts when the app is closed', 'Get a notification the moment an order arrives, even with the phone locked or this page closed. It rings again every minute until you accept.'], rider: [tr('Delivery offers when the app is closed'), tr('Get a notification when a delivery is available, even if this app is closed.')], user: ['Order updates', 'Get a notification when your order is accepted, picked up and delivered.'], admin: ['Admin alerts', 'Get a notification for every successful payment, rejected orders and more, even with the phone locked.'] }[who] || ['Notifications', ''];
      const s = S.push; if (s === 'unknown') return '';
      // customer app: notifications are always on (asked automatically on the first tap); no enable/disable buttons
      if (who === 'user') {
        if (s === 'denied') return `<div class="card flat"><b>Notifications are blocked on this device</b><p class="small mute">Pakka Local needs notifications for order updates. Allow them: tap the lock icon next to the web address (or open phone Settings → Apps → your browser) → Notifications → Allow, then come back.</p></div>`;
        if (s === 'ios-install') return `<div class="card flat"><b>Order updates on iPhone</b><p class="small mute">On iPhone, notifications work from the app on your home screen (iOS 16.4 or later). Add it in a few taps, then open Pakka Local from your home screen.</p><button class="btn sm mt2" data-act="pl-install">${PL.icon('plus')} Add to home screen</button></div>`;
        return '';
      }
      if (s === 'on') return `<div class="card flat row"><span style="color:var(--ok)">${PL.icon('bell')}</span><div class="grow"><b>${tr('Notifications are on')}</b><div class="small mute">${tr('This device will be alerted.')}</div></div><button class="btn ghost sm" data-act="push-test">${tr('Test')}</button><button class="btn ghost sm" data-act="push-off">${tr('Turn off')}</button></div>`;
      if (s === 'unsupported') return `<div class="card flat small mute">${tr('This browser can’t show background notifications. Keep the app open to get alerts.')}</div>`;
      if (s === 'ios-install') return `<div class="card flat"><b>${t[0]}</b><p class="small mute">${tr('On iPhone, notifications only work from the app on your home screen (iOS 16.4 or later). Add it, open it from your home screen and turn on notifications.')}</p><button class="btn sm mt2" data-act="pl-install">${PL.icon('plus')} ${tr('Add to home screen')}</button></div>`;
      if (s === 'denied') return `<div class="card flat"><b>${tr('Notifications are blocked')}</b><p class="small mute">${tr('Allow notifications for this site in your browser or phone settings, then come back.')}</p></div>`;
      return `<div class="card" style="border-color:var(--brand)"><div class="row"><span style="color:var(--brand)">${PL.icon('bell')}</span><div class="grow"><b>${t[0]}</b><div class="small mute">${t[1]}</div></div></div><button class="btn block mt2" data-act="push-on">${tr('Enable notifications')}</button></div>`;
    }
  });
  PL.actions['push-on'] = async () => { try { await P.enable(); PL.toast('Notifications enabled'); } catch (x) { PL.toast(x.message, true); } PL.rerender(); };
  PL.actions['push-test'] = async () => { await PL.run(() => PL.post('/api/push/test'), 'Test sent. It should appear within a few seconds. Lock the screen or switch apps to check background delivery.'); };
  PL.actions['push-off'] = async () => { if (PL.portal === 'user') return; await P.disable(); PL.toast('Notifications turned off'); PL.rerender(); };
  // customer app: turn notifications on by itself. Browsers only allow the permission question after a tap, so it is asked
  // on the customer's first tap once signed in (and again on a later visit if they closed the question without answering).
  let asking = false;
  // customers, admins, and restaurants using a browser (the Restaurant app rings by itself), get notifications switched on by their first tap
  const auto = () => PL.portal === 'user' || PL.portal === 'admin' || (PL.portal === 'restaurant' && !window.Capacitor?.isNativePlatform?.());
  const autoOn = async () => {
    if (!auto() || asking || !supported || !PL.session() || (ios && !standalone)) return;
    if (Notification.permission === 'denied') return;
    if (Notification.permission === 'granted' && S.push === 'on') return;
    asking = true; try { await P.enable(); PL.rerender && PL.rerender(); } catch {} finally { asking = false; }
  };
  // iPhone/iPad only allow the question after a real tap (touchend / click; a touch "pointerdown" does not count there)
  (ios ? ['touchend', 'click', 'keydown'] : ['pointerdown', 'keydown']).forEach((t) => document.addEventListener(t, (ev) => { if (S.push !== 'on' && !later && !ev.target?.closest?.('.pl-pushask')) autoOn(); }, { passive: true }));
  // iPhone/iPad app on the home screen: a clear "Turn on notifications" sheet once per app open (every portal: customers,
  // restaurants, delivery partners and admins), because Safari asks only from a tap and never by itself
  let later = false, shown = false;
  const IOS_MSG = { user: 'Get order updates on this iPhone, even when the app is closed.', restaurant: 'Get new-order alerts on this iPhone, even when the app is closed.',
    rider: 'Get delivery offers on this iPhone, even when the app is closed.', admin: 'Get order alerts on this iPhone, even when the app is closed.' };
  const iosAsk = (tries = 0) => {
    if (!ios || !standalone || !supported || later || shown || !PL.session() || Notification.permission !== 'default' || S.push === 'on') return;
    if (document.querySelector('.ov')) { if (tries < 20) setTimeout(() => iosAsk(tries + 1), 3000); return; }
    shown = true; PL.modal(`<div class="cf pl-pushask"><span class="cf-ic">${PL.icon('bell')}</span><h3>${tr('Turn on notifications')}</h3><p class="small mute">${tr(IOS_MSG[PL.portal] || IOS_MSG.user)}</p></div>
      <button class="btn block lg mt" data-act="push-ios-on">${PL.icon('bell')} ${tr('Turn on')}</button><button class="btn ghost block mt2" data-act="push-ios-later">${tr('Later')}</button>`, { cls: 'pl-pushask' });
  };
  // the permission question must start inside this tap: enable() asks first, then the sheet closes
  PL.actions['push-ios-on'] = async () => { const p = P.enable(); PL.closeModal(); try { await p; PL.toast(tr('Notifications are on'), 'ok'); } catch (x) { PL.toast(x.message, true); } PL.rerender && PL.rerender(); };
  PL.actions['push-ios-later'] = () => { later = true; PL.closeModal(); };
  PL.pushAsk = () => setTimeout(iosAsk, 1000);
  PL.pushAsk();
  // already allowed earlier but this device is not registered (new browser data, expired registration): register without asking
  setTimeout(async () => { if (auto() && supported && PL.session() && Notification.permission === 'granted') { await P.refresh(); if (S.push !== 'on') autoOn(); } }, 2500);
  if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', (ev) => { const m = ev.data || {}; if (m.type === 'goto' && m.path) PL.go(m.path); if (m.type === 'push') PL.rerender && PL.rerender(); });
})();
