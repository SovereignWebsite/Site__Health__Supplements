// supplements-drive.mjs: the person's supplements in their own Google Drive.
// Adapted from Site__Health__Metrics site/js/drive-files.mjs at 8e6f0ab (reviewed by cl-1.google.dev gen 4 and
// attested by cl-1.security.semgrep): the setup, resumable upload, trash and serial row delete are that module's,
// with this site's names; the two-tab sheet, row update and the log are new here.
//
//   Drive (scope drive.file, so only what this site made):
//     folder "Supplements"                    appProperties sp=folder
//       each photo of a label or pack         appProperties sp=photo, spRow=<supplement row id>
//       sheet "Supplements"                   appProperties sp=sheet; tabs "supplements", "log" and "ingredients",
//                                             column A "_row"; a sheet made before a tab or column existed gains it at setup
//   App data (scope drive.appdata): supplements.json = { version, folderId, sheetId }
//
// Every request goes through the g17 session's fetch (api/v0/v0.3, the template's frozen API), so the token is only ever sent
// to www.googleapis.com and sheets.googleapis.com. Sheet values are always written RAW: never run as formulas.
// No AI, no server of ours, nothing kept in browser storage.
import { createAppData } from '../api/v0/v0.3/g17/v0.10.0/index.mjs';
import { supplement, ingredient, isDay, clean, SupplementError } from './supplements.mjs';

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
export const STATE_FILE = 'supplements.json';
export const FOLDER_NAME = 'Supplements';
export const SHEET_TITLE = 'Supplements';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const TABS = Object.freeze({
  supplements: Object.freeze(['name', 'brand', 'dose', 'how_often', 'how_often_note', 'start_date', 'stop_date', 'notes', 'added_at', 'updated_at', 'form', 'route', 'timing', 'product_id']),
  log: Object.freeze(['date', 'supplement_row', 'added_at']),
  ingredients: Object.freeze(['supplement_row', 'nutrient', 'amount', 'unit', 'added_at']),
});
export const MAX_INGREDIENTS = 60;
export const PHOTO_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'image/gif']);
export const MAX_PHOTO = 50 * 1024 * 1024;
// 8 MiB: a multiple of 256 KiB, as Drive asks for every chunk but the last.
export const CHUNK = 8 * 1024 * 1024;
export const MAX_TRIES = 5;
const FILE_FIELDS = 'id,name,mimeType,size,createdTime,webViewLink,webContentLink,appProperties,trashed';
const ID = /^[A-Za-z0-9_-]{10,200}$/;
const ROW_ID = /^[0-9a-f-]{36}$/;
const col = (n) => String.fromCharCode(64 + n); // 1 -> A; up to 26 columns (the widest tab has 14)

async function ok(res, what) {
  if (res.ok) return res;
  let msg = '';
  try { msg = (await res.json())?.error?.message || ''; } catch { /* no JSON body */ }
  throw new SupplementError(`${what}: Google answered ${res.status}${msg ? `: ${msg}` : ''}`, { code: 'google', status: res.status });
}
const checkId = (id, what) => { if (!ID.test(String(id))) throw new SupplementError(`not a Drive id: ${what}`, { code: 'bad_id' }); return id; };
const checkRow = (id) => { if (!ROW_ID.test(String(id))) throw new SupplementError('not a row id', { code: 'bad_row' }); return id; };
const checkTab = (tab) => { if (!Object.hasOwn(TABS, tab)) throw new SupplementError(`no such tab: ${tab}`, { code: 'sheet' }); return tab; };

/**
 * createSupplementsDrive(session, { now, sleep }) : session is a g17 createSession() holding appdata and file.
 */
