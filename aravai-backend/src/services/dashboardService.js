const { pool } = require('../config/db');
const AppError = require('../utils/AppError');
const h = require('../utils/productionHelpers');
const stockSvc = require('./stockService');
const salesReport = require('./salesReportService');

const r2 = (n) => Math.round(Number(n || 0) * 100) / 100;
const r3 = (n) => Math.round(Number(n || 0) * 1000) / 1000;
const n0 = (n) => Number(n) || 0;
// GRAM -> kg, KG as is, other units are not counted (same rule as the stock overview)
const KG = `CASE UPPER(m.unit) WHEN 'KG' THEN 1 WHEN 'GRAM' THEN 0.001 ELSE 0 END`;

// Finished goods that expire within this many days are "expiring" (set DASHBOARD_EXPIRY_SOON_DAYS in .env, or pass ?expiring_days=)
const EXPIRY_SOON_DAYS = Number(process.env.DASHBOARD_EXPIRY_SOON_DAYS) || 30;
const STAGES = ['BATCHING', 'FILTERING', 'ROASTING', 'GRINDING', 'BLENDING', 'PACKING', 'COMPLETED'];
const STAGE_LABEL = { BATCHING: 'Batching', FILTERING: 'Filtering', ROASTING: 'Roasting', GRINDING: 'Grinding', BLENDING: 'Blending', PACKING: 'Packing', COMPLETED: 'Completed' };

/* ====================================================================== today (existing endpoint, unchanged) */
async function today() {
  const [[b]] = await pool.query(
    `SELECT COUNT(*) AS started, COALESCE(SUM(planned_qty_kg), 0) AS planned_kg
       FROM batch_master WHERE DATE(production_date) = CURDATE()`);

  const [[m]] = await pool.query(
    `SELECT
       COALESCE(SUM(CASE WHEN t.txn_type = 'INWARD' THEN t.inward_qty * ${KG} ELSE 0 END), 0) AS received_kg,
       COALESCE(SUM(CASE WHEN t.txn_type = 'ISSUE' AND COALESCE(t.issue_type, '') <> 'RETURN_TO_VENDOR'
                         THEN t.despatch_qty * ${KG} ELSE 0 END), 0) AS used_kg
       FROM material_stock_transactions t
       JOIN materials m ON m.id = t.material_id
      WHERE t.txn_date >= CURDATE() AND t.txn_date < DATE_ADD(CURDATE(), INTERVAL 1 DAY)`);

  const [[p]] = await pool.query(
    `SELECT COALESCE(SUM(total_packing_weight), 0) AS packed_kg, COUNT(*) AS packing_runs
       FROM packing_details WHERE DATE(packing_date) = CURDATE() AND status <> 'CANCELLED'`);

  return {
    started: Number(b.started), planned_kg: r2(b.planned_kg),
    received_kg: r2(m.received_kg), used_kg: r2(m.used_kg),
    packed_kg: r2(p.packed_kg), packing_runs: Number(p.packing_runs),
  };
}

/* ====================================================================== date filter */
const pad = (x) => String(x).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (s, k) => { const [y, m, d] = s.split('-').map(Number); return ymd(new Date(y, m - 1, d + k)); };
const lastDayOf = (y, m) => new Date(y, m, 0).getDate();
const MAX_CUSTOM_DAYS = 366 * 5;

// ?period=daily   [&date=YYYY-MM-DD]                 (default: today)
// ?period=monthly [&month=YYYY-MM | &date=YYYY-MM-DD] (default: this month)
// ?period=yearly  [&year=YYYY     | &date=YYYY-MM-DD] (default: this year)
// ?period=custom   &from=YYYY-MM-DD&to=YYYY-MM-DD
// from / to are inclusive. `to_next` (= to + 1 day) is used for DATETIME columns so the whole last day is included.
function resolveFilter(q = {}) {
  const now = ymd(new Date());
  const period = String(q.period || 'daily').trim().toLowerCase();
  const text = (x) => (x === undefined || x === null ? '' : String(x).trim());
  let from; let to; let label;

  if (period === 'daily') {
    from = to = text(q.date) ? h.reqDate(q.date, 'Date') : now;
    label = from;
  } else if (period === 'monthly') {
    let y; let m;
    if (text(q.month)) {
      const mm = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(text(q.month));
      if (!mm) throw new AppError('Month must be in YYYY-MM format');
      y = Number(mm[1]); m = Number(mm[2]);
    } else {
      const d = text(q.date) ? h.reqDate(q.date, 'Date') : now;
      y = Number(d.slice(0, 4)); m = Number(d.slice(5, 7));
    }
    from = `${y}-${pad(m)}-01`; to = `${y}-${pad(m)}-${pad(lastDayOf(y, m))}`;
    label = `${y}-${pad(m)}`;
  } else if (period === 'yearly') {
    let y;
    if (text(q.year)) {
      if (!/^\d{4}$/.test(text(q.year))) throw new AppError('Year must be in YYYY format');
      y = Number(text(q.year));
    } else y = Number((text(q.date) ? h.reqDate(q.date, 'Date') : now).slice(0, 4));
    from = `${y}-01-01`; to = `${y}-12-31`;
    label = String(y);
  } else if (period === 'custom') {
    if (!text(q.from) || !text(q.to)) throw new AppError('Custom period needs both from and to dates (YYYY-MM-DD)');
    from = h.reqDate(q.from, 'From date'); to = h.reqDate(q.to, 'To date');
    if (from > to) throw new AppError('From date cannot be after To date');
    const days = Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000) + 1;
    if (days > MAX_CUSTOM_DAYS) throw new AppError('Choose a date range of at most 5 years');
    label = `${from} to ${to}`;
  } else {
    throw new AppError('Period must be one of daily, monthly, yearly, custom');
  }

  let soon = EXPIRY_SOON_DAYS;
  if (text(q.expiring_days)) {
    soon = Number(q.expiring_days);
    if (!Number.isInteger(soon) || soon < 1 || soon > 730) throw new AppError('expiring_days must be a whole number between 1 and 730');
  }
  return { period, from, to, to_next: addDays(to, 1), label, today: now, expiring_days: soon };
}

