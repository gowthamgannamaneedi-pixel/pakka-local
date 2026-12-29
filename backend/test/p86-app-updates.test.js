// App updates (owner, 29 Dec): "App not installed" when a restaurant tapped Update. Old download links gave a "not found" page,
// two downloads could spoil the file, the order ringer stopped after an update and after 6 hours on Android 15+.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const at = (p) => new URL('../../' + p, import.meta.url), read = (p) => fs.readFileSync(at(p), 'utf8');
const APPS = [['restaurant', 'PakkaRestaurant'], ['rider', 'PakkaRider']];
process.env.SERVE_FRONTEND = 'true';      // before the server's settings are read
const { makeWorld } = await import('./helpers/world.js');
const W = await makeWorld('9686'); test.after(() => W.close());
const go = (p) => fetch(W.base + p, { redirect: 'manual' });

test('the update file named in latest.json is there and is the version it says', () => {
  for (const [app, name] of APPS) {
    const L = JSON.parse(read(`frontend/public/${app}-app/latest.json`)), g = read(`mobile/${app}-android/android/app/build.gradle`);
    assert.equal(L.url, `/${app}-app/${name}-${L.versionName}.apk`);
    const f = fs.readFileSync(at('frontend/public' + L.url)); assert.equal(f.subarray(0, 2).toString(), 'PK'); assert.ok(f.length > 2e6);
    assert.ok(g.includes(`versionCode ${L.versionCode}`) && g.includes(`versionName "${L.versionName}"`), app);
    assert.match(g, /release \{[^}]*signingConfig signingConfigs\.debug/s, 'the same key as every version given out so far');
  }
});

test('old, removed and version-less app links lead to the newest app, never to a "not found" page', async () => {
  for (const [app, name] of APPS) {
    const { url } = JSON.parse(read(`frontend/public/${app}-app/latest.json`));
    for (const old of [`${name}.apk`, `${name}-1.0.apk`, `${name}-1.1.apk`]) { const r = await go(`/${app}-app/${old}`); assert.equal(r.status, 302, old); assert.equal(r.headers.get('location'), url); }
    const r = await go(url); assert.equal(r.status, 200); assert.match(r.headers.get('content-type'), /android\.package-archive/); await r.arrayBuffer();
  }
  assert.equal((await go('/restaurant-app/other.txt')).status, 404);
});

test('pages never name a fixed app version; after a download the button works again and help is shown', () => {
  for (const [app] of APPS) { const js = read(`frontend/public/${app}/app.js`);
    assert.doesNotMatch(js, /Pakka(Restaurant|Rider)-\d/); assert.match(js, /await rn\.installUpdate[^\n]*go\.disabled = false[^\n]*updHelpOpen/); assert.match(js, /PL\.actions\['upd-web'\]/); }
});

test('apps: one download at a time, each in its own file, checked before Android sees it; the ringer has no 6-hour limit and starts again after an update', () => {
  const J = { restaurant: 'mobile/restaurant-android/android/app/src/main/java/com/pakkalocal/restaurant/', rider: 'mobile/rider-android/android/app/src/main/java/com/pakkalocal/rider/staging/' };
  const [a, b] = APPS.map(([app]) => read(J[app] + 'AppUpdater.java').replace(/^package .*$/m, '')); assert.equal(a, b, 'the same updater in both apps');
  assert.match(a, /BUSY\.compareAndSet\(false, true\)/); assert.match(a, /"update-" \+ System\.currentTimeMillis\(\)/); assert.ok(a.indexOf('check(c, apk);') < a.indexOf('Intent.ACTION_VIEW'));
  const m = read('mobile/restaurant-android/android/app/src/main/AndroidManifest.xml');
  assert.match(m, /MY_PACKAGE_REPLACED/); assert.match(m, /dataSync\|specialUse/); assert.match(m, /FOREGROUND_SERVICE_SPECIAL_USE/);
  assert.match(read(J.restaurant + 'KitchenService.java'), /SDK_INT >= 34\) startForeground\([^)]*TYPE_SPECIAL_USE\)/);
});
