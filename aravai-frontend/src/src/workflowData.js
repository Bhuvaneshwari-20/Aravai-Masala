import api from './api';
import { toProduce, packsKg, normalizeReq } from './salesRequirements';

// ---------------------------------------------------------------------------------------------
// Sales -> Production workflow (frontend side). READ-ONLY: this file only reads existing APIs and derives
// statuses for display. Nothing here creates an Indent, Quotation, PO, GRN, Batch or Delivery:
// every one of those is still a manual action of the user in its own screen.
//
// APIs used (all already used by other screens):
//   GET /sales/production-requirements   sales lines: required, stock, shortage, batches, packed
//   GET /sales/lookups                   finished goods stock per SKU (skus[])
//   GET /materials                       raw material stock (current_stock, unit)
//   GET /recipes, /recipes/:id           recipe materials with quantity_kg
//   GET /indents, /indents/:id           indent status + materials
//   GET /quotations                      quotation status per indent
//   GET /purchase-orders                 PO status per indent
//   GET /batches                         current stage of each batch
//   GET /sales/deliveries(+/pending-invoices)  delivery status
// ---------------------------------------------------------------------------------------------
const n = (v) => Number(v) || 0;
export const r3 = (x) => Math.round(n(x) * 1000) / 1000;
const up = (s) => String(s || '').toUpperCase();

// every page of a list endpoint (the lists page by 20 unless a limit is sent)
export async function listAll(path, params = {}, maxPages = 5) {
  const out = [];
  for (let page = 1; page <= maxPages; page += 1) {
    const d = (await api.get(path, { params: { ...params, page, limit: 100 } })).data.data;
    const items = Array.isArray(d) ? d : d.items || [];
    out.push(...items);
    if (Array.isArray(d) || !d.total_pages || page >= d.total_pages) break;
  }
  return out;
}

// latest active recipe of a product with its materials (null = no recipe)
export async function fetchRecipe(productId) {
  const l = (await api.get('/recipes', { params: { product_id: productId, active: 'true', limit: 1 } })).data.data.items;
  if (!l || !l.length) return null;
  return (await api.get(`/recipes/${l[0].id}`)).data.data;
}

const stockKg = (m) => n(m.current_stock) / (up(m.unit) === 'GRAM' ? 1000 : 1);

// ---------------------------------------------------------------------------------------------
// Raw material check of one sales line: recipe quantities are the proportions of the recipe,
// scaled to the kg that still has to be put into batches (shortage packs x pack weight).
//   required  = kg to produce x (recipe qty of the material / total recipe qty)
//   available = live stock of the material
//   shortage  = what is missing
// ---------------------------------------------------------------------------------------------
export function materialCheck(req, recipe, stockById) {
  const packs = toProduce(req);
  const kg = packsKg(req, packs);
  if (packs <= 0) return { packs, kg, rows: [], state: 'NONE' };
  if (!recipe || !(recipe.ingredients || []).length) return { packs, kg, rows: [], state: 'NO_RECIPE' };
  const total = recipe.ingredients.reduce((a, i) => a + n(i.quantity_kg), 0);
  if (!(total > 0)) return { packs, kg, rows: [], state: 'NO_RECIPE' };
  const rows = recipe.ingredients.map((i) => {
    const m = stockById[i.material_id];
    const required = r3((kg * n(i.quantity_kg)) / total);
    const available = m ? r3(stockKg(m)) : 0;
    return {
      material_id: i.material_id, name: i.material_name, required, available,
      shortage: r3(Math.max(required - available, 0)), unit: m ? up(m.unit) : 'KG',
    };
  });
  return { packs, kg, rows, state: rows.some((r) => r.shortage > 0) ? 'SHORT' : 'OK' };
}

// stock is shared by all lines: total missing quantity per material over every line that still has to be produced
export function totalShortage(lines) {
  const need = {};
  lines.forEach((l) => (l.check.rows || []).forEach((r) => {
    const c = need[r.material_id] || (need[r.material_id] = { material_id: r.material_id, name: r.name, required: 0, available: r.available, unit: r.unit });
    c.required = r3(c.required + r.required);
  }));
  return Object.values(need).map((c) => ({ ...c, shortage: r3(Math.max(c.required - c.available, 0)) })).filter((c) => c.shortage > 0);
}