/* ====================================================================== 1. stock summary */
// price of one kg of the batch's raw material, from what was actually weighed into the batch x the purchase rate
const RAW_PER_KG = `(SELECT b.id AS batch_id, COALESCE(SUM(bd.weighed_qty * mt.purchase_rate), 0) / NULLIF(b.current_output_kg, 0) AS raw_per_kg
                       FROM batch_master b LEFT JOIN batching_details bd ON bd.batch_id = b.id LEFT JOIN materials mt ON mt.id = bd.material_id
                      GROUP BY b.id, b.current_output_kg)`;

async function stockSummary() {
  const [[raw]] = await pool.query(
    `SELECT COUNT(*) AS materials,
            COALESCE(SUM(m.current_stock * ${KG}), 0) AS kg,
            COALESCE(SUM(m.current_stock * COALESCE(m.purchase_rate, 0)), 0) AS value,
            COALESCE(SUM(CASE WHEN ${KG} = 0 AND m.current_stock > 0 THEN 1 ELSE 0 END), 0) AS other_unit_materials
       FROM materials m WHERE m.is_active = 1`);

  const fg = await salesReport.stockSummary({});          // same packs / kg as the Sales dashboard
  // finished goods valued at the actual cost of the batch they came from (pouch + packing labour + raw material), as Sales does for COGS
  const [[fgv]] = await pool.query(
    `SELECT COALESCE(SUM(fg.available_qty * (COALESCE(pk.unit_pack, 0) + COALESCE(rm.raw_per_kg, 0) * r.weight_grams / 1000)), 0) AS value
       FROM finished_goods_stock fg
       JOIN product_packing_rates r ON r.id = fg.packing_rate_id AND r.is_active = 1
       JOIN product_master p ON p.id = r.product_id AND p.is_active = 1
       LEFT JOIN (SELECT batch_id, packing_rate_id,
                         SUM(total_bag_material_cost + production_cost) / NULLIF(SUM(accepted_bag_count), 0) AS unit_pack
                    FROM packing_details WHERE status <> 'CANCELLED' GROUP BY batch_id, packing_rate_id) pk
              ON pk.batch_id = fg.batch_id AND pk.packing_rate_id = fg.packing_rate_id
       LEFT JOIN ${RAW_PER_KG} rm ON rm.batch_id = fg.batch_id
      WHERE fg.available_qty > 0`);

  const low = await stockSvc.lowStock();                   // same rule as the Low-stock alert screen
  return {
    note: 'Snapshot as of now - not affected by the date filter',
    raw_material_stock: {
      kg: r3(raw.kg), materials: n0(raw.materials), materials_in_other_units: n0(raw.other_unit_materials), value: r2(raw.value),
    },
    finished_goods_stock: { packs: n0(fg.total_packs), kg: r3(fg.total_kg), value: r2(fgv.value) },
    stock_value: { raw_material: r2(raw.value), finished_goods: r2(fgv.value), total: r2(n0(raw.value) + n0(fgv.value)) },
    low_stock: {
      count: low.count,
      items: low.items.slice(0, 10).map((x) => ({
        material_id: x.id, material_code: x.material_code, material_name: x.material_name, unit: x.unit,
        current_stock: r3(x.current_stock), minimum_stock: r3(x.minimum_stock), shortage: r3(x.shortage),
      })),
    },
  };
}

/* ====================================================================== 2. production summary (batches by production date) */
async function productionSummary(f) {
  const [[t]] = await pool.query(
    `SELECT COUNT(*) AS total,
            COALESCE(SUM(status = 'IN_PROGRESS'), 0) AS running,
            COALESCE(SUM(status IN ('OPEN', 'ON_HOLD')), 0) AS pending,
            COALESCE(SUM(status = 'ON_HOLD'), 0) AS on_hold,
            COALESCE(SUM(status = 'COMPLETED'), 0) AS completed,
            COALESCE(SUM(planned_qty_kg), 0) AS planned_kg
       FROM batch_master WHERE status <> 'CANCELLED' AND production_date BETWEEN ? AND ?`, [f.from, f.to]);
  const [byStage] = await pool.query(
    `SELECT current_stage AS stage, COUNT(*) AS batches FROM batch_master
      WHERE status IN ('OPEN', 'IN_PROGRESS', 'ON_HOLD') AND production_date BETWEEN ? AND ? GROUP BY current_stage`, [f.from, f.to]);
  const cnt = new Map(byStage.map((x) => [x.stage, n0(x.batches)]));
  return {
    total_batches: n0(t.total), running_batches: n0(t.running), pending_batches: n0(t.pending), completed_batches: n0(t.completed),
    on_hold_batches: n0(t.on_hold), planned_kg: r3(t.planned_kg),
    active_by_stage: STAGES.filter((s) => s !== 'COMPLETED').map((s) => ({ stage: s, label: STAGE_LABEL[s], batches: cnt.get(s) || 0 })),
    definitions: {
      total: 'batches with a production date in the period (cancelled batches excluded)',
      running: 'status IN_PROGRESS', pending: 'status OPEN or ON_HOLD (waiting, not moving)', completed: 'status COMPLETED',
    },
  };
}

