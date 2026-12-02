// Sales packing requirements -> Batching -> Packing.
//
//  Sales Entry   saves one requirement per product + pack size (recordForInvoice, inside the invoice transaction).
//  Batching      lists the open requirements (list) and a New Batch for a requirement reserves part of it (lockRequirement + linkBatch,
//                inside the batch transaction) - several batches can serve one requirement (partial production).
//  Packing       needs no change: packed packs of a requirement are read from the packing entries of its batches (progress).
//
// Every figure is per requirement = per invoice + pack size, so products and pack sizes are always tracked independently.
//
// Finished goods stock: Sales Entry takes the packs of the ORDERED pack size out of finished_goods_stock (salesService.createInvoice, FIFO),
// so the packs taken are what is "available". Production required = ordered packs - packs taken from stock. Pack sizes are never mixed.
//
// Raw material: for every requirement that still has packs to produce, materialCheck() works out the kg of each recipe material needed and
// compares it with materials.current_stock. It is live (computed on every read), so after a GRN / Material Receipt the next read already
// shows the new stock. Nothing is indented automatically: invoiceMaterialCheck() shows required / available / shortage per ingredient, the user picks
// the materials to buy and createIndent() raises an Indent for those materials only (exact shortage). Unselected shortages stay pending.
// Batch creation is gated by assertMaterialsReady(), which re-checks ALL recipe ingredients against the actual stock inside the batch transaction.
const { pool, withTransaction } = require('../config/db');
const { audit } = require('../utils/audit');
const AppError = require('../utils/AppError');
const v = require('../utils/validate');
const h = require('../utils/productionHelpers');

const MAX_LINES = 100;
const r3 = (n) => Math.round(n * 1000) / 1000;
const UNIT_FACTOR = { KG: 1, GRAM: 1000 };   // materials.current_stock is kept in the material's own unit; batches weigh in kg

// Packs that must be produced for a sales requirement = Sales Required Quantity - Finished Goods Stock taken for it.
// Every caller goes through this function.
const productionRequired = (requiredQty, availableFgStock = 0) => Math.max(Math.floor(requiredQty) - Math.floor(Number(availableFgStock) || 0), 0);

/* ---------- validate what Sales Entry sends: requirements = [{ packing_rate_id, required_quantity }] ---------- */
function clean(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw new AppError('Production requirements must be a list');
  if (raw.length > MAX_LINES) throw new AppError(`At most ${MAX_LINES} production requirement lines are allowed`);
  const byRate = new Map();   // the same pack size twice on one invoice = one requirement
  raw.forEach((x, n) => {
    if (!x) throw new AppError(`Requirement line ${n + 1} is empty`);
    const rateId = v.toId(x.packing_rate_id, `requirement line ${n + 1} pack size`);
    const qty = h.wholeNum(x.required_quantity ?? x.required_packs ?? x.qty, `Requirement line ${n + 1}: required quantity`, { max: 10000000 });
    if (qty <= 0) throw new AppError(`Requirement line ${n + 1}: required quantity must be more than 0`);
    const prev = byRate.get(rateId);
    if (prev) prev.qty += qty;
    else byRate.set(rateId, { packing_rate_id: rateId, product_id: x.product_id ? v.toId(x.product_id, `requirement line ${n + 1} product`) : null, qty });
  });
  return [...byRate.values()];
}

/* ---------- Sales Entry: save the requirements of a new invoice (call INSIDE the invoice transaction) ---------- */
// `allocated` = Map(packing_rate_id -> packs of that exact pack size taken from finished goods stock by this invoice)
async function recordForInvoice(conn, { invoiceId, requirements, allocated, userId }) {
  if (!requirements || !requirements.length) return [];
  const ids = requirements.map((r) => r.packing_rate_id);
  const [rates] = await conn.query('SELECT id, product_id, sku_code FROM product_packing_rates WHERE id IN (?) AND is_active = 1', [ids]);
  const rateMap = new Map(rates.map((r) => [r.id, r]));
  const out = [];
  for (const r of requirements) {
    const rate = rateMap.get(r.packing_rate_id);
    if (!rate) throw new AppError('A pack size in the production requirements does not exist or is inactive');
    if (r.product_id && r.product_id !== rate.product_id) throw new AppError(`${rate.sku_code}: the pack size does not belong to the selected product`);
    const prod = productionRequired(r.qty, allocated ? allocated.get(rate.id) : 0);   // only what finished goods stock could not cover
    const [ins] = await conn.query(
      `INSERT INTO sales_production_requirements (invoice_id, product_id, packing_rate_id, required_qty, production_required, created_by)
       VALUES (?,?,?,?,?,?)`, [invoiceId, rate.product_id, rate.id, r.qty, prod, userId]);
    out.push({ id: ins.insertId, product_id: rate.product_id, packing_rate_id: rate.id, required_qty: r.qty, production_required: prod });
  }
  return out;
}

// An invoice was cancelled: its requirements leave the Batching list. Batches already made for it are not touched.
async function cancelForInvoice(conn, invoiceId) {
  const [r] = await conn.query("UPDATE sales_production_requirements SET status = 'CANCELLED' WHERE invoice_id = ? AND status = 'OPEN'", [invoiceId]);
  return r.affectedRows;
}

/* ---------- progress (live) ----------
   batched = packs reserved by the batches of the requirement that are still alive
   packed  = accepted packs of the requirement's pack size packed from those batches (never more than the batch was planned for)
   A deleted batch counts for nothing. A batch that was completed with powder left over only counts for what was really packed,
   so the unpacked rest becomes "still to produce" again. */
