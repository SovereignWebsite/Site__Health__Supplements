// The Drive and Sheets flow against the in-memory twin, through the real g17 session (vendored, unchanged).
// The structure follows Site__Health__Metrics tests/drive-files.test.mjs at 8e6f0ab. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSession } from '../site/api/v0/v0.3/g17/v0.10.0/index.mjs';
import { createFakeGoogle } from '../site/js/fake-google.mjs';
import { createSupplementsDrive, CHUNK, STATE_FILE, TABS } from '../site/js/supplements-drive.mjs';
import { join } from '../site/js/supplements.mjs';

async function signedIn(opts) {
  const g = createFakeGoogle(opts);
  const session = createSession({ clientId: 'test-client', account: 'verified',
    hosts: ['www.googleapis.com', 'sheets.googleapis.com'], env: { gis: g.gis, fetch: g.fetch } });
  await session.grant(['appdata', 'file']);
  const drive = createSupplementsDrive(session, { sleep: async () => {} });
  await drive.setup();
  return { g, session, drive };
}
const photo = (n, name = 'example-label.jpg', type = 'image/jpeg') => new File([new Uint8Array(n).map((_, i) => i % 251)], name, { type });
const vitD = { name: 'Example vitamin D', brand: 'Example brand', dose: '1 tablet', how_often: 'daily', start_date: '2026-10-01' };
const tabOf = (g, drive, name) => g.sheets.get(drive.state().sheetId).tabs.find((t) => t.title === name);

test('one consent: the five scopes, no more', async () => {
  const { session } = await signedIn();
  assert.deepEqual(session.scopes().sort(), ['email', 'https://www.googleapis.com/auth/drive.appdata', 'https://www.googleapis.com/auth/drive.file', 'openid', 'profile']);
});

test('setup makes the folder, the two-tab sheet inside it and the app data file once', async () => {
  const { g, drive, session } = await signedIn();
  const s = drive.state();
  assert.equal(g.files.get(s.folderId).name, 'Supplements');
  assert.equal(g.files.get(s.sheetId).name, 'Supplements');
  assert.deepEqual(g.files.get(s.sheetId).parents, [s.folderId]);
  assert.equal(g.files.get(s.sheetId).appProperties.sp, 'sheet');
  assert.deepEqual(tabOf(g, drive, 'supplements').rows[0], ['_row', ...TABS.supplements]);
  assert.deepEqual(tabOf(g, drive, 'log').rows[0], ['_row', ...TABS.log]);
  assert.equal([...g.files.values()].filter((f) => f.name === STATE_FILE && f.space === 'appdata').length, 1);
  assert.deepEqual(await createSupplementsDrive(session).setup(), s);
  assert.equal(g.files.size, 3);
});

test('setup finds the folder and sheet again when the app data file is gone', async () => {
  const { g, drive, session } = await signedIn();
  const s = drive.state();
  for (const [id, f] of g.files) if (f.space === 'appdata') g.files.delete(id);
  assert.deepEqual(await createSupplementsDrive(session).setup(), s);
});

test('add, edit and list a supplement; text that looks like a formula stays text', async () => {
  const { g, drive } = await signedIn();
  const row = await drive.addSupplement({ ...vitD, notes: '=IMPORTXML("https://example.org","//a")' });
  assert.match(row._row, /^[0-9a-f-]{36}$/);
  await drive.updateSupplement(row._row, { ...vitD, dose: '2 tablets', stop_date: '2026-12-01' }, row.added_at);
  const { rows } = await drive.list();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].dose, '2 tablets');
  assert.equal(rows[0].stop_date, '2026-12-01');
  assert.equal(rows[0].added_at, row.added_at);
  assert.equal(rows[0].notes, '');
  const put = g.log.find((l) => l.method === 'POST' && l.host === 'sheets.googleapis.com' && l.path.endsWith('/values:batchUpdate'));
  assert.ok(put, 'the edit is a values update');
  await assert.rejects(drive.updateSupplement(row._row, { name: '', how_often: 'daily' }), { code: 'name' });
});

test('values are written RAW, so a formula is stored as text', async () => {
  const { g, drive } = await signedIn();
  await drive.addSupplement({ ...vitD, notes: '=1+1' });
  const writes = g.log.filter((l) => l.host === 'sheets.googleapis.com' && (l.method === 'POST' || l.method === 'PUT') && l.path.includes('/values/'));
  assert.ok(writes.length >= 3);
  assert.equal(tabOf(g, drive, 'supplements').rows[1][8], '=1+1');
});

