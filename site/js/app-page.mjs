// The Your supplements page: sign in, tick what you took on a day, add, edit and delete supplements, add and remove
// photos of their labels, see the list or a timeline. Everything goes to the person's own Google Drive
// (supplements-drive.mjs), or, in the demo (?demo=1), to an in-memory twin (fake-google.mjs) filled with fictional
// supplements. Text from Drive is only ever set with textContent.
// The sign-in flow (Safari handling, popup reasons, demo, not-yet-open) is copied from Site__Health__Metrics
// site/js/records-page.mjs at 8e6f0ab, reviewed there by cl-1.google.dev gen 4.
import { createSession, loadGis } from '../api/v0/v0.3/g17/v0.10.0/index.mjs';
import { createSupplementsDrive, PHOTO_TYPES } from './supplements-drive.mjs';
import { createFakeGoogle } from './fake-google.mjs';
import { HOW_OFTEN, ROUTES, TIMINGS, UNITS, unitText, plain, SupplementError, join, activeOn, takenOn, filter, timeline, totals, oftenText, size, driveLink, safeOpenType, isDay } from './supplements.mjs';
import { fromVault } from './demo-data.mjs';
import { briefing, briefingText } from './briefing.mjs';
import { config } from './config.js';
import { runFirstSignInCheck } from './check.mjs';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const demo = params.get('demo') === '1';
const checkMode = !demo && params.get('check') === '1';
const FIELDS = ['name', 'brand', 'dose', 'how_often', 'how_often_note', 'start_date', 'stop_date', 'notes', 'form', 'route', 'product_id'];
let catalogue = { products: [] }; // the public catalogue index (/data/catalogue/index.json), for the product link
const loadCatalogue = () => fetch('../data/catalogue/index.json').then((r) => (r.ok ? r.json() : catalogue)).then((j) => { catalogue = j; }, () => {});
const catalogueProduct = (id) => (id ? (catalogue.products ?? []).find((p) => p.id === id) : null);
// The UK RNI and EFSA upper limits the totals are compared with (site/data, from the Supplement Stack vault 59cb6095ad56).
let refs = { reference_set: '', nutrients: {} };
const loadRefs = () => fetch('../data/uk-eu-reference-values.json').then((r) => (r.ok ? r.json() : refs)).then((j) => { refs = j; }, () => {});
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
  // Stay signed in (Dinis, 14 Dec 2026 ~00:35Z, f768ac6; ~01:43Z "Keep it in local storage, I think", 2b3cdbf, both in
  // cl-1.health.conductor's decisions.md; G17 v0.10.0 persist 'device'): the token is kept sealed in this browser's
  // local storage for at most its hour, so it survives closing the browser within that hour; Sign out removes it and
  // revokes the token at Google.
  return createSession({ clientId: config.clientId, account: 'verified', ...(config.staySignedIn === true ? { persist: 'device' } : {}) });
}

// After sign-in or a resume: find or make the folder and sheet, then show the person's supplements.
async function openApp() {
  drive = createSupplementsDrive(session);
  status('Finding your Supplements folder in Drive…');
  await drive.setup();
  if (demo && !data.supplements.length) { status('Loading the demo supplements and their label photos…'); await loadRefs(); await seedDemo(); }
  $('signin').hidden = true; $('app').hidden = false;
  $('who-email').textContent = session.email();
  await refresh();
  status('');
}

// At page load, with sign-in open and staySignedIn on: take back the sign-in this tab kept before a reload, with no
// pop-up and no click. resume() asks Google nothing when the tab kept nothing; it checks the account again otherwise.
// How long the page waits for a kept sign-in before it offers Sign in anyway (cl-1.google.dev gen 6, review of d8ee28a,
// SUP-2, as My Knee Score's MKS-1): a resume() that never settles must not leave the page with no way to sign in.
const RESUME_LIMIT_MS = 8000;
async function resumeAtLoad() {
  if (busy) return;
  busy = true;
  // The sign-in card stays hidden until resume() settles, and shows only if nothing was taken back, so a person who
  // is still signed in is never asked to sign in again (the defect cl-1.health.mykneescore found, cf371c5, relayed by
  // cl-1.health.conductor gen 2 at 12:23Z). While it runs the page says so, and Sign in is disabled (SUP-1).
  $('signin').hidden = true;
  $('signin-button').disabled = true;
  status('Signing you back in…');
  let resumed = false, handedOver = false, ownBusy = true; // ownBusy: this function set busy and must clear it
  const showSignIn = () => { $('signin').hidden = false; $('signin-button').disabled = false; };
  // After the limit, Sign in is offered and the page is no longer busy, so the person can sign in themselves; a late
  // resume is still taken, unless their own sign-in is running or has finished.
  const limit = setTimeout(() => {
    handedOver = true;
    ownBusy = false;
    busy = false;
    showSignIn();
    status('Still checking for your sign-in on this device. You can sign in now instead.');
  }, RESUME_LIMIT_MS);
  try {
    session ??= makeSession();
    const back = await session.resume();
    if (!back || !session.has('appdata') || !session.has('file')) { if (!handedOver) status(''); return; }
    if (handedOver && (busy || !$('app').hidden)) return; // the person's own sign-in is running or done
    busy = true; ownBusy = true;
    await openApp();
    resumed = true;
    status('Signed in again on this device.', 'ok');
  } catch (e) {
    if (ownBusy || !busy) status(explain(e), 'error'); // not over the person's own sign-in, if one is running
  } finally {
    clearTimeout(limit);
    if (ownBusy) busy = false;
    if (!resumed && $('app').hidden) showSignIn();
    else if (resumed) $('signin-button').disabled = false;
  }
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
  const { rows, log, photos, ingredients } = await drive.list();
  data = { ...join(rows, log, photos, localDay(), ingredients), log };
  render();
}