// ---------------------------------------------------------------------------------------------
// Production stages in the order of the factory
// ---------------------------------------------------------------------------------------------
export const STAGES = [
  { key: 'BATCHING', label: 'Batching' }, { key: 'FILTERING', label: 'Filtering' }, { key: 'ROASTING', label: 'Roasting' },
  { key: 'GRINDING', label: 'Grinding' }, { key: 'BLENDING', label: 'Blending' }, { key: 'PACKING', label: 'Packing' },
];
const stageIndex = (s) => {
  const k = up(s);
  if (k.includes('FILTER')) return 1;
  if (k.includes('ROAST')) return 2;
  if (k.includes('GRIND')) return 3;
  if (k.includes('BLEND')) return 4;
  if (k.includes('PACK')) return 5;
  if (k.includes('BATCH')) return 0;
  return -1;
};
// state of each of the 6 stages for one batch: done | active | pending
export function batchStages(b, packedAll) {
  if (!b) return STAGES.map((s) => ({ ...s, state: 'pending' }));
  const finished = up(b.status) === 'COMPLETED' || up(b.current_stage) === 'COMPLETED';
  const cur = stageIndex(b.current_stage);
  return STAGES.map((s, i) => {
    if (packedAll) return { ...s, state: 'done' };
    if (finished) return { ...s, state: i === 5 ? 'active' : 'done' };   // production finished: only packing is left
    if (cur < 0) return { ...s, state: i === 0 ? 'done' : 'pending' };
    if (i < cur) return { ...s, state: 'done' };
    if (i === cur) return { ...s, state: 'active' };
    return { ...s, state: 'pending' };
  });
}

// ---------------------------------------------------------------------------------------------
// Load everything the workflow page shows. Only the sales requirements are essential; every other source is optional
// (a user without that permission simply sees fewer details, and `notes` says which part is missing).
// ---------------------------------------------------------------------------------------------
export async function loadWorkflow() {
  const notes = [];
  const opt = async (label, fn, fallback) => {
    try { return await fn(); } catch (e) { notes.push(label); return fallback; }
  };

  const requirements = ((await api.get('/sales/production-requirements')).data.data.items || []).map(normalizeReq);

  const [skus, materials, batches, indents, quotations, pos, deliveries, pending] = await Promise.all([
    opt('finished goods stock', async () => (await api.get('/sales/lookups')).data.data.skus || [], []),
    opt('raw material stock', () => listAll('/materials', { active: 'true' }), []),
    opt('batch stages', () => listAll('/batches', {}, 3), []),
    opt('indents', () => listAll('/indents', {}, 2), []),
    opt('quotations', async () => (await api.get('/quotations')).data.data.items || [], []),
    opt('purchase orders', async () => (await api.get('/purchase-orders')).data.data.items || [], []),
    opt('deliveries', async () => (await api.get('/sales/deliveries', { params: { limit: 100, page: 1 } })).data.data.items || [], []),
    opt('pending deliveries', async () => (await api.get('/sales/deliveries/pending-invoices')).data.data.items || [], []),
  ]);

  const stockById = {};
  materials.forEach((m) => { stockById[m.id] = m; });
  const skuById = {};
  skus.forEach((x) => { skuById[x.packing_rate_id] = x; });
  const batchById = {};
  batches.forEach((b) => { batchById[b.id] = b; });

  // recipes of the products that still need production (one request per product)
  const needing = requirements.filter((r) => toProduce(r) > 0);
  const recipes = {};
  await Promise.all([...new Set(needing.map((r) => r.product_id))].map(async (pid) => {
    recipes[pid] = await opt('recipes', () => fetchRecipe(pid), null);
  }));

  // which indent carries which material (details of the live indents only)
  const live = indents.filter((i) => !['REJECTED', 'CANCELLED'].includes(up(i.status))).slice(0, 30);
  const indentMaterials = {};   // material_id -> latest live indent
  await Promise.all(live.map(async (i) => {
    const d = await opt('indent materials', async () => (await api.get(`/indents/${i.id}`)).data.data, null);
    if (d) i.items = d.items || [];
  }));
  live.forEach((i) => (i.items || []).forEach((it) => {
    const cur = indentMaterials[it.material_id];
    if (!cur || n(i.id) > n(cur.id)) indentMaterials[it.material_id] = i;
  }));
  const byIndent = (list) => {
    const m = {};
    list.forEach((x) => {
      [x.indent_id, x.indent_no].filter((k) => k !== undefined && k !== null).forEach((k) => {
        const cur = m[k];
        if (!cur || n(x.id) > n(cur.id)) m[k] = x;
      });
    });
    return m;
  };
  const quoByIndent = byIndent(quotations.filter((x) => up(x.status) !== 'CANCELLED'));
  const poByIndent = byIndent(pos.filter((x) => up(x.status) !== 'CANCELLED'));

  const delByInvoice = {};
  deliveries.forEach((d) => { (delByInvoice[d.invoice_no] || (delByInvoice[d.invoice_no] = [])).push(d); });
  const pendByInvoice = {};
  pending.forEach((p) => { pendByInvoice[p.invoice_no] = p; });

  const lines = requirements.map((r) => {
    const recipe = recipes[r.product_id] || null;
    const check = materialCheck(r, recipe, stockById);
    const procurement = {};
    check.rows.filter((m) => m.shortage > 0 || indentMaterials[m.material_id]).forEach((m) => {
      const indent = indentMaterials[m.material_id] || null;
      const quotation = indent ? quoByIndent[indent.id] || quoByIndent[indent.indent_no] || null : null;
      const po = indent ? poByIndent[indent.id] || poByIndent[indent.indent_no] || null : null;
      procurement[m.material_id] = { indent, quotation, po };
    });
    const fg = skuById[r.packing_rate_id] || null;
    const batchesOf = (r.batches || []).map((b) => ({ ...b, info: batchById[b.batch_id] || null }));
    return {
      req: r, recipe, check, procurement, fg, batches: batchesOf,
      pendingDelivery: pendByInvoice[r.invoice_no] || null,
      deliveries: delByInvoice[r.invoice_no] || [],
    };
  });

  return { lines, skus, notes: [...new Set(notes)], loadedAt: new Date() };
}

