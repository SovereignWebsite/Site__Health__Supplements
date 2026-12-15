// The public catalogue (tools/catalogue.mjs): the committed files are exactly what the generator writes, every product
// value has provenance or a stated gap, links between products and ingredients resolve, and no personal data is in it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { build } from '../tools/catalogue.mjs';

const root = new URL('..', import.meta.url).pathname;
const c = build(root);
const read = (p) => readFileSync(join(root, p), 'utf8');

test('committed catalogue files equal the generator output (run node tools/catalogue.mjs)', () => {
  assert.equal(read('site/data/catalogue/index.json'), JSON.stringify(c.index, null, 1) + '\n');
  for (const p of c.products) assert.equal(read(`site/data/catalogue/products/${p.id}.json`), JSON.stringify(p, null, 1) + '\n', p.id);
  for (const i of c.ingredients) assert.equal(read(`site/data/catalogue/ingredients/${i.id}.json`), JSON.stringify(i, null, 1) + '\n', i.id);
  for (const pg of c.pages) assert.equal(read(pg.path), pg.html, pg.path);
});

test('every ingredient value has provenance, and a missing amount says so', () => {
  assert.equal(c.products.length, 12);
  for (const p of c.products) {
    assert.ok(p.provenance?.from?.commit && p.provenance.read_by, p.id);
    for (const i of p.ingredients) {
      assert.ok(i.provenance?.source, `${p.id} ${i.ingredient}`);
      if (i.amount == null) assert.match(i.gap, /not/, `${p.id} ${i.ingredient}`);
    }
    if (p.label_photo) assert.ok(existsSync(join(root, 'site', p.label_photo)), p.label_photo);
    assert.ok(p.gaps.includes('recalls not yet checked'));
  }
});

test('products and ingredients link both ways', () => {
  const ids = new Set(c.ingredients.map((i) => i.id));
  for (const p of c.products) for (const i of p.ingredients) assert.ok(ids.has(i.ingredient), `${p.id} -> ${i.ingredient}`);
  for (const i of c.ingredients) for (const pid of i.in_products) assert.ok(c.products.find((p) => p.id === pid).ingredients.some((x) => x.ingredient === i.id));
});

test('no personal data and no unreviewed claims in the catalogue', () => {
  const all = JSON.stringify(c.index) + JSON.stringify(c.products) + JSON.stringify(c.ingredients);
  for (const word of ['owner_context', 'questions', 'knee', 'padel', 'football', 'medication']) assert.ok(!all.toLowerCase().includes(word), word);
  for (const i of c.ingredients) assert.equal(i.evidence.status, 'not yet reviewed');
});
