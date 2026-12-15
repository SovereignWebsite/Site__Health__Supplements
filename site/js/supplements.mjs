// supplements.mjs: the person's supplements, daily log and photos, joined for the page. Pure: no requests.
// Some helpers (monthLabel, size, driveLink, safeOpenType) are copied from Site__Health__Metrics site/js/records.mjs
// at 8e6f0ab, where cl-1.google.dev (N1) and cl-1.security.semgrep (MET-1) reviewed them.
//
//   supplement(input) -> tidy fields, or throws SupplementError naming the field
//   join(rows, log, photos, today) -> supplements, each with photos, days taken and whether it is current
//   activeOn(supplements, day), takenOn(log, day), filter(supplements, { show, text }), timeline(supplements, log)

export const HOW_OFTEN = Object.freeze(['daily', 'twice daily', 'weekly', 'as needed', 'other']);
export const ROUTES = Object.freeze(['oral', 'topical']);
export const TIMINGS = Object.freeze(['morning', 'midday', 'evening', 'bedtime', 'flexible']);
export const UNITS = Object.freeze(['mg', 'ug', 'g', 'ml', 'IU']);
export const unitText = (u) => (u === 'ug' ? '\u00b5g' : u);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

export class SupplementError extends Error {
  constructor(message, { code = 'supplement', status } = {}) { super(message); this.name = 'SupplementError'; this.code = code; if (status !== undefined) this.status = status; }
}

// House style for text copied from elsewhere (the demo's vault, the reference file): no em dashes on the page.
export const plain = (v) => String(v ?? '').replace(/\s*\u2014\s*/g, ', ').replace(/\u2013/g, '-');
export const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, max);
export const isDay = (d) => DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

/** Check and tidy what a person typed for one supplement. Throws a SupplementError whose code names the field. */
export function supplement(input = {}) {
  const s = {
    name: clean(input.name, 200).trim(), brand: clean(input.brand, 200).trim(), dose: clean(input.dose, 100).trim(),
    how_often: clean(input.how_often, 40), how_often_note: clean(input.how_often_note, 200).trim(),
    start_date: clean(input.start_date, 10), stop_date: clean(input.stop_date, 10), notes: clean(input.notes, 5000),
    form: clean(input.form, 100).trim(), route: clean(input.route || 'oral', 20), product_id: clean(input.product_id, 80).trim(),
    timing: [...new Set((Array.isArray(input.timing) ? input.timing : String(input.timing ?? '').split(',')).map((t) => clean(t, 20).trim()).filter(Boolean))],
  };
  // The catalogue product this supplement is (design-v2 increment 2): a catalogue id or empty, never free text in a link.
  if (s.product_id && !/^[a-z0-9][a-z0-9-]*$/.test(s.product_id)) throw new SupplementError('Choose the product from the catalogue list, or leave it empty.', { code: 'product_id' });
  if (!ROUTES.includes(s.route)) throw new SupplementError('Choose oral or topical.', { code: 'route' });
  if (s.timing.some((t) => !TIMINGS.includes(t))) throw new SupplementError('Choose the times of day from the list.', { code: 'timing' });
  s.timing = TIMINGS.filter((t) => s.timing.includes(t)).join(',');
  if (!s.name) throw new SupplementError('Give the supplement a name.', { code: 'name' });
  if (!HOW_OFTEN.includes(s.how_often)) throw new SupplementError('Choose how often you take it.', { code: 'how_often' });
  if (s.start_date && !isDay(s.start_date)) throw new SupplementError('Give the start date as a day (YYYY-MM-DD), or leave it empty.', { code: 'start_date' });
  if (s.stop_date && !isDay(s.stop_date)) throw new SupplementError('Give the stop date as a day (YYYY-MM-DD), or leave it empty.', { code: 'stop_date' });
  if (s.start_date && s.stop_date && s.stop_date < s.start_date) throw new SupplementError('The stop date is before the start date.', { code: 'stop_date' });
  return s;
}