// ---- rendering -----------------------------------------------------------------------------------------------------

function render() { renderTicks(); renderTotals(); renderBriefing(); renderList(); renderLoose(); }

// The expert briefing for the chosen day (briefing.mjs): plain text the person can read, copy or print.
function renderBriefing() {
  const day = isDay($('t-day').value) ? $('t-day').value : localDay();
  $('briefing-text').textContent = briefingText(briefing(data.supplements, refs, catalogue, day));
  $('briefing-copied').textContent = '';
}

function renderTicks() {
  const day = isDay($('t-day').value) ? $('t-day').value : localDay();
  const active = activeOn(data.supplements, day);
  const done = takenOn(data.log, day);
  $('t-count').textContent = active.length ? `${[...done].filter((id) => active.some((s) => s.id === id)).length} of ${active.length} ticked for ${dayText(day)}` : '';
  const out = $('ticks');
  out.replaceChildren();
  if (!active.length) { out.append(el('li', { class: 'empty', text: data.supplements.length ? `No supplement was running on ${dayText(day)}.` : 'Add a supplement below, then tick it here each day.' })); return; }
  // Grouped by the first time of day each is taken; the rest (as needed, no time given) last.
  const groups = [...TIMINGS, ''].map((t) => [t, active.filter((s) => (s.timing[0] ?? '') === t)]).filter(([, list]) => list.length);
  for (const [t, list] of groups) {
    if (groups.length > 1) out.append(el('li', { class: 'tick-group', 'aria-hidden': 'true', text: t ? t[0].toUpperCase() + t.slice(1) : 'Other times' }));
    for (const s of list) {
      const id = `tick-${s.id}`;
      out.append(el('li', {},
        el('input', { type: 'checkbox', id, checked: done.has(s.id), onchange: (ev) => tick(s, day, ev.target) }),
        el('label', { for: id }, el('strong', { text: s.name }), el('span', { text: [s.dose, oftenText(s), s.timing.length > 1 && s.timing.join(' and '), s.route === 'topical' && 'topical'].filter(Boolean).join(' · ') }))));
    }
  }
}