// ---------------------------------------------------------------------------------------------
// Status of one line: seven steps from Sales Entry to Delivery.
// state: done | active | blocked | pending | na
// ---------------------------------------------------------------------------------------------
const delivered = (d) => up(d.status) === 'DELIVERED';
const inTransit = (d) => !['DELIVERED', 'CANCELLED'].includes(up(d.status));

export function procurementSummary(line) {
  const short = line.check.rows.filter((r) => r.shortage > 0);
  const all = Object.values(line.procurement);
  const pick = (k) => (short.length ? short : line.check.rows).map((r) => line.procurement[r.material_id]).filter(Boolean).map((p) => p[k]);
  const indents = pick('indent').filter(Boolean);
  const quos = pick('quotation').filter(Boolean);
  const pos = pick('po').filter(Boolean);
  const pendingStatus = (arr, ok) => (arr.length ? (arr.every((x) => ok.includes(up(x.status))) ? 'DONE' : 'OPEN') : 'NONE');
  return {
    short, any: all.length > 0,
    indent: { state: pendingStatus(indents, ['APPROVED']), items: indents },
    quotation: { state: pendingStatus(quos, ['APPROVED']), items: quos },
    po: { state: indents.length && pos.length ? 'DONE' : 'NONE', items: pos },
    // GRN: the material is back in stock after a PO existed
    grn: { state: short.length === 0 && pos.length > 0 ? 'DONE' : pos.length > 0 ? 'WAITING' : 'NONE' },
  };
}