async function progress(db, ids) {
  const map = new Map(ids.map((id) => [id, { batched: 0, packed: 0, batches: [] }]));
  if (!ids.length) return map;
  const [rows] = await db.query(
    `SELECT l.requirement_id, l.batch_id, l.planned_packs, b.batch_no, b.status AS batch_status, b.current_stage,
            COALESCE((SELECT SUM(pd.accepted_bag_count) FROM packing_details pd
                       WHERE pd.batch_id = l.batch_id AND pd.packing_rate_id = r.packing_rate_id AND pd.status <> 'CANCELLED'), 0) AS packed
       FROM sales_requirement_batches l
       JOIN sales_production_requirements r ON r.id = l.requirement_id
       JOIN batch_master b ON b.id = l.batch_id
      WHERE l.requirement_id IN (?) AND b.status <> 'CANCELLED'
      ORDER BY l.id`, [ids]);
  for (const x of rows) {
    const p = map.get(x.requirement_id);
    const planned = Number(x.planned_packs);
    const packed = Math.min(Number(x.packed), planned);
    const closed = x.batch_status === 'COMPLETED' || x.current_stage === 'COMPLETED';
    const counted = closed ? packed : planned;
    p.batched += counted; p.packed += packed;
    // planned_packs / packed_packs are what the screens read. For a completed batch planned_packs = what it really packed, so nothing shows as pending forever.
    p.batches.push({ batch_id: x.batch_id, batch_no: x.batch_no, batch_status: x.batch_status, planned_packs: counted, packed_packs: packed, pending_packs: Math.max(counted - packed, 0) });
  }
  return map;
}

function shape(row, p) {
  const prod = Number(row.production_required);
  const batched = p.batched; const packed = p.packed;
  const state = row.status === 'CANCELLED' || row.invoice_status === 'CANCELLED' ? 'CANCELLED'
    : packed >= prod ? 'COMPLETED' : batched >= prod ? 'IN_PRODUCTION' : batched > 0 ? 'PARTIAL' : 'PENDING';
  return {
    id: row.id, invoice_id: row.invoice_id, invoice_no: row.invoice_no, sale_date: row.sale_date, customer_name: row.customer_name,
    product_id: row.product_id, product_name: row.product_name, packing_rate_id: row.packing_rate_id,
    sku_code: row.sku_code, packing_size_label: row.packing_size_label, weight_grams: Number(row.weight_grams),
    required_packs: Number(row.required_qty),
    available_stock: Math.max(Number(row.required_qty) - prod, 0),   // packs of this exact pack size covered from finished goods stock
    shortage_packs: prod,               // packs to produce for this requirement (ordered - covered by stock)
    batched_packs: batched, packed_packs: packed,
    to_produce: Math.max(prod - batched, 0),            // still to be put into a batch
    pending_pack: Math.max(batched - packed, 0),        // in a batch, not packed yet
    state, status: row.status, batches: p.batches,
  };
}

const SELECT = `SELECT r.id, r.invoice_id, r.product_id, r.packing_rate_id, r.required_qty, r.production_required, r.status,
                       i.invoice_no, i.invoice_date AS sale_date, i.status AS invoice_status, c.customer_name,
                       p.product_name, pr.sku_code, pr.packing_size_label, pr.weight_grams
                  FROM sales_production_requirements r
                  JOIN sales_invoices i ON i.id = r.invoice_id
                  JOIN sales_customers c ON c.id = i.customer_id
                  JOIN product_master p ON p.id = r.product_id
                  JOIN product_packing_rates pr ON pr.id = r.packing_rate_id`;

/* ---------- raw material check ----------
   The share of each material comes from the ACTIVE recipe (recipe_details.quantity_kg, else percentage). Recipes saved without quantities fall back
   to the product's latest non-cancelled batch: its weighed kg per material (batching_details), limited to the materials of the active recipe.
   Needed input kg = product kg x share. (Roasting loss is not modelled: 1 kg of product is taken as 1 kg of input.)
   state: OK | SHORT | NO_RECIPE (no active recipe) | NO_BASIS (recipe without quantities and no batch of the product yet, so nothing to scale). */
async function materialShares(db, productId) {
  const [rec] = await db.query('SELECT r.recipe_no, d.material_id, d.quantity_kg, d.percentage FROM recipe_details d JOIN recipe_master r ON r.id = d.recipe_id WHERE r.product_id = ? AND r.is_active = 1', [productId]);
  if (!rec.length) return { state: 'NO_RECIPE', shares: [] };
  const byQty = rec.reduce((a, x) => a + (Number(x.quantity_kg) || 0), 0);
  const byPct = rec.reduce((a, x) => a + (Number(x.percentage) || 0), 0);
  if (byQty > 0) return { state: 'OK', basis: `Recipe ${rec[0].recipe_no}`, shares: rec.map((x) => ({ material_id: x.material_id, share: (Number(x.quantity_kg) || 0) / byQty })) };
  if (byPct > 0) return { state: 'OK', basis: `Recipe ${rec[0].recipe_no}`, shares: rec.map((x) => ({ material_id: x.material_id, share: (Number(x.percentage) || 0) / byPct })) };
  const [[b]] = await db.query("SELECT id, batch_no FROM batch_master WHERE product_id = ? AND status <> 'CANCELLED' ORDER BY id DESC LIMIT 1", [productId]);
  if (!b) return { state: 'NO_BASIS', shares: [] };
  const [w] = await db.query('SELECT material_id, SUM(weighed_qty) AS kg FROM batching_details WHERE batch_id = ? AND material_id IN (?) GROUP BY material_id', [b.id, rec.map((x) => x.material_id)]);
  const total = w.reduce((a, x) => a + Number(x.kg), 0);
  if (!(total > 0)) return { state: 'NO_BASIS', shares: [] };
  return { state: 'OK', basis: `Batch ${b.batch_no}`, shares: w.map((x) => ({ material_id: x.material_id, share: Number(x.kg) / total })) };
}