/* ====================================================================== 3. process-wise weight tracking */
// Every process is read from its own table by the date the work was done. Cancelled batches and rejected / cancelled / still-running
// entries are left out, so a kg is never counted twice. Input / output / loss are of the SAME entries, so loss % is always meaningful.
function processRow(key, label, row) {
  const input = r3(row.input_kg); const output = r3(row.output_kg);
  const loss = Math.max(r3(input - output), 0);
  return { process: key, label, input_kg: input, output_kg: output, loss_kg: loss, loss_pct: input > 0 ? r2((loss / input) * 100) : 0, entries: n0(row.entries) };
}

async function processWeights(f) {
  const a = [f.from, f.to];
  const q = async (sql, args = a) => (await pool.query(sql, args))[0][0];
  const [batching, filtering, roasting, grinding, blending, packing] = await Promise.all([
    q(`SELECT COALESCE(SUM(bd.weighed_qty), 0) AS input_kg, COALESCE(SUM(bd.weighed_qty), 0) AS output_kg, COUNT(*) AS entries
         FROM batching_details bd JOIN batch_master b ON b.id = bd.batch_id
        WHERE b.status <> 'CANCELLED' AND bd.entry_date BETWEEN ? AND ?`),
    q(`SELECT COALESCE(SUM(x.input_weight), 0) AS input_kg, COALESCE(SUM(x.output_weight), 0) AS output_kg, COUNT(*) AS entries
         FROM filtering_details x JOIN batch_master b ON b.id = x.batch_id
        WHERE b.status <> 'CANCELLED' AND x.filter_date BETWEEN ? AND ?`),
    q(`SELECT COALESCE(SUM(x.input_weight), 0) AS input_kg, COALESCE(SUM(x.output_weight), 0) AS output_kg, COUNT(*) AS entries
         FROM roasting_details x JOIN batch_master b ON b.id = x.batch_id
        WHERE b.status <> 'CANCELLED' AND x.status = 'COMPLETED' AND x.roast_date BETWEEN ? AND ?`),
    q(`SELECT COALESCE(SUM(x.input_weight), 0) AS input_kg, COALESCE(SUM(x.output_weight), 0) AS output_kg, COUNT(*) AS entries
         FROM grinding_details x JOIN batch_master b ON b.id = x.batch_id
        WHERE b.status <> 'CANCELLED' AND x.status = 'COMPLETED' AND x.grind_date BETWEEN ? AND ?`),
    q(`SELECT COALESCE(SUM(x.total_input_weight), 0) AS input_kg, COALESCE(SUM(x.output_weight), 0) AS output_kg, COUNT(*) AS entries
         FROM blending_details x JOIN batch_master b ON b.id = x.batch_id
        WHERE b.status <> 'CANCELLED' AND x.status = 'COMPLETED' AND x.start_time >= ? AND x.start_time < ?`, [f.from, f.to_next]),
    q(`SELECT COALESCE(SUM(x.total_packing_weight), 0) AS input_kg, COALESCE(SUM(x.accepted_weight), 0) AS output_kg, COUNT(*) AS entries
         FROM packing_details x JOIN batch_master b ON b.id = x.batch_id
        WHERE b.status <> 'CANCELLED' AND x.status <> 'CANCELLED' AND x.packing_date BETWEEN ? AND ?`),
  ]);
  const rows = [
    processRow('BATCHING', 'Batching', batching), processRow('FILTERING', 'Filtering', filtering),
    processRow('ROASTING', 'Roasting', roasting), processRow('GRINDING', 'Grinding', grinding),
    processRow('BLENDING', 'Blending', blending), processRow('PACKING', 'Packing', packing),
  ];
  return rows;
}

/* ====================================================================== 4. weight loss (whole production, completed batches) */
// Input = everything weighed into the batch, output = accepted packed weight. Only COMPLETED batches count, otherwise powder that is still
// being processed would show up as "loss". Each table is summed on its own first, so joining them never multiplies a weight.
async function weightLoss(f) {
  const [[r]] = await pool.query(
    `SELECT COUNT(*) AS batches, COALESCE(SUM(w.kg), 0) AS input_kg, COALESCE(SUM(p.kg), 0) AS output_kg
       FROM batch_master b
       LEFT JOIN (SELECT batch_id, SUM(weighed_qty) AS kg FROM batching_details GROUP BY batch_id) w ON w.batch_id = b.id
       LEFT JOIN (SELECT batch_id, SUM(accepted_weight) AS kg FROM packing_details WHERE status <> 'CANCELLED' GROUP BY batch_id) p ON p.batch_id = b.id
      WHERE b.status = 'COMPLETED' AND b.production_date BETWEEN ? AND ?`, [f.from, f.to]);
  const input = r3(r.input_kg); const output = r3(r.output_kg);
  const loss = Math.max(r3(input - output), 0);
  return {
    completed_batches: n0(r.batches), input_kg: input, output_kg: output, loss_kg: loss, loss_pct: input > 0 ? r2((loss / input) * 100) : 0,
    basis: 'completed batches produced in the period: raw material weighed in (Batching) vs accepted packed weight (Packing)',
  };
}

