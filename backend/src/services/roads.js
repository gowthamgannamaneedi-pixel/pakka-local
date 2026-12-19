// Pakka Local's own road map and route finder for the delivery area (owner chose this, 19 Dec 2026), so no rider or customer position is sent
// to any outside service and there is no daily limit. Roads: OpenStreetMap, packed in src/roads/area.bin.gz by scripts/build-road-map.mjs.
// Used for the line and the road distance on the tracking maps and the arrival time. It does NOT set delivery charges.
// Motorbike rules: one-way roads and banned turns are respected, no motorways, private roads only when needed. Outside the area: no route.
import fs from 'node:fs';
import zlib from 'node:zlib';

// usual riding speed per kind of road (km/h); only used to choose the sensible way, never shown to anyone
export const SPEEDS = { trunk: 50, primary: 45, secondary: 40, tertiary: 34, unclassified: 28, residential: 22, living: 16, service: 15, track: 9 };
const RAD = Math.PI / 180, KY = 111195e-6, CELL = 2500, VMAX = 50 / 3.6, PRIVATE = 4, SNAP_M = 400;      // KY: metres in a millionth of a degree; CELL: about 270 m
const SAME_M = 20, TURN_BACK_S = 30, TRACK_M = 60;      // a farm track counts as this much further away than a real road; start: roads this close together are told apart by the riding direction; cost of having to turn round
let M = null, failed = false;

function load() {
  const raw = zlib.gunzipSync(fs.readFileSync(new URL('../roads/area.bin.gz', import.meta.url))), hl = raw.readUInt32LE(0), H = JSON.parse(raw.toString('utf8', 4, 4 + hl));
  let p = 4 + hl; const get = () => { let u = 0, m = 1, b; do { b = raw[p++]; u += (b & 127) * m; m *= 128; } while (b > 127); return u % 2 ? -(u + 1) / 2 : u / 2; };
  const N = H.nodes, E = H.edges, G = H.points, ny = new Int32Array(N), nx = new Int32Array(N), A = new Int32Array(E), B = new Int32Array(E), meta = new Uint8Array(E), off = new Int32Array(E + 1), gy = new Int32Array(G), gx = new Int32Array(G), cum = new Float32Array(G);
  for (let i = 0, y = 0, x = 0; i < N; i++) { y += get(); x += get(); ny[i] = y; nx[i] = x; }
  const KX = KY * Math.cos((H.box[0] + H.box[2]) / 2 * RAD); let g = 0, a = 0;
  for (let e = 0; e < E; e++) {
    a += get(); A[e] = a; B[e] = a + get(); meta[e] = get(); const n = get(); off[e] = g; let y = ny[a], x = nx[a]; gy[g] = y; gx[g++] = x;
    for (let i = 0; i < n; i++) { y += get(); x += get(); gy[g] = y; gx[g++] = x; } gy[g] = ny[B[e]]; gx[g++] = nx[B[e]];
    for (let i = off[e] + 1; i < g; i++) cum[i] = cum[i - 1] + Math.hypot((gy[i] - gy[i - 1]) * KY, (gx[i] - gx[i - 1]) * KX);
  } off[E] = g;
  // directed edges: e*2 as drawn, e*2+1 the other way (missing on one-way roads)
  const first = new Int32Array(N + 1); for (let e = 0; e < E; e++) { first[A[e] + 1]++; if (!(meta[e] & 16)) first[B[e] + 1]++; } for (let i = 0; i < N; i++) first[i + 1] += first[i];
  const fill = first.slice(), list = new Int32Array(first[N]); for (let e = 0; e < E; e++) { list[fill[A[e]]++] = e * 2; if (!(meta[e] & 16)) list[fill[B[e]]++] = e * 2 + 1; }
  const dir = (i, j) => Math.atan2((gx[j] - gx[i]) * KX, (gy[j] - gy[i]) * KY), hs = new Float32Array(E * 2), he = new Float32Array(E * 2), cost = new Float32Array(E), track = meta.map((v) => +(H.classes[v & 15] === 'track'));      // direction at the start / end of each, seconds per metre
  for (let e = 0; e < E; e++) { const s = off[e], t = off[e + 1] - 1; hs[e * 2] = dir(s, s + 1); he[e * 2] = dir(t - 1, t); hs[e * 2 + 1] = dir(t, t - 1); he[e * 2 + 1] = dir(s + 1, s); cost[e] = 3.6 / SPEEDS[H.classes[meta[e] & 15]] * (meta[e] & 32 ? PRIVATE : 1); }
  // squares of the map -> road pieces in them, to find the road nearest to a point
  const y0 = Math.floor(H.box[0] * 1e6) - CELL, x0 = Math.floor(H.box[1] * 1e6) - CELL; let ry = 0, rx = 0; for (let i = 0; i < G; i++) { ry = Math.max(ry, gy[i]); rx = Math.max(rx, gx[i]); }
  let miny = y0, minx = x0; for (let i = 0; i < G; i++) { miny = Math.min(miny, gy[i]); minx = Math.min(minx, gx[i]); }
  const rows = Math.floor((ry - miny) / CELL) + 1, cols = Math.floor((rx - minx) / CELL) + 1, gfirst = new Int32Array(rows * cols + 1);
  const cells = (i, f) => { const r1 = Math.floor((Math.min(gy[i], gy[i + 1]) - miny) / CELL), r2 = Math.floor((Math.max(gy[i], gy[i + 1]) - miny) / CELL), c1 = Math.floor((Math.min(gx[i], gx[i + 1]) - minx) / CELL), c2 = Math.floor((Math.max(gx[i], gx[i + 1]) - minx) / CELL); for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) f(r * cols + c); };
  const each = (f) => { for (let e = 0; e < E; e++) for (let i = off[e]; i < off[e + 1] - 1; i++) f(i, e); };
  each((i) => cells(i, (c) => { gfirst[c + 1]++; })); for (let i = 0; i < rows * cols; i++) gfirst[i + 1] += gfirst[i];
  const gf = gfirst.slice(), seg = new Int32Array(gfirst[rows * cols]), segE = new Int32Array(seg.length); each((i, e) => cells(i, (c) => { seg[gf[c]] = i; segE[gf[c]++] = e; }));
  const bans = new Set(H.bans.map(([x, y]) => x * E * 2 + y)), banned = new Set(H.bans.map((x) => x[0]));
  return { H, N, E, ny, nx, A, B, meta, off, gy, gx, cum, first, list, hs, he, cost, track, KX, miny, minx, rows, cols, gfirst, seg, segE, bans, banned,
    g: new Float32Array(E * 2), par: new Int32Array(E * 2), stamp: new Int32Array(E * 2), done: new Int32Array(E * 2), run: 0 };
}
const map = () => { if (!M && !failed) { try { M = load(); } catch (e) { failed = true; console.warn('[route] road map not loaded:', e.message); } } return M; };
export const roadMapInfo = () => { const m = map(); return m ? { date: m.H.date, box: m.H.box, roads: m.E } : null; };

