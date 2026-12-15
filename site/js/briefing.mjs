// briefing.mjs: the expert briefing (design-v2 increment 2). From a person's own record it makes a short, factual
// summary to take to a GP, pharmacist or other qualified person, to read in five to ten minutes (Dinis, 14 Dec 2026,
// guidance file: "prepare material to brief experts"). It states only what the record and the reference values say:
// no advice, no opinion, no evidence claims; gaps are listed plainly. Pure functions; the page renders the result.
import { totals, activeOn, oftenText, plain } from './supplements.mjs';

/**
 * briefing(list, refs, catalogue, day) -> {
 *   day, referenceSet,
 *   taking: [{ name, dose, often, form, route, since, product: { id, name } | null }],
 *   atOrOverUl: [{ label, total, unit, ul, xUl, from }],   // daily total at or above the EFSA tolerable upper intake level
 *   nutrients: [...totals().nutrients],                       // every nutrient, as the totals table shows it
 *   gaps: [string]                                            // what is not known, said plainly
 * }
 */
export function briefing(list = [], refs = { nutrients: {} }, catalogue = { products: [] }, day = new Date().toISOString().slice(0, 10)) {
  const products = new Map((catalogue.products ?? []).map((p) => [p.id, p]));
  const current = activeOn(list, day);
  const t = totals(list, refs, day);
  const taking = current.map((s) => ({
    name: s.name, dose: s.dose || '', often: oftenText(s), form: s.form || '', route: s.route || 'oral', since: s.start_date || '',
    product: products.has(s.product_id) ? { id: s.product_id, name: products.get(s.product_id).name } : null,
  }));
  const atOrOverUl = t.nutrients.filter((n) => !n.unitDiffers && n.xUl != null && n.xUl >= 1)
    .map((n) => ({ label: plain(n.label), total: n.total, unit: n.unit, ul: n.ul, xUl: n.xUl, from: n.from.map((f) => f.name) }));
  const gaps = [
    ...t.pending.map((p) => `${p.name}: ${p.why}`),
    ...taking.filter((s) => !s.product).map((s) => `${s.name}: not linked to a catalogue product, so its full formulation is not shown`),
    ...t.nutrients.filter((n) => n.unitDiffers).map((n) => `${plain(n.label)}: recorded in a different unit from the reference, not compared`),
    'Recalls for these products have not been checked yet.',
    'Evidence for each ingredient has not been reviewed yet; this briefing makes no claim about benefit or harm.',
  ];
  return { day, referenceSet: plain(t.referenceSet), taking, atOrOverUl, nutrients: t.nutrients, gaps };
}

const num = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));
const u = (x) => (x === 'ug' ? 'µg' : x);

/** briefingText(b) -> plain text of the briefing, to copy into a message or print. */
export function briefingText(b) {
  const lines = [`Supplements briefing for ${b.day}`, 'From my own record. Information, not medical advice: please check it with me.', ''];
  lines.push(`What I take (${b.taking.length}):`);
  for (const s of b.taking) lines.push(`- ${[s.name, s.dose, s.often, s.form, s.route === 'topical' ? 'topical' : '', s.since && `since ${s.since}`].filter(Boolean).join('; ')}`);
  lines.push('', `Daily totals at or above the EFSA tolerable upper intake level (${b.referenceSet || 'reference values not loaded'}):`);
  // SUP-7: without reference values nothing was compared; never say "none" then.
  if (!b.referenceSet) lines.push('- not compared: reference values not loaded');
  else if (!b.atOrOverUl.length) lines.push('- none');
  for (const n of b.atOrOverUl) lines.push(`- ${n.label}: ${num(n.total)} ${u(n.unit)} a day, ${n.xUl}× the UL of ${num(n.ul)} ${u(n.unit)} (from ${n.from.join(', ')})`);
  lines.push('', 'Not known yet:');
  for (const g of b.gaps) lines.push(`- ${g}`);
  return lines.join('\n');
}