/* ====================================================================== 5 + 7. sales figures shared by Sales Summary and Profit & Loss */
async function salesCore(f) {
  const a = [f.from, f.to];
  const [[inv]] = await pool.query(
    `SELECT COUNT(*) AS orders, COALESCE(SUM(total_amount), 0) AS gross, COALESCE(SUM(total_qty), 0) AS packs
       FROM sales_invoices WHERE status = 'ACTIVE' AND invoice_date BETWEEN ? AND ?`, a);
  const [[ret]] = await pool.query(
    `SELECT COALESCE(SUM(IF(sr.resolution = 'REFUND', ri.amount, 0)), 0) AS refund, COALESCE(SUM(ri.qty), 0) AS packs
       FROM sales_return_items ri JOIN sales_returns sr ON sr.id = ri.return_id JOIN sales_invoices i ON i.id = sr.invoice_id
      WHERE i.status = 'ACTIVE' AND sr.return_date BETWEEN ? AND ?`, a);
  // packs sent / received per invoice line (cancelled deliveries do not count) - same rule as the Delivery screen
  const [[dq]] = await pool.query(
    `SELECT COALESCE(SUM(ii.qty), 0) AS ordered, COALESCE(SUM(s.sent), 0) AS sent, COALESCE(SUM(s.received), 0) AS received,
            COALESCE(SUM(ii.qty * r.weight_grams), 0) / 1000 AS ordered_kg, COALESCE(SUM(COALESCE(s.received, 0) * r.weight_grams), 0) / 1000 AS received_kg
       FROM sales_invoice_items ii
       JOIN sales_invoices i ON i.id = ii.invoice_id AND i.status = 'ACTIVE' AND i.invoice_date BETWEEN ? AND ?
       JOIN product_packing_rates r ON r.id = ii.packing_rate_id
       LEFT JOIN (SELECT di.invoice_item_id, SUM(di.qty) AS sent, SUM(IF(d.status = 'DELIVERED', di.qty, 0)) AS received
                    FROM sales_delivery_items di JOIN sales_deliveries d ON d.id = di.delivery_id
                   WHERE d.status <> 'CANCELLED' GROUP BY di.invoice_item_id) s ON s.invoice_item_id = ii.id`, a);
  const gross = r2(inv.gross); const refund = r2(ret.refund);
  return { inv, ret, dq, gross, refund, net: r2(gross - refund) };
}

function salesSummary(c) {
  const ordered = n0(c.dq.ordered); const sent = n0(c.dq.sent); const received = n0(c.dq.received);
  return {
    total_sales: c.gross, returns_value: c.refund, net_sales: c.net,
    orders: n0(c.inv.orders), ordered_quantity: ordered, ordered_kg: r3(c.dq.ordered_kg),
    delivered_quantity: received, delivered_kg: r3(c.dq.received_kg),
    pending_quantity: Math.max(ordered - received, 0), pending_kg: Math.max(r3(c.dq.ordered_kg - c.dq.received_kg), 0),
    in_transit_quantity: Math.max(sent - received, 0), not_dispatched_quantity: Math.max(ordered - sent, 0),
    returned_quantity: n0(c.ret.packs),
    definitions: {
      total_sales: 'invoice value of active (not cancelled) invoices dated in the period; net_sales = total_sales - refunded returns',
      quantity: 'packs of those invoices; delivered = packs on DELIVERED deliveries, pending = ordered - delivered (in transit + not dispatched)',
    },
  };
}

/* ====================================================================== 6. purchase summary */
async function purchaseSummary(f) {
  const a = [f.from, f.to];
  const [[po]] = await pool.query(
    `SELECT COUNT(*) AS pos, COALESCE(SUM(net_amount), 0) AS amount
       FROM po_master WHERE status <> 'CANCELLED' AND po_date BETWEEN ? AND ?`, a);
  const [[rc]] = await pool.query(
    `SELECT COUNT(*) AS receipts, COALESCE(SUM(t.inward_qty * ${KG}), 0) AS kg
       FROM material_stock_transactions t JOIN materials m ON m.id = t.material_id
      WHERE t.txn_type = 'INWARD' AND t.txn_date >= ? AND t.txn_date < ?`, [f.from, f.to_next]);
  // Pending GRN = open PO (with-GRN type) whose ordered quantity of a material is not yet fully received.
  // Received = INWARD stock entries linked to the PO (material_stock_transactions.po_id), same link the Sales requirement screen uses.
  // PO lines are grouped per material first so a material listed twice on a PO is not compared twice.
  const pending = async (where, args) => (await pool.query(
    `SELECT COUNT(DISTINCT x.po_id) AS pos, COUNT(*) AS material_lines, COALESCE(SUM(x.ordered - x.received), 0) AS qty
       FROM (SELECT l.po_id, l.material_id, l.ordered, COALESCE(rc.received, 0) AS received
               FROM (SELECT pi.po_id, pi.material_id, SUM(pi.qty) AS ordered FROM po_items pi
                       JOIN po_master p ON p.id = pi.po_id AND p.status = 'OPEN' AND COALESCE(p.grn_type, 'WITH_GRN') <> 'WITHOUT_GRN' ${where}
                      GROUP BY pi.po_id, pi.material_id) l
               LEFT JOIN (SELECT po_id, material_id, SUM(inward_qty) AS received FROM material_stock_transactions
                           WHERE txn_type = 'INWARD' AND po_id IS NOT NULL GROUP BY po_id, material_id) rc
                      ON rc.po_id = l.po_id AND rc.material_id = l.material_id) x
      WHERE x.ordered - x.received > 0.0005`, args))[0][0];
  const inPeriod = await pending('AND p.po_date BETWEEN ? AND ?', a);
  const overall = await pending('', []);
  const [[ord]] = await pool.query(
    `SELECT COALESCE(SUM(pi.qty), 0) AS ordered FROM po_items pi JOIN po_master p ON p.id = pi.po_id
      WHERE p.status <> 'CANCELLED' AND p.po_date BETWEEN ? AND ?`, a);
  return {
    purchase_amount: r2(po.amount), purchase_orders: n0(po.pos), ordered_quantity: r3(ord.ordered),
    received_quantity_kg: r3(rc.kg), receipts: n0(rc.receipts),
    pending_grn: { purchase_orders: n0(inPeriod.pos), material_lines: n0(inPeriod.material_lines), pending_quantity: r3(inPeriod.qty) },
    pending_grn_overall: { purchase_orders: n0(overall.pos), material_lines: n0(overall.material_lines), pending_quantity: r3(overall.qty) },
    definitions: {
      purchase_amount: 'net amount of purchase orders (not cancelled) dated in the period',
      received_quantity_kg: 'material receipts (INWARD) in the period, KG and GRAM materials converted to kg',
      pending_grn: 'open with-GRN purchase orders of the period with material still to be received; overall = all open purchase orders',
    },
  };
}

