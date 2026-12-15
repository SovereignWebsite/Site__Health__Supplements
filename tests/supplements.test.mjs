// The pure functions: checking input, joining rows, log and photos, today's list and the timeline. Fictional data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { supplement, join, activeOn, takenOn, filter, timeline, lastDays, oftenText, isDay, driveLink, safeOpenType } from '../site/js/supplements.mjs';

const A = '11111111-1111-4111-8111-111111111111', B = '22222222-2222-4222-8222-222222222222', C = '33333333-3333-4333-8333-333333333333';
const rows = [
  { _row: A, name: 'Example vitamin D', brand: 'Example brand', dose: '1 tablet', how_often: 'daily', how_often_note: 'with breakfast', start_date: '2026-10-01', stop_date: '', notes: '' },
  { _row: B, name: 'example magnesium', brand: '', dose: '', how_often: 'as needed', how_often_note: '', start_date: '2026-11-10', stop_date: '2026-11-30', notes: 'fictional' },
  { _row: C, name: 'Example fish oil', brand: '', dose: '2 capsules', how_often: 'twice daily', how_often_note: '', start_date: '', stop_date: '', notes: '' },
];
const log = [
  { _row: 'l1', date: '2026-11-29', supplement_row: A }, { _row: 'l2', date: '2026-11-29', supplement_row: B },
  { _row: 'l3', date: '2026-12-01', supplement_row: A }, { _row: 'l4', date: '2026-12-01', supplement_row: A },
  { _row: 'l5', date: 'not a day', supplement_row: A }, { _row: 'l6', date: '2026-12-02', supplement_row: 'gone' },
];
const photos = [{ id: 'p1', createdTime: '2026-12-01T10:00:00Z', appProperties: { sp: 'photo', spRow: A } }, { id: 'p2', appProperties: { sp: 'photo', spRow: 'gone' } }];

test('supplement(): a name and a how-often are needed; dates are days; stop not before start', () => {
  assert.throws(() => supplement({ how_often: 'daily' }), { code: 'name' });
  assert.throws(() => supplement({ name: 'x', how_often: 'hourly' }), { code: 'how_often' });
  assert.throws(() => supplement({ name: 'x', how_often: 'daily', start_date: '2026-02-30' }), { code: 'start_date' });
  assert.throws(() => supplement({ name: 'x', how_often: 'daily', start_date: '2026-12-02', stop_date: '2026-12-01' }), { code: 'stop_date' });
  const s = supplement({ name: '  Example zinc \u0007', how_often: 'other', how_often_note: ' every other day ', notes: 'a'.repeat(6000) });
  assert.equal(s.name, 'Example zinc');
  assert.equal(s.how_often_note, 'every other day');
  assert.equal(s.notes.length, 5000);
  assert.equal(oftenText(s), 'other (every other day)');
});

test('isDay() refuses impossible days', () => {
  assert.ok(isDay('2028-02-29'));
  assert.ok(!isDay('2026-02-29'));
  assert.ok(!isDay('2026-13-01'));
});

test('join(): photos and days per supplement, current first then by name, loose photos kept apart', () => {
  const { supplements, loose } = join(rows, log, photos, '2026-12-05');
  assert.deepEqual(supplements.map((s) => s.name), ['Example fish oil', 'Example vitamin D', 'example magnesium']);
  const d = supplements.find((s) => s.id === A);
  assert.equal(d.daysCount, 2);
  assert.equal(d.lastTaken, '2026-12-01');
  assert.deepEqual(d.photos.map((p) => p.id), ['p1']);
  assert.equal(supplements.find((s) => s.id === B).current, false);
  assert.deepEqual(loose.map((p) => p.id), ['p2']);
});

test('activeOn() and takenOn()', () => {
  const { supplements } = join(rows, log, [], '2026-12-05');
  assert.deepEqual(activeOn(supplements, '2026-11-15').map((s) => s.id).sort(), [A, B, C].sort());
  assert.deepEqual(activeOn(supplements, '2026-12-05').map((s) => s.id).sort(), [A, C].sort());
  assert.deepEqual(activeOn(supplements, '2026-09-01').map((s) => s.id), [C]);
  assert.deepEqual([...takenOn(log, '2026-11-29')].sort(), [A, B].sort());
});

test('filter() by current or past and by text', () => {
  const { supplements } = join(rows, log, [], '2026-12-05');
  assert.equal(filter(supplements, { show: 'past' }).length, 1);
  assert.equal(filter(supplements, { show: 'current' }).length, 2);
  assert.deepEqual(filter(supplements, { text: 'BREAKFAST' }).map((s) => s.id), [A]);
});

test('timeline(): newest month first, starts and stops, days taken per month', () => {
  const { supplements } = join(rows, log, [], '2026-12-05');
  const t = timeline(supplements, log);
  assert.deepEqual(t.map((m) => m.month), ['2026-12', '2026-11', '2026-10']);
  assert.deepEqual(t[0].taken, [{ id: A, name: 'Example vitamin D', days: 1 }]);
  assert.deepEqual(t[1].events.map((e) => `${e.date} ${e.kind}`), ['2026-11-10 started', '2026-11-30 stopped']);
  assert.equal(t[1].label, 'November 2026');
});

test('lastDays()', () => assert.deepEqual(lastDays('2026-03-01', 3), ['2026-02-27', '2026-02-28', '2026-03-01']));

test('driveLink() and safeOpenType() (from Metrics)', () => {
  assert.equal(driveLink('javascript:alert(1)'), null);
  assert.equal(driveLink('https://drive.google.com/file/d/x/view'), 'https://drive.google.com/file/d/x/view');
  assert.equal(safeOpenType('image/svg+xml'), 'application/octet-stream');
  assert.equal(safeOpenType('image/jpeg'), 'image/jpeg');
});

test('plain() takes em dashes out of copied text', async () => {
  const { plain } = await import('../site/js/supplements.mjs');
  assert.equal(plain('Timing assumed \u2014 confirm.'), 'Timing assumed, confirm.');
  assert.equal(plain('UK RNI (adult men 19\u201364)'), 'UK RNI (adult men 19-64)');
});

test('a supplement can link to a catalogue product by id, and nothing else goes in the link', async () => {
  const { supplement } = await import('../site/js/supplements.mjs');
  assert.equal(supplement({ name: 'Boswellia', how_often: 'daily', product_id: 'boswellia' }).product_id, 'boswellia');
  assert.equal(supplement({ name: 'Own mix', how_often: 'daily' }).product_id, '');
  assert.throws(() => supplement({ name: 'X', how_often: 'daily', product_id: '../../evil"' }), (e) => e.code === 'product_id');
});