// kg of every material needed for `packs` packs of `weightGrams`, against the stock now (all figures in kg)
async function materialCheck(db, basis, packs, weightGrams) {
  const out = await materialCheckKg(db, basis, r3((Number(packs) * Number(weightGrams)) / 1000));
  out.packs = Number(packs);
  return out;
}

// the same check for a quantity in kg (Direct Batching has no packs)
async function materialCheckKg(db, basis, kg) {
  const out = { state: basis.state, basis: basis.basis || null, product_kg: kg, rows: [] };
  if (basis.state !== 'OK') return out;
  const [mats] = await db.query('SELECT id, material_code, material_name, unit, current_stock FROM materials WHERE id IN (?)', [basis.shares.map((s) => s.material_id)]);
  const byId = new Map(mats.map((m) => [m.id, m]));
  out.rows = basis.shares.filter((s) => byId.has(s.material_id)).map((s) => {
    const m = byId.get(s.material_id);
    const required = r3(kg * s.share);
    const factor = UNIT_FACTOR[String(m.unit || '').toUpperCase()];   // undefined = a unit that cannot be converted to kg
    const available = r3(Number(m.current_stock) / (factor || 1));
    const shortage = Math.max(r3(required - available), 0);
    // required / available / shortage are in kg (batches weigh in kg); *_in_unit are the same figures in the material's own stock unit (what the Indent and the stock card use)
    return { material_id: m.id, material_code: m.material_code, name: m.material_name, unit: m.unit, unit_supported: !!factor, required, available, shortage,
      required_in_unit: r3(required * (factor || 1)), available_in_unit: r3(Number(m.current_stock)), shortage_in_unit: r3(shortage * (factor || 1)) };
  });
  out.state = out.rows.some((r) => r.shortage > 0 || !r.unit_supported) ? 'SHORT' : 'OK';
  return out;
}

// adds material_check to every requirement that still has packs to put into a batch
async function withChecks(db, items) {
  const bases = new Map();   // one lookup per product
  for (const x of items) {
    if (x.to_produce <= 0 || x.state === 'CANCELLED') { x.material_check = null; continue; }
    if (!bases.has(x.product_id)) bases.set(x.product_id, await materialShares(db, x.product_id));
    x.material_check = await materialCheck(db, bases.get(x.product_id), x.to_produce, x.weight_grams);
  }
  return items;
}

// New Batch for a requirement (inside the batch transaction): EVERY recipe ingredient must be in stock before the batch can be made.
// The stock is read here, from materials.current_stock, so a partial GRN (one material received, another still short) never lets a batch through.
async function assertKgReady(conn, productId, kg, what) {
  const basis = await materialShares(conn, productId);
  if (basis.state === 'NO_RECIPE') throw new AppError('This product has no active recipe, so the raw material cannot be checked', 409);
  const c = await materialCheckKg(conn, basis, kg);
  const bad = c.rows.filter((r) => !r.unit_supported);
  if (bad.length) throw new AppError(`${bad.map((r) => r.name).join(', ')}: the unit cannot be converted to kg, so the stock cannot be checked`, 409);
  if (c.state !== 'SHORT') return c;   // NO_BASIS (recipe without quantities, first batch of a product): nothing to compare, stock is still checked when each material is weighed
  const list = c.rows.filter((r) => r.shortage > 0).map((r) => `${r.name} short by ${r.shortage} kg`).join(', ');
  throw new AppError(`Raw material is not enough for ${what} (${list}). Finish the Indent, Quotation, PO and GRN for ALL short materials first, then create the batch`, 409);
}

// Sales Invoice Production
async function assertMaterialsReady(conn, req, plannedPacks) {
  const [[pr]] = await conn.query('SELECT weight_grams FROM product_packing_rates WHERE id = ?', [req.packing_rate_id]);
  if (!pr) throw new AppError('Pack size of the sales requirement not found', 404);
  return assertKgReady(conn, req.product_id, r3((Number(plannedPacks) * Number(pr.weight_grams)) / 1000), `${plannedPacks} packs`);
}

// Direct Batching (with or without a production plan): the quantity is the kg to be made
const assertDirectReady = (conn, productId, kg) => assertKgReady(conn, productId, r3(kg), `${r3(kg)} kg`);

// Read-only version of the above for the Batching screen: GET /batches/readiness?sales_requirement_id=&planned_packs=
async function readiness(q = {}) {
  if (!q.sales_requirement_id) return directReadiness(q);   // Direct Batching: ?direct_request_id=  or  ?product_id=&planned_qty_kg=
  const id = v.toId(q.sales_requirement_id, 'sales requirement');
  const [rows] = await pool.query(`${SELECT} WHERE r.id = ?`, [id]);
  if (!rows.length) throw new AppError('Sales requirement not found', 404);
  const item = shape(rows[0], (await progress(pool, [id])).get(id));
  const packs = q.planned_packs === undefined || q.planned_packs === '' ? item.to_produce : v.intRange(q.planned_packs, 'Packs to produce', 1, 100000000);
  const check = await materialCheck(pool, await materialShares(pool, item.product_id), packs, item.weight_grams);
  const reasons = [];
  if (item.state === 'CANCELLED') reasons.push('The sales requirement is cancelled');
  if (packs > item.to_produce) reasons.push(`Only ${item.to_produce} packs still need production`);
  if (check.state === 'NO_RECIPE') reasons.push('No active recipe');
  if (check.state === 'SHORT') check.rows.filter((r) => r.shortage > 0 || !r.unit_supported).forEach((r) => reasons.push(r.unit_supported ? `${r.name} short by ${r.shortage} kg` : `${r.name}: unit cannot be converted to kg`));
  return { entry_type: 'SALES_INVOICE', requirement_id: id, invoice_id: item.invoice_id, planned_packs: packs, to_produce: item.to_produce, material_check: check,
    verified: check.state === 'OK' && check.basis !== null,   // false when there was nothing to compare (NO_BASIS)
    can_create_batch: reasons.length === 0, reasons };
}

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/* ---------- raw material status (all recipe ingredients) - shared by Sales Invoice Production and Direct Batching ----------
   Material-wise required / available / shortage, with the Indent each material was sent to and what was received against it. Live: read it again
   after a GRN and it shows the new stock. Links live in sales_requirement_indents: invoice_id for a sales invoice, direct_request_id for a direct plan.
   procurement_status:  AVAILABLE | SHORTAGE_PENDING (no open Indent yet - the user may select it) | INDENT_RAISED (open Indent, GRN not complete) */
async function indentLinks(db, { invoiceId = null, directId = null }) {
  const [rows] = await db.query(
    `SELECT l.id, l.invoice_id, l.direct_request_id, l.indent_id, l.indent_item_id, l.material_id, l.indented_qty, l.unit, i.indent_no, i.status AS indent_status,
            COALESCE((SELECT SUM(t.inward_qty) FROM po_master p JOIN material_stock_transactions t ON t.po_id = p.id AND t.material_id = l.material_id AND t.txn_type = 'INWARD'
                       WHERE p.indent_id = l.indent_id AND p.status <> 'CANCELLED'), 0) AS received_qty,
            (SELECT GROUP_CONCAT(p.po_no ORDER BY p.id) FROM po_master p WHERE p.indent_id = l.indent_id AND p.status <> 'CANCELLED') AS po_nos
       FROM sales_requirement_indents l JOIN indents i ON i.id = l.indent_id WHERE ${invoiceId ? 'l.invoice_id = ?' : 'l.direct_request_id = ?'} ORDER BY l.id`, [invoiceId || directId]);
  return rows.map((x) => {
    const indented = Number(x.indented_qty); const received = Number(x.received_qty);
    // open = the Indent is still alive and its quantity has not been fully received (a partial GRN is NOT complete)
    return { ...x, indented_qty: indented, received_qty: received, po_nos: x.po_nos || null, is_open: ['PENDING', 'APPROVED'].includes(x.indent_status) && received < indented };
  });
}

// need: Map(material_id -> { ...row of materialCheck, required, required_in_unit summed }), links: indentLinks()
function materialsStatus(need, links) {
  return [...need.values()].map((n) => {
    const shortage = Math.max(r3(n.required - n.available), 0);
    const shortInUnit = Math.max(r3(n.required_in_unit - n.available_in_unit), 0);
    const mine = links.filter((l) => l.material_id === n.material_id);
    const open = mine.filter((l) => l.is_open).pop() || null;
    const last = open || mine[mine.length - 1] || null;
    return { material_id: n.material_id, material_code: n.material_code, name: n.name, unit: n.unit, unit_supported: n.unit_supported,
      required: n.required, available: n.available, shortage,
      required_in_unit: n.required_in_unit, available_in_unit: n.available_in_unit, shortage_in_unit: shortInUnit,
      procurement_status: shortage <= 0 ? 'AVAILABLE' : open ? 'INDENT_RAISED' : 'SHORTAGE_PENDING',
      indent: last ? { indent_id: last.indent_id, indent_no: last.indent_no, indent_status: last.indent_status, indented_qty: last.indented_qty, received_qty: last.received_qty, po_nos: last.po_nos, is_open: last.is_open } : null };
  });
}

function statusOf(materials, unchecked, links) {
  const short = materials.filter((m) => m.shortage > 0 || !m.unit_supported);
  return { state: short.length ? 'SHORT' : unchecked.length ? 'UNCHECKED' : 'OK', materials, shortages: short, unchecked, indents: links,
    can_create_batch: !short.length && !unchecked.length };   // the real gate is assertMaterialsReady() / assertDirectReady() inside the batch transaction
}