/* ====================================================================== 7. profit & loss */
// Same rules as the Monthly Sales & Profit report: revenue = invoices - refunded returns, cost = ACTUAL cost of the packs sold
// (each pack costed at the batch it came from, returns reversed, replacements added). Packing cost / production cost are the two parts of the
// packing cost snapshot: pouch (bag) material cost and packing labour. So actual profit here = the "estimated profit" of the Sales report.
async function profitLoss(f, c) {
  const SQ = "(IF(l.direction = 'OUT', 1, -1) * CAST(l.qty AS SIGNED))";   // packs sold count +, packs put back count -
  const [[k]] = await pool.query(
    `SELECT COALESCE(SUM(${SQ} * l.unit_material_cost), 0) AS material,
            COALESCE(SUM(${SQ} * l.unit_packing_cost * COALESCE(pk.bag_share, 1)), 0) AS packing,
            COALESCE(SUM(${SQ} * l.unit_packing_cost * (1 - COALESCE(pk.bag_share, 1))), 0) AS production
       FROM sales_stock_ledger l
       JOIN sales_invoices i ON i.id = l.invoice_id
       LEFT JOIN (SELECT batch_id, packing_rate_id,
                         SUM(total_bag_material_cost) / NULLIF(SUM(total_bag_material_cost + production_cost), 0) AS bag_share
                    FROM packing_details WHERE status <> 'CANCELLED' GROUP BY batch_id, packing_rate_id) pk
              ON pk.batch_id = l.batch_id AND pk.packing_rate_id = l.packing_rate_id
      WHERE l.source_type <> 'CANCEL' AND i.status = 'ACTIVE' AND l.txn_date BETWEEN ? AND ?`, [f.from, f.to]);
  const material = r2(k.material); const production = r2(k.production); const packing = r2(k.packing);
  const totalCost = r2(material + production + packing);
  const profit = r2(c.net - totalCost);
  return {
    sales_revenue: c.net, gross_sales: c.gross, returns_value: c.refund,
    material_cost: material, production_cost: production, packing_cost: packing, total_cost: totalCost,
    actual_profit_loss: profit, result: profit > 0 ? 'PROFIT' : profit < 0 ? 'LOSS' : 'BREAK_EVEN',
    profit_margin_pct: c.net > 0 ? r2((profit / c.net) * 100) : 0,
    definitions: {
      sales_revenue: 'invoices dated in the period - refunded returns',
      material_cost: 'raw material cost of the packs sold (purchase rate of what was weighed into their batch)',
      packing_cost: 'pouch / bag material cost of the packs sold', production_cost: 'packing labour (production rate) cost of the packs sold',
      actual_profit_loss: 'sales_revenue - (material_cost + production_cost + packing_cost)',
    },
  };
}

