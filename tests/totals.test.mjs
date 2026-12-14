// Totals against the Supplement Stack vault's own scripts/totals.py on the same data (vault 59cb6095ad56): the vault's
// regimen.json (site/demo/supplement-stack/), mapped onto this site's fields by demo-data.mjs, must give the same
// nutrient totals, the same reference values and ratios, and the same things flagged as not yet recorded.
// tests/fixtures/totals-from-vault.json is `python3 scripts/totals.py --json`, run in the cloned vault.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fromVault } from '../site/js/demo-data.mjs';
import { join, totals, supplement, ingredient, nutrientKey } from '../site/js/supplements.mjs';

const read = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const regimen = read('../site/demo/supplement-stack/regimen.json');
const refs = read('../site/data/uk-eu-reference-values.json');
const vault = read('./fixtures/totals-from-vault.json');

// The demo's supplements as rows, ingredients and photos, the way the page reads them back from Drive.
function asRead() {
  const items = fromVault(regimen, refs);
  const rows = [], ings = [];
  items.forEach((it, n) => {
    const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
    const s = supplement(it.supplement);
    rows.push({ _row: id, ...s });
    it.ingredients.forEach((i, k) => ings.push({ _row: `${id}-${k}`, supplement_row: id, ...ingredient(i) }));
  });
  return join(rows, [], [], '2026-12-14', ings).supplements;
}

test('the demo maps all twelve products from the vault, oral and topical, daily and as needed', () => {
  const items = fromVault(regimen, refs);
  assert.equal(items.length, 12);
  assert.equal(items.filter((i) => i.supplement.route === 'topical').length, 3);
  assert.equal(items.filter((i) => i.supplement.how_often === 'as needed').length, 6);
  assert.ok(items.every((i) => i.labelImage.startsWith('labels/') && i.labelImage.endsWith('.jpeg')));
  for (const i of items) supplement(i.supplement); // every one passes this site's checks
});

test('totals per nutrient match the vault\'s totals.py exactly', () => {
  const t = totals(asRead(), refs, '2026-12-14');
  const mine = Object.fromEntries(t.nutrients.map((n) => [n.key, n]));
  assert.deepEqual(Object.keys(mine).sort(), vault.nutrients.map((n) => n.key).sort());
  for (const v of vault.nutrients) {
    const m = mine[v.key];
    assert.equal(m.total, v.total, v.key);
    assert.equal(m.unit, v.unit, v.key);
    assert.equal(m.rni, v.uk_rni, v.key);
    assert.equal(m.ul, v.efsa_ul, v.key);
    assert.equal(m.xRni, v.ratio_to_rni, v.key);
    assert.equal(m.xUl, v.ratio_to_ul, v.key);
    assert.deepEqual(m.from.map((f) => f.name).sort(), v.contributions.map((c) => c.product).sort(), v.key);
  }
});

test('what is flagged, left out of the daily totals, and topical matches the vault', () => {
  const t = totals(asRead(), refs, '2026-12-14');
  assert.equal(t.complete, false);
  assert.equal(t.pending.length, vault.pending.length);
  assert.deepEqual([...new Set(t.pending.map((p) => p.name))].sort(), [...new Set(vault.pending.map((p) => p.product))].sort());
  assert.deepEqual(t.topical.sort(), vault.topicals.sort());
  assert.deepEqual(t.notDaily.map((n) => n.name).sort(), vault.as_needed.map((a) => a.product).sort());
});

test('rules: stopped and not-yet-started supplements, twice daily, unit clash', () => {
  const base = { how_often: 'daily', route: 'oral' };
  const s = (id, extra, ings) => ({ id, name: id, timing: [], ingredients: ings, ...base, ...extra });
  const zinc = (amount, unit = 'mg') => [{ nutrient: 'Zinc', amount: String(amount), unit }];
  const list = [
    s('a', {}, zinc(5)), s('b', { how_often: 'twice daily' }, zinc(5)), s('c', { stop_date: '2026-12-01' }, zinc(100)),
    s('d', { start_date: '2026-12-20' }, zinc(100)), s('e', {}, zinc(1, 'g')), s('f', { timing: ['morning', 'evening'] }, zinc(1)),
  ];
  const t = totals(list, refs, '2026-12-14');
  const z = t.nutrients.find((n) => n.key === 'zinc');
  assert.equal(z.total, 5 + 10 + 2);
  assert.equal(t.pending.length, 1);
  assert.match(t.pending[0].why, /given in g, elsewhere in mg/);
});

test('ingredient() checks; nutrientKey() resolves labels and slugs', () => {
  assert.throws(() => ingredient({ nutrient: '', amount: '1', unit: 'mg' }), { code: 'ingredients' });
  assert.throws(() => ingredient({ nutrient: 'Zinc', amount: '1e3', unit: 'mg' }), { code: 'ingredients' });
  assert.throws(() => ingredient({ nutrient: 'Zinc', amount: '1', unit: 'kg' }), { code: 'ingredients' });
  assert.deepEqual(ingredient({ nutrient: ' Zinc ', amount: '', unit: 'mg' }), { nutrient: 'Zinc', amount: '', unit: 'mg' });
  assert.equal(nutrientKey('Vitamin D', refs.nutrients), 'vitamin-d');
  assert.equal(nutrientKey('EPA (omega-3)', refs.nutrients), 'epa');
  assert.equal(nutrientKey('Something new', refs.nutrients), 'something-new');
});