export function buildSteps(line) {
  const r = line.req;
  const shortage = n(r.shortage_packs);
  const left = toProduce(r);
  const batched = n(r.batched_packs);
  const packed = n(r.packed_packs);
  const needsProduction = shortage > 0;
  const short = line.check.rows.filter((m) => m.shortage > 0);
  const proc = procurementSummary(line);
  const dels = line.deliveries;
  const allDelivered = dels.length > 0 && dels.some(delivered) && !line.pendingDelivery;
  const stockReady = !needsProduction || packed >= shortage;

  const steps = [];
  steps.push({ key: 'sales', label: 'Sales Entry', state: 'done', text: r.invoice_no || 'Saved' });
  steps.push({
    key: 'stock', label: 'FG Stock', state: needsProduction ? 'blocked' : 'done',
    text: needsProduction ? `Short ${shortage} packs` : 'Stock available',
  });

  // raw materials
  let rm;
  if (!needsProduction) rm = { state: 'na', text: 'Not needed' };
  else if (left <= 0) rm = { state: 'done', text: 'Issued to batch' };
  else if (line.check.state === 'NO_RECIPE') rm = { state: 'blocked', text: 'No recipe' };
  else if (short.length) rm = { state: 'blocked', text: `${short.length} short` };
  else rm = { state: 'done', text: 'Sufficient' };
  steps.push({ key: 'raw', label: 'Raw Material', ...rm });

  // purchase (manual): only while materials are missing, or when a purchase already exists
  let pr;
  if (!needsProduction || (left <= 0 && !proc.any)) pr = { state: 'na', text: 'Not needed' };
  else if (!proc.any && !short.length) pr = { state: 'na', text: 'Not needed' };
  else if (proc.grn.state === 'DONE') pr = { state: 'done', text: 'GRN received' };
  else if (proc.po.state === 'DONE') pr = { state: 'active', text: 'Awaiting GRN' };
  else if (proc.quotation.state === 'DONE') pr = { state: 'active', text: 'Create PO' };
  else if (proc.indent.state === 'DONE') pr = { state: 'active', text: 'Quotation pending' };
  else if (proc.indent.state === 'OPEN') pr = { state: 'active', text: 'Indent pending approval' };
  else pr = { state: 'blocked', text: 'Indent not created' };
  steps.push({ key: 'purchase', label: 'Purchase', ...pr });

  // production
  let pd;
  if (!needsProduction) pd = { state: 'na', text: 'Not needed' };
  else if (packed >= shortage) pd = { state: 'done', text: 'Produced' };
  else if (batched >= shortage) pd = { state: 'active', text: `${batched}/${shortage} packs batched` };
  else if (batched > 0) pd = { state: 'active', text: `${batched}/${shortage} packs batched` };
  else if (short.length || line.check.state === 'NO_RECIPE') pd = { state: 'pending', text: 'Waiting for material' };
  else pd = { state: 'pending', text: 'Ready to batch' };
  steps.push({ key: 'production', label: 'Production', ...pd });

  // packing -> finished goods stock
  let pk;
  if (!needsProduction) pk = { state: 'na', text: 'Not needed' };
  else if (packed >= shortage) pk = { state: 'done', text: `${packed} packs in stock` };
  else if (packed > 0) pk = { state: 'active', text: `${packed}/${shortage} packed` };
  else pk = { state: 'pending', text: 'Not packed' };
  steps.push({ key: 'packing', label: 'Packing', ...pk });

  // delivery (manual)
  let dv;
  if (allDelivered) dv = { state: 'done', text: 'Delivered' };
  else if (dels.some(inTransit) ) dv = { state: 'active', text: 'In transit' };
  else if (stockReady) dv = { state: 'active', text: 'Ready to deliver' };
  else dv = { state: 'pending', text: 'Waiting for stock' };
  steps.push({ key: 'delivery', label: 'Delivery', ...dv });

  return steps;
}

// one headline for the card: what must happen next
export function headline(steps) {
  const by = Object.fromEntries(steps.map((s) => [s.key, s]));
  if (by.delivery.state === 'done') return { tone: 'ok', text: 'Delivered' };
  if (by.delivery.text === 'In transit') return { tone: 'info', text: 'Delivery in transit' };
  if (by.raw.state === 'blocked') return { tone: 'danger', text: by.raw.text === 'No recipe' ? 'Recipe missing' : 'Raw material shortage' };
  if (by.purchase.state === 'active' && by.production.state === 'pending') return { tone: 'warn', text: by.purchase.text };
  if (by.production.text === 'Ready to batch') return { tone: 'primary', text: 'Ready for batching' };
  if (by.production.state === 'active') return { tone: 'warn', text: 'In production' };
  if (by.packing.state === 'active' || (by.production.state === 'done' && by.packing.state === 'pending')) return { tone: 'warn', text: 'Packing pending' };
  if (by.delivery.text === 'Ready to deliver') return { tone: 'ok', text: 'Ready to deliver' };
  return { tone: 'grey', text: 'In progress' };
}