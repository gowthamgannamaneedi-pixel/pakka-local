// How the apps' files are sent, so they load fast on weak internet:
// - the ETag is the file's content, not its date: after a release, phones download only the files that really changed;
// - JS and CSS are compressed once, as small as possible (brotli), and kept in memory;
// - X-PL-V tells the service worker which release a file belongs to, so a phone never mixes two releases.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import express from 'express';

const TEXT = { '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json' };
const tags = new Map();
const tagOf = (f) => { const s = fs.statSync(f), k = `${f}:${s.mtimeMs}:${s.size}`; let t = tags.get(k); if (!t) { t = crypto.createHash('sha1').update(fs.readFileSync(f)).digest('base64url').slice(0, 20); tags.set(k, t); } return t; };
const MEDIA = /\.(png|jpe?g|webp|svg|gif|woff2|mp3)$/i;

export function staticFiles(root, { precompress = true } = {}) {
  const version = /const V = '([^']+)'/.exec(fs.readFileSync(path.join(root, 'sw.js'), 'utf8'))?.[1] || '';
  const cacheFor = (f) => (/\.woff2$/.test(f) ? 'public, max-age=31536000, immutable' : MEDIA.test(f) ? 'public, max-age=86400' : f.endsWith('sw.js') ? 'no-cache' : 'public, max-age=0, must-revalidate');
  const head = (res, f) => { res.set({ ETag: `W/"${tagOf(f)}"`, 'Cache-Control': cacheFor(f), 'X-PL-V': version }); };
  const small = new Map();      // file tag -> compressed bytes (filled in the background after the first request)
  const squeeze = (f, tag) => { if (small.has(tag)) return; small.set(tag, null);
    fs.readFile(f, (e, b) => { if (e) return small.delete(tag); zlib.brotliCompress(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: b.length } }, (er, out) => { if (er) small.delete(tag); else small.set(tag, out); }); }); };
  const brotli = (req, res, next) => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !/\bbr\b/.test(req.get('accept-encoding') || '')) return next();
    let p; try { p = decodeURIComponent(req.path); } catch { return next(); }
    const type = TEXT[path.extname(p)], f = path.join(root, path.normalize(p)); if (!type || !f.startsWith(root + path.sep) || !fs.existsSync(f)) return next();
    const tag = tagOf(f), body = small.get(tag); if (!body) { squeeze(f, tag); return next(); }
    head(res, f); res.vary('Accept-Encoding'); res.set('Content-Type', type);
    if (req.fresh) return res.status(304).end();
    res.set({ 'Content-Encoding': 'br', 'Content-Length': body.length }); return req.method === 'HEAD' ? res.end() : res.end(body);
  };
  if (precompress) for (const d of ['shared', 'user', 'admin', 'rider', 'restaurant', 'vendor/leaflet']) { const dir = path.join(root, d); if (fs.existsSync(dir)) for (const n of fs.readdirSync(dir)) if (/\.(js|css)$/.test(n)) squeeze(path.join(dir, n), tagOf(path.join(dir, n))); }
  // food photos used to be .jpg: a page opened before the change still finds them
  const oldPhotos = (req, res, next) => { const m = /^\/assets\/food\/([\w/-]+)\.jpg$/.exec(req.path); if (m && !fs.existsSync(path.join(root, req.path)) && fs.existsSync(path.join(root, `assets/food/${m[1]}.webp`))) req.url = `/assets/food/${m[1]}.webp`; next(); };
  return { version, page: (res) => res.set({ 'X-PL-V': version, 'Cache-Control': 'no-cache' }),
    handlers: [oldPhotos, brotli, express.static(root, { index: false, lastModified: false, setHeaders: (res, f) => head(res, f) })] };
}