async function invoiceMaterialCheck(db, invoiceId) {
  const items = (await forInvoice(invoiceId, db)).filter((x) => x.material_check);
  const need = new Map();   // material_id -> total needed by the invoice (two pack sizes can use the same material)
  items.forEach((x) => x.material_check.rows.forEach((r) => {
    const n = need.get(r.material_id) || { ...r, required: 0, required_in_unit: 0 };
    n.required = r3(n.required + r.required); n.required_in_unit = r3(n.required_in_unit + r.required_in_unit);
    need.set(r.material_id, n);
  }));
  const links = await indentLinks(db, { invoiceId });
  const unchecked = items.filter((x) => !['OK', 'SHORT'].includes(x.material_check.state)).map((x) => ({ requirement_id: x.id, sku_code: x.sku_code, state: x.material_check.state }));
  return { entry_type: 'SALES_INVOICE', invoice_id: Number(invoiceId), ...statusOf(materialsStatus(need, links), unchecked, links) };
}

// Right after an invoice is saved (AFTER its transaction commits, so a failure here never undoes the invoice): the raw material is CHECKED only.
// No Indent is created here - the user selects the shortage materials and calls createIndent().
async function afterInvoice(invoiceId) {
  try { return await invoiceMaterialCheck(pool, invoiceId); }
  catch (e) { console.error('Raw material check for invoice', invoiceId, e.message); return { state: 'UNCHECKED', materials: [], shortages: [], error: e.message }; }
}

/* ---------- Indent for the materials the user selected (both entry types) ----------
   Only the selected materials get an Indent line, each with its exact shortage (in the material's own unit). Unselected shortages stay pending.
   The invoice / plan row is locked by the caller, so two clicks / two users cannot both raise an Indent for the same material; a material that
   already has an open Indent (not fully received) is refused. A material with no shortage is refused.
   A = { col: 'invoice_id' | 'direct_request_id', id, ref: 'sales invoice INV-1' | 'direct batching plan #3', check: () => status } */
function selectedIds(body) {
  if (!body || !Array.isArray(body.material_ids) || !body.material_ids.length) throw new AppError('Select at least one material for the Indent');
  if (body.material_ids.length > MAX_LINES) throw new AppError(`At most ${MAX_LINES} materials in one indent`);
  return [...new Set(body.material_ids.map((x, n) => v.toId(x, `material ${n + 1}`)))];
}

async function raiseIndent(conn, A, ids, body, user, ip) {
  const due = new Date(); due.setDate(due.getDate() + 7);
  const required = body.required_date ? v.date(body.required_date, 'Required date', { allowFuture: true }) : ymd(due);
  const chk = await A.check();   // actual stock, read after the lock
  const picked = ids.map((id) => {
    const m = chk.materials.find((x) => x.material_id === id);
    if (!m) throw new AppError(`Material ${id} is not an ingredient of the recipe for this ${A.what}`);
    if (!m.unit_supported) throw new AppError(`${m.name}: the unit cannot be converted to kg, so the shortage cannot be worked out`);
    if (m.shortage <= 0) throw new AppError(`${m.name} has no shortage, so it cannot be indented`, 409);
    if (m.procurement_status === 'INDENT_RAISED') throw new AppError(`${m.name} already has an open Indent (${m.indent.indent_no}) for this ${A.what}`, 409);
    if (!(m.shortage_in_unit > 0)) throw new AppError(`${m.name}: the shortage is too small to indent`, 409);
    return m;
  });
  const remarks = (v.optStr(body.remarks, 'Remarks', 500) || `Raw material shortage for ${A.ref}`).slice(0, 500);
  const ind = await require('./indentService').createIn(conn, {
    indent_date: v.date(null), remarks,
    items: picked.map((m) => ({ material_id: m.material_id, specification: `For ${A.ref}`.slice(0, 255), required_qty: m.shortage_in_unit, required_date: required })),
  }, user.id, ip);
  const [lines] = await conn.query('SELECT id, material_id, required_qty, unit FROM indent_items WHERE indent_id = ?', [ind.id]);
  await conn.query(`INSERT INTO sales_requirement_indents (${A.col}, indent_id, indent_item_id, material_id, indented_qty, unit, created_by) VALUES ?`,
    [lines.map((l) => [A.id, ind.id, l.id, l.material_id, l.required_qty, l.unit, user.id])]);
  await audit({ userId: user.id, action: 'CREATE', table: 'sales_requirement_indents', recordId: A.id,
    newValues: { source: A.ref, indent_no: ind.indent_no, materials: picked.map((m) => ({ material_id: m.material_id, qty: m.shortage_in_unit, unit: m.unit })) }, ip }, conn);
  const after = await A.check();
  return { indent: ind, indented: picked.map((m) => ({ material_id: m.material_id, name: m.name, qty: m.shortage_in_unit, unit: m.unit })),
    still_pending: after.materials.filter((m) => m.procurement_status === 'SHORTAGE_PENDING'), material_check: after };
}

// Sales Invoice Production: POST /sales/invoices/:id/indent { material_ids: [..], required_date?, remarks? }
async function createIndent(invoiceIdRaw, body, user, ip) {
  const invoiceId = v.toId(invoiceIdRaw, 'invoice');
  const ids = selectedIds(body);
  return withTransaction(async (conn) => {
    const [[inv]] = await conn.query('SELECT id, invoice_no, status FROM sales_invoices WHERE id = ? FOR UPDATE', [invoiceId]);
    if (!inv) throw new AppError('Invoice not found', 404);
    if (inv.status !== 'ACTIVE') throw new AppError('This invoice is cancelled, so no Indent can be raised for it', 409);
    const out = await raiseIndent(conn, { col: 'invoice_id', id: invoiceId, what: 'invoice', ref: `sales invoice ${inv.invoice_no}`, check: () => invoiceMaterialCheck(conn, invoiceId) }, ids, body, user, ip);
    return { invoice_id: invoiceId, invoice_no: inv.invoice_no, ...out };
  });
}

