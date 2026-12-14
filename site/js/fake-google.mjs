// fake-google.mjs: an in-memory twin of the Google calls this site makes, for the demo and the tests.
// Copied from Site__Health__Metrics site/js/fake-google.mjs at 8e6f0ab and adapted here: Sheets now has several
// named tabs, values update (PUT), several row deletes in one batchUpdate, addSheet, and values:batchUpdate (RAW).
// Google Identity Services (token model), userinfo, Drive files (list, get, create, update, resumable upload,
// app data) and Sheets (create, values append, get and update, batchUpdate deleteDimension). Nothing leaves the
// page and nothing is stored in the browser: reloading clears it. Fictional data only.

const enc = new TextEncoder();
const reply = (status, body, headers = {}) => new Response(body == null ? null : typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });
let counter = 0;
const newId = (p) => `${p}${String(++counter).padStart(4, '0')}${Math.random().toString(36).slice(2, 12)}`.padEnd(20, 'x');

export function createFakeGoogle({ email = 'demo.person@example.org', failChunks = 0 } = {}) {
  const files = new Map();   // id -> { id, name, mimeType, parents, appProperties, trashed, createdTime, data: Uint8Array, space }
  const sheets = new Map();  // id -> { tabs: [{ sheetId, title, rows: [[...]] }] }
  const uploads = new Map(); // upload id -> { meta, total, received: [] }
  const log = [];
  let token = 0, drop = failChunks;
  const tokens = new Set();

  function fileOut(f, fields) {
    const all = { id: f.id, name: f.name, mimeType: f.mimeType, size: f.data ? String(f.data.length) : undefined, createdTime: f.createdTime,
      parents: f.parents, appProperties: f.appProperties, trashed: f.trashed,
      webViewLink: `https://drive.google.com/file/d/${f.id}/view`, webContentLink: `https://drive.google.com/uc?id=${f.id}&export=download` };
    if (!fields) return all;
    const want = fields.replace(/^.*files\(/, '').replace(/\).*$/, '').split(',').map((s) => s.trim());
    return Object.fromEntries(want.filter((k) => all[k] !== undefined).map((k) => [k, all[k]]));
  }
  function makeFile(meta, data, space = 'drive') {
    const f = { id: newId('f'), name: meta.name ?? 'untitled', mimeType: meta.mimeType ?? 'application/octet-stream', parents: meta.parents ?? (space === 'drive' ? ['root'] : ['appDataFolder']),
      appProperties: meta.appProperties ?? {}, trashed: false, createdTime: new Date(Date.now() + counter).toISOString(), data, space };
    files.set(f.id, f);
    return f;
  }
  function match(f, q, spaces) {
    if ((spaces === 'appDataFolder') !== (f.space === 'appdata')) return false;
    if (/trashed = false/.test(q) && f.trashed) return false;
    let m;
    if ((m = q.match(/name = '([^']*)'/)) && f.name !== m[1]) return false;
    if ((m = q.match(/'([^']+)' in parents/)) && !f.parents.includes(m[1])) return false;
    if ((m = q.match(/appProperties has \{ key='([^']+)' and value='([^']+)' \}/)) && f.appProperties?.[m[1]] !== m[2]) return false;
    return true;
  }
  const bytes = async (body) => (body == null ? new Uint8Array() : body instanceof Uint8Array ? body : typeof body === 'string' ? enc.encode(body) : new Uint8Array(await new Response(body).arrayBuffer()));

  async function drive(u, init, method) {
    const path = decodeURIComponent(u.pathname);
    if (u.pathname.startsWith('/upload/drive/v3/files')) {
      const type = u.searchParams.get('uploadType');
      const id = path.split('/')[5];
      if (type === 'resumable' && method === 'POST') {
        const uid = newId('u');
        uploads.set(uid, { meta: JSON.parse(init.body), mimeType: init.headers.get('X-Upload-Content-Type'), total: Number(init.headers.get('X-Upload-Content-Length')), received: new Uint8Array(0) });
        return reply(200, '', { Location: `https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=${uid}` });
      }
      if (u.searchParams.get('upload_id')) {
        const uid = u.searchParams.get('upload_id'), up = uploads.get(uid);
        if (!up) return reply(404, { error: { message: 'upload not found' } });
        if (method === 'DELETE') { uploads.delete(uid); return reply(499, ''); }
        const range = init.headers.get('Content-Range') || '';
        const done = () => { uploads.delete(uid); const f = makeFile({ ...up.meta, mimeType: up.mimeType }, up.received); return reply(200, fileOut(f)); };
        const partial = () => reply(308, '', up.received.length ? { Range: `bytes=0-${up.received.length - 1}` } : {});
        if (range.startsWith('bytes */')) return up.received.length === up.total ? done() : partial();
        const [, a, b] = range.match(/bytes (\d+)-(\d+)\/\d+/) || [];
        const chunk = await bytes(init.body);
        if (drop > 0) { drop--; throw new TypeError('network error (fake)'); }
        if (Number(a) !== up.received.length || chunk.length !== Number(b) - Number(a) + 1) return reply(400, { error: { message: 'bad range' } });
        const all = new Uint8Array(up.received.length + chunk.length); all.set(up.received); all.set(chunk, up.received.length); up.received = all;
        return up.received.length === up.total ? done() : partial();
      }
      if (type === 'multipart' && method === 'POST') {
        const parts = String(init.body).split(/--sw-[^\r\n]*/).filter((p) => p.includes('\r\n\r\n'));
        const meta = JSON.parse(parts[0].split('\r\n\r\n')[1].trim());
        const content = parts[1].split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, '');
        const f = makeFile(meta, enc.encode(content), meta.parents?.[0] === 'appDataFolder' ? 'appdata' : 'drive');
        return reply(200, { id: f.id, name: f.name });
      }
      if (type === 'media' && method === 'PATCH' && files.has(id)) { files.get(id).data = await bytes(init.body); return reply(200, { id }); }
      return reply(400, { error: { message: `fake: upload not handled ${u.href}` } });
    }
    const id = path.split('/')[4];
    if (!id) {
      if (method === 'GET') {
        const q = u.searchParams.get('q') || '';
        const found = [...files.values()].filter((f) => match(f, q, u.searchParams.get('spaces'))).sort((a, b) => b.createdTime.localeCompare(a.createdTime));
        return reply(200, { files: found.map((f) => fileOut(f, u.searchParams.get('fields'))) });
      }
      if (method === 'POST') { const f = makeFile(JSON.parse(init.body), null); return reply(200, { id: f.id }); }
    }
    const f = files.get(id);
    if (!f) return reply(404, { error: { message: 'File not found' } });
    if (method === 'GET' && u.searchParams.get('alt') === 'media') return reply(200, new TextDecoder().decode(f.data));
    if (method === 'GET') return reply(200, fileOut(f, u.searchParams.get('fields')));
    if (method === 'PATCH') {
      const body = init.body ? JSON.parse(init.body) : {};
      if (body.trashed === true) { f.trashed = true; for (const c of files.values()) if (c.parents.includes(id)) c.trashed = true; }
      if (body.appProperties) f.appProperties = { ...f.appProperties, ...body.appProperties };
      const add = u.searchParams.get('addParents'), rm = u.searchParams.get('removeParents');
      if (rm) f.parents = f.parents.filter((p) => !rm.split(',').includes(p));
      if (add) f.parents.push(add);
      return reply(200, { id });
    }
    if (method === 'DELETE') { files.delete(id); return reply(204, null); }
    return reply(400, { error: { message: 'fake: drive call not handled' } });
  }

  async function sheetsApi(u, init, method) {
    const path = decodeURIComponent(u.pathname).replace('/v4/spreadsheets', '');
    if (path === '' && method === 'POST') {
      const body = JSON.parse(init.body);
      const f = makeFile({ name: body.properties.title, mimeType: 'application/vnd.google-apps.spreadsheet' }, null);
      sheets.set(f.id, { tabs: body.sheets.map((s, i) => ({ sheetId: 7 + i * 11, title: s.properties.title, rows: [] })) });
      return reply(200, { spreadsheetId: f.id, spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${f.id}/edit` });
    }
    const [, id, rest = ''] = path.match(/^\/([^/:]+)(.*)$/) || [];
    const s = sheets.get(id);
    if (!s || files.get(id)?.trashed) return reply(404, { error: { message: 'Requested entity was not found.' } });
    if (rest === '' && method === 'GET') return reply(200, { sheets: s.tabs.map((t) => ({ properties: { sheetId: t.sheetId, title: t.title } })) });
    if (rest === ':batchUpdate') {
      for (const r of JSON.parse(init.body).requests) {
        if (r.addSheet) { s.tabs.push({ sheetId: 7 + s.tabs.length * 11, title: r.addSheet.properties.title, rows: [] }); continue; }
        const d = r.deleteDimension?.range;
        const tab = d && s.tabs.find((t) => t.sheetId === d.sheetId);
        if (tab && d.dimension === 'ROWS') tab.rows.splice(d.startIndex, d.endIndex - d.startIndex);
      }
      return reply(200, {});
    }
    if (rest === '/values:batchUpdate' && method === 'POST') {
      const body = JSON.parse(init.body);
      if (body.valueInputOption !== 'RAW') return reply(400, { error: { message: 'fake: RAW only' } });
      for (const d of body.data) {
        const [name, range] = d.range.split('!');
        const tab = s.tabs.find((x) => x.title === name);
        const [, c1, r1, c2, r2] = range.match(/^([A-Z])(\d+):([A-Z])(\d+)$/) || [];
        if (!tab || !c1 || r1 !== r2) return reply(400, { error: { message: `fake: one row range only: ${d.range}` } });
        const row = (tab.rows[Number(r1) - 1] ??= []);
        const a = c1.charCodeAt(0) - 65;
        d.values[0].forEach((v, k) => { row[a + k] = String(v); });
        for (let k = 0; k < row.length; k++) row[k] ??= '';
      }
      return reply(200, {});
    }
    const m = rest.match(/^\/values\/(.+?)(:append)?$/);
    if (m) {
      const [name, range = ''] = m[1].split('!');
      const tab = s.tabs.find((t) => t.title === name);
      if (!tab) return reply(400, { error: { message: `Unable to parse range: ${m[1]}` } });
      if (m[2] && method === 'POST') { tab.rows.push(...JSON.parse(init.body).values.map((r) => r.map(String))); return reply(200, {}); }
      if (method === 'PUT') {
        const [, a, n] = range.match(/^A(\d+):[A-Z]+(\d+)$/) || [];
        if (!a || a !== n) return reply(400, { error: { message: 'fake: one whole row only' } });
        tab.rows[Number(a) - 1] = JSON.parse(init.body).values[0].map(String);
        return reply(200, {});
      }
      if (method === 'GET') {
        // Honours the ranges this site reads: a whole tab, one row (n:n or A1-style), or column A (cl-1.google.dev gen 5,
        // SV-2: a fake that returned the whole tab for any range hid a bug).
        if (range === '') return reply(200, { values: tab.rows.map((r) => [...r]) });
        if (range === 'A:A') return reply(200, { values: tab.rows.map((r) => [r[0]]) });
        let mm = range.match(/^(\d+):(\d+)$/);
        if (mm && mm[1] === mm[2]) return reply(200, { values: tab.rows.slice(Number(mm[1]) - 1, Number(mm[1])) });
        mm = range.match(/^([A-Z])(\d+):([A-Z])(\d+)$/);
        if (mm && mm[2] === mm[4]) {
          const r = tab.rows[Number(mm[2]) - 1];
          return reply(200, r ? { values: [r.slice(mm[1].charCodeAt(0) - 65, mm[3].charCodeAt(0) - 64)] } : {});
        }
        return reply(400, { error: { message: `fake: range not handled: ${range}` } });
      }
    }
    return reply(400, { error: { message: `fake: sheets call not handled ${u.href}` } });
  }

  async function fetchFake(url, init = {}) {
    const u = new URL(url);
    const method = (init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers || {});
    log.push({ method, host: u.hostname, path: u.pathname, auth: headers.get('Authorization') });
    const auth = headers.get('Authorization')?.replace(/^Bearer /, '');
    if (!tokens.has(auth)) return reply(401, { error: { message: 'Invalid Credentials' } });
    const i = { ...init, headers };
    if (u.hostname === 'openidconnect.googleapis.com') return reply(200, { sub: '1000', email, email_verified: true, name: 'Demo person' });
    if (u.hostname === 'www.googleapis.com') return drive(u, i, method);
    if (u.hostname === 'sheets.googleapis.com') return sheetsApi(u, i, method);
    return reply(404, { error: { message: 'fake: unknown host' } });
  }

  const gis = {
    initTokenClient: ({ scope, callback }) => ({
      requestAccessToken: () => setTimeout(() => {
        const t = `fake-token-${++token}`; tokens.add(t);
        callback({ access_token: t, expires_in: 3600, scope });
      }, 0),
    }),
    revoke: (t, done) => { tokens.delete(t); done?.(); },
  };

  return { gis, fetch: fetchFake, files, sheets, log, setDrop: (n) => { drop = n; } };
}