/**
 * ingredient(input) -> { nutrient, amount, unit }: one nutrient of one supplement. The amount may be left empty when the
 * label does not show it: it is then flagged in the totals, never guessed.
 */
export function ingredient(input = {}) {
  const i = { nutrient: clean(input.nutrient, 80).trim(), amount: clean(input.amount, 20).trim(), unit: clean(input.unit, 10) };
  if (!i.nutrient) throw new SupplementError('Give each ingredient a name, or remove the row.', { code: 'ingredients' });
  if (i.amount !== '' && !(/^\d+(\.\d+)?$/.test(i.amount) && Number(i.amount) <= 1e7)) throw new SupplementError(`Give the amount of ${i.nutrient} as a number, or leave it empty if the label does not show it.`, { code: 'ingredients' });
  if (!UNITS.includes(i.unit)) throw new SupplementError(`Choose a unit for ${i.nutrient}.`, { code: 'ingredients' });
  return i;
}

/** The reference key for a nutrient name: "Vitamin D" and "vitamin-d" both give "vitamin-d" when the references know it. */
export function nutrientKey(name, refs = {}) {
  const slug = String(name).trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  if (refs[slug]) return slug;
  for (const [k, r] of Object.entries(refs)) if (String(r.label || '').toLowerCase() === String(name).trim().toLowerCase()) return k;
  return slug;
}

/** How often, as a person reads it: "daily", or "daily (with breakfast)". */
export const oftenText = (s) => [s.how_often, s.how_often_note && `(${s.how_often_note})`].filter(Boolean).join(' ');

/** The days each supplement was taken, from the log: Map rowId -> Set of days. */
export function daysTaken(log = []) {
  const m = new Map();
  for (const l of log) {
    if (!isDay(l.date) || !l.supplement_row) continue;
    if (!m.has(l.supplement_row)) m.set(l.supplement_row, new Set());
    m.get(l.supplement_row).add(l.date);
  }
  return m;
}

/** takenOn(log, day) -> Set of supplement row ids ticked for that day. */
export function takenOn(log = [], day) {
  return new Set(log.filter((l) => l.date === day && l.supplement_row).map((l) => l.supplement_row));
}

/**
 * join(rows, log, photos, today) -> supplements, sorted current first, then by name.
 *   rows   the supplements tab: { _row, name, brand, dose, how_often, how_often_note, start_date, stop_date, notes, added_at, updated_at }
 *   log    the log tab: { _row, date, supplement_row, added_at }
 *   photos Drive files with appProperties.spRow naming their supplement
 * A photo whose supplement row is gone is returned in `loose`, so the page can offer to remove it.
 */
export function join(rows = [], log = [], photos = [], today = new Date().toISOString().slice(0, 10), ingredients = []) {
  const days = daysTaken(log);
  const ings = new Map();
  for (const i of ingredients) {
    if (!ings.has(i.supplement_row)) ings.set(i.supplement_row, []);
    ings.get(i.supplement_row).push({ id: i._row, nutrient: i.nutrient, amount: i.amount, unit: i.unit });
  }
  const byRow = new Map();
  for (const p of photos) {
    const r = p.appProperties?.spRow || '';
    if (!byRow.has(r)) byRow.set(r, []);
    byRow.get(r).push(p);
  }
  const ids = new Set(rows.map((r) => r._row));
  const supplements = rows.map((r) => {
    const d = days.get(r._row) ?? new Set();
    return {
      id: r._row, name: r.name, brand: r.brand, dose: r.dose, how_often: r.how_often, how_often_note: r.how_often_note,
      start_date: r.start_date, stop_date: r.stop_date, notes: r.notes, addedAt: r.added_at, updatedAt: r.updated_at,
      form: r.form || '', route: ROUTES.includes(r.route) ? r.route : 'oral',
      product_id: /^[a-z0-9][a-z0-9-]*$/.test(String(r.product_id || '')) ? r.product_id : '', // a hand-edited cell never reaches a link
      timing: String(r.timing || '').split(',').filter((t) => TIMINGS.includes(t)),
      ingredients: ings.get(r._row) ?? [],
      photos: (byRow.get(r._row) ?? []).sort((a, b) => String(a.createdTime).localeCompare(String(b.createdTime))),
      days: d, daysCount: d.size, lastTaken: [...d].sort().pop() || '',
      current: !(r.stop_date && r.stop_date < today),
    };
  });
  const loose = photos.filter((p) => !ids.has(p.appProperties?.spRow || ''));
  return { supplements: sort(supplements), loose };
}