/* ---------- Direct Batching (no Sales Invoice) ----------
   A batch can be started with no plan at all (batchService.start checks the recipe materials for the weighed kg), or a plan is saved first:
     POST /batches/direct-requests               { product_id, planned_qty_kg, remarks? }   -> plan + material check
     GET  /batches/direct-requests/:id/material-check                                        -> live check (use it again after the GRN)
     POST /batches/direct-requests/:id/indent    { material_ids: [..] }                      -> Indent for the selected shortages only
     POST /batches  { direct_request_id, ... }                                               -> the batch, linked to the plan
   Everything runs on the same recipe check, indent link table and stock as Sales Invoice Production. */
const DIRECT_SELECT = `SELECT d.id, d.product_id, p.product_code, p.product_name, d.recipe_id, rm.recipe_no, d.planned_qty_kg, d.status, d.batch_id, b.batch_no, b.status AS batch_status,
         d.remarks, d.created_by, d.created_at
    FROM direct_production_requests d JOIN product_master p ON p.id = d.product_id JOIN recipe_master rm ON rm.id = d.recipe_id LEFT JOIN batch_master b ON b.id = d.batch_id`;

const directShape = (d) => {
  const batched = !!d.batch_id && d.batch_status !== 'CANCELLED';   // a deleted batch gives the plan back
  return { ...d, planned_qty_kg: Number(d.planned_qty_kg), batch_id: batched ? d.batch_id : null, batch_no: batched ? d.batch_no : null, batch_status: batched ? d.batch_status : null,
    state: d.status === 'CANCELLED' ? 'CANCELLED' : batched ? 'BATCHED' : 'PENDING' };
};

async function loadDirect(db, id) {
  const [rows] = await db.query(`${DIRECT_SELECT} WHERE d.id = ?`, [id]);
  if (!rows.length) throw new AppError('Direct batching request not found', 404);
  return directShape(rows[0]);
}

async function directMaterialCheck(db, idRaw) {
  const id = v.toId(idRaw, 'direct batching request');
  const d = await loadDirect(db, id);
  const check = await materialCheckKg(db, await materialShares(db, d.product_id), d.planned_qty_kg);
  const need = new Map(check.rows.map((r) => [r.material_id, r]));
  const links = await indentLinks(db, { directId: id });
  const unchecked = ['OK', 'SHORT'].includes(check.state) ? [] : [{ state: check.state }];
  return { entry_type: 'DIRECT', direct_request: d, basis: check.basis, ...statusOf(materialsStatus(need, links), unchecked, links) };
}

async function directCreate(body, user, ip) {
  const productId = v.toId(body && body.product_id, 'product');
  const kg = v.positive(body.planned_qty_kg, 'Quantity to produce (kg)', { max: 1000000 });
  const remarks = v.optStr(body.remarks, 'Remarks', 500);
  const id = await withTransaction(async (conn) => {
    const [[prod]] = await conn.query('SELECT id, is_active FROM product_master WHERE id = ? FOR UPDATE', [productId]);   // also serialises double clicks for one product
    if (!prod) throw new AppError('Product not found', 404);
    if (!prod.is_active) throw new AppError('Product is inactive');
    const [[rec]] = await conn.query('SELECT id FROM recipe_master WHERE product_id = ? AND is_active = 1', [productId]);
    if (!rec) throw new AppError('This product has no active recipe, so the raw material cannot be checked', 409);
    const [[dup]] = await conn.query("SELECT id FROM direct_production_requests WHERE product_id = ? AND planned_qty_kg = ? AND created_by = ? AND status = 'OPEN' AND created_at >= (NOW() - INTERVAL 10 SECOND) LIMIT 1", [productId, kg, user.id]);
    if (dup) throw new AppError(`The same direct batching request (#${dup.id}) was just created`, 409);
    const [r] = await conn.query('INSERT INTO direct_production_requests (product_id, recipe_id, planned_qty_kg, remarks, created_by) VALUES (?,?,?,?,?)', [productId, rec.id, kg, remarks, user.id]);
    await audit({ userId: user.id, action: 'CREATE', table: 'direct_production_requests', recordId: r.insertId, newValues: { product_id: productId, recipe_id: rec.id, planned_qty_kg: kg }, ip }, conn);
    return r.insertId;
  });
  return directMaterialCheck(pool, id);
}

async function directList(q = {}) {
  const where = ["d.status = 'OPEN'"]; const args = [];
  if (q.product_id) { where.push('d.product_id = ?'); args.push(v.toId(q.product_id, 'product')); }
  const [rows] = await pool.query(`${DIRECT_SELECT} WHERE ${where.join(' AND ')} ORDER BY d.id DESC LIMIT 200`, args);
  let items = rows.map(directShape);
  if (String(q.include || '').toLowerCase() !== 'all') items = items.filter((x) => x.state === 'PENDING');
  return { items, total: items.length };
}

async function directIndent(idRaw, body, user, ip) {
  const id = v.toId(idRaw, 'direct batching request');
  const ids = selectedIds(body);
  return withTransaction(async (conn) => {
    const [[row]] = await conn.query('SELECT id FROM direct_production_requests WHERE id = ? FOR UPDATE', [id]);
    if (!row) throw new AppError('Direct batching request not found', 404);
    const d = await loadDirect(conn, id);
    if (d.state === 'CANCELLED') throw new AppError('This direct batching request is cancelled', 409);
    if (d.state === 'BATCHED') throw new AppError(`A batch (${d.batch_no}) was already made for this request`, 409);
    const out = await raiseIndent(conn, { col: 'direct_request_id', id, what: 'batching request', ref: `direct batching request #${id} (${d.product_name})`, check: () => directMaterialCheck(conn, id) }, ids, body, user, ip);
    return { direct_request_id: id, ...out };
  });
}

