// Makes backend/src/roads/area.bin.gz, the small road map the app uses for the orange line on the tracking maps (docs/ROUTE-LINE.md).
// Input: OpenStreetMap roads of the delivery area as OPL text (made with osmium, commands in the doc).
//   node backend/scripts/build-road-map.mjs roads.opl restrictions.opl 2026-11-12
// Motorbike rules: no motorways or roads closed to motorbikes, one-way roads respected, private roads only when there is no other way.
// File: gzip of [length of JSON (uint32 LE)][JSON head][varints]. Data (c) OpenStreetMap contributors, ODbL.
import fs from 'node:fs';
import readline from 'node:readline';
import zlib from 'node:zlib';
import { SPEEDS } from '../src/services/roads.js';

const [, , roads, rules, date = ''] = process.argv; if (!roads) { console.error('usage: build-road-map.mjs roads.opl [restrictions.opl] [data date]'); process.exit(1); }
const tagsOf = (s) => Object.fromEntries(s.split(',').filter(Boolean).map((x) => x.split('=')));
const CLASS = { trunk: 'trunk', primary: 'primary', secondary: 'secondary', tertiary: 'tertiary', unclassified: 'unclassified', road: 'unclassified', residential: 'residential', living_street: 'living', service: 'service', track: 'track' };
const classes = Object.keys(SPEEDS), NO = new Set(['no', 'military', 'agricultural', 'forestry', 'emergency']), YES = new Set(['yes', 'designated', 'permissive', 'destination', 'permit', 'customers']), PRIV = new Set(['private', 'permit', 'customers', 'delivery']);
const at = new Map(), ways = [];
for await (const line of readline.createInterface({ input: fs.createReadStream(roads), crlfDelay: Infinity })) {
  const p = line.split(' ');
  if (line[0] === 'n') at.set(p[0].slice(1), [Math.round(+p.find((x) => x[0] === 'y').slice(1) * 1e6), Math.round(+p.find((x) => x[0] === 'x').slice(1) * 1e6)]);
  else if (line[0] === 'w') {
    const t = tagsOf(p.find((x) => x[0] === 'T').slice(1)), bike = t.motorcycle ?? t.motor_vehicle ?? t.vehicle ?? t.access, h = String(t.highway).replace('_link', '');
    let cls = CLASS[h]; if (!cls && ['path', 'cycleway', 'pedestrian', 'footway'].includes(h) && YES.has(t.motorcycle)) cls = 'track';
    if (!cls || NO.has(bike) || t.motorroad === 'yes' || t.area === 'yes' || t.service === 'parking_aisle' && PRIV.has(bike)) continue;
    const one = t.oneway === '-1' ? -1 : ['yes', '1', 'true'].includes(t.oneway) || ['roundabout', 'circular'].includes(t.junction) && t.oneway !== 'no' ? 1 : 0;
    let nd = p.find((x) => x[0] === 'N').slice(1).split(',').map((x) => x.slice(1)); if (one < 0) nd = nd.reverse();
    ways.push({ id: p[0].slice(1), cls: classes.indexOf(cls), one: one !== 0, priv: PRIV.has(bike), nd });
  }
}
// split the roads at junctions
const use = new Map(); for (const w of ways) { w.nd = w.nd.filter((n, i) => at.has(n) && n !== w.nd[i - 1]); w.nd.forEach((n, i) => use.set(n, (use.get(n) || 0) + (i === 0 || i === w.nd.length - 1 ? 2 : 1))); }
let edges = [];
for (const w of ways) { let cur = []; w.nd.forEach((n, i) => { cur.push(n); if (i && (use.get(n) > 1 || i === w.nd.length - 1)) { edges.push({ w, a: cur[0], b: n, pts: cur }); cur = [n]; } }); }
// keep only the part where every place can be reached from every other (drops cut-off bits that would trap a route)
const out = new Map(), inn = new Map(), add = (m, k, v) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
for (const e of edges) { add(out, e.a, e.b); add(inn, e.b, e.a); if (!e.w.one) { add(out, e.b, e.a); add(inn, e.a, e.b); } }
const reach = (m, s) => { const seen = new Set([s]), q = [s]; while (q.length) for (const n of m.get(q.pop()) || []) if (!seen.has(n)) { seen.add(n); q.push(n); } return seen; };
let main = new Set(); for (const e of edges.filter((x) => x.w.cls <= 2).slice(0, 400).filter((x, i) => i % 40 === 0)) { if (main.has(e.a)) continue; const f = reach(out, e.a), b = reach(inn, e.a), both = new Set([...f].filter((n) => b.has(n))); if (both.size > main.size) main = both; }
const before = edges.length; edges = edges.filter((e) => main.has(e.a) && main.has(e.b));
// nodes in map order (small steps between neighbours = a small file), then the edges
const cell = (n) => { const [y, x] = at.get(n); const X = Math.floor((x - 78e6) / 400) & 2047, Y = Math.floor((y - 17e6) / 400) & 2047; let d = 0; for (let s = 1024; s; s >>= 1) d = d * 4 + ((X & s ? 1 : 0) | (Y & s ? 2 : 0)); return d; };
const nodes = [...new Set(edges.flatMap((e) => [e.a, e.b]))].map((n) => [cell(n), n]).sort((a, b) => a[0] - b[0]).map((x) => x[1]), idx = new Map(nodes.map((n, i) => [n, i]));
edges.sort((p, q) => idx.get(p.a) - idx.get(q.a) || idx.get(p.b) - idx.get(q.b));
const bytes = [], put = (v) => { let u = v < 0 ? -v * 2 - 1 : v * 2; while (u > 127) { bytes.push(u % 128 + 128); u = Math.floor(u / 128); } bytes.push(u); };
let py = 0, px = 0; for (const n of nodes) { const [y, x] = at.get(n); put(y - py); put(x - px); py = y; px = x; }
let pa = 0, geo = 0; for (const e of edges) { const a = idx.get(e.a), b = idx.get(e.b), mid = e.pts.slice(1, -1); put(a - pa); pa = a; put(b - a); put(e.w.cls | (e.w.one ? 16 : 0) | (e.w.priv ? 32 : 0)); put(mid.length); let [y, x] = at.get(e.a); for (const n of mid) { const q = at.get(n); put(q[0] - y); put(q[1] - x); [y, x] = q; } geo += mid.length + 2; }
// turn bans at a junction, as pairs of directed edges (edge*2 = as drawn, +1 = the other way)
const bans = []; let rulesUsed = 0;
if (rules && fs.existsSync(rules)) {
  const byWay = new Map(); edges.forEach((e, i) => add(byWay, e.w.id, i));
  const into = (w, v) => (byWay.get(w) || []).flatMap((i) => [...(edges[i].b === v ? [i * 2] : []), ...(edges[i].a === v && !edges[i].w.one ? [i * 2 + 1] : [])]), from = (w, v) => (byWay.get(w) || []).flatMap((i) => [...(edges[i].a === v ? [i * 2] : []), ...(edges[i].b === v && !edges[i].w.one ? [i * 2 + 1] : [])]);
  for (const line of fs.readFileSync(rules, 'utf8').split('\n')) {
    if (line[0] !== 'r') continue; const t = tagsOf((line.match(/ T(\S*)/) || [])[1] || ''), k = t['restriction:motorcycle'] || t.restriction, m = ((line.match(/ M(\S*)/) || [])[1] || '').split(',').map((x) => x.split('@')); if (!k || /motorcycle/.test(t.except || '')) continue;
    const get = (r) => m.filter((x) => x[1] === r).map((x) => x[0]), v = get('via'); if (v.length !== 1 || v[0][0] !== 'n') continue; const n = v[0].slice(1), A = get('from').flatMap((w) => into(w.slice(1), n)), B = get('to').flatMap((w) => from(w.slice(1), n)); if (!A.length || !B.length) continue; rulesUsed++;
    if (k.startsWith('no_')) { for (const a of A) for (const b of B) bans.push([a, b]); } else if (k.startsWith('only_')) { const all = edges.flatMap((e, i) => [...(e.a === n ? [i * 2] : []), ...(e.b === n && !e.w.one ? [i * 2 + 1] : [])]); for (const a of A) for (const b of all) if (!B.includes(b) && b !== (a ^ 1)) bans.push([a, b]); }
  }
}
const ys = nodes.map((n) => at.get(n)[0]), xs = nodes.map((n) => at.get(n)[1]), lim = (l, f) => l.reduce((a, b) => f(a, b));
const head = Buffer.from(JSON.stringify({ v: 1, source: 'OpenStreetMap contributors, ODbL', date, nodes: nodes.length, edges: edges.length, points: geo, classes, box: [lim(ys, Math.min), lim(xs, Math.min), lim(ys, Math.max), lim(xs, Math.max)].map((v) => v / 1e6), bans })), len = Buffer.alloc(4); len.writeUInt32LE(head.length);
const file = new URL('../src/roads/area.bin.gz', import.meta.url), gz = zlib.gzipSync(Buffer.concat([len, head, Buffer.from(bytes)]), { level: 9 }); fs.writeFileSync(file, gz);
console.log({ ways: ways.length, edges: edges.length, dropped: before - edges.length, nodes: nodes.length, points: geo, turnRules: rulesUsed, bans: bans.length, kB: Math.round(gz.length / 1024) });
