// demo-data.mjs: the demo's supplements, from the Supplement Stack vault (https://sgit.ai/demos/vaults/supplement-stack/,
// commit 59cb6095ad56, v0.1.1): a real regimen its owner published on purpose with a read key, with a label photograph
// for each product. Dinis, 14 Dec 2026, in this site's keeper's session: make it the demo (Site__Agent__Conductor
// site/factory/dinis-cruz/cl-1/health.supplements/decisions.md). The vault's regimen.json and label photos are copied
// unchanged into site/demo/supplement-stack/; this module only maps its fields onto this site's. Pure: no requests.
import { TIMINGS, nutrientKey, plain } from './supplements.mjs';

const OFTEN = { daily: 'daily', 'twice-daily': 'twice daily', weekly: 'weekly', 'as-needed': 'as needed' };

/** fromVault(regimen, refs) -> [{ supplement, ingredients, labelImage }] in the vault's order. */
export function fromVault(regimen, refs = { nutrients: {} }) {
  const R = refs.nutrients ?? {};
  return (regimen.products ?? []).map((p) => {
    const how = OFTEN[p.frequency] ?? 'other';
    return {
      supplement: {
        name: plain(p.name), brand: '', dose: plain(p.dose), form: plain(p.form), route: p.route === 'topical' ? 'topical' : 'oral',
        product_id: String(p.id ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), // the catalogue id (tools/catalogue.mjs slug)
        how_often: how, how_often_note: how === 'other' ? String(p.frequency ?? '') : '',
        timing: (p.timing ?? []).filter((t) => TIMINGS.includes(t)),
        start_date: p.since ?? '', stop_date: '',
        notes: [p.notes, p.extraction, p.purpose && `Group: ${p.purpose}.`].filter(Boolean).map(plain).join('\n\n'),
      },
      ingredients: (p.ingredients ?? []).map((i) => ({
        nutrient: R[nutrientKey(i.nutrient, R)]?.label ?? i.nutrient,
        amount: i.amount == null ? '' : String(i.amount), unit: i.unit,
      })),
      labelImage: p.label_image ?? '',
    };
  });
}
