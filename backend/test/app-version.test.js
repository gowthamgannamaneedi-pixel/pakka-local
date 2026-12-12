import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// The page compares its own number with the one in /sw.js to know whether it is old. If a release bumps only one of them,
// every page would think it is out of date forever (or never update).
test('the release number in pl.js is the same as in sw.js', () => {
  const ver = (f, re) => re.exec(readFileSync(new URL(`../../frontend/public/${f}`, import.meta.url), 'utf8'))?.[1];
  const sw = ver('sw.js', /const V = '(pl-static-v\d+)'/), page = ver('shared/pl.js', /PL\.V = '(pl-static-v\d+)'/);
  assert.ok(sw); assert.equal(page, sw);
});