export function sort(list) {
  return [...list].sort((a, b) => Number(b.current) - Number(a.current) || String(a.name).localeCompare(String(b.name), 'en-GB', { sensitivity: 'base' }));
}

/** The supplements a person was taking on a day: started on or before it (or no start) and not stopped before it. */
export function activeOn(list, day) {
  return sort(list.filter((s) => (!s.start_date || s.start_date <= day) && (!s.stop_date || s.stop_date >= day)));
}

/** filter(list, { show: 'current' | 'past' | 'all', text }) */
export function filter(list, { show = 'all', text = '' } = {}) {
  const t = text.trim().toLowerCase();
  return list.filter((s) => (show === 'all' || (show === 'current') === s.current)
    && (!t || [s.name, s.brand, s.dose, s.notes, s.how_often_note, s.form, ...(s.ingredients ?? []).map((i) => i.nutrient)].some((v) => String(v || '').toLowerCase().includes(t))));
}

export function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return MONTHS[m - 1] ? `${MONTHS[m - 1]} ${y}` : ym;
}

/**
 * timeline(list, log) -> [{ month, label, events: [{ date, kind: 'started' | 'stopped', name, id }], taken: [{ id, name, days }] }],
 * newest month first. Events are oldest first within a month; taken counts the days ticked in that month.
 */
export function timeline(list, log = []) {
  const months = new Map();
  const at = (k) => { if (!months.has(k)) months.set(k, { events: [], taken: new Map() }); return months.get(k); };
  const byId = new Map(list.map((s) => [s.id, s]));
  for (const s of list) {
    if (isDay(s.start_date || '')) at(s.start_date.slice(0, 7)).events.push({ date: s.start_date, kind: 'started', name: s.name, id: s.id });
    if (isDay(s.stop_date || '')) at(s.stop_date.slice(0, 7)).events.push({ date: s.stop_date, kind: 'stopped', name: s.name, id: s.id });
  }
  for (const [id, days] of daysTaken(log)) {
    const s = byId.get(id);
    if (!s) continue;
    for (const d of days) {
      const m = at(d.slice(0, 7));
      m.taken.set(id, (m.taken.get(id) ?? 0) + 1);
    }
  }
  return [...months].sort(([a], [b]) => b.localeCompare(a)).map(([month, m]) => ({
    month, label: monthLabel(month),
    events: m.events.sort((a, b) => a.date.localeCompare(b.date) || (a.kind === 'started' ? -1 : 1)),
    taken: [...m.taken].map(([id, days]) => ({ id, name: byId.get(id).name, days })).sort((a, b) => b.days - a.days || a.name.localeCompare(b.name)),
  }));
}

/**
 * totals(list, refs, day) -> the total of each nutrient per day across what is taken on that day, against the named
 * reference set. The same rules as the Supplement Stack vault's scripts/totals.py (vault 59cb6095ad56), stated so anybody
 * can check them:
 *   - only supplements running on that day count (started on or before it, not stopped before it);
 *   - topical supplements contribute nothing;
 *   - only daily and twice-daily supplements are summed; times a day = the number of times of day ticked (at least 1,
 *     at least 2 for twice daily); as needed, weekly and other are listed apart, per serving;
 *   - an ingredient with no amount cannot be summed: it is flagged, never guessed; so is a daily supplement with no
 *     ingredients, and a nutrient given in two different units.
 * Information, not advice: these are sums and comparisons, never a conclusion.
 */
