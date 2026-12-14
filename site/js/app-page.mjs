// The Your supplements page: sign in, tick what you took on a day, add, edit and delete supplements, add and remove
// photos of their labels, see the list or a timeline. Everything goes to the person's own Google Drive
// (supplements-drive.mjs), or, in the demo (?demo=1), to an in-memory twin (fake-google.mjs) filled with fictional
// supplements. Text from Drive is only ever set with textContent.
// The sign-in flow (Safari handling, popup reasons, demo, not-yet-open) is copied from Site__Health__Metrics
// site/js/records-page.mjs at 8e6f0ab, reviewed there by cl-1.google.dev gen 4.
import { createSession, loadGis } from '../api/v0/v0.1/g17/v0.9.0/index.mjs';
import { createSupplementsDrive, PHOTO_TYPES } from './supplements-drive.mjs';
import { createFakeGoogle } from './fake-google.mjs';
import { HOW_OFTEN, SupplementError, join, activeOn, takenOn, filter, timeline, oftenText, size, driveLink, safeOpenType, isDay } from './supplements.mjs';
import { config } from './config.js';
import { runFirstSignInCheck } from './check.mjs';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const demo = params.get('demo') === '1';
const checkMode = !demo && params.get('check') === '1';
const FIELDS = ['name', 'brand', 'dose', 'how_often', 'how_often_note', 'start_date', 'stop_date', 'notes'];
let g = null, session = null, drive = null, busy = false, view = 'list', editing = null;
let data = { supplements: [], loose: [], log: [] };

function el(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') e.textContent = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null) e.append(k);
  return e;
}
function status(msg, kind = '') {
  const s = $('status');
  s.className = kind;
  s.textContent = msg;
}
const localDay = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
const explain = (e) => (e instanceof SupplementError || e?.name === 'GoogleApiError' ? e.message : 'Something went wrong. Try again.');
const dayText = (d) => (isDay(d || '') ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');

function makeSession() {
  if (demo) {
    g = createFakeGoogle();
    return createSession({ clientId: 'demo', account: 'verified', env: { gis: g.gis, fetch: g.fetch } });
  }
  // Stay signed in across a reload in this tab (Dinis, 14 Dec 2026 ~00:35Z, cl-1.health.conductor decisions.md f768ac6;
  // G17 v0.9.0 persist 'tab'): the token is kept sealed in this tab's storage for at most its hour; Sign out removes it.
  return createSession({ clientId: config.clientId, account: 'verified', ...(config.staySignedIn === true ? { persist: 'tab' } : {}) });
}

// After sign-in or a resume: find or make the folder and sheet, then show the person's supplements.
async function openApp() {
  drive = createSupplementsDrive(session);
  status('Finding your Supplements folder in Drive…');
  await drive.setup();
  if (demo && !data.supplements.length) await seedDemo();
  $('signin').hidden = true; $('app').hidden = false;
  $('who-email').textContent = session.email();
  await refresh();
  status('');
}

// At page load, with sign-in open and staySignedIn on: take back the sign-in this tab kept before a reload, with no
// pop-up and no click. resume() asks Google nothing when the tab kept nothing; it checks the account again otherwise.
async function resumeAtLoad() {
  if (busy) return;
  busy = true;
  // While it runs, Sign in is disabled and the page says so, so a tap does not look dead (cl-1.google.dev gen 5, SUP-1).
  $('signin-button').disabled = true;
  status('Signing you back in…');
  try {
    session ??= makeSession();
    const back = await session.resume();
    if (!back || !session.has('appdata') || !session.has('file')) { status(''); return; }
    await openApp();
    status('Signed in again from this tab.', 'ok');
  } catch (e) {
    status(explain(e), 'error');
  } finally { busy = false; $('signin-button').disabled = false; }
}

// Safari counts a tap only until the first await, so grant() is the first thing awaited here; GIS loads at page load
// (script tag in the page). If the pop-up is blocked or closes at once, "Continue with Google" retries from its own tap.
const popupProblem = (e) => e?.reason === 'popup_blocked' || e?.reason === 'popup_closed';
async function signIn() {
  if (busy) return;
  busy = true;
  $('retry').hidden = true;
  status('Signing in…');
  try {
    session ??= makeSession();
    await session.grant(['appdata', 'file']);
    await openApp();
  } catch (e) {
    if (popupProblem(e)) {
      status('Sign-in did not finish. Choose Continue with Google to try again.', 'error');
      $('retry').hidden = false; $('retry').focus();
    } else if (e?.reason === 'cancelled') {
      status('Sign-in was cancelled. Your supplements are only shown after you sign in.');
    } else if (e?.reason === 'gis_missing') {
      status('Google\'s sign-in did not load. Check your connection, then try again.', 'error');
      loadGis().catch(() => {});
    } else status(explain(e), 'error');
  } finally { busy = false; }
}

// The first sign-in check: grant() is the first thing awaited, as in signIn().
async function checkRun() {
  if (busy) return;
  busy = true;
  $('check-run').disabled = true;
  const out = $('check-report');
  out.textContent = '';
  const report = (t) => { out.textContent += `${t}\n`; };
  try {
    session ??= makeSession();
    await session.grant(['appdata', 'file']);
    await runFirstSignInCheck(session, report);
  } catch (e) {
    report(`Sign-in did not finish: ${e?.reason || e?.message || e}`);
  } finally { busy = false; $('check-run').disabled = false; }
}

async function signOut() {
  await session?.signOut();
  session = null; drive = null; data = { supplements: [], loose: [], log: [] };
  if (demo) { location.replace('./?demo=1'); return; }
  $('app').hidden = true; $('signin').hidden = false;
  status('Signed out. Your supplements stay in your Drive.');
}

async function refresh() {
  const { rows, log, photos } = await drive.list();
  data = { ...join(rows, log, photos, localDay()), log };
  render();
}

// ---- rendering -----------------------------------------------------------------------------------------------------

function render() { renderTicks(); renderList(); renderLoose(); }

function renderTicks() {
  const day = isDay($('t-day').value) ? $('t-day').value : localDay();
  const active = activeOn(data.supplements, day);
  const done = takenOn(data.log, day);
  $('t-count').textContent = active.length ? `${[...done].filter((id) => active.some((s) => s.id === id)).length} of ${active.length} ticked for ${dayText(day)}` : '';
  const out = $('ticks');
  out.replaceChildren();
  if (!active.length) { out.append(el('li', { class: 'empty', text: data.supplements.length ? `No supplement was running on ${dayText(day)}.` : 'Add a supplement below, then tick it here each day.' })); return; }
  for (const s of active) {
    const id = `tick-${s.id}`;
    out.append(el('li', {},
      el('input', { type: 'checkbox', id, checked: done.has(s.id), onchange: (ev) => tick(s, day, ev.target) }),
      el('label', { for: id }, el('strong', { text: s.name }), el('span', { text: [s.dose, oftenText(s)].filter(Boolean).join(' · ') }))));
  }
}

function photoItem(p, owner) {
  const open = demo
    ? el('button', { type: 'button', class: 'secondary', text: 'Open', onclick: () => {
      const f = g.files.get(p.id);
      const url = URL.createObjectURL(new Blob([f.data], { type: safeOpenType(f.mimeType) }));
      window.open(url, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } })
    : (driveLink(p.webViewLink) ? el('a', { class: 'button secondary', href: driveLink(p.webViewLink), target: '_blank', rel: 'noopener noreferrer', text: 'Open in Drive' }) : null);
  return el('li', {},
    el('span', { class: 'pname', text: [p.name, p.size != null && size(Number(p.size))].filter(Boolean).join(' · ') }),
    open,
    el('button', { type: 'button', class: 'danger', text: 'Remove', 'aria-label': `Remove photo ${p.name}${owner ? ` of ${owner}` : ''}`, onclick: () => removePhoto(p) }));
}

function item(s) {
  const dates = [s.start_date && `Started ${dayText(s.start_date)}`, s.stop_date && `stopped ${dayText(s.stop_date)}`].filter(Boolean).join(', ');
  const taken = s.daysCount ? `Ticked on ${s.daysCount} ${s.daysCount === 1 ? 'day' : 'days'}, last ${dayText(s.lastTaken)}` : 'Not ticked yet';
  const fileId = `photo-${s.id}`;
  return el('li', { class: `record${editing === s.id ? ' editing' : ''}` },
    el('span', { class: 'icon', 'aria-hidden': 'true', text: 'Rx' }),
    el('div', {},
      el('h3', {}, s.name, s.current ? null : el('span', { class: 'past-flag', text: 'Stopped' })),
      el('p', { class: 'meta', text: [s.brand, s.dose, oftenText(s)].filter(Boolean).join(' · ') }),
      dates ? el('p', { class: 'meta', text: dates }) : null,
      el('p', { class: 'meta', text: taken }),
      s.notes ? el('p', { class: 'notes', text: s.notes }) : null,
      s.photos.length ? el('ul', { class: 'photos', 'aria-label': `Photos of ${s.name}` }, s.photos.map((p) => photoItem(p, s.name))) : null,
      el('div', { class: 'photo-add' },
        el('label', { for: fileId, text: 'Add a photo' }),
        el('input', { type: 'file', id: fileId, accept: PHOTO_TYPES.join(','), onchange: (ev) => addPhoto(s, ev.target) }))),
    el('div', { class: 'acts' },
      el('button', { type: 'button', class: 'secondary', text: 'Edit', 'aria-label': `Edit ${s.name}`, onclick: () => startEdit(s) }),
      el('button', { type: 'button', class: 'danger', text: 'Delete', 'aria-label': `Delete ${s.name}`, onclick: () => removeSupplement(s) })));
}

function renderList() {
  const shown = filter(data.supplements, { show: $('f-show').value, text: $('f-text').value });
  const n = data.supplements.length;
  $('count').textContent = `${shown.length} of ${n} ${n === 1 ? 'supplement' : 'supplements'}`;
  const out = $('list');
  out.replaceChildren();
  out.className = view === 'timeline' ? 'timeline' : '';
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed', String(b.dataset.view === view));
  if (!shown.length) { out.append(el('p', { class: 'empty', text: n ? 'Nothing matches these filters.' : 'Nothing here yet. Add your first supplement above.' })); return; }
  if (view === 'list') { out.append(el('ul', { class: 'records' }, shown.map(item))); return; }
  const ids = new Set(shown.map((s) => s.id));
  const months = timeline(shown, data.log.filter((l) => ids.has(l.supplement_row)));
  if (!months.length) { out.append(el('p', { class: 'empty', text: 'Add start dates or tick some days to see a timeline.' })); return; }
  for (const m of months) {
    out.append(el('h3', { class: 'month', text: m.label }));
    if (m.events.length) out.append(el('ul', { class: 'events' }, m.events.map((e) => el('li', { text: `${dayText(e.date)}: ${e.kind === 'started' ? 'started' : 'stopped'} ${e.name}` }))));
    if (m.taken.length) out.append(el('ul', { class: 'events' }, m.taken.map((t) => el('li', { text: `${t.name}: ticked on ${t.days} ${t.days === 1 ? 'day' : 'days'}` }))));
  }
}

function renderLoose() {
  $('loose').hidden = !data.loose.length;
  $('loose-list').replaceChildren(...data.loose.map((p) => photoItem(p, '')));
}

// ---- actions -------------------------------------------------------------------------------------------------------

function guard() {
  if (!busy) return false;
  status('Wait until the current save, upload or delete finishes, then try again.');
  return true;
}

async function tick(s, day, box) {
  if (guard()) { box.checked = !box.checked; return; }
  busy = true; box.disabled = true;
  status(box.checked ? `Ticking ${s.name}…` : `Unticking ${s.name}…`);
  try {
    await drive.setTaken(s.id, day, box.checked, data.log);
    await refresh();
    status(box.checked ? `${s.name} ticked for ${dayText(day)}.` : `${s.name} unticked for ${dayText(day)}.`, 'ok');
  } catch (e) {
    box.checked = !box.checked;
    status(explain(e), 'error');
    await refresh().catch(() => {});
  } finally { busy = false; box.disabled = false; }
}

function formInput() { return Object.fromEntries(FIELDS.map((k) => [k, $(`a-${k}`).value])); }
function resetForm() {
  $('add-form').reset(); editing = null;
  $('a-how_often').value = 'daily';
  $('add-title').textContent = 'Add a supplement';
  $('a-save').textContent = 'Save to my Drive';
  $('a-cancel-edit').hidden = true;
}
function startEdit(s) {
  editing = s.id;
  for (const k of FIELDS) $(`a-${k}`).value = s[k] ?? '';
  $('add-title').textContent = `Edit ${s.name}`;
  $('a-save').textContent = 'Save changes';
  $('a-cancel-edit').hidden = false;
  renderList();
  $('add').scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('a-name').focus();
}

async function save(ev) {
  ev.preventDefault();
  if (guard()) return;
  busy = true; $('a-save').disabled = true;
  status('Saving…');
  try {
    const was = editing && data.supplements.find((s) => s.id === editing);
    if (was) await drive.updateSupplement(was.id, formInput(), was.addedAt);
    else await drive.addSupplement(formInput());
    resetForm();
    await refresh();
    status(was ? 'Changes saved to your Drive.' : 'Saved to your Drive.', 'ok');
  } catch (e) {
    status(explain(e), 'error');
    if (e?.code && FIELDS.includes(e.code)) $(`a-${e.code}`).focus();
  } finally { busy = false; $('a-save').disabled = false; }
}

async function addPhoto(s, input) {
  const file = input.files?.[0];
  if (!file) return;
  if (guard()) { input.value = ''; return; }
  const ctrl = new AbortController();
  busy = true;
  const prog = $('p-progress');
  prog.hidden = false; $('p-bar').value = 0; $('p-bar').max = Math.max(1, file.size);
  $('p-cancel').onclick = () => ctrl.abort();
  status(`Uploading ${file.name} to your Drive…`);
  try {
    await drive.addPhoto(s.id, file, { signal: ctrl.signal, onProgress: (n, t) => { $('p-bar').value = n; $('p-pct').textContent = `${t ? Math.floor((n / t) * 100) : 100}%`; } });
    await refresh();
    status(`Photo added to ${s.name}.`, 'ok');
  } catch (e) {
    status(explain(e), 'error');
  } finally { busy = false; prog.hidden = true; input.value = ''; }
}

async function removePhoto(p) {
  if (guard()) return;
  if (!window.confirm(`Move the photo "${p.name}" to your Drive trash? You can restore it from there for 30 days.`)) return;
  busy = true;
  status('Removing the photo…');
  try {
    await drive.removePhoto(p.id);
    await refresh();
    status('Photo moved to your Drive trash.', 'ok');
  } catch (e) { status(explain(e), 'error'); await refresh().catch(() => {}); } finally { busy = false; }
}

async function removeSupplement(s) {
  if (guard()) return;
  const photos = s.photos.length ? ` Its ${s.photos.length === 1 ? 'photo goes' : `${s.photos.length} photos go`} to your Drive trash, where you can restore ${s.photos.length === 1 ? 'it' : 'them'} for 30 days.` : '';
  if (!window.confirm(`Delete "${s.name}" and the days you ticked it?${photos}`)) return;
  busy = true;
  for (const b of document.querySelectorAll('.record .danger')) b.disabled = true;
  status('Deleting…');
  try {
    await drive.removeSupplement(s.id, s.photos.map((p) => p.id));
    if (editing === s.id) resetForm();
    await refresh();
    status(`${s.name} deleted.`, 'ok');
  } catch (e) {
    status(explain(e), 'error');
    await refresh().catch(() => {});
  } finally {
    busy = false;
    for (const b of document.querySelectorAll('.record .danger')) b.disabled = false;
  }
}

// Fictional supplements for the demo: names say "Example", nothing here is advice.
async function seedDemo() {
  const day = localDay();
  const back = (n) => new Date(Date.parse(`${day}T00:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
  const a = await drive.addSupplement({ name: 'Example vitamin D', brand: 'Example brand', dose: '1 tablet', how_often: 'daily', how_often_note: 'with breakfast', start_date: back(40), notes: 'Fictional example.' });
  const b = await drive.addSupplement({ name: 'Example magnesium', dose: '1 capsule', how_often: 'daily', how_often_note: 'in the evening', start_date: back(20) });
  await drive.addSupplement({ name: 'Example fish oil', brand: 'Another example brand', dose: '2 capsules', how_often: 'twice daily', start_date: back(70), stop_date: back(35), notes: 'Fictional: stopped after the pack ran out.' });
  for (let i = 1; i <= 6; i++) {
    await drive.setTaken(a._row, back(i), true);
    if (i % 2) await drive.setTaken(b._row, back(i), true);
  }
  const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));
  await drive.addPhoto(a._row, new File([png], 'example-label.png', { type: 'image/png' }));
}

function init() {
  $('a-how_often').replaceChildren(...HOW_OFTEN.map((t) => el('option', { value: t, text: t[0].toUpperCase() + t.slice(1) })));
  $('a-how_often').value = 'daily';
  $('t-day').value = localDay();
  $('t-day').max = localDay();
  $('t-day').addEventListener('change', renderTicks);
  $('t-today').addEventListener('click', () => { $('t-day').value = localDay(); renderTicks(); });
  $('add-form').addEventListener('submit', save);
  $('a-cancel-edit').addEventListener('click', () => { resetForm(); renderList(); });
  for (const id of ['f-show', 'f-text']) $(id).addEventListener('input', renderList);
  for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => { view = b.dataset.view; renderList(); });
  $('signout').addEventListener('click', signOut);
  $('refresh').addEventListener('click', () => refresh().then(() => status('Up to date.', 'ok'), (e) => status(explain(e), 'error')));
  document.documentElement.dataset.mode = demo ? 'demo' : 'google';
  for (const e of document.querySelectorAll('[data-demo]')) e.hidden = !demo;
  for (const e of document.querySelectorAll('[data-google]')) e.hidden = demo;
  if (demo) { signIn(); return; }
  if (checkMode && config.clientId) {
    $('check').hidden = false;
    $('check-run').addEventListener('click', checkRun);
  }
  if (!config.clientId || !config.signInOpen) {
    $('signin-button').disabled = true;
    $('not-on').hidden = false;
    return;
  }
  $('signin-button').addEventListener('click', signIn);
  $('retry').addEventListener('click', signIn);
  if (config.staySignedIn === true) resumeAtLoad();
}
init();
