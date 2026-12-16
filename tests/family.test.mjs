// The Health family (Site__Health 924e835 site/family): the three files are byte for byte the reference,
// every page carries the bar, no page keeps the old bar, and the home page lists exactly the family's sites.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const read = (p) => readFileSync(join(root, p), 'utf8');
const sha = (p) => createHash('sha256').update(readFileSync(join(root, p))).digest('hex');

test('the family files are byte for byte Site__Health 924e835', () => {
  assert.equal(sha('site/family/family.json'), '85464596b2071920eb3ea8962386caaa471eb24322b1c1dd8c5cb764e01871a7');
  assert.equal(sha('site/family/health-family.mjs'), '282ad6929e2d03b08c6cc59c3ca73f3754983c30538f86d41ccc05c3f06b8fea');
  assert.equal(sha('site/family/health-family.css'), '74939987f5257e38b41e9545583fa2ba53df7ce7ca0682db7cf6fbea22ba29c6');
  assert.equal(sha('site/family/fonts/DMSans_400Regular.woff'), '526a747ed43de2b823a6678ca214cb691be0a75b9ed8fc40cd92e8809b881427');
  assert.equal(sha('site/family/fonts/DMSans_700Bold.woff'), '0d9f38fa8d524dacae577263afa3df290c80deef2ae0b0c211800013881c4a79');
  assert.equal(sha('site/family/fonts/OFL.txt'), '9af36190332437f5ecd09974de43c1f7c77a310a996cdd8ceb25628b458840e1');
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
    assert.match(h, /font-src 'self'/, p); // DM Sans from /family/fonts/ (Site__Health 3b60e77)
    assert.ok(!/<style[\s>]/.test(h) && !/ style="/.test(h), p);
    for (const m of h.matchAll(/<script\b([^>]*)>/g)) assert.match(m[1], /\ssrc="/, p);
  }
});

// Review fix SUP-F1/F2 (PR #2, after Site__Health's F1, F2 and HB-R1), widened for SU-R1: the family bar keeps
// the family's teal band on every page; no stylesheet outside site/family/ restyles it or adds generated text to it.
const cssFiles = (dir) => readdirSync(join(root, dir)).flatMap((n) => {
  const p = join(dir, n);
  if (statSync(join(root, p)).isDirectory()) return p === 'site/family' ? [] : cssFiles(p);
  return n.endsWith('.css') ? [p] : [];
});

test('no stylesheet outside site/family/ restyles the family bar', () => {
  const css = cssFiles('site');
  assert.ok(css.includes('site/assets/guide.css') && css.includes('site/start/start.css'), 'the walk reaches every folder');
  for (const p of css) {
    const s = read(p);
    assert.ok(!s.includes('.health-sites') && !s.includes('data-health-family'), `${p} must leave the family bar to site/family/`);
  }
});

// Review fix FR-1 (cl-8.programme.dev gen 2, Site__Agent__Dev f23671e; as Elbow ed787ad): the home page's focus ring is
// scoped to its own header, main and the family credit, so the bar links keep the family's white ring.
test("guide.css's focus ring does not reach the family bar", () => {
  const s = read('site/assets/guide.css');
  const rules = s.split('}').map((r) => r.split('{')[0]).filter((sel) => sel.includes(':focus-visible'));
  assert.ok(rules.length > 0, 'guide.css keeps a focus ring');
  for (const sel of rules) for (const part of sel.split(/,(?![^(]*\))/)) {
    assert.match(part.trim(), /:is\(header\.guide-head,main,\.family-credit\) :focus-visible$|^\S*[.#\w-][\w-]*:focus-visible$/, `scope this selector away from the bar: ${part.trim()}`);
  }
});

// PR #3 (brief 2a F4): the local menu under the family bar is this site's own "menu" in the pinned family.json
// (Site__Health 924e835); tools/local-menu.json is that object, and every page's local menu lists its links in order.
test("tools/local-menu.json is this site's menu in family.json", () => {
  const own = JSON.parse(read('site/family/family.json')).sites.find((s) => s.id === 'supplements');
  assert.ok(own && own.menu, 'family.json carries a menu for supplements');
  assert.deepEqual(JSON.parse(read('tools/local-menu.json')), own.menu);
});

test('every page with a local menu lists the family.json menu in order', () => {
  const menu = JSON.parse(read('tools/local-menu.json'));
  const want = menu.links.map(([t, u]) => `${u}|${t}`);
  let seen = 0;
  for (const p of pages('site')) {
    const h = read(p);
    const nav = h.match(/<nav class="own local-links" aria-label="This site">(.*?)<\/nav>/s);
    if (!nav) continue;
    seen++;
    const got = [...nav[1].matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => `${m[1].replace(/&amp;/g, '&')}|${m[2]}`);
    assert.deepEqual(got, want, p);
    assert.ok(h.includes(`<a class="clinic" href="${menu.clinic[1]}">${menu.clinic[0]} `), `${p}: clinic link`);
  }
  assert.ok(seen >= 50, `local menu on ${seen} pages`);
});

// SN-R2 (cl-8.programme.dev gen 2, Site__Agent__Dev 8e904eb): each local menu marks the page it is on, and only that.
test('the local menu marks the current page', () => {
  const menu = JSON.parse(read('tools/local-menu.json'));
  for (const [title, url] of menu.links) {
    if (url.includes('?')) continue;
    const p = `site${url}index.html`;
    const nav = read(p).match(/<nav class="own local-links" aria-label="This site">(.*?)<\/nav>/s)[1];
    assert.ok(nav.includes(`<a href="${url}" aria-current="page">${title}</a>`), `${p} marks ${title}`);
    assert.equal(nav.split('aria-current').length, 2, `${p}: one mark`);
  }
  for (const p of ['site/products/creatine/index.html', 'site/ingredients/zinc/index.html']) {
    assert.ok(!read(p).match(/<nav class="own local-links"[^>]*>.*?<\/nav>/s)[0].includes('aria-current'), `${p}: no mark`);
  }
});