export function totals(list, refs = { nutrients: {} }, day = new Date().toISOString().slice(0, 10)) {
  const R = refs.nutrients ?? {};
  const sums = new Map(), pending = [], notDaily = [], topical = [];
  for (const s of activeOn(list, day)) {
    if (s.route === 'topical') { topical.push(s.name); continue; }
    if (!['daily', 'twice daily'].includes(s.how_often)) { notDaily.push({ name: s.name, how_often: s.how_often, ingredients: s.ingredients ?? [] }); continue; }
    const ings = s.ingredients ?? [];
    if (!ings.length) { pending.push({ name: s.name, why: 'no ingredient amounts recorded yet' }); continue; }
    const n = Math.max(s.how_often === 'twice daily' ? 2 : 1, (s.timing ?? []).length);
    for (const i of ings) {
      if (i.amount === '' || i.amount == null) { pending.push({ name: s.name, why: `${R[nutrientKey(i.nutrient, R)]?.label ?? i.nutrient}: amount not recorded` }); continue; }
      const key = nutrientKey(i.nutrient, R);
      const t = sums.get(key) ?? { unit: i.unit, total: 0, from: [] };
      if (t.unit !== i.unit) { pending.push({ name: s.name, why: `${R[key]?.label ?? i.nutrient}: given in ${unitText(i.unit)}, elsewhere in ${unitText(t.unit)}` }); continue; }
      const amount = Number(i.amount) * n;
      t.total = Math.round((t.total + amount) * 1e6) / 1e6;
      t.from.push({ name: s.name, amount });
      sums.set(key, t);
    }
  }
  const ratio = (a, b) => (b ? Math.round((a / b) * 100) / 100 : null);
  const nutrients = [...sums].map(([key, t]) => {
    const r = R[key] ?? {};
    const sameUnit = !r.unit || r.unit === t.unit;
    return { key, label: r.label ?? key, total: t.total, unit: t.unit, from: t.from, unitDiffers: !sameUnit,
      rni: sameUnit ? r.uk_rni ?? null : null, ul: sameUnit ? r.efsa_ul ?? null : null, rniSource: r.rni_source ?? '', ulSource: r.ul_source ?? '',
      xRni: sameUnit ? ratio(t.total, r.uk_rni) : null, xUl: sameUnit ? ratio(t.total, r.efsa_ul) : null };
  }).sort((a, b) => a.label.localeCompare(b.label, 'en-GB'));
  return { referenceSet: refs.reference_set ?? '', nutrients, pending, notDaily, topical, complete: pending.length === 0 };
}

/** The last n days up to and including `day`, oldest first (YYYY-MM-DD). */
export function lastDays(day, n) {
  const t = Date.parse(`${day}T00:00:00Z`);
  return Array.from({ length: n }, (_, i) => new Date(t - (n - 1 - i) * 86400000).toISOString().slice(0, 10));
}

export function size(bytes) {
  if (bytes == null || !Number.isFinite(bytes)) return '';
  if (bytes < 1024) return `${bytes} bytes`;
  const u = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024, i = 0;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${u[i]}`;
}

// Only https links to Google Drive or Docs become hrefs (from Metrics; cl-1.google.dev gen 4, review of 7551283, N1).
export function driveLink(url) {
  try { const u = new URL(url); return u.protocol === 'https:' && ['drive.google.com', 'docs.google.com'].includes(u.hostname) ? u.href : null; } catch { return null; }
}

// The type a photo opened in the demo is shown with (from Metrics; cl-1.security.semgrep, MET-1): only types a
// browser shows without running anything on this origin; SVG and the rest are offered as a download instead.
export function safeOpenType(type) {
  const t = String(type || '').toLowerCase().split(';')[0].trim();
  if (t === 'image/svg+xml') return 'application/octet-stream';
  if (/^(image|video|audio)\/[a-z0-9.+-]+$/.test(t) || t === 'application/pdf' || t === 'text/plain') return t;
  return 'application/octet-stream';
}