/* ====================================================================== 8. invoice tracking */
// One row per invoice dated in the period. Every figure comes from a sub-query grouped by invoice, so no invoice can appear twice.
async function invoiceTracking(f, q) {
  let limit = Number(q.invoice_limit) || 20;
  limit = Math.min(Math.max(Math.floor(limit), 1), 200);
  const [rows] = await pool.query(
    `SELECT i.id AS invoice_id, i.invoice_no, i.invoice_date, i.total_amount, c.customer_name,
            COALESCE(it.total, 0) AS total_qty, COALESCE(dl.sent, 0) AS sent_qty, COALESCE(dl.received, 0) AS received_qty,
            dl.first_dispatch_date, dl.delivered_date,
            COALESCE(rq.prod_required, 0) AS prod_required, COALESCE(pk.packed, 0) AS prod_packed, pk.pack_date AS prod_pack_date,
            COALESCE(pb.batches, 0) AS prod_batches, pb.stage_idx,
            sp.pack_date AS stock_pack_date
       FROM sales_invoices i
       JOIN sales_customers c ON c.id = i.customer_id
       LEFT JOIN (SELECT invoice_id, SUM(qty) AS total FROM sales_invoice_items GROUP BY invoice_id) it ON it.invoice_id = i.id
       LEFT JOIN (SELECT d.invoice_id, SUM(di.qty) AS sent, SUM(IF(d.status = 'DELIVERED', di.qty, 0)) AS received,
                         MIN(d.delivery_date) AS first_dispatch_date,
                         MAX(IF(d.status = 'DELIVERED', DATE(COALESCE(d.delivered_at, d.delivery_date)), NULL)) AS delivered_date
                    FROM sales_deliveries d JOIN sales_delivery_items di ON di.delivery_id = d.id
                   WHERE d.status <> 'CANCELLED' GROUP BY d.invoice_id) dl ON dl.invoice_id = i.id
       LEFT JOIN (SELECT invoice_id, SUM(production_required) AS prod_required FROM sales_production_requirements
                   WHERE status = 'OPEN' GROUP BY invoice_id) rq ON rq.invoice_id = i.id
       LEFT JOIN (SELECT spr.invoice_id, SUM(pd.accepted_bag_count) AS packed, MAX(pd.packing_date) AS pack_date
                    FROM sales_production_requirements spr
                    JOIN sales_requirement_batches srb ON srb.requirement_id = spr.id
                    JOIN packing_details pd ON pd.batch_id = srb.batch_id AND pd.packing_rate_id = spr.packing_rate_id AND pd.status <> 'CANCELLED'
                   WHERE spr.status = 'OPEN' GROUP BY spr.invoice_id) pk ON pk.invoice_id = i.id
       LEFT JOIN (SELECT spr.invoice_id, COUNT(*) AS batches,
                         MIN(FIELD(b.current_stage, 'BATCHING', 'FILTERING', 'ROASTING', 'GRINDING', 'BLENDING', 'PACKING', 'COMPLETED')) AS stage_idx
                    FROM sales_production_requirements spr
                    JOIN sales_requirement_batches srb ON srb.requirement_id = spr.id
                    JOIN batch_master b ON b.id = srb.batch_id AND b.status <> 'CANCELLED'
                   WHERE spr.status = 'OPEN' GROUP BY spr.invoice_id) pb ON pb.invoice_id = i.id
       LEFT JOIN (SELECT l.invoice_id, MAX(pd.packing_date) AS pack_date
                    FROM sales_stock_ledger l
                    JOIN packing_details pd ON pd.batch_id = l.batch_id AND pd.packing_rate_id = l.packing_rate_id AND pd.status <> 'CANCELLED'
                   WHERE l.source_type = 'SALE' GROUP BY l.invoice_id) sp ON sp.invoice_id = i.id
      WHERE i.status = 'ACTIVE' AND i.invoice_date BETWEEN ? AND ?`, [f.from, f.to]);

  const dayDiff = (a, b) => Math.round((new Date(`${String(b).slice(0, 10)}T00:00:00Z`) - new Date(`${String(a).slice(0, 10)}T00:00:00Z`)) / 86400000);
  const summary = { invoices: rows.length, delivered: 0, pending: 0, by_stage: {} };
  const items = rows.map((r) => {
    const total = n0(r.total_qty); const sent = n0(r.sent_qty); const received = n0(r.received_qty);
    const needProd = n0(r.prod_required) > 0 && n0(r.prod_packed) < n0(r.prod_required);
    let stage; let label;
    if (needProd) {
      if (!n0(r.prod_batches)) { stage = 'PRODUCTION_PENDING'; label = 'Production pending (no batch yet)'; }
      else { stage = STAGES[Math.min(n0(r.stage_idx) || 1, 6) - 1]; label = `In production - ${STAGE_LABEL[stage]}`; }
    } else if (sent <= 0) { stage = 'READY_FOR_DELIVERY'; label = 'Packed - ready for delivery'; }
    else if (sent < total) { stage = 'PARTIALLY_DISPATCHED'; label = 'Partially dispatched'; }
    else if (received < total) { stage = 'IN_TRANSIT'; label = 'Dispatched - in transit'; }
    else { stage = 'DELIVERED'; label = 'Delivered'; }

    const delivered = stage === 'DELIVERED';
    const deliveredDate = delivered ? (r.delivered_date || null) : null;
    const packingDate = needProd ? null : (r.prod_pack_date || r.stock_pack_date || null);
    const pendingDays = delivered ? 0 : Math.max(dayDiff(r.invoice_date, f.today), 0);
    summary.by_stage[stage] = (summary.by_stage[stage] || 0) + 1;
    if (delivered) summary.delivered += 1; else summary.pending += 1;
    return {
      invoice_id: r.invoice_id, invoice_no: r.invoice_no, customer_name: r.customer_name, invoice_date: String(r.invoice_date).slice(0, 10),
      invoice_amount: r2(r.total_amount), total_quantity: total, delivered_quantity: received,
      current_stage: stage, current_stage_label: label,
      packing_date: packingDate ? String(packingDate).slice(0, 10) : null,
      dispatch_date: r.first_dispatch_date ? String(r.first_dispatch_date).slice(0, 10) : null,
      delivery_date: deliveredDate ? String(deliveredDate).slice(0, 10) : null,
      pending_days: pendingDays,
      turnaround_days: delivered && deliveredDate ? Math.max(dayDiff(r.invoice_date, deliveredDate), 0) : null,
    };
  });
  // undelivered first, the longest waiting at the top
  items.sort((a, b) => (a.current_stage === 'DELIVERED') - (b.current_stage === 'DELIVERED') || b.pending_days - a.pending_days || b.invoice_id - a.invoice_id);
  return { summary, items: items.slice(0, limit), shown: Math.min(items.length, limit),
    definitions: { pending_days: 'days since the invoice date while the invoice is not fully delivered (0 once delivered)',
      current_stage: 'production stage while packs are still to be produced for the invoice, otherwise the delivery status' } };
}

