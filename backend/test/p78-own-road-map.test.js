// Our own road map (owner, 19 Dec 2026): the tracking line comes from the app itself; no position is sent to any outside service.
import test from 'node:test';
import assert from 'node:assert/strict';
import { findRoute, roadMapInfo } from '../src/services/roads.js';
import { liveRoute, setRouteFetcher, routeProvider, meters } from '../src/services/liveRoute.js';
import { config } from '../src/config.js';

const P = (lat, lng) => ({ lat, lng }), len = (r) => r.reduce((m, c, i) => m + (i ? meters(P(...r[i - 1]), P(...c)) : 0), 0);
const SHOP = P(17.3352, 78.2985), PG = P(17.330683, 78.291064);

test('the map covers the delivery area with room around it', () => {
  const i = roadMapInfo(); assert.ok(i.roads > 50_000); assert.ok(i.box[0] < 17.25 && i.box[1] < 78.2 && i.box[2] > 17.43 && i.box[3] > 78.44); assert.match(i.date, /^20\d\d-\d\d-\d\d$/);
});

test('real trips: along the roads from door to door, about the known distance', () => {
  const r = findRoute(SHOP, PG); assert.ok(len(r) > 1200 && len(r) < 1500, `${len(r)}`); assert.ok(meters(SHOP, P(...r[0])) < 100); assert.ok(meters(PG, P(...r.at(-1))) < 60);
  for (let k = 1; k < r.length; k++) assert.ok(meters(P(...r[k - 1]), P(...r[k])) < 700, 'no jump across the map');
  const near = findRoute(P(17.3451, 78.3255), P(17.3455, 78.3248)); assert.ok(len(near) < 400, 'a customer close by is not shown as kilometres away');
});

test('one-way highway: the rider really has to go round, and the way there and back differ', () => {
  const r = findRoute(P(17.3324, 78.2979), P(17.335, 78.295)); assert.ok(len(r) > 2000 && len(r) < 3000, `${len(r)}`);
  assert.ok(Math.abs(len(findRoute(P(17.3416, 78.3094), P(17.3324, 78.2979))) - len(findRoute(P(17.3324, 78.2979), P(17.3416, 78.3094)))) > 50);
});

test('the riding direction is used: facing away on a two-way road still starts from where they are', () => {
  const r = findRoute(SHOP, PG), k = Math.floor(r.length / 3), here = P(...r[k]);
  for (const h of [undefined, 0, 90, 180, 270]) { const x = findRoute(here, PG, h); assert.ok(x && meters(here, P(...x[0])) < 25, `heading ${h}`); assert.ok(meters(PG, P(...x.at(-1))) < 60); }
});

test('no false line: far from any road, outside the area, or bad numbers give no route', () => {
  assert.equal(findRoute(P(17.385, 78.4867), PG), null); assert.equal(findRoute(SHOP, P(16.5, 80.6)), null); assert.equal(findRoute(P(NaN, 1), PG), null); assert.equal(findRoute(null, PG), null);
  assert.ok(findRoute(PG, PG).length === 2);
});

test('tracking uses it without calling anyone, also when an outside key is set', async () => {
  const keep = { ...config.routing }, real = globalThis.fetch; let calls = 0; setRouteFetcher(null); Object.assign(config.routing, { ownRoads: true, orsKey: 'x', osrmUrl: '' }); globalThis.fetch = async () => { calls++; throw new Error('no outside calls'); };
  try { assert.equal(routeProvider(), 'own'); const r = await liveRoute(501, SHOP, PG, 1e6, { t: 1 }); assert.ok(r.distance_m > 1200 && r.distance_m < 1600, `${r.distance_m}`); assert.equal(await liveRoute(502, P(17.385, 78.4867), PG, 1e6, { t: 1 }), null); assert.equal(calls, 0); } finally { globalThis.fetch = real; Object.assign(config.routing, keep); setRouteFetcher(null); }
});
