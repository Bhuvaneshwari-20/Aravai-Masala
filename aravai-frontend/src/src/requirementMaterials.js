import api from './api';
import { fetchRequirements, toProduce, packsKg } from './salesRequirements';
import { materialCheck, listAll, fetchRecipe } from './workflowData';

// ---------------------------------------------------------------------------------------------
// Raw material verification of a sales production requirement (Sales -> Batching).
// Reads existing APIs only; it never creates anything by itself.
//   GET /sales/production-requirements   requirement lines (a server `material_check` is used when it has quantities)
//   GET /recipes, /recipes/:id           recipe proportions (fallback when the server sends no quantities)
//   GET /materials                       live raw material stock
//   GET /indents, /indents/:id           Indent status of a short material
//   GET /purchase-orders                 PO of that Indent (a PO + stock back = GRN completed)
//
// Every requirement comes back with
//   check:       { state, rows: [{ material_id, name, required, available, shortage, unit }], packs, kg }
//                state = OK | SHORT | NO_RECIPE | UNVERIFIED | NONE.  Only OK means "verified".
//   procurement: { [material_id]: { indent, po } } for materials that already have a live Indent
//   checkedAt:   when the stock was read
// ---------------------------------------------------------------------------------------------
const n = (v) => Number(v) || 0;
const up = (s) => String(s || '').toUpperCase();
const r3 = (x) => Math.round(n(x) * 1000) / 1000;

// Required quantities (kg) TYPED by the user for recipe materials that have no quantity set in the recipe (key = requirement id, e.g. 12 or 'direct-5').
// Kept here (not in a screen) so Production Preparation, Batching and Start Batch all read the same figures, and Recheck Stock / Release never loses them.
const entered = {};
export const getEntered = (reqId) => entered[String(reqId)] || {};
export const setEntered = (reqId, materialId, text) => { const k = String(reqId); entered[k] = { ...(entered[k] || {}), [materialId]: text }; };
export const clearEntered = (reqId) => { delete entered[String(reqId)]; };

// Applies the typed quantities to a check: required = typed kg, shortage = required - available (kg), then the state again.
//   any typed quantity missing -> NO_QUANTITY (stays pending)   any shortage -> SHORT (Create Indent)   none -> OK (can be released)
// Safe to call again and again (it always starts from the row's own stock figure).
export function applyEntered(check, typed = {}) {
  if (!check || !Array.isArray(check.rows) || !check.rows.some((r) => r.qtyEditable)) return check;
  const rows = check.rows.map((m) => {
    if (!m.qtyEditable) return m;
    const text = typed[m.material_id] === undefined ? '' : String(typed[m.material_id]);
    const q = n(text);
    if (!(q > 0)) return { ...m, enteredText: text, required: null, shortage: 0, qtyNotSet: true };
    return { ...m, enteredText: text, required: r3(q), shortage: r3(Math.max(q - m.available, 0)), qtyNotSet: false };
  });
  const state = rows.some((m) => m.required === null || m.required === undefined) ? 'NO_QUANTITY' : rows.some((m) => m.shortage > 0) ? 'SHORT' : 'OK';
  return { ...check, rows, state };
}

const plusDays = (d) => {
  const x = new Date(); x.setDate(x.getDate() + d);
  const p = (v) => String(v).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
};

// Server check when it carries quantities, otherwise the recipe proportions against live stock.
// recipe === undefined / stockById === null means the data could not be loaded: never treated as "available".
export function resolveCheck(req, recipe, stockById) {
  const packs = toProduce(req);
  const kg = packsKg(req, packs);
  if (packs <= 0) return { packs, kg, rows: [], state: 'NONE' };
  const mc = req.material_check;
  if (mc && (mc.state === 'OK' || mc.state === 'SHORT') && Array.isArray(mc.rows) && mc.rows.length) {
    const rows = mc.rows.map((r) => ({
      material_id: r.material_id, name: r.name || r.material_name, unit: up(r.unit) || 'KG',
      required: r3(r.required), available: r3(r.available), shortage: r3(r.shortage),
    }));
    return { packs, kg, rows, state: rows.some((r) => r.shortage > 0) ? 'SHORT' : 'OK', source: 'server' };
  }
  if (recipe === undefined || stockById === null) return { packs, kg, rows: [], state: 'UNVERIFIED' };
  const ings = (recipe && recipe.ingredients) || [];
  // The recipe exists but a material has no quantity (kg) set: the required qty cannot be worked out. Show the recipe, keep it pending.
  if (ings.length && ings.some((i) => !(n(i.quantity_kg) > 0))) {
    const total = ings.reduce((a, i) => a + n(i.quantity_kg), 0);
    const rows = ings.map((i) => {
      const m = stockById[i.material_id];
      const set = n(i.quantity_kg) > 0;
      return {
        material_id: i.material_id, name: i.material_name, unit: m ? up(m.unit) : 'KG',
        required: set && total > 0 ? r3((kg * n(i.quantity_kg)) / total) : null,
        available: m ? r3(n(m.current_stock) / (up(m.unit) === 'GRAM' ? 1000 : 1)) : 0, shortage: 0, qtyNotSet: !set, qtyEditable: !set,
      };
    });
    // the user types the required kg of the materials that have none in the recipe
    return applyEntered({ packs, kg, rows, state: 'NO_QUANTITY', source: 'recipe' }, getEntered(req.id));
  }
  return { ...materialCheck(req, recipe, stockById), source: 'recipe' };
}

