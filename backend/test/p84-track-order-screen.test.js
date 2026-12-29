// Track order screen (owner, 29 Dec): the delivery code is on the first screen, right under the time; nothing pushes it down.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (p) => fs.readFileSync(new URL('../../frontend/public/' + p, import.meta.url), 'utf8');

test('delivery code comes right after the time and before everything else', () => {
  const app = read('user/app.js');
  assert.ok(app.includes('${words}</div>${refresh(\'u-trkr\', \'\')}</div>${steps4(o.status, true)}${otp}${withRider ? rider : \'\'}'), 'one card: time, steps, code, delivery partner');
  assert.ok(app.includes('return `${map}${now}${hero}${banner}'), 'the card sits right under the map');
});

test('opened sections stay open while the page updates itself', () => {
  const app = read('user/app.js');
  assert.match(app, /data-keep=/); assert.match(app, /addEventListener\('toggle'/);
});

test('names in the search bar and the delivery partner name are never cut', () => {
  const app = read('user/app.js'), css = read('user/user.css');
  assert.ok(app.includes('if (fits(words[k]))'));
  assert.doesNotMatch(css, /\.u-trk \.u-rider b[^}]*nowrap/);
});

test('the scooter on the map always points along the road to the customer', () => {
  const js = read('shared/track.js');
  assert.ok(js.includes('if (R.line && R.P) face(roadDir(R.P, R.s));'), 'on the line: the direction of the road, not of small GPS jumps');
  assert.doesNotMatch(js, /classList\.(add|remove)\('west'\)/);
  // the same sums as in the app: turning takes the shorter way round
  const turn = (ang, dir) => ang + (((dir - ang) % 360 + 540) % 360 - 180);
  assert.equal(turn(350, 10), 370); assert.equal(turn(10, 350), -10); assert.equal(turn(90, 180), 180);
});

test('steps of an order in progress are orange, not green (owner, 29 Dec)', () => {
  const user = read('user/user.css'), pl = read('shared/pl.css');
  for (const [css, rule] of [[user, '.u-st4 i.d'], [user, '.u-st4 i.c'], [user, '.u-st4l .on'], [user, '.u-tl li.done .dt'], [user, '.u-steps3 li.done span'], [pl, '.r-steps .done i'], [pl, '.nc-tl>span.cur>i']]) {
    const body = css.split(rule + '{')[1]?.split('}')[0] || '';
    assert.match(body, /--brand/, rule); assert.doesNotMatch(body, /--ok|green|#22c55e/, rule);
  }
});

test('every order step has its own moving picture (no pizza animation) and all files are there; boy or girl only by choice (owner, 29 Dec)', () => {
  const app = read('user/app.js'); assert.doesNotMatch(app, /lottie/i); assert.doesNotMatch(read('user/user.css'), /art-tick|art-lid|art-stm|u-lot/);
  const src = app.slice(app.indexOf('const STEP_ART = {'), app.indexOf('const genderPick ='));
  const names = new Set([...src.slice(0, src.indexOf('}')).matchAll(/: '(\w+)'/g)].map((m) => m[1]).concat(src.match(/\|\| '(\w+)'/)[1]));
  assert.deepEqual([...names].sort(), ['cooking', 'delivered', 'placed', 'ready', 'stopped', 'waiting']);
  for (const f of [...names, 'placed-boy', 'placed-girl', 'delivered-boy', 'delivered-girl', 'face-boy', 'face-girl']) {
    const svg = fs.readFileSync(new URL(`../../frontend/public/assets/steps/${f}.svg`, import.meta.url), 'utf8'); assert.ok(svg.length < 45000, f); assert.doesNotMatch(svg, /<script|href="(?!#pl"|data:image\/webp;base64,)|<animate/i, f);      // only the built-in logo, nothing loaded from outside
    if (/^(ready|delivered|stopped)/.test(f)) assert.ok(svg.includes('href="#pl"'), `${f}: Pakka Local logo on the bag`);
    if (!f.startsWith('face')) { assert.match(svg, /@keyframes/, `${f} moves`); assert.equal(fs.readFileSync(new URL(`../../frontend/public/assets/steps/${f}-still.svg`, import.meta.url), 'utf8'), svg.replace(/<style>.*?<\/style>/s, ''), `${f}: the same picture without movement for phones set to less motion`); } }
  assert.match(src, /prefers-reduced-motion:reduce\)'\)\.matches \? '-still'/);
  assert.match(src, /\{ male: '-boy', female: '-girl' \}\[g\] \|\| ''/);
});