test('tick and untick a day; a second tick adds no row', async () => {
  const { g, drive } = await signedIn();
  const { _row: id } = await drive.addSupplement(vitD);
  await drive.setTaken(id, '2026-12-10', true);
  let { log } = await drive.list();
  await drive.setTaken(id, '2026-12-10', true, log);
  ({ log } = await drive.list());
  assert.equal(log.length, 1);
  assert.equal(log[0].supplement_row, id);
  await drive.setTaken(id, '2026-12-10', false, log);
  assert.equal((await drive.list()).log.length, 0);
  assert.equal(tabOf(g, drive, 'log').rows.length, 1);
  await assert.rejects(drive.setTaken(id, '2026-12-32', true), { code: 'date' });
});

test('photos: images only, uploaded in chunks with a dropped chunk resumed, tagged with their supplement', async () => {
  const { g, drive } = await signedIn({ failChunks: 1 });
  const { _row: id } = await drive.addSupplement(vitD);
  await assert.rejects(drive.addPhoto(id, photo(10, 'x.svg', 'image/svg+xml')), { code: 'photo' });
  await assert.rejects(drive.addPhoto(id, photo(10, 'x.pdf', 'application/pdf')), { code: 'photo' });
  const n = CHUNK + 1000;
  const f = await drive.addPhoto(id, photo(n));
  assert.equal(Number(f.size), n);
  assert.deepEqual(g.files.get(f.id).appProperties, { sp: 'photo', spRow: id });
  const { rows, log, photos } = await drive.list();
  assert.deepEqual(photos.map((p) => p.id), [f.id]);
  assert.deepEqual(join(rows, log, photos).supplements[0].photos.map((p) => p.id), [f.id]);
  await drive.removePhoto(f.id);
  assert.equal(g.files.get(f.id).trashed, true);
  assert.equal((await drive.list()).photos.length, 0);
});

test('a cancelled photo upload leaves no file', async () => {
  const { g, drive } = await signedIn();
  const { _row: id } = await drive.addSupplement(vitD);
  const ctrl = new AbortController();
  await assert.rejects(drive.addPhoto(id, photo(CHUNK * 2), { signal: ctrl.signal, onProgress: (x) => { if (x > 0) ctrl.abort(); } }), { code: 'cancelled' });
  assert.equal([...g.files.values()].filter((f) => f.appProperties?.sp === 'photo').length, 0);
});

test('removing a supplement trashes its photos and removes its log rows and its row only', async () => {
  const { g, drive } = await signedIn();
  const a = await drive.addSupplement(vitD);
  const b = await drive.addSupplement({ name: 'Example zinc', how_often: 'weekly' });
  const p = await drive.addPhoto(a._row, photo(100));
  await drive.setTaken(a._row, '2026-12-01', true);
  await drive.setTaken(b._row, '2026-12-01', true);
  await drive.setTaken(a._row, '2026-12-02', true);
  await drive.removeSupplement(a._row, [p.id]);
  const { rows, log } = await drive.list();
  assert.deepEqual(rows.map((r) => r.name), ['Example zinc']);
  assert.deepEqual(log.map((l) => l.supplement_row), [b._row]);
  assert.equal(g.files.get(p.id).trashed, true);
});

test('editing a row that another device removed says so and writes nothing', async () => {
  const { g, drive } = await signedIn();
  const a = await drive.addSupplement(vitD);
  const b = await drive.addSupplement({ name: 'Example zinc', how_often: 'weekly' });
  const tab = tabOf(g, drive, 'supplements');
  tab.rows.splice(1, 1); // another device removed the first row
  await assert.rejects(drive.updateSupplement(a._row, vitD, a.added_at), { code: 'gone' });
  assert.deepEqual(tab.rows.slice(1).map((r) => r[0]), [b._row]);
  assert.equal(tab.rows[1][1], 'Example zinc');
});

test('removeAll trashes the folder and deletes the app data file', async () => {
  const { g, drive } = await signedIn();
  const s = drive.state();
  await drive.addSupplement(vitD);
  await drive.removeAll();
  assert.equal(g.files.get(s.folderId).trashed, true);
  assert.equal(g.files.get(s.sheetId).trashed, true);
  assert.equal([...g.files.values()].filter((f) => f.space === 'appdata').length, 0);
  assert.equal(drive.state(), null);
});

test('every request goes to a Google API host with the token, none elsewhere', async () => {
  const { g, drive } = await signedIn();
  const { _row: id } = await drive.addSupplement(vitD);
  await drive.addPhoto(id, photo(10));
  await drive.list();
  const hosts = new Set(g.log.map((l) => l.host));
  for (const h of hosts) assert.ok(['www.googleapis.com', 'sheets.googleapis.com', 'openidconnect.googleapis.com'].includes(h), h);
  assert.ok(g.log.every((l) => l.auth?.startsWith('Bearer ')));
});

