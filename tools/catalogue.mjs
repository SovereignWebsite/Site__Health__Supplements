// catalogue.mjs: build the public catalogue (Supplements v2, increment 1; design-v2.md in the keeper's area,
// Site__Agent__Conductor site/factory/dinis-cruz/cl-1/health.supplements/). From data already in this site:
//   site/demo/supplement-stack/regimen.json   the Supplement Stack vault's products (published by its owner; notes left out)
//   site/data/uk-eu-reference-values.json     UK RNI and EFSA UL, named and dated
// it writes, all public, no personal data, every value with its provenance (Dinis, 14 Dec 2026, guidance file,
// principles 10 and 11: "make it super easy for agents to find the data we have collected and have mapped the
// provenance ... for each product ... all ingredients and formulations"):
//   site/data/catalogue/index.json, products/<id>.json, ingredients/<id>.json   (JSON for agents)
//   site/products/index.html, site/products/<id>/index.html                       (pages for people)
//   site/ingredients/index.html, site/ingredients/<id>/index.html
// Run: node tools/catalogue.mjs   (tests/catalogue.test.mjs checks the committed files equal what this writes)
import { readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = 'https://supplements.health.sovereignweb.site';
const VAULT = { name: 'Supplement Stack vault', url: 'https://sgit.ai/demos/vaults/supplement-stack/index.html', commit: '59cb6095ad56', version: 'v0.1.1' };
const plain = (v) => String(v ?? '').replace(/\s*—\s*/g, ', ').replace(/–/g, '-');
const esc = (v) => plain(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unitText = (u) => (u === 'ug' ? 'µg' : u);
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
// SUP-5 (cl-1.security.semgrep): every value that reaches a path or HTML is checked or escaped. Ids and photo paths
// must already be safe (a build error, not a silent rewrite, so no URL changes under anyone); amounts must be numbers.
const safeId = (id, what) => { if (!/^[a-z0-9][a-z0-9_-]*$/.test(String(id))) throw new Error(`catalogue: unsafe ${what} id ${JSON.stringify(id)}`); return id; };
const safePhoto = (p) => { if (p != null && !/^\/demo\/supplement-stack\/(?:[A-Za-z0-9_-]+\/)?[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(p)) throw new Error(`catalogue: unsafe photo path ${JSON.stringify(p)}`); return p; };
const safeAmount = (a) => { if (a != null && !(typeof a === 'number' && Number.isFinite(a))) throw new Error(`catalogue: amount not a number ${JSON.stringify(a)}`); return a; };

export function build(root = ROOT) {
  const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
  const regimen = read('site/demo/supplement-stack/regimen.json');
  const refs = read('site/data/uk-eu-reference-values.json');
  const R = refs.nutrients;
  const refProv = { source: 'reference file', file: '/data/uk-eu-reference-values.json', from: VAULT, transcription_note: plain(refs.transcription_note) };

  const products = regimen.products.map((p) => {
    const photo = safePhoto(p.label_image ? `/demo/supplement-stack/${p.label_image}` : null);
    const prov = { source: 'label or listing photo', file: photo, read_by: 'a model, from the listing photo (as the vault records); not yet checked against the physical pack', date_read: regimen.updated, from: VAULT };
    return {
      // A catalogue, not anyone's stack (conductor gen 2, 15 Dec 01:17Z): no frequency, timing or start date, only what the product is.
      id: safeId(slug(p.id), 'product'), name: plain(p.name), form: plain(p.form), serving: plain(p.dose), route: p.route,
      label_photo: photo,
      ingredients: p.ingredients.map((i) => ({
        ingredient: safeId(i.nutrient, 'ingredient'), name: R[i.nutrient]?.label ?? i.nutrient, amount: safeAmount(i.amount), unit: i.unit,
        ...(i.amount == null ? { gap: 'amount not legible or not on the captured photo' } : {}),
        provenance: prov,
      })),
      ingredients_complete: p.ingredients.length > 0 && p.ingredients.every((i) => i.amount != null),
      gaps: [
        ...(p.ingredients.length ? [] : ['no ingredient panel captured yet']),
        ...p.ingredients.filter((i) => i.amount == null).map((i) => `${R[i.nutrient]?.label ?? i.nutrient}: amount not captured`),
        'other ingredients (excipients) not captured yet', 'recalls not yet checked', 'where to buy not yet recorded',
      ],
      provenance: prov,
    };
  });

  const ingredients = Object.entries(R).map(([id, r]) => ({
    id: safeId(id, 'ingredient'), name: plain(r.label), unit: r.unit,
    reference: {
      uk_rni: r.uk_rni ?? null, uk_rni_source: plain(r.rni_source ?? ''), efsa_ul: r.efsa_ul ?? null, efsa_ul_source: plain(r.ul_source ?? ''),
      ...(r.ul_scope ? { ul_scope: r.ul_scope } : {}), set: plain(refs.reference_set), provenance: refProv,
    },
    in_products: products.filter((p) => p.ingredients.some((i) => i.ingredient === id)).map((p) => p.id),
    evidence: { status: 'not yet reviewed', note: 'Evidence (scientific, traditional use, none) is to be added with citations and reviewed by the supplements cell.' },
  }));

  const index = {
    about: 'The Supplements public catalogue: products on the market with their full formulation, and ingredients with UK reference values. Every value carries its provenance; gaps are stated. Information, not medical advice. No personal data.',
    site: SITE, updated: regimen.updated, licence: 'see /terms/',
    products: products.map((p) => ({ id: p.id, name: p.name, json: `/data/catalogue/products/${p.id}.json`, page: `/products/${p.id}/` })),
    ingredients: ingredients.map((i) => ({ id: i.id, name: i.name, json: `/data/catalogue/ingredients/${i.id}.json`, page: `/ingredients/${i.id}/` })),
  };
  return { products, ingredients, index, pages: pages(root, products, ingredients) };
}

function pages(root, products, ingredients) {
  const shell = readFileSync(join(root, 'site/privacy/index.html'), 'utf8');
  const a = shell.indexOf('<main id="main" class="doc">'), b = shell.indexOf('</main>') + '</main>'.length;
  const page = (path, title, desc, json, body) => {
    const depth = path.split('/').filter(Boolean).length;
    const up = '../'.repeat(depth);
    // Only the shell is rewritten (SUP-3); the body's links are written for its own depth. Every replacement uses a
    // function (no $ patterns, SUP-4) and must match the expected number of times, so a wording change in the
    // privacy page fails the build instead of leaving a wrong title or canonical.
    const sub = (text, re, fn, want) => {
      let n = 0;
      const t = text.replace(re, (...m) => { n += 1; return fn(...m); });
      if (want === '+' ? n < 1 : n !== want) throw new Error(`catalogue shell: ${re} matched ${n} times on ${path}`);
      return t;
    };
    const fix = (h, part) => {
      h = sub(h, /Privacy · Supplements/g, () => esc(title), part === 'head' ? 3 : 0);
      h = sub(h, /What Supplements stores, where, and how to delete it: your data stays in your own Google Drive\./g, () => esc(desc), part === 'head' ? 3 : 0);
      h = sub(h, /https:\/\/supplements\.health\.sovereignweb\.site\/privacy\//g, () => `${SITE}/${path}`, part === 'head' ? 2 : 0);
      h = h.replace(' aria-current="page"', () => '');
      // SN-R2: the two list pages mark their own item in the local menu (the shell's mark is on Privacy).
      if (part === 'head' && (path === 'products/' || path === 'ingredients/')) h = sub(h, new RegExp(`<a href="/${path}">`, 'g'), () => `<a href="/${path}" aria-current="page">`, 1);
      h = sub(h, /(href|src)="\.\.\//g, (_, attr) => `${attr}="${up}`, '+');
      if (part === 'head' && json) h = sub(h, /<link rel="canonical"/g, () => `<link rel="alternate" type="application/json" href="${up}${json.replace(/^\//, '')}">\n<link rel="canonical"`, 1);
      return h;
    };
    const h = fix(shell.slice(0, a), 'head') + body + fix(shell.slice(b), 'tail');
    return { path: `site/${path}index.html`, html: h };
  };
  const doc = (eyebrow, h1, lede, inner) => `<main id="main" class="doc">
  <div class="doc-head">
    <p class="eyebrow">${eyebrow}</p>
    <h1>${esc(h1)}</h1>
    <p class="lede">${lede}</p>
    <p class="doc-note">Information, not medical advice. Take this to a qualified person before you start, stop or change a supplement.</p>
  </div>
  <div class="doc-body single">
    <div class="prose">
${inner}
    </div>
  </div>
</main>`;
  const amt = (i) => (i.amount == null ? 'not captured' : `${i.amount} ${esc(unitText(i.unit))}`);
  const out = [];
  out.push(page('products/', 'Products · Supplements', 'Supplements on the market, each with its full formulation and where every value came from.', '/data/catalogue/index.json',
    doc('Catalogue', 'Products', 'Each product with its ingredients per serving and where every value came from. Gaps are said plainly.',
      `      <ul>\n${products.map((p) => `        <li><a href="${p.id}/">${esc(p.name)}</a> (${esc(p.form)}; ${p.ingredients_complete ? 'formulation captured' : 'formulation incomplete'})</li>`).join('\n')}\n      </ul>\n      <p>For agents: <a href="../data/catalogue/index.json">the catalogue index as JSON</a>.</p>`)));
  for (const p of products) {
    const rows = p.ingredients.map((i) => `          <tr><th scope="row"><a href="../../ingredients/${i.ingredient}/">${esc(i.name)}</a></th><td>${amt(i)}</td></tr>`).join('\n');
    out.push(page(`products/${p.id}/`, `${p.name} · Supplements`, `Formulation and provenance of ${p.name}: ingredients per serving and where each value came from.`, `/data/catalogue/products/${p.id}.json`,
      doc('Product', p.name, `${esc(p.form)}. Route: ${esc(p.route)}. Amounts below are per serving: ${esc(p.serving)}.`,
        `      <h2 id="formulation">Ingredients per serving</h2>
${p.ingredients.length ? `      <div class="table-wrap"><table class="plain-table">\n        <thead><tr><th scope="col">Ingredient</th><th scope="col">Amount</th></tr></thead>\n        <tbody>\n${rows}\n        </tbody>\n      </table></div>` : '      <p>No ingredient panel has been captured yet.</p>'}
      <h2 id="provenance">Where this came from</h2>
      <p>Read ${esc(p.provenance.read_by)}, on ${esc(p.provenance.date_read)}, from the <a href="${VAULT.url}">${VAULT.name}</a> (commit ${VAULT.commit}).${p.label_photo ? ` The photo: <a href="../..${esc(p.label_photo)}">${esc(p.label_photo.split('/').pop())}</a>.` : ''}</p>
      <h2 id="gaps">What is not known yet</h2>
      <ul>\n${p.gaps.map((g) => `        <li>${esc(g)}</li>`).join('\n')}\n      </ul>
      <p>For agents: <a href="../../data/catalogue/products/${p.id}.json">this product as JSON</a>, with the provenance of every value.</p>`)));
  }
  out.push(page('ingredients/', 'Ingredients · Supplements', 'Ingredients with UK reference values and the products that contain them.', '/data/catalogue/index.json',
    doc('Catalogue', 'Ingredients', 'Each ingredient with its UK reference values, their sources, and the products that contain it.',
      `      <ul>\n${ingredients.map((i) => `        <li><a href="${i.id}/">${esc(i.name)}</a>${i.in_products.length ? ` (in ${i.in_products.length} ${i.in_products.length === 1 ? 'product' : 'products'})` : ''}</li>`).join('\n')}\n      </ul>`)));
  const byId = new Map(products.map((p) => [p.id, p]));
  for (const i of ingredients) {
    const r = i.reference;
    out.push(page(`ingredients/${i.id}/`, `${i.name} · Supplements`, `${i.name}: UK reference values with sources, and the products that contain it.`, `/data/catalogue/ingredients/${i.id}.json`,
      doc('Ingredient', i.name, `UK reference values with their sources, and the products in this catalogue that contain ${esc(i.name)}.`,
        `      <h2 id="reference">Reference values</h2>
      <ul>
        <li>UK reference nutrient intake (RNI): ${r.uk_rni != null ? `${esc(r.uk_rni)} ${esc(unitText(i.unit))}` : 'none'}${r.uk_rni_source ? ` (${esc(r.uk_rni_source)})` : ''}</li>
        <li>EFSA tolerable upper intake level (UL): ${r.efsa_ul != null ? `${esc(r.efsa_ul)} ${esc(unitText(i.unit))}` : 'none'}${r.efsa_ul_source ? ` (${esc(r.efsa_ul_source)})` : ''}</li>
      </ul>
      <p>Reference set: ${esc(r.set)}. Transcribed from public sources; check a value against its source before relying on it.</p>
      <h2 id="products">In these products</h2>
${i.in_products.length ? `      <ul>\n${i.in_products.map((id) => `        <li><a href="../../products/${id}/">${esc(byId.get(id).name)}</a></li>`).join('\n')}\n      </ul>` : '      <p>None in this catalogue yet.</p>'}
      <h2 id="evidence">Evidence</h2>
      <p>Not yet reviewed. Evidence (scientific with citations, traditional use, or none) is to be added and reviewed; until then this page makes no claim.</p>
      <p>For agents: <a href="../../data/catalogue/ingredients/${i.id}.json">this ingredient as JSON</a>.</p>`)));
  }
  return out;
}

export function write(root = ROOT) {
  const { products, ingredients, index, pages: ps } = build(root);
  for (const d of ['site/data/catalogue', 'site/products', 'site/ingredients']) if (existsSync(join(root, d))) rmSync(join(root, d), { recursive: true });
  const put = (p, s) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), s); };
  put('site/data/catalogue/index.json', JSON.stringify(index, null, 1) + '\n');
  for (const p of products) put(`site/data/catalogue/products/${p.id}.json`, JSON.stringify(p, null, 1) + '\n');
  for (const i of ingredients) put(`site/data/catalogue/ingredients/${i.id}.json`, JSON.stringify(i, null, 1) + '\n');
  for (const pg of ps) put(pg.path, pg.html);
  return { products: products.length, ingredients: ingredients.length, pages: ps.length };
}

if (import.meta.url === `file://${process.argv[1]}`) console.log(write());