/* ====================================================================== 9. expiry summary */
// Expiry comes from the use-by date of the packing entries. Stock is kept per batch + pack size, so when one batch + pack size was packed on
// several runs with different use-by dates, its available packs are split in proportion to the packs each run produced (exact when the dates are equal).
async function expirySummary(f) {
  const until = addDays(f.today, f.expiring_days);
  const [rows] = await pool.query(
    `SELECT b.batch_no, p.product_name, r.sku_code, r.packing_size_label, r.weight_grams, g.use_by_date,
            fg.available_qty * g.accepted / g.total AS packs
       FROM finished_goods_stock fg
       JOIN (SELECT batch_id, packing_rate_id, use_by_date, SUM(accepted_bag_count) AS accepted,
                    SUM(SUM(accepted_bag_count)) OVER (PARTITION BY batch_id, packing_rate_id) AS total
               FROM packing_details WHERE status <> 'CANCELLED' AND use_by_date IS NOT NULL
              GROUP BY batch_id, packing_rate_id, use_by_date) g ON g.batch_id = fg.batch_id AND g.packing_rate_id = fg.packing_rate_id
       JOIN batch_master b ON b.id = fg.batch_id
       JOIN product_packing_rates r ON r.id = fg.packing_rate_id
       JOIN product_master p ON p.id = fg.product_id
      WHERE fg.available_qty > 0 AND g.total > 0 AND g.use_by_date <= ?
      ORDER BY g.use_by_date, b.batch_no`, [until]);

  const zero = () => ({ packs: 0, kg: 0, batches: new Set(), skus: new Set() });
  const exp = zero(); const soon = zero();
  const list = [];
  for (const x of rows) {
    const packs = Number(x.packs); if (!(packs > 0)) continue;
    const kg = (packs * Number(x.weight_grams)) / 1000;
    const date = String(x.use_by_date).slice(0, 10);
    const expired = date < f.today;
    const bucket = expired ? exp : soon;
    bucket.packs += packs; bucket.kg += kg; bucket.batches.add(x.batch_no); bucket.skus.add(x.sku_code);
    list.push({
      status: expired ? 'EXPIRED' : 'EXPIRING', batch_no: x.batch_no, product_name: x.product_name, sku_code: x.sku_code,
      packing_size_label: x.packing_size_label, use_by_date: date, days_left: Math.round((new Date(`${date}T00:00:00Z`) - new Date(`${f.today}T00:00:00Z`)) / 86400000),
      packs: Math.round(packs), kg: r3(kg),
    });
  }
  const shape = (b) => ({ packs: Math.round(b.packs), kg: r3(b.kg), batches: b.batches.size, skus: b.skus.size });
  return {
    note: `Snapshot as of ${f.today} - not affected by the date filter. Expiring = use-by date within the next ${f.expiring_days} days`,
    as_of: f.today, expiring_days: f.expiring_days,
    expired: shape(exp), expiring: shape(soon),
    items: list.slice(0, 20),
  };
}

