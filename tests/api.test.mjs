// The template's API v0.3 (Site__Template__Health-Check 8fd6e02, site/api/v0/v0.3/), as this site uses it: a
// same-origin copy of the files it imports, at the same path, with v0.3's own manifest. The manifest is the
// released one (its sha256 as relayed by cl-1.health.template, 14 Dec 2026 03:55Z, and cl-1.health.conductor),
// and every copied file matches the sha256 and byte count that manifest lists. Nothing else sits in the folder.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const root = new URL('../site/api/v0/v0.3/', import.meta.url).pathname;
const sha = (b) => createHash('sha256').update(b).digest('hex');
const raw = readFileSync(join(root, 'manifest.json'));
const manifest = JSON.parse(raw);
const walk = (d, p = '') => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n), `${p}${n}/`) : [`${p}${n}`]));

test('the manifest is the released v0.3 manifest', () => {
  assert.equal(sha(raw), 'f7eeda179918db71ce2c35446ccff838b14e068b5e1e851ed8b818a00f950303');
  assert.equal(manifest.version, 'v0.3');
  assert.equal(manifest.immutable, true);
});

const listed = new Map(manifest.files.map((f) => [f.path, f]));
const copied = walk(root).filter((p) => p !== 'manifest.json');

test('every copied file is listed in the manifest, with its sha256 and byte count', () => {
  assert.ok(copied.length >= 9);
  for (const p of copied) {
    const f = listed.get(p);
    assert.ok(f, `${p} is not in the v0.3 manifest`);
    const b = readFileSync(join(root, p));
    assert.equal(sha(b), f.sha256, p);
    assert.equal(b.length, f.bytes, p);
  }
});

test('the G17 modules this site imports are all there', () => {
  for (const m of ['index', 'errors', 'token', 'identity', 'keystore', 'appdata', 'sheets', 'gmail', 'tabseal']) {
    assert.ok(copied.includes(`g17/v0.10.0/${m}.mjs`), m);
  }
});