// read-only: ?direct_request_id=  or  ?product_id=&planned_qty_kg=  (no plan needed)
async function directReadiness(q) {
  let productId; let kg; let id = null;
  if (q.direct_request_id) {
    id = v.toId(q.direct_request_id, 'direct batching request');
    const d = await loadDirect(pool, id); productId = d.product_id; kg = d.planned_qty_kg;
    if (d.state !== 'PENDING') return { entry_type: 'DIRECT', direct_request_id: id, can_create_batch: false, reasons: [d.state === 'BATCHED' ? `A batch (${d.batch_no}) was already made for this request` : 'The request is cancelled'] };
  } else {
    productId = v.toId(q.product_id, 'product');
    kg = v.positive(q.planned_qty_kg, 'Quantity to produce (kg)', { max: 1000000 });
  }
  const check = await materialCheckKg(pool, await materialShares(pool, productId), kg);
  const reasons = [];
  if (check.state === 'NO_RECIPE') reasons.push('No active recipe');
  if (check.state === 'SHORT') check.rows.filter((r) => r.shortage > 0 || !r.unit_supported).forEach((r) => reasons.push(r.unit_supported ? `${r.name} short by ${r.shortage} kg` : `${r.name}: unit cannot be converted to kg`));
  return { entry_type: 'DIRECT', direct_request_id: id, product_id: productId, planned_qty_kg: kg, material_check: check, verified: check.state === 'OK' && check.basis !== null, can_create_batch: reasons.length === 0, reasons };
}

// New Batch from a plan (inside the batch transaction, FIRST statement): row lock + not already batched
async function lockDirect(conn, idRaw, { productId } = {}) {
  const [[row]] = await conn.query('SELECT id FROM direct_production_requests WHERE id = ? FOR UPDATE', [idRaw]);
  if (!row) throw new AppError('Direct batching request not found', 404);
  const d = await loadDirect(conn, idRaw);
  if (d.state === 'CANCELLED') throw new AppError('This direct batching request is cancelled, so no batch can be made for it', 409);
  if (d.state === 'BATCHED') throw new AppError(`A batch (${d.batch_no}) was already made for this request`, 409);
  if (productId && d.product_id !== productId) throw new AppError('The batch product does not match the direct batching request');
  return d;
}

async function linkDirectBatch(conn, d, { batchId, userId }) {
  await conn.query('UPDATE direct_production_requests SET batch_id = ? WHERE id = ?', [batchId, d.id]);
  return { direct_request_id: d.id, batch_id: batchId, planned_qty_kg: d.planned_qty_kg, created_by: userId };
}

// the plan a batch was made for (batch detail), or null
async function directForBatch(db, batchId) {
  const [rows] = await db.query(`${DIRECT_SELECT} WHERE d.batch_id = ?`, [batchId]);
  if (!rows.length) return null;
  const d = directShape(rows[0]);
  return { ...d, indents: await indentLinks(db, { directId: d.id }) };
}

/* ---------- Batching / Packing list: GET /sales/production-requirements ----------
   Open requirements that are not fully packed yet, oldest first. ?include=all also returns finished ones.
   Filters: product_id, packing_rate_id, invoice_id.  `by_sku` = totals per product + pack size. */