test('the first sign-in check passes against the twin and leaves no entry, tick or photo', async () => {
  const { runFirstSignInCheck } = await import('../site/js/check.mjs');
  const g = createFakeGoogle();
  const session = createSession({ clientId: 'test-client', account: 'verified', hosts: ['www.googleapis.com', 'sheets.googleapis.com'], env: { gis: g.gis, fetch: g.fetch } });
  await session.grant(['appdata', 'file']);
  const lines = [];
  const r = await runFirstSignInCheck(session, (t) => lines.push(t));
  assert.deepEqual(r, { setup: 'passed', entry: 'passed', photo: 'passed', cleanup: 'passed' });
  assert.ok(!lines.join('\n').includes('fake-token'), 'no token in the report');
  assert.ok(!lines.join('\n').includes('upload_id'), 'no upload address in the report');
  const sheet = [...g.sheets.values()][0];
  for (const t of sheet.tabs) assert.equal(t.rows.length, 1, t.title);
});

test('an edit is refused, not misplaced, when another device deletes a row above between the read and the write (review M1)', async () => {
  const g = createFakeGoogle();
  let race = null;
  const fetch = async (url, init = {}) => {
    if (race && (init.method || 'GET') === 'POST' && String(url).includes('/values:batchUpdate')) { race(); race = null; }
    return g.fetch(url, init);
  };
  const session = createSession({ clientId: 'test-client', account: 'verified', hosts: ['www.googleapis.com', 'sheets.googleapis.com'], env: { gis: g.gis, fetch } });
  await session.grant(['appdata', 'file']);
  const drive = createSupplementsDrive(session, { sleep: async () => {} });
  await drive.setup();
  await drive.addSupplement(vitD);
  const b = await drive.addSupplement({ name: 'Example zinc', how_often: 'weekly' });
  await drive.addSupplement({ name: 'Example iron', how_often: 'daily' });
  const tab = tabOf(g, drive, 'supplements');
  race = () => tab.rows.splice(1, 1); // another device deletes the first supplement just before the PUT
  await assert.rejects(drive.updateSupplement(b._row, { name: 'Example zinc', how_often: 'daily' }, b.added_at), { code: 'sheet_changed' });
});

test('a part-way failure while deleting a supplement says to delete again (review N1)', async () => {
  const { drive } = await signedIn();
  const a = await drive.addSupplement(vitD);
  await assert.rejects(drive.removeSupplement(a._row, ['missingphoto0000000']), (e) => e.code === 'partial' && /Delete again/.test(e.message));
});

test('stay signed in (device): a new page in the same browser takes the sign-in back without a pop-up; sign out removes it', async () => {
  const g = createFakeGoogle();
  const store = new Map();
  const deviceStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
  const pairs = new Map();
  const tabKeys = { get: async (n) => pairs.get(n), put: async (n, p) => { pairs.set(n, p); } };
  const make = () => createSession({ clientId: 'test-client', account: 'verified', persist: 'device', hosts: ['www.googleapis.com', 'sheets.googleapis.com'], env: { gis: g.gis, fetch: g.fetch, deviceStorage, tabKeys } });
  const first = make();
  await first.grant(['appdata', 'file']);
  for (let i = 0; i < 20 && !store.size; i++) await new Promise((r) => setTimeout(r, 5));
  assert.equal(store.size, 1, 'one sealed entry kept in this browser');
  assert.ok([...store.keys()][0].startsWith('g17.device.v1.'), 'the device entry, not the tab one');
  const kept = [...store.values()][0];
  assert.ok(kept.startsWith('s1.') && !kept.includes('fake-token') && !kept.includes('demo.person'), 'sealed: no token or email in clear');
  const again = make(); // the browser closed and opened again: a new page, the same local storage and browser keys
  const back = await again.resume();
  assert.equal(back.email, 'demo.person@example.org');
  assert.ok(again.has('appdata') && again.has('file'));
  const drive = createSupplementsDrive(again, { sleep: async () => {} });
  await drive.setup();
  await drive.addSupplement(vitD);
  await again.signOut();
  assert.equal(store.size, 0, 'sign out removes the kept sign-in');
  assert.equal(await make().resume(), null);
});

test('ingredients: added with the supplement, replaced on edit, removed with it', async () => {
  const { g, drive } = await signedIn();
  const a = await drive.addSupplement({ ...vitD, route: 'oral', timing: ['morning'] }, [{ nutrient: 'Vitamin D', amount: '25', unit: 'ug' }, { nutrient: 'Zinc', amount: '', unit: 'mg' }]);
  let { rows, ingredients } = await drive.list();
  assert.equal(rows[0].timing, 'morning');
  assert.deepEqual(ingredients.map((i) => [i.supplement_row === a._row, i.nutrient, i.amount, i.unit]), [[true, 'Vitamin D', '25', 'ug'], [true, 'Zinc', '', 'mg']]);
  await drive.updateSupplement(a._row, vitD, a.added_at, [{ nutrient: 'Vitamin D', amount: '50', unit: 'ug' }]);
  ({ ingredients } = await drive.list());
  assert.deepEqual(ingredients.map((i) => i.amount), ['50']);
  await drive.updateSupplement(a._row, { ...vitD, dose: '2' }, a.added_at); // no ingredients given: kept
  assert.equal((await drive.list()).ingredients.length, 1);
  await assert.rejects(drive.addSupplement(vitD, [{ nutrient: 'Zinc', amount: 'lots', unit: 'mg' }]), { code: 'ingredients' });
  await drive.removeSupplement(a._row);
  assert.equal((await drive.list()).ingredients.length, 0);
  assert.equal(tabOf(g, drive, 'ingredients').rows.length, 1);
});

test('a sheet from an earlier version gains the ingredients tab and the new columns, and keeps its rows readable', async () => {
  const { g, drive, session } = await signedIn();
  const s = drive.state();
  const sheet = g.sheets.get(s.sheetId);
  // Turn it into a v1 sheet: no ingredients tab, the supplements tab without form, route and timing, one row.
  sheet.tabs = sheet.tabs.filter((t) => t.title !== 'ingredients');
  const sup = sheet.tabs.find((t) => t.title === 'supplements');
  sup.rows = [['_row', 'name', 'brand', 'dose', 'how_often', 'how_often_note', 'start_date', 'stop_date', 'notes', 'added_at', 'updated_at'],
    ['11111111-1111-4111-8111-111111111111', 'Example zinc', '', '', 'daily', '', '', '', '', '2026-12-13T00:00:00Z', '2026-12-13T00:00:00Z']];
  const again = createSupplementsDrive(session, { sleep: async () => {} });
  await again.setup();
  assert.ok(sheet.tabs.some((t) => t.title === 'ingredients'));
  assert.deepEqual(sup.rows[0].slice(-4), ['form', 'route', 'timing', 'product_id']);
  const b = await again.addSupplement({ ...vitD, route: 'topical', timing: ['evening'] });
  const { rows } = await again.list();
  assert.equal(rows.find((r) => r.name === 'Example zinc').route, '');
  const nb = rows.find((r) => r._row === b._row);
  assert.equal(nb.route, 'topical');
  assert.equal(nb.timing, 'evening');
  assert.equal(nb.name, 'Example vitamin D');
});

test('an edit never writes a column a person added, so its cells (a formula too) stay as they are (SUP-2)', async () => {
  const { g, drive, session } = await signedIn();
  const a = await drive.addSupplement(vitD);
  const sup = tabOf(g, drive, 'supplements');
  // The person inserts their own column after "dose" and puts a formula in it.
  const at = sup.rows[0].indexOf('dose') + 1;
  for (const r of sup.rows) r.splice(at, 0, '');
  sup.rows[0][at] = 'my_cost';
  sup.rows[1][at] = '=3*4';
  const again = createSupplementsDrive(session, { sleep: async () => {} });
  await again.setup();
  await again.updateSupplement(a._row, { ...vitD, dose: '2 tablets' }, a.added_at);
  assert.equal(sup.rows[1][at], '=3*4');
  const { rows } = await again.list();
  assert.equal(rows[0].dose, '2 tablets');
  assert.equal(rows[0].my_cost, '=3*4');
  assert.equal(rows[0].name, 'Example vitamin D');
  const put = g.log.filter((l) => l.path.endsWith('/values:batchUpdate'));
  assert.ok(put.length >= 1);
});

test('an ingredient edit adds the new rows before the old go: a failed add leaves the old rows (SV-1)', async () => {
  const g = createFakeGoogle();
  let failAppend = false;
  const fetch = async (url, init = {}) => {
    if (failAppend && String(url).includes(encodeURIComponent('ingredients!A1')) && String(url).includes(':append')) return new Response(JSON.stringify({ error: { message: 'fake failure' } }), { status: 500 });
    return g.fetch(url, init);
  };
  const session = createSession({ clientId: 'test-client', account: 'verified', hosts: ['www.googleapis.com', 'sheets.googleapis.com'], env: { gis: g.gis, fetch } });
  await session.grant(['appdata', 'file']);
  const drive = createSupplementsDrive(session, { sleep: async () => {} });
  await drive.setup();
  const a = await drive.addSupplement(vitD, [{ nutrient: 'Vitamin D', amount: '25', unit: 'ug' }]);
  failAppend = true;
  await assert.rejects(drive.updateSupplement(a._row, vitD, a.added_at, [{ nutrient: 'Vitamin D', amount: '50', unit: 'ug' }]));
  failAppend = false;
  const { ingredients } = await drive.list();
  assert.deepEqual(ingredients.map((i) => i.amount), ['25'], 'the old ingredient row is still there');
});