export function createSupplementsDrive(session, { now = () => new Date(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const appData = createAppData(session);
  let state = null; // { version, folderId, sheetId }
  const f = (url, init) => session.fetch(url, init);
  const json = { 'Content-Type': 'application/json; charset=UTF-8' };
  const values = (sheetId, range) => `${SHEETS}/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(range)}`;

  async function findByRole(role) {
    const u = new URL(DRIVE);
    u.searchParams.set('q', `appProperties has { key='sp' and value='${role}' } and trashed = false`);
    u.searchParams.set('fields', 'files(id,name)');
    u.searchParams.set('spaces', 'drive');
    const res = await ok(await f(u.href), `find ${role}`);
    return (await res.json()).files?.[0]?.id ?? null;
  }
  async function exists(id) {
    const res = await f(`${DRIVE}/${encodeURIComponent(checkId(id, 'file'))}?fields=id,trashed`);
    if (res.status === 404) return false;
    await ok(res, 'check a file');
    return !(await res.json()).trashed;
  }
  async function makeFolder() {
    const res = await ok(await f(`${DRIVE}?fields=id`, { method: 'POST', headers: json, body: JSON.stringify({ name: FOLDER_NAME, mimeType: FOLDER_MIME, appProperties: { sp: 'folder' } }) }), 'make the folder');
    return (await res.json()).id;
  }
  async function makeSheet(folderId) {
    const res = await ok(await f(SHEETS, { method: 'POST', headers: json, body: JSON.stringify({ properties: { title: SHEET_TITLE }, sheets: Object.keys(TABS).map((title) => ({ properties: { title } })) }) }), 'make the sheet');
    const id = checkId((await res.json()).spreadsheetId, 'sheet');
    for (const [tab, cols] of Object.entries(TABS)) {
      await ok(await f(`${values(id, `${tab}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: 'POST', headers: json, body: JSON.stringify({ values: [['_row', ...cols]] }) }), 'write the sheet\'s headings');
    }
    const p = await ok(await f(`${DRIVE}/${encodeURIComponent(id)}?fields=parents`), 'read the sheet\'s folder');
    const parents = (await p.json()).parents ?? [];
    const u = new URL(`${DRIVE}/${encodeURIComponent(id)}`);
    u.searchParams.set('addParents', folderId);
    if (parents.length) u.searchParams.set('removeParents', parents.join(','));
    u.searchParams.set('fields', 'id');
    await ok(await f(u.href, { method: 'PATCH', headers: json, body: JSON.stringify({ appProperties: { sp: 'sheet' } }) }), 'move the sheet into the folder');
    return id;
  }

  /** Find (or make, the first time) the folder, the sheet and the app data file. Call after the grant. */
  async function setup() {
    let s = null;
    try { s = await appData.read(STATE_FILE); } catch (e) { if (e?.status !== 404) throw e; }
    const folderId = (s?.folderId && ID.test(s.folderId) && await exists(s.folderId) ? s.folderId : null) ?? await findByRole('folder') ?? await makeFolder();
    const sheetId = (s?.sheetId && ID.test(s.sheetId) && await exists(s.sheetId) ? s.sheetId : null) ?? await findByRole('sheet') ?? await makeSheet(folderId);
    if (s?.folderId !== folderId || s?.sheetId !== sheetId || s?.version !== 1) await appData.write(STATE_FILE, { version: 1, folderId, sheetId });
    state = { version: 1, folderId, sheetId };
    await ensureTabs(sheetId);
    return { ...state };
  }

  // Every tab and column this version writes, in a sheet made by an earlier version too: a missing tab is added with
  // its headings, missing columns are added at the end of row 1. Writes then follow each tab's own heading order.
  let heads = {};
  async function ensureTabs(sheetId) {
    const meta = await (await ok(await f(`${SHEETS}/${encodeURIComponent(sheetId)}?fields=sheets.properties`), 'read the sheet')).json();
    const have = new Set((meta.sheets ?? []).map((t) => t.properties?.title));
    const missing = Object.keys(TABS).filter((t) => !have.has(t));
    if (missing.length) {
      await ok(await f(`${SHEETS}/${encodeURIComponent(sheetId)}:batchUpdate`, { method: 'POST', headers: json, body: JSON.stringify({ requests: missing.map((title) => ({ addSheet: { properties: { title } } })) }) }), 'add a tab to the sheet');
    }
    heads = {};
    for (const [tab, cols] of Object.entries(TABS)) {
      const row1 = missing.includes(tab) ? [] : ((await (await ok(await f(values(sheetId, `${tab}!1:1`)), `read the ${tab} headings`)).json()).values?.[0] ?? []).map(String);
      if (row1.length && row1[0] !== '_row') throw new SupplementError(`The "${tab}" tab is not one this site made (no _row column).`, { code: 'sheet' });
      const want = row1.length ? [...row1, ...cols.filter((c) => !row1.includes(c))] : ['_row', ...cols];
      if (want.length > 26) throw new SupplementError(`The "${tab}" tab has too many columns.`, { code: 'sheet' });
      if (want.length !== row1.length) {
        const range = `${tab}!A1:${col(want.length)}1`;
        await ok(await f(`${values(sheetId, range)}?valueInputOption=RAW`, { method: 'PUT', headers: json, body: JSON.stringify({ range, majorDimension: 'ROWS', values: [want] }) }), `write the ${tab} headings`);
      }
      heads[tab] = want;
    }
  }
  const need = () => { if (!state) throw new SupplementError('not set up yet: call setup() after signing in', { code: 'not_ready' }); return state; };

  // ---- the sheet's tabs -----------------------------------------------------------------------------------------

  async function readTab(tab) {
    const { sheetId } = need();
    const res = await ok(await f(`${values(sheetId, checkTab(tab))}?valueRenderOption=UNFORMATTED_VALUE`), `read the ${tab}`);
    const [head = [], ...body] = (await res.json()).values ?? [];
    if (head[0] !== '_row') throw new SupplementError(`The "${tab}" tab is not one this site made (no _row column).`, { code: 'sheet' });
    return body.filter((r) => r[0]).map((r) => Object.fromEntries(head.map((h, i) => [h, String(r[i] ?? '')])));
  }
  // A row in its tab's own heading order (heads, from setup); a column this version does not know is left empty on
  // append and never written on update.
  const rowValues = (tab, rowId, obj) => (heads[tab] ?? ['_row', ...TABS[tab]]).map((c) => (c === '_row' ? rowId : String(obj[c] ?? '')));
  async function append(tab, objs) {
    const { sheetId } = need();
    const rows = objs.map((o) => ({ _row: globalThis.crypto.randomUUID(), ...o }));
    await ok(await f(`${values(sheetId, `${checkTab(tab)}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, { method: 'POST', headers: json, body: JSON.stringify({ values: rows.map((r) => rowValues(tab, r._row, r)) }) }), `add to the ${tab}`);
    return rows;
  }

  // One change by row position at a time, in this tab (a promise chain) and across this browser's tabs (Web Locks,
  // where there are any): finding a row by its id and changing it by index must not interleave (Metrics, review M1).
  let queue = Promise.resolve();
  const serial = (fn) => {
    const locks = globalThis.navigator?.locks;
    const run = () => (locks ? locks.request('supplements-sheet', fn) : fn());
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  };
  const columnA = async (sheetId, tab) => ((await (await ok(await f(values(sheetId, `${tab}!A:A`)), 'find the row')).json()).values ?? []).map((r) => r[0] ?? '');
  const changed = () => new SupplementError('Your Supplements sheet changed while a row was being changed. Refresh and check the list; if something you kept is missing, restore it from the sheet\'s version history in Drive.', { code: 'sheet_changed' });

  /** update(tab, rowId, obj): rewrite one row in place, found by its id just before the write, checked after. */
  function update(tab, rowId, obj) {
    const { sheetId } = need();
    checkTab(tab); checkRow(rowId);
    return serial(async () => {
      const before = await columnA(sheetId, tab);
      const index = before.indexOf(rowId);
      if (index < 1) throw new SupplementError('That entry is no longer in your sheet. Refresh the list.', { code: 'gone' });
      // Only this site's own columns are written, as runs of adjacent cells in one RAW values:batchUpdate; a column a
      // person or a later version added is never written, so its cells (formulas included) stay exactly as they are
      // (cl-1.security.semgrep, SUP-2).
      const h = heads[tab] ?? ['_row', ...TABS[tab]];
      const known = new Set(['_row', ...TABS[tab]]);
      const cells = rowValues(tab, rowId, obj);
      const data = [];
      for (let i = 0; i < h.length; i++) {
        if (!known.has(h[i])) continue;
        let j = i;
        while (j + 1 < h.length && known.has(h[j + 1])) j++;
        data.push({ range: `${tab}!${col(i + 1)}${index + 1}:${col(j + 1)}${index + 1}`, majorDimension: 'ROWS', values: [cells.slice(i, j + 1)] });
        i = j;
      }
      await ok(await f(`${SHEETS}/${encodeURIComponent(sheetId)}/values:batchUpdate`, { method: 'POST', headers: json, body: JSON.stringify({ valueInputOption: 'RAW', data }) }), 'save the change');
      const after = await columnA(sheetId, tab);
      if (after.length !== before.length || after.some((v, i) => v !== before[i]) || after.filter((v) => v === rowId).length !== 1) throw changed();
      return true;
    });
  }

  /** removeRows(tab, rowIds): delete those rows (found by id just before, highest first, in one request), checked after. */
  function removeRows(tab, rowIds) {
    const { sheetId } = need();
    checkTab(tab);
    const ids = new Set(rowIds.map(checkRow));
    if (!ids.size) return Promise.resolve(0);
    return serial(async () => {
      // The tab's id first, then column A just before the delete, so the window for a change from another device
      // is one request wide (Metrics; cl-1.security.semgrep, MET-2).
      const meta = await (await ok(await f(`${SHEETS}/${encodeURIComponent(sheetId)}?fields=sheets.properties`), 'read the sheet')).json();
      const tabId = meta.sheets?.find((s) => s.properties?.title === tab)?.properties?.sheetId;
      if (tabId === undefined) throw new SupplementError(`The Supplements sheet has no "${tab}" tab.`, { code: 'sheet' });
      const before = await columnA(sheetId, tab);
      const at = before.map((v, i) => (i > 0 && ids.has(v) ? i : -1)).filter((i) => i > 0).sort((a, b) => b - a);
      if (!at.length) return 0;
      const requests = at.map((i) => ({ deleteDimension: { range: { sheetId: tabId, dimension: 'ROWS', startIndex: i, endIndex: i + 1 } } }));
      await ok(await f(`${SHEETS}/${encodeURIComponent(sheetId)}:batchUpdate`, { method: 'POST', headers: json, body: JSON.stringify({ requests }) }), 'remove the rows');
      const after = await columnA(sheetId, tab);
      const expected = before.filter((_, i) => !at.includes(i));
      if (after.length !== expected.length || after.some((v, i) => v !== expected[i])) throw changed();
      return at.length;
    });
  }

  // ---- photos: resumable upload, as Metrics ---------------------------------------------------------------------

  async function probe(uri, size, signal) {
    const res = await f(uri, { method: 'PUT', headers: { 'Content-Range': `bytes */${size}` }, signal });
    if (res.status === 200 || res.status === 201) return { done: await res.json() };
    if (res.status === 308) { const r = res.headers.get('Range'); return { next: r ? Number(r.split('-')[1]) + 1 : 0 }; }
    await ok(res, 'ask how much of the upload arrived');
    return { next: 0 };
  }

  /**
   * upload(file, { appProperties, onProgress, signal }) -> Drive file. Resumable, in CHUNK pieces; after a network
   * error or a 5xx it asks Drive how much arrived and carries on, up to MAX_TRIES in a row, with back-off.
   */
  async function upload(file, { appProperties = {}, onProgress = () => {}, signal } = {}) {
    const { folderId } = need();
    const size = file.size, type = file.type || 'application/octet-stream';
    const name = clean(file.name || 'photo', 200) || 'photo';
    const start = await ok(await f(`${UPLOAD}?uploadType=resumable&fields=${FILE_FIELDS}`, {
      method: 'POST', signal,
      headers: { ...json, 'X-Upload-Content-Type': type, 'X-Upload-Content-Length': String(size) },
      body: JSON.stringify({ name, parents: [folderId], appProperties }),
    }), 'start the upload');
    const uri = start.headers.get('Location');
    if (!uri || new URL(uri).origin !== 'https://www.googleapis.com') throw new SupplementError('Drive did not give an upload address', { code: 'upload' });
    let next = 0, tries = 0;
    onProgress(0, size);
    for (;;) {
      if (signal?.aborted) { await f(uri, { method: 'DELETE' }).catch(() => {}); throw new SupplementError('Upload cancelled.', { code: 'cancelled' }); }
      const end = Math.min(next + CHUNK, size);
      try {
        const res = await f(uri, { method: 'PUT', signal, headers: { 'Content-Range': size === 0 ? 'bytes */0' : `bytes ${next}-${end - 1}/${size}` }, body: size === 0 ? undefined : file.slice(next, end) });
        if (res.status === 200 || res.status === 201) { onProgress(size, size); return res.json(); }
        if (res.status === 308) {
          const r = res.headers.get('Range');
          next = r ? Number(r.split('-')[1]) + 1 : end;
          tries = 0; onProgress(next, size);
          continue;
        }
        if (res.status === 404 || res.status === 410) throw new SupplementError('The upload address expired. Add the photo again.', { code: 'google', status: res.status });
        if (res.status < 500 && res.status !== 429) await ok(res, 'upload');
        throw new SupplementError(`Drive answered ${res.status}`, { code: 'retry', status: res.status });
      } catch (e) {
        if (signal?.aborted || e?.name === 'AbortError') { await f(uri, { method: 'DELETE' }).catch(() => {}); throw new SupplementError('Upload cancelled.', { code: 'cancelled' }); }
        if (e instanceof SupplementError && e.code === 'google') throw e;
        if (++tries >= MAX_TRIES) throw new SupplementError(`The upload stopped after ${MAX_TRIES} tries. Check your connection and add the photo again.`, { code: 'upload' });
        await sleep(Math.min(16000, 500 * 2 ** tries));
        const p = await probe(uri, size, signal).catch(() => null);
        if (p?.done) { onProgress(size, size); return p.done; }
        if (p) { next = p.next; onProgress(next, size); }
      }
    }
  }

  async function files() {
    const { folderId, sheetId } = need();
    const out = [];
    let page = '';
    do {
      const u = new URL(DRIVE);
      u.searchParams.set('q', `'${checkId(folderId, 'folder')}' in parents and trashed = false`);
      u.searchParams.set('fields', `nextPageToken,files(${FILE_FIELDS})`);
      u.searchParams.set('pageSize', '1000');
      u.searchParams.set('orderBy', 'createdTime desc');
      if (page) u.searchParams.set('pageToken', page);
      const body = await (await ok(await f(u.href), 'list the photos')).json();
      out.push(...(body.files ?? []));
      page = body.nextPageToken || '';
    } while (page);
    return out.filter((x) => x.id !== sheetId && x.appProperties?.sp === 'photo');
  }
  async function trash(fileId) {
    await ok(await f(`${DRIVE}/${encodeURIComponent(checkId(fileId, 'file'))}?fields=id`, { method: 'PATCH', headers: json, body: JSON.stringify({ trashed: true }) }), 'move the file to the trash');
  }

  // ---- what the page calls --------------------------------------------------------------------------------------

  /** list() -> { rows, log, photos, ingredients } */
  async function list() {
    const [rows, log, photos, ingredients] = await Promise.all([readTab('supplements'), readTab('log'), files(), readTab('ingredients')]);
    return { rows, log, photos, ingredients };
  }

  const checkIngredients = (list) => {
    if (!Array.isArray(list)) return [];
    if (list.length > MAX_INGREDIENTS) throw new SupplementError(`Up to ${MAX_INGREDIENTS} ingredients per supplement.`, { code: 'ingredients' });
    return list.map(ingredient);
  };

  /** addSupplement(input, ingredients) -> the row written (with its _row id); then one ingredients row each. */
  async function addSupplement(input, ingredients = []) {
    const s = supplement(input);
    const ings = checkIngredients(ingredients);
    const t = now().toISOString();
    const [row] = await append('supplements', [{ ...s, added_at: t, updated_at: t }]);
    if (ings.length) await append('ingredients', ings.map((i) => ({ ...i, supplement_row: row._row, added_at: t })));
    return row;
  }

  /**
   * updateSupplement(rowId, input, addedAt, ingredients): rewrite its row (added_at kept, updated_at now); when
   * `ingredients` is given, its ingredient rows are replaced by these.
   */
  async function updateSupplement(rowId, input, addedAt = '', ingredients) {
    const s = supplement(input);
    const ings = ingredients === undefined ? null : checkIngredients(ingredients);
    const t = now().toISOString();
    await update('supplements', rowId, { ...s, added_at: clean(addedAt, 40), updated_at: t });
    if (ings) {
      // The new rows first, then the old ones go, by the ids read before: a failure part-way leaves the old and new
      // rows both, never none (cl-1.google.dev gen 5, vault-demo 35d5348, SV-1).
      const old = (await readTab('ingredients')).filter((i) => i.supplement_row === rowId).map((i) => i._row);
      if (ings.length) await append('ingredients', ings.map((i) => ({ ...i, supplement_row: rowId, added_at: t })));
      await removeRows('ingredients', old);
    }
  }

  /** addPhoto(rowId, file, { onProgress, signal }) -> Drive file; images only, up to MAX_PHOTO. */
  async function addPhoto(rowId, file, opts = {}) {
    checkRow(rowId);
    if (!PHOTO_TYPES.includes(String(file?.type || '').toLowerCase())) throw new SupplementError('Choose a photo: JPEG, PNG, WebP, HEIC or GIF.', { code: 'photo' });
    if (file.size > MAX_PHOTO) throw new SupplementError('That photo is over 50 MB. Choose a smaller one.', { code: 'photo' });
    return upload(file, { ...opts, appProperties: { sp: 'photo', spRow: rowId } });
  }

  /** removePhoto(fileId): to the person's Drive trash (restorable for 30 days). */
  const removePhoto = (fileId) => trash(fileId);

  /**
   * setTaken(rowId, day, taken, log): tick (one log row for that supplement and day) or untick (remove every such row).
   * `log` is the log as last read, to skip a duplicate tick; untick re-reads by id inside removeRows.
   */
  async function setTaken(rowId, day, taken, log = []) {
    checkRow(rowId);
    if (!isDay(day)) throw new SupplementError('Not a day (YYYY-MM-DD).', { code: 'date' });
    const mine = log.filter((l) => l.supplement_row === rowId && l.date === day);
    if (taken) { if (!mine.length) await append('log', [{ date: day, supplement_row: rowId, added_at: now().toISOString() }]); return; }
    const fresh = (await readTab('log')).filter((l) => l.supplement_row === rowId && l.date === day);
    await removeRows('log', fresh.map((l) => l._row));
  }

  /** removeSupplement(rowId, photoIds): its photos to the Drive trash, then its log and ingredient rows, then its row. */
  async function removeSupplement(rowId, photoIds = []) {
    checkRow(rowId);
    try {
      for (const id of photoIds) await trash(id);
      const log = (await readTab('log')).filter((l) => l.supplement_row === rowId);
      await removeRows('log', log.map((l) => l._row));
      const ings = (await readTab('ingredients')).filter((i) => i.supplement_row === rowId);
      await removeRows('ingredients', ings.map((i) => i._row));
      await removeRows('supplements', [rowId]);
    } catch (e) {
      // Part of it may be gone already (cl-1.google.dev gen 4, v1 c5cafc9, N1).
      if (e instanceof SupplementError && e.code === 'sheet_changed') throw e;
      throw new SupplementError(`${e?.message || 'Something went wrong.'} Part of it may already be removed: choose Delete again to finish.`, { code: 'partial', status: e?.status });
    }
  }

  /** removeAll(): the whole folder (photos and sheet) to the Drive trash, and the app data file deleted. */
  async function removeAll() {
    const { folderId } = need();
    await trash(folderId);
    await appData.remove(STATE_FILE);
    state = null;
  }

  return { setup, list, addSupplement, updateSupplement, addPhoto, removePhoto, setTaken, removeSupplement, removeAll, upload, files, state: () => (state ? { ...state } : null) };
}