/* ====================================================================== 10. recent activities */
const at = (v) => (v ? (String(v).length <= 10 ? `${v} 00:00:00` : String(v)) : null);
async function recentActivities(q) {
  let limit = Number(q.activity_limit) || 15;
  limit = Math.min(Math.max(Math.floor(limit), 1), 50);
  const L = limit;
  const [batchNew, batchDone, packs, invoices, dispatched, delivered, returns, pos, receipts] = (await Promise.all([
    pool.query(`SELECT b.id, b.batch_no, b.created_at AS at, b.planned_qty_kg, p.product_name, u.full_name AS by_name
                  FROM batch_master b JOIN product_master p ON p.id = b.product_id LEFT JOIN users u ON u.id = b.created_by
                 WHERE b.status <> 'CANCELLED' ORDER BY b.id DESC LIMIT ?`, [L]),
    pool.query(`SELECT b.id, b.batch_no, b.completed_at AS at, p.product_name FROM batch_master b JOIN product_master p ON p.id = b.product_id
                 WHERE b.status = 'COMPLETED' AND b.completed_at IS NOT NULL ORDER BY b.completed_at DESC, b.id DESC LIMIT ?`, [L]),
    pool.query(`SELECT pd.id, pd.packing_date AS at, pd.accepted_bag_count, pd.accepted_weight, b.batch_no, r.sku_code, p.product_name, u.full_name AS by_name
                  FROM packing_details pd JOIN batch_master b ON b.id = pd.batch_id JOIN product_packing_rates r ON r.id = pd.packing_rate_id
                  JOIN product_master p ON p.id = pd.product_id LEFT JOIN users u ON u.id = pd.operator_id
                 WHERE pd.status <> 'CANCELLED' ORDER BY pd.id DESC LIMIT ?`, [L]),
    pool.query(`SELECT i.id, i.invoice_no, i.created_at AS at, i.total_amount, i.total_qty, c.customer_name, u.full_name AS by_name
                  FROM sales_invoices i JOIN sales_customers c ON c.id = i.customer_id LEFT JOIN users u ON u.id = i.created_by
                 WHERE i.status = 'ACTIVE' ORDER BY i.id DESC LIMIT ?`, [L]),
    pool.query(`SELECT d.id, d.delivery_no, d.created_at AS at, d.total_qty, i.invoice_no, c.customer_name, u.full_name AS by_name
                  FROM sales_deliveries d JOIN sales_invoices i ON i.id = d.invoice_id JOIN sales_customers c ON c.id = d.customer_id LEFT JOIN users u ON u.id = d.created_by
                 WHERE d.status <> 'CANCELLED' ORDER BY d.id DESC LIMIT ?`, [L]),
    pool.query(`SELECT d.id, d.delivery_no, d.delivered_at AS at, d.total_qty, i.invoice_no, c.customer_name
                  FROM sales_deliveries d JOIN sales_invoices i ON i.id = d.invoice_id JOIN sales_customers c ON c.id = d.customer_id
                 WHERE d.status = 'DELIVERED' AND d.delivered_at IS NOT NULL ORDER BY d.delivered_at DESC, d.id DESC LIMIT ?`, [L]),
    pool.query(`SELECT sr.id, sr.return_no, sr.created_at AS at, sr.total_qty, sr.resolution, i.invoice_no, c.customer_name, u.full_name AS by_name
                  FROM sales_returns sr JOIN sales_invoices i ON i.id = sr.invoice_id JOIN sales_customers c ON c.id = sr.customer_id LEFT JOIN users u ON u.id = sr.created_by
                 ORDER BY sr.id DESC LIMIT ?`, [L]),
    pool.query(`SELECT p.id, p.po_no, p.created_at AS at, p.net_amount, vd.vendor_name, u.full_name AS by_name
                  FROM po_master p JOIN vendors vd ON vd.id = p.vendor_id LEFT JOIN users u ON u.id = p.created_by
                 WHERE p.status <> 'CANCELLED' ORDER BY p.id DESC LIMIT ?`, [L]),
    pool.query(`SELECT t.id, t.txn_date AS at, t.inward_qty, t.reference_no, m.material_name, m.unit, vd.vendor_name, u.full_name AS by_name
                  FROM material_stock_transactions t JOIN materials m ON m.id = t.material_id LEFT JOIN vendors vd ON vd.id = t.vendor_id LEFT JOIN users u ON u.id = t.entered_by
                 WHERE t.txn_type = 'INWARD' ORDER BY t.id DESC LIMIT ?`, [L]),
  ])).map((x) => x[0]);

  const ev = [];
  const push = (type, module, row, title, description, ref) => { if (row.at) ev.push({ type, module, title, description, reference: ref, at: at(row.at), done_by: row.by_name || null }); };
  batchNew.forEach((x) => push('BATCH_STARTED', 'Production', x, 'Batch started', `${x.batch_no} - ${x.product_name}, ${r3(x.planned_qty_kg)} kg planned`, x.batch_no));
  batchDone.forEach((x) => push('BATCH_COMPLETED', 'Production', x, 'Batch completed', `${x.batch_no} - ${x.product_name}`, x.batch_no));
  packs.forEach((x) => push('PACKING', 'Packing', x, 'Packing entry', `${x.batch_no} - ${n0(x.accepted_bag_count)} packs of ${x.sku_code} (${r3(x.accepted_weight)} kg)`, x.batch_no));
  invoices.forEach((x) => push('INVOICE_CREATED', 'Sales', x, 'Sales invoice', `${x.invoice_no} - ${x.customer_name}, ${n0(x.total_qty)} packs, Rs ${r2(x.total_amount)}`, x.invoice_no));
  dispatched.forEach((x) => push('DELIVERY_DISPATCHED', 'Sales', x, 'Delivery dispatched', `${x.delivery_no} for ${x.invoice_no} - ${x.customer_name}, ${n0(x.total_qty)} packs`, x.delivery_no));
  delivered.forEach((x) => push('DELIVERY_DELIVERED', 'Sales', x, 'Delivery completed', `${x.delivery_no} for ${x.invoice_no} - ${x.customer_name}, ${n0(x.total_qty)} packs`, x.delivery_no));
  returns.forEach((x) => push('SALES_RETURN', 'Sales', x, 'Sales return', `${x.return_no} against ${x.invoice_no} - ${x.customer_name}, ${n0(x.total_qty)} packs (${String(x.resolution).toLowerCase()})`, x.return_no));
  pos.forEach((x) => push('PURCHASE_ORDER', 'Purchase', x, 'Purchase order', `${x.po_no} - ${x.vendor_name}, Rs ${r2(x.net_amount)}`, x.po_no));
  receipts.forEach((x) => push('MATERIAL_RECEIPT', 'Stock', x, 'Material received', `${x.material_name} - ${r3(x.inward_qty)} ${x.unit || ''}${x.vendor_name ? ` from ${x.vendor_name}` : ''}`.trim(), x.reference_no || null));
  ev.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return ev.slice(0, limit);
}

/* ====================================================================== main dashboard */
async function main(q = {}) {
  const f = resolveFilter(q);
  const core = await salesCore(f);
  const [stock, production, process, loss, purchase, pl, invoices, expiry, recent] = await Promise.all([
    stockSummary(), productionSummary(f), processWeights(f), weightLoss(f), purchaseSummary(f),
    profitLoss(f, core), invoiceTracking(f, q), expirySummary(f), recentActivities(q),
  ]);
  return {
    filter: { period: f.period, from: f.from, to: f.to, label: f.label, as_of: f.today },
    stock_summary: stock,
    production_summary: production,
    process_weight_tracking: process,
    weight_loss: loss,
    sales_summary: salesSummary(core),
    purchase_summary: purchase,
    profit_loss: pl,
    invoice_tracking: invoices,
    expiry_summary: expiry,
    recent_activities: recent,
  };
}

module.exports = { today, main, resolveFilter };
