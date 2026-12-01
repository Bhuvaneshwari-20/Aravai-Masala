// Sales packing requirements -> Batching -> Packing.
//
//  Sales Entry   saves one requirement per product + pack size (recordForInvoice, inside the invoice transaction).
//  Batching      lists the open requirements (list) and a New Batch for a requirement reserves part of it (lockRequirement + linkBatch,
//                inside the batch transaction) - several batches can serve one requirement (partial production).
//  Packing       needs no change: packed packs of a requirement are read from the packing entries of its batches (progress).
//
// Every figure is per requirement = per invoice + pack size, so products and pack sizes are always tracked independently.
//
// FINISHED GOODS STOCK IS NOT USED HERE (upcoming phase). Nothing in this file reads or writes finished_goods_stock /
// finished_goods_transactions. The single place that will change is productionRequired() below.
const { pool } = require('../config/db');
const AppError = require('../utils/AppError');
const v = require('../utils/validate');
const h = require('../utils/productionHelpers');

const MAX_LINES = 100;

// Packs that must be produced for a sales requirement.
//   NOW    : the whole sales quantity (stock is not considered).
//   LATER  : pass the available Finished Goods Stock of the pack size  ->  Sales Required Quantity - Available FG Stock.
// Every caller goes through this function, so the future phase only has to change it (and pass the stock in).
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
async function recordForInvoice(conn, { invoiceId, requirements, userId }) {
  if (!requirements || !requirements.length) return [];
  const ids = requirements.map((r) => r.packing_rate_id);
  const [rates] = await conn.query('SELECT id, product_id, sku_code FROM product_packing_rates WHERE id IN (?) AND is_active = 1', [ids]);
  const rateMap = new Map(rates.map((r) => [r.id, r]));
  const out = [];
  for (const r of requirements) {
    const rate = rateMap.get(r.packing_rate_id);
    if (!rate) throw new AppError('A pack size in the production requirements does not exist or is inactive');
    if (r.product_id && r.product_id !== rate.product_id) throw new AppError(`${rate.sku_code}: the pack size does not belong to the selected product`);
    const prod = productionRequired(r.qty);   // Finished Goods Stock is not checked in this phase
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
    available_stock: 0,                 // Finished Goods Stock is an upcoming phase: not checked, always 0 for now
    shortage_packs: prod,               // packs to produce for this requirement (= required packs until FG stock is integrated)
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
  return rows.map((r) => shape(r, prog.get(r.id)));
}

// the requirement a batch was made for (batch detail), or null
async function forBatch(db, batchId) {
  const [rows] = await db.query('SELECT requirement_id, planned_packs FROM sales_requirement_batches WHERE batch_id = ?', [batchId]);
  if (!rows.length) return null;
  const [rr] = await db.query(`${SELECT} WHERE r.id = ?`, [rows[0].requirement_id]);
  if (!rr.length) return null;
  const prog = await progress(db, [rr[0].id]);
  return { ...shape(rr[0], prog.get(rr[0].id)), planned_packs: Number(rows[0].planned_packs) };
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
  try {
    await conn.query('INSERT INTO sales_requirement_batches (requirement_id, batch_id, planned_packs, created_by) VALUES (?,?,?,?)', [req.id, batchId, plannedPacks, userId]);
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') throw new AppError('This batch is already linked to a sales requirement', 409);
    throw e;
  }
  return { requirement_id: req.id, batch_id: batchId, planned_packs: plannedPacks, still_to_produce: left - plannedPacks };
}

module.exports = { productionRequired, clean, recordForInvoice, cancelForInvoice, progress, list, forInvoice, forBatch, lockRequirement, linkBatch };