// Indent details change rarely: keep them for a minute so the Batching page does not repeat 30 requests on every focus
const detailCache = new Map();
async function indentItems(i) {
  const key = `${i.id}:${i.status}`;
  const hit = detailCache.get(key);
  if (hit && Date.now() - hit.at < 60000) return hit.items;
  const items = (await api.get(`/indents/${i.id}`)).data.data.items || [];
  detailCache.set(key, { at: Date.now(), items });
  return items;
}

// latest live (not rejected / cancelled) Indent and its PO for each material id
async function loadProcurement(materialIds) {
  const ids = new Set(materialIds.map(String));
  const out = {};
  if (!ids.size) return out;
  let indents;
  try { indents = await listAll('/indents', {}, 2); } catch (e) { return out; }   // no Indent permission: simply no Indent info
  const live = indents.filter((i) => !['REJECTED', 'CANCELLED'].includes(up(i.status))).sort((a, b) => n(b.id) - n(a.id)).slice(0, 30);
  await Promise.all(live.map(async (i) => { try { i.items = await indentItems(i); } catch (e) { i.items = []; } }));
  let pos = [];
  try { pos = (await api.get('/purchase-orders')).data.data.items || []; } catch (e) { /* PO info is optional */ }
  const poBy = {};
  pos.filter((p) => up(p.status) !== 'CANCELLED').forEach((p) => {
    [p.indent_id, p.indent_no].filter((k) => k !== undefined && k !== null).forEach((k) => { if (!poBy[k] || n(p.id) > n(poBy[k].id)) poBy[k] = p; });
  });
  live.forEach((i) => (i.items || []).forEach((it) => {
    const key = String(it.material_id);
    if (!ids.has(key)) return;
    if (!out[key] || n(i.id) > n(out[key].indent.id)) out[key] = { indent: i, po: poBy[i.id] || poBy[i.indent_no] || null };
  }));
  return out;
}

// Raw material verification of the given requirement lines (one stock read, one recipe read per product).
// withProcurement = false skips the Indent / PO lookup (Batching only needs the verification result).
export async function checkRequirements(reqs, { withProcurement = true } = {}) {
  const checkedAt = new Date();
  const need = reqs.filter((r) => toProduce(r) > 0);
  if (!need.length) return reqs.map((r) => ({ ...r, check: { state: 'NONE', rows: [] }, procurement: {}, checkedAt }));

  let stockById = null;
  try {
    stockById = {};
    (await listAll('/materials', { active: 'true' })).forEach((m) => { stockById[m.id] = m; });
  } catch (e) { stockById = null; }

  const recipes = {};   // undefined = could not be loaded, null = product has no recipe
  await Promise.all([...new Set(need.map((r) => r.product_id))].map(async (pid) => {
    try { recipes[pid] = await fetchRecipe(pid); } catch (e) { recipes[pid] = undefined; }
  }));

  const checks = {};
  need.forEach((r) => { checks[r.id] = resolveCheck(r, recipes[r.product_id], stockById); });
  const materialIds = [...new Set(need.flatMap((r) => checks[r.id].rows.map((x) => x.material_id)))];
  const proc = withProcurement ? await loadProcurement(materialIds) : {};

  return reqs.map((r) => {
    const check = checks[r.id] || { state: 'NONE', rows: [] };
    const procurement = {};
    check.rows.forEach((m) => { if (proc[String(m.material_id)]) procurement[m.material_id] = proc[String(m.material_id)]; });
    return { ...r, check, procurement, checkedAt };
  });
}

// All sales requirements that still have a production shortage, each with its raw material verification
export async function loadRequirementChecks(opts) {
  return checkRequirements(await fetchRequirements(), opts);
}

// Direct Batching (no sales invoice): a product and the kg to make. Same check as a sales line, built on a one-pack line of `kg` kilograms.
export async function loadDirectCheck(productId, productName, kg) {
  const line = { id: `direct-${productId}`, product_id: productId, product_name: productName, packing_size_label: `${fmtKg(kg)} kg`, weight_grams: n(kg) * 1000, shortage_packs: 1, batched_packs: 0, packed_packs: 0 };
  return (await checkRequirements([line]))[0];
}
const fmtKg = (v) => String(Number(n(v).toFixed(3)));

// Indent status + GRN status of one ingredient row
//   GRN has no API of its own: PO exists and the stock is back = completed (same rule as the Sales workflow page)
export function procStatus(row, proc) {
  const indent = proc && proc.indent;
  const po = proc && proc.po;
  if (!indent) return { indent: { text: 'Not raised', tone: 'grey' }, grn: { text: '-', tone: 'grey' } };
  const st = up(indent.status);
  const indentTone = st === 'APPROVED' ? 'ok' : st === 'PENDING' ? 'warn' : 'grey';
  let grn;
  if (n(row.shortage) <= 0) grn = po ? { text: 'GRN COMPLETED', tone: 'ok' } : { text: 'STOCK RECEIVED', tone: 'ok' };
  else if (po) grn = { text: 'AWAITING GRN', tone: 'warn' };
  else grn = { text: 'NOT STARTED', tone: 'grey' };
  return { indent: { text: `${indent.indent_no} · ${st}`, tone: indentTone }, grn };
}

// Indent lines for the existing New Indent popup (quantities in the material's own unit: a GRAM material is stocked in grams)
export const indentLines = (rows) => rows.map((m) => {
  const gram = up(m.unit) === 'GRAM';
  return {
    material_id: m.material_id, name: m.name, unit: m.unit,
    available: gram ? m.available * 1000 : m.available,
    required_qty: String(Number((gram ? m.shortage * 1000 : m.shortage).toFixed(3))),
    required_date: plusDays(7), specification: '',
  };
});