const num = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000));
function renderTotals() {
  const day = isDay($('t-day').value) ? $('t-day').value : localDay();
  const t = totals(data.supplements, refs, day);
  $('totals-day').textContent = dayText(day);
  $('totals-set').textContent = plain(t.referenceSet) || 'no reference values (they did not load)';
  const warn = $('totals-incomplete');
  warn.hidden = t.complete;
  $('totals-pending').replaceChildren(...t.pending.map((p) => el('li', { text: `${p.name}: ${p.why}` })));
  const body = $('totals-body');
  body.replaceChildren(...t.nutrients.map((n) => el('tr', {},
    el('th', { scope: 'row', text: plain(n.label) }),
    el('td', { text: `${num(n.total)} ${unitText(n.unit)}` }),
    // A missing reference says "none"; a reference in another unit says so (no unit conversion: SV-4).
    el('td', { text: n.unitDiffers ? 'different unit' : n.rni != null ? `${num(n.rni)} ${unitText(n.unit)}` : 'none', title: plain(n.rniSource) || null }),
    el('td', { text: n.unitDiffers ? 'different unit' : n.ul != null ? `${num(n.ul)} ${unitText(n.unit)}` : 'none', title: plain(n.ulSource) || null }),
    el('td', { text: n.xRni != null ? `${n.xRni}\u00d7` : '' }),
    el('td', { class: n.xUl != null && n.xUl >= 1 ? 'over' : null, text: n.xUl != null ? `${n.xUl}\u00d7` : '' }),
    el('td', { class: 'from', text: n.from.map((f) => f.name).join(', ') }))));
  $('totals-table').hidden = !t.nutrients.length;
  $('totals-empty').hidden = t.nutrients.length > 0;
  const apart = [...t.notDaily.map((x) => `${x.name} (${x.how_often})`), ...t.topical.map((x) => `${x} (topical)`)];
  $('totals-apart').hidden = !apart.length;
  $('totals-apart-list').textContent = apart.join('; ');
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

const ingText = (i) => (i.amount === '' ? `${i.nutrient} (amount not recorded)` : `${i.nutrient} ${i.amount} ${unitText(i.unit)}`);
function item(s) {
  const dates = [s.start_date && `Started ${dayText(s.start_date)}`, s.stop_date && `stopped ${dayText(s.stop_date)}`].filter(Boolean).join(', ');
  const taken = s.daysCount ? `Ticked on ${s.daysCount} ${s.daysCount === 1 ? 'day' : 'days'}, last ${dayText(s.lastTaken)}` : 'Not ticked yet';
  const fileId = `photo-${s.id}`;
  return el('li', { class: `record${editing === s.id ? ' editing' : ''}` },
    el('span', { class: 'icon', 'aria-hidden': 'true', text: 'Rx' }),
    el('div', {},
      el('h3', {}, s.name, s.current ? null : el('span', { class: 'past-flag', text: 'Stopped' })),
      el('p', { class: 'meta', text: [s.brand, s.form, s.dose, oftenText(s), s.timing.join(', '), s.route === 'topical' && 'topical'].filter(Boolean).join(' · ') }),
      catalogueProduct(s.product_id) ? el('p', { class: 'meta' }, 'In the catalogue: ', el('a', { href: `../products/${catalogueProduct(s.product_id).id}/`, text: catalogueProduct(s.product_id).name })) : null,
      s.ingredients.length ? el('p', { class: 'meta ings', text: s.ingredients.map(ingText).join(' · ') }) : null,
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

function formInput() {
  return { ...Object.fromEntries(FIELDS.map((k) => [k, $(`a-${k}`).value])), timing: TIMINGS.filter((t) => $(`a-timing-${t}`).checked) };
}
function ingredientRow(i = { nutrient: '', amount: '', unit: 'mg' }) {
  const n = ++ingCount;
  return el('li', { class: 'ing-row' },
    el('div', { class: 'field' }, el('label', { for: `ing-n-${n}`, text: 'Nutrient' }), el('input', { type: 'text', id: `ing-n-${n}`, class: 'ing-n', list: 'nutrient-names', maxlength: '80', value: i.nutrient, autocomplete: 'off' })),
    el('div', { class: 'field' }, el('label', { for: `ing-a-${n}`, text: 'Amount' }), el('input', { type: 'text', id: `ing-a-${n}`, class: 'ing-a', inputmode: 'decimal', maxlength: '20', value: i.amount, placeholder: 'not shown' })),
    el('div', { class: 'field' }, el('label', { for: `ing-u-${n}`, text: 'Unit' }), (() => {
      const sel = el('select', { id: `ing-u-${n}`, class: 'ing-u' }, UNITS.map((u) => el('option', { value: u, text: unitText(u) })));
      sel.value = UNITS.includes(i.unit) ? i.unit : 'mg';
      return sel;
    })()),
    el('button', { type: 'button', class: 'quiet', text: 'Remove', 'aria-label': `Remove ingredient ${n}`, onclick: (ev) => ev.target.closest('li').remove() }));
}
let ingCount = 0;
function setIngredients(list) { $('a-ingredients').replaceChildren(...list.map(ingredientRow)); }
function formIngredients() {
  return [...document.querySelectorAll('#a-ingredients .ing-row')]
    .map((li) => ({ nutrient: li.querySelector('.ing-n').value, amount: li.querySelector('.ing-a').value, unit: li.querySelector('.ing-u').value }))
    .filter((i) => i.nutrient.trim() || i.amount.trim());
}
function resetForm() {
  $('add-form').reset(); editing = null;
  setIngredients([]);
  $('a-how_often').value = 'daily';
  $('a-route').value = 'oral';
  $('add-title').textContent = 'Add a supplement';
  $('a-save').textContent = 'Save to my Drive';
  $('a-cancel-edit').hidden = true;
}
function startEdit(s) {
  editing = s.id;
  for (const k of FIELDS) $(`a-${k}`).value = s[k] ?? '';
  for (const t of TIMINGS) $(`a-timing-${t}`).checked = s.timing.includes(t);
  setIngredients(s.ingredients);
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
    if (was) await drive.updateSupplement(was.id, formInput(), was.addedAt, formIngredients());
    else await drive.addSupplement(formInput(), formIngredients());
    resetForm();
    await refresh();
    status(was ? 'Changes saved to your Drive.' : 'Saved to your Drive.', 'ok');
  } catch (e) {
    status(explain(e), 'error');
    if (e?.code && FIELDS.includes(e.code)) $(`a-${e.code}`).focus();
    else if (e?.code === 'timing') $(`a-timing-${TIMINGS[0]}`).focus();
    else if (e?.code === 'ingredients') document.querySelector('#a-ingredients .ing-n')?.focus();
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

// The demo's supplements: the Supplement Stack vault's real regimen and label photographs (demo-data.mjs), copied into
// site/demo/supplement-stack/; nothing is ticked for its owner. Held in page memory only, through the fake Google.
async function seedDemo() {
  const base = '../demo/supplement-stack/';
  const regimen = await (await fetch(`${base}regimen.json`)).json();
  for (const it of fromVault(regimen, refs)) {
    const row = await drive.addSupplement(it.supplement, it.ingredients);
    if (!it.labelImage) continue;
    const res = await fetch(base + it.labelImage);
    if (!res.ok) continue;
    const name = it.labelImage.split('/').pop();
    await drive.addPhoto(row._row, new File([await res.blob()], name, { type: 'image/jpeg' }));
  }
}

function init() {
  $('a-how_often').replaceChildren(...HOW_OFTEN.map((t) => el('option', { value: t, text: t[0].toUpperCase() + t.slice(1) })));
  $('a-how_often').value = 'daily';
  $('a-route').replaceChildren(...ROUTES.map((t) => el('option', { value: t, text: t[0].toUpperCase() + t.slice(1) })));
  $('a-route').value = 'oral';
  $('a-timing').replaceChildren(...TIMINGS.map((t) => el('label', { class: 'check' }, el('input', { type: 'checkbox', id: `a-timing-${t}`, value: t }), ` ${t[0].toUpperCase() + t.slice(1)}`)));
  // SUP-6: no clipboard (an insecure context or an older browser) gives the same message as a refused copy.
  $('briefing-copy').addEventListener('click', () => {
    const failed = () => { $('briefing-copied').textContent = 'Could not copy: select the text and copy it yourself.'; };
    try { navigator.clipboard.writeText($('briefing-text').textContent).then(() => { $('briefing-copied').textContent = 'Copied.'; }, failed); } catch { failed(); }
  });
  $('a-add-ingredient').addEventListener('click', () => { const li = ingredientRow(); $('a-ingredients').append(li); li.querySelector('input').focus(); });
  const fillProducts = () => { const v = $('a-product_id').value; $('a-product_id').replaceChildren(el('option', { value: '', text: 'Not linked' }), ...(catalogue.products ?? []).map((p) => el('option', { value: p.id, text: p.name }))); $('a-product_id').value = v; };
  fillProducts();
  loadCatalogue().then(() => { fillProducts(); if (drive) render(); });
  loadRefs().then(() => {
    $('nutrient-names').replaceChildren(...Object.values(refs.nutrients ?? {}).map((r) => el('option', { value: r.label })));
    if (drive) renderTotals();
  });
  $('t-day').value = localDay();
  $('t-day').max = localDay();
  $('t-day').addEventListener('change', () => { renderTicks(); renderTotals(); renderBriefing(); });
  $('t-today').addEventListener('click', () => { $('t-day').value = localDay(); renderTicks(); renderTotals(); renderBriefing(); });
  $('add-form').addEventListener('submit', save);
  $('a-cancel-edit').addEventListener('click', () => { resetForm(); renderList(); });
  for (const id of ['f-show', 'f-text']) $(id).addEventListener('input', renderList);
  for (const b of document.querySelectorAll('[data-view]')) b.addEventListener('click', () => { view = b.dataset.view; renderList(); });
  $('signout').addEventListener('click', signOut);
  $('refresh').addEventListener('click', () => refresh().then(() => status('Up to date.', 'ok'), (e) => status(explain(e), 'error')));
  document.documentElement.dataset.mode = demo ? 'demo' : 'google';
  for (const e of document.querySelectorAll('[data-demo]')) e.hidden = !demo;
  // The sign-in card starts hidden in the page; it is shown here, except in the demo and while a kept sign-in is being
  // taken back (resumeAtLoad shows it if nothing was).
  for (const e of document.querySelectorAll('[data-google]')) e.hidden = demo;
  const resuming = !demo && config.clientId && config.signInOpen && config.staySignedIn === true;
  if (resuming) $('signin').hidden = true;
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