async function list(q = {}) {
  const where = ["r.status = 'OPEN'", "i.status = 'ACTIVE'"]; const args = [];
  if (q.product_id) { where.push('r.product_id = ?'); args.push(v.toId(q.product_id, 'product')); }
  if (q.packing_rate_id) { where.push('r.packing_rate_id = ?'); args.push(v.toId(q.packing_rate_id, 'pack size')); }
  if (q.invoice_id) { where.push('r.invoice_id = ?'); args.push(v.toId(q.invoice_id, 'invoice')); }
  const [rows] = await pool.query(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY r.id`, args);
  const prog = await progress(pool, rows.map((r) => r.id));
  let items = rows.map((r) => shape(r, prog.get(r.id)));
  if (String(q.include || '').toLowerCase() !== 'all') items = items.filter((x) => x.state !== 'COMPLETED');
  // Batching screen: ?pending=1 -> only requirements that still have packs to put into a batch (converted cards disappear, history stays under ?include=all)
  if (['1', 'true'].includes(String(q.pending || '').toLowerCase())) items = items.filter((x) => x.to_produce > 0);
  await withChecks(pool, items);
  const sku = new Map();
  items.forEach((x) => {
    const s = sku.get(x.packing_rate_id) || { product_id: x.product_id, product_name: x.product_name, packing_rate_id: x.packing_rate_id, packing_size_label: x.packing_size_label,
      required_packs: 0, shortage_packs: 0, batched_packs: 0, packed_packs: 0, to_produce: 0 };
    ['required_packs', 'shortage_packs', 'batched_packs', 'packed_packs', 'to_produce'].forEach((k) => { s[k] += x[k]; });
    sku.set(x.packing_rate_id, s);
  });
  return { items, total: items.length, by_sku: [...sku.values()] };
}

// requirements of one invoice (invoice detail), cancelled ones included
async function forInvoice(invoiceId, db = pool) {
  const [rows] = await db.query(`${SELECT} WHERE r.invoice_id = ? ORDER BY r.id`, [invoiceId]);
  const prog = await progress(db, rows.map((r) => r.id));
  return withChecks(db, rows.map((r) => shape(r, prog.get(r.id))));
}

// the requirement a batch was made for (batch detail), or null
async function forBatch(db, batchId) {
  const [rows] = await db.query('SELECT requirement_id, planned_packs FROM sales_requirement_batches WHERE batch_id = ?', [batchId]);
  if (!rows.length) return null;
  const [rr] = await db.query(`${SELECT} WHERE r.id = ?`, [rows[0].requirement_id]);
  if (!rr.length) return null;
  const prog = await progress(db, [rr[0].id]);
  // references: invoice -> requirement -> indent(s) / PO / received qty (GRN) -> this batch
  return { ...shape(rr[0], prog.get(rr[0].id)), planned_packs: Number(rows[0].planned_packs), indents: await indentLinks(db, { invoiceId: rr[0].invoice_id }) };
}

/* ---------- New Batch for a requirement (call INSIDE the batch transaction) ----------
   Step 1  lockRequirement  - FIRST statement of the transaction. The row lock makes two people (or a double tap) starting batches for the
           same requirement queue up; the progress read in step 2 then starts from a fresh snapshot and sees the first batch.
   Step 2  linkBatch        - after the batch row exists: the packs must fit in what is still to be produced, then the link is saved. */
async function lockRequirement(conn, requirementId, { productId, packingRateId } = {}) {
  const [[r]] = await conn.query('SELECT * FROM sales_production_requirements WHERE id = ? FOR UPDATE', [requirementId]);
  if (!r) throw new AppError('Sales requirement not found', 404);
  if (r.status !== 'OPEN') throw new AppError('This sales requirement is cancelled, so no batch can be made for it', 409);
  if (productId && r.product_id !== productId) throw new AppError('The batch product does not match the sales requirement');
  if (packingRateId && r.packing_rate_id !== packingRateId) throw new AppError('The pack size does not match the sales requirement');
  return r;
}

async function linkBatch(conn, req, { batchId, plannedPacks, userId }) {
  const prog = (await progress(conn, [req.id])).get(req.id);
  const left = Math.max(Number(req.production_required) - prog.batched, 0);
  if (left <= 0) throw new AppError('The full production quantity of this requirement is already in batches', 409);
  if (plannedPacks > left) throw new AppError(`Only ${left} packs still need production for this requirement`, 409);
  // a double click / retried request: the same person already made a batch of the same packs for this requirement a moment ago
  const [[recent]] = await conn.query(
    'SELECT batch_id FROM sales_requirement_batches WHERE requirement_id = ? AND created_by = ? AND planned_packs = ? AND created_at >= (NOW() - INTERVAL 10 SECOND) LIMIT 1', [req.id, userId, plannedPacks]);
  if (recent) throw new AppError('A batch for the same packs of this requirement was just created. Check the batch list before creating another one', 409);
  try {
    await conn.query('INSERT INTO sales_requirement_batches (requirement_id, batch_id, planned_packs, created_by) VALUES (?,?,?,?)', [req.id, batchId, plannedPacks, userId]);
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new AppError('This batch is already linked to a sales requirement', 409);
    throw e;
  }
  return { requirement_id: req.id, batch_id: batchId, planned_packs: plannedPacks, still_to_produce: left - plannedPacks };
}

// source of many batches at once (batch list): SALES_INVOICE (linked to a requirement) or DIRECT (with or without a plan)
async function sourcesForBatches(db, ids) {
  const map = new Map(ids.map((id) => [id, { entry_type: 'DIRECT', sales_requirement_id: null, invoice_id: null, invoice_no: null, sku_code: null, sales_planned_packs: null, direct_request_id: null }]));
  if (!ids.length) return map;
  const [sales] = await db.query(
    `SELECT l.batch_id, l.requirement_id, l.planned_packs, r.invoice_id, i.invoice_no, pr.sku_code
       FROM sales_requirement_batches l
       JOIN sales_production_requirements r ON r.id = l.requirement_id
       JOIN sales_invoices i ON i.id = r.invoice_id
       JOIN product_packing_rates pr ON pr.id = r.packing_rate_id
      WHERE l.batch_id IN (?)`, [ids]);
  sales.forEach((x) => Object.assign(map.get(x.batch_id), { entry_type: 'SALES_INVOICE', sales_requirement_id: x.requirement_id, invoice_id: x.invoice_id,
    invoice_no: x.invoice_no, sku_code: x.sku_code, sales_planned_packs: Number(x.planned_packs) }));
  const [direct] = await db.query('SELECT id, batch_id FROM direct_production_requests WHERE batch_id IN (?)', [ids]);
  direct.forEach((x) => { map.get(x.batch_id).direct_request_id = x.id; });
  return map;
}

module.exports = { directCreate, directList, directMaterialCheck, directIndent, lockDirect, linkDirectBatch, directForBatch, assertDirectReady,
  productionRequired, clean, recordForInvoice, cancelForInvoice, progress, list, forInvoice, forBatch, lockRequirement, linkBatch, assertMaterialsReady, readiness, invoiceMaterialCheck, createIndent, afterInvoice, sourcesForBatches };