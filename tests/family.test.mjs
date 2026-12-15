// The Health family (Site__Health 67e7ace overlay/files/family): the three files are byte for byte the reference,
// every page carries the bar, no page keeps the old bar, and the home page lists exactly the family's sites.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), 'utf8');
const sha = (p) => createHash('sha256').update(readFileSync(join(root, p))).digest('hex');

test('the family files are byte for byte Site__Health 67e7ace', () => {
  assert.equal(sha('site/family/family.json'), 'daf623b050d113962516d4add271ee85baa9eb486aeeb431e8a71adcc073bc72');
  assert.equal(sha('site/family/health-family.mjs'), '282ad6929e2d03b08c6cc59c3ca73f3754983c30538f86d41ccc05c3f06b8fea');
  assert.equal(sha('site/family/health-family.css'), '1cb5441838fda3b3f477c35073f27d9e072e1cec8af9ec9bd91c3e369a5339f7');
});

const pages = (dir) => readdirSync(join(root, dir)).flatMap((n) => {
  const p = join(dir, n);
  return statSync(join(root, p)).isDirectory() ? pages(p) : n === 'index.html' ? [p] : [];
});

test('every page carries the family bar and none keeps the old one', () => {
  const all = pages('site').filter((p) => !p.includes('/vendor/') && !p.includes('/api/') && !p.includes('/demo/'));
  assert.ok(all.length >= 52, String(all.length));
  for (const p of all) {
    const h = read(p);
    assert.ok(h.includes('<link rel="stylesheet" href="/family/health-family.css">'), p);
    assert.ok(h.includes('<script type="module" src="/family/health-family.mjs"></script>'), p);
    assert.equal(h.split('<nav class="health-sites" aria-label="Health family" data-health-family></nav>').length, 2, p);
    assert.ok(!h.includes('family-bar') && !h.includes('assets/family.css') && !h.includes('mykneescore'), p);
  }
});

test('the home page lists the family: live sites linked, the others not, this site marked', () => {
  const h = read('site/index.html');
  const sec = h.slice(h.indexOf('id="family-title"'), h.indexOf('</section>', h.indexOf('id="family-title"')));
  for (const s of JSON.parse(read('site/family/family.json')).sites) {
    assert.ok(sec.includes(s.name), s.id);
    if (s.id === 'supplements' || !s.live) assert.ok(!sec.includes(`href="${s.url}"`), s.id);
    else assert.ok(sec.includes(`href="${s.url}"`), s.id);
  }
});

test('every page has a CSP and no inline style or script (seed pages too, as Site__Health c6a78ed)', () => {
  const all = pages('site').filter((p) => !p.includes('/vendor/') && !p.includes('/api/') && !p.includes('/demo/'));
  for (const p of all) {
    const h = read(p);
    assert.equal((h.match(/http-equiv="Content-Security-Policy"/g) || []).length, 1, p);
    assert.match(h, /default-src 'none'/, p);
    assert.ok(!/<style[\s>]/.test(h) && !/ style="/.test(h), p);
    for (const m of h.matchAll(/<script\b([^>]*)>/g)) assert.match(m[1], /\ssrc="/, p);
  }
});