// roads near a point, nearest first: [{ e, s (metres along the road), d (metres away), y, x, brg }]
function near(m, lat, lng, extra) {
  const y = lat * 1e6, x = lng * 1e6, best = new Map(), r0 = Math.floor((y - m.miny) / CELL), c0 = Math.floor((x - m.minx) / CELL); let min = Infinity;
  for (let ring = 0; ring <= 2; ring++) {
    for (let r = r0 - ring; r <= r0 + ring; r++) for (let c = c0 - ring; c <= c0 + ring; c++) {
      if (Math.max(Math.abs(r - r0), Math.abs(c - c0)) !== ring || r < 0 || c < 0 || r >= m.rows || c >= m.cols) continue;
      for (let k = m.gfirst[r * m.cols + c]; k < m.gfirst[r * m.cols + c + 1]; k++) {
        const i = m.seg[k], e = m.segE[k], dy = (m.gy[i + 1] - m.gy[i]) * KY, dx = (m.gx[i + 1] - m.gx[i]) * m.KX, py = (y - m.gy[i]) * KY, px = (x - m.gx[i]) * m.KX, L = dy * dy + dx * dx;
        const t = L ? Math.max(0, Math.min(1, (py * dy + px * dx) / L)) : 0, d = Math.hypot(py - dy * t, px - dx * t) + (m.track[e] ? TRACK_M : 0), o = best.get(e);
        if (!o || d < o.d) best.set(e, { e, d, s: m.cum[i] + Math.sqrt(L) * t, i, y: m.gy[i] + (m.gy[i + 1] - m.gy[i]) * t, x: m.gx[i] + (m.gx[i + 1] - m.gx[i]) * t, brg: Math.atan2(dx, dy) }); if (d < min) min = d;
      }
    }
    if (min <= ring * CELL * m.KX) break;      // nothing further out can be nearer
  }
  return min > SNAP_M ? [] : [...best.values()].filter((b) => b.d <= min + extra).sort((a, b) => a.d - b.d);
}
const bend = (a, b) => { let d = Math.abs(a - b) % (2 * Math.PI); if (d > Math.PI) d = 2 * Math.PI - d; return d; };
const turnCost = (d) => (d < 0.5 ? 0 : d < 2.6 ? 2 + 2.5 * (d - 0.5) : 25);      // slowing down for a bend; turning right round is the last choice

// from / to = { lat, lng }, heading in degrees when known. Returns [[lat, lng], ...] along the roads, or null.
export function findRoute(from, to, heading) {
  const m = map(); if (!m || ![from?.lat, from?.lng, to?.lat, to?.lng].every(Number.isFinite)) return null;
  const S = near(m, from.lat, from.lng, heading == null ? 4 : SAME_M), T = near(m, to.lat, to.lng, 3); if (!S.length || !T.length) return null;
  const run = ++m.run, h = heading == null ? null : heading * RAD, len = (e) => m.cum[m.off[e + 1] - 1], end = (a) => (a & 1 ? m.A[a >> 1] : m.B[a >> 1]);
  const tgt = new Map(); for (const t of T) { const extra = (t.d - T[0].d) * 0.5; tgt.set(t.e * 2, [t, t.s, extra]); if (!(m.meta[t.e] & 16)) tgt.set(t.e * 2 + 1, [t, len(t.e) - t.s, extra]); }
  const ty = to.lat * 1e6, tx = to.lng * 1e6, left = (n) => Math.hypot((m.ny[n] - ty) * KY, (m.nx[n] - tx) * m.KX) / VMAX, slack = T[0].d / VMAX;
  let best = Infinity, last = -1, lastT = -1; const start = new Map(), hk = [], hv = [];
  const push = (k, v) => { let i = hk.length; hk.push(k); hv.push(v); while (i) { const p = (i - 1) >> 1; if (hk[p] <= k) break; hk[i] = hk[p]; hv[i] = hv[p]; i = p; } hk[i] = k; hv[i] = v; };
  const pop = () => { const v = hv[0], k = hk.pop(), w = hv.pop(), n = hk.length; if (n) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= n) break; if (c + 1 < n && hk[c + 1] < hk[c]) c++; if (hk[c] >= k) break; hk[i] = hk[c]; hv[i] = hv[c]; i = c; } hk[i] = k; hv[i] = w; } return v; };
  const relax = (a, g, p) => { if (m.stamp[a] === run && m.g[a] <= g) return; m.stamp[a] = run; m.g[a] = g; m.par[a] = p; push(g + Math.max(0, left(end(a)) - slack), a); };
  for (const s of S) for (const back of m.meta[s.e] & 16 ? [0] : [0, 1]) {
    const a = s.e * 2 + back, pos = back ? len(s.e) - s.s : s.s, c0 = (s.d - S[0].d) * 0.5 + (h != null && bend(h, s.brg + back * Math.PI) > 1.75 ? TURN_BACK_S : 0), t = tgt.get(a);
    if (t && t[1] >= pos - 0.5) { const c = c0 + (t[1] - pos) * m.cost[s.e] + t[2]; if (c < best) { best = c; last = -1; lastT = a; start.set('direct', s); } }
    const g = c0 + (len(s.e) - pos) * m.cost[s.e]; if (m.stamp[a] !== run || g < m.g[a]) { start.set(a, s); relax(a, g, -1); }
  }
  while (hk.length) {
    if (hk[0] >= best) break; const a = pop(); if (m.done[a] === run) continue; m.done[a] = run; const n = end(a), g = m.g[a], only = m.first[n + 1] - m.first[n] === 1;
    for (let k = m.first[n]; k < m.first[n + 1]; k++) {
      const b = m.list[k]; if (m.done[b] === run && !tgt.has(b)) continue; if (b === (a ^ 1) && !only) continue; if (m.banned.has(a) && m.bans.has(a * m.E * 2 + b)) continue;
      const c = g + turnCost(b === (a ^ 1) ? Math.PI : bend(m.he[a], m.hs[b])), t = tgt.get(b); if (t) { const all = c + t[1] * m.cost[b >> 1] + t[2]; if (all < best) { best = all; last = a; lastT = b; } }
      if (m.done[b] !== run) relax(b, c + len(b >> 1) * m.cost[b >> 1], a);
    }
  }
  if (best === Infinity) return null;
  const out = [], add = (y, x) => { const p = [Math.round(y) / 1e6, Math.round(x) / 1e6], q = out.at(-1); if (!q || q[0] !== p[0] || q[1] !== p[1]) out.push(p); };
  // the road's points between two places on it, in riding order
  const part = (a, s0, s1) => { const e = a >> 1, L = len(e), o = m.off[e], t = m.off[e + 1]; if (a & 1) { for (let i = t - 1; i >= o; i--) { const s = L - m.cum[i]; if (s > s0 && s < s1) add(m.gy[i], m.gx[i]); } } else for (let i = o; i < t; i++) if (m.cum[i] > s0 && m.cum[i] < s1) add(m.gy[i], m.gx[i]); };
  const [goal, gpos] = tgt.get(lastT), along = (a, s) => (a & 1 ? len(a >> 1) - s.s : s.s);
  if (last < 0) { const s = start.get('direct'); add(s.y, s.x); part(lastT, along(lastT, s), gpos); } else {
    const path = []; for (let a = last; a !== -1; a = m.par[a]) path.push(a); path.reverse(); const s = start.get(path[0]); add(s.y, s.x); path.forEach((a, i) => part(a, i ? -1 : along(a, s), Infinity)); part(lastT, -1, gpos);
  }
  add(goal.y, goal.x); return out.length > 1 ? out : [out[0], [...out[0]]];
}
