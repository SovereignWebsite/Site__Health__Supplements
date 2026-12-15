// The expert briefing: facts from the record and reference values only, gaps said plainly, no advice or claims.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { briefing, briefingText } from '../site/js/briefing.mjs';

const refs = { reference_set: 'UK RNI and EFSA UL (test)', nutrients: { 'vitamin-d': { label: 'Vitamin D', unit: 'ug', uk_rni: 10, efsa_ul: 100 } } };
const s = (o) => ({ id: o.name, name: o.name, how_often: 'daily', how_often_note: '', dose: '1 tablet', form: 'tablet', route: 'oral', start_date: '', stop_date: '', timing: [], current: true, photos: [], product_id: '', ...o });

test('lists what is taken, flags totals at or above the UL, and states the gaps', () => {
  const list = [
    s({ name: 'D3 high', product_id: 'd3', ingredients: [{ nutrient: 'Vitamin D', key: 'vitamin-d', amount: '100', unit: 'ug' }] }),
    s({ name: 'D3 low', ingredients: [{ nutrient: 'Vitamin D', key: 'vitamin-d', amount: '25', unit: 'ug' }] }),
  ];
  const b = briefing(list, refs, { products: [{ id: 'd3', name: 'Catalogue D3' }] }, '2026-12-15');
  assert.equal(b.taking.length, 2);
  assert.deepEqual(b.taking[0].product, { id: 'd3', name: 'Catalogue D3' });
  assert.equal(b.atOrOverUl.length, 1);
  assert.equal(b.atOrOverUl[0].label, 'Vitamin D');
  assert.ok(b.gaps.some((g) => g.startsWith('D3 low: not linked')));
  const text = briefingText(b);
  assert.match(text, /Information, not medical advice/);
  assert.match(text, /Vitamin D: 125 µg a day/);
  assert.match(text, /Recalls for these products have not been checked yet/);
  for (const word of ['should', 'recommend', 'safe to', 'effective']) assert.ok(!text.toLowerCase().includes(word), word);
});

test('an empty record still makes a briefing that says none', () => {
  const text = briefingText(briefing([], refs, { products: [] }, '2026-12-15'));
  assert.match(text, /What I take \(0\)/);
  assert.match(text, /- none/);
});

test('without reference values the briefing says not compared, never none (SUP-7)', () => {
  const text = briefingText(briefing([], { nutrients: {} }, { products: [] }, '2026-12-15'));
  assert.match(text, /- not compared: reference values not loaded/);
  assert.ok(!/upper intake level[^\n]*\n- none/.test(text));
});
