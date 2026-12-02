const { pool, withTransaction } = require('../config/db');
const { audit } = require('../utils/audit');
const { nextNumber } = require('../utils/numbering');
const AppError = require('../utils/AppError');
const v = require('../utils/validate');
const stock = require('./stockService');

/**
 * GRN = Goods Received Note.   Purchase Order -> GRN -> Material Stock
 *
 * Quantities of one PO line:
 *   received = accepted + rejected          (what came through the gate, per GRN)
 *   pending  = PO qty - total ACCEPTED      (rejected goods go back to the vendor, so they are still owed)
 *   a GRN may receive at most `pending`     (over-receiving is refused)
 * Only the ACCEPTED quantity is added to Material Stock, through stockService.postTxn (the only place that moves stock).
 */
const EPS = 0.0005;
const r3 = (n) => Math.round(Number(n) * 1000) / 1000;
const num = (x) => (x === null || x === undefined || x === '' ? 0 : Number(x));
const blank = (x) => x === undefined || x === null || String(x).trim() === '';
const qcOf = (received, accepted, rejected) => (num(accepted) <= EPS ? 'REJECTED' : num(rejected) > EPS ? 'PARTIAL' : 'ACCEPTED');
// GRN status of a whole PO
const poStatusOf = (grnCount, accepted, pending) => (!grnCount ? 'NOT_RECEIVED' : pending <= EPS && accepted > EPS ? 'COMPLETED' : 'PARTIAL');

/* ---------- balances of every line of a PO (ordered / received / accepted / rejected / pending) ---------- */
async function lineBalances(db, poId) {
  const [rows] = await db.query(
    `SELECT x.id AS po_item_id, x.material_id, m.material_code, m.material_name, x.qty AS po_qty, x.unit,
            COALESCE(SUM(gi.received_qty), 0) AS received_qty, COALESCE(SUM(gi.accepted_qty), 0) AS accepted_qty,
            COALESCE(SUM(gi.rejected_qty), 0) AS rejected_qty
       FROM po_items x
       JOIN materials m ON m.id = x.material_id
       LEFT JOIN grn_items gi ON gi.po_item_id = x.id
      WHERE x.po_id = ?
      GROUP BY x.id, x.material_id, m.material_code, m.material_name, x.qty, x.unit
      ORDER BY x.id`, [poId]);
  return rows.map((r) => ({
    ...r, po_qty: num(r.po_qty), received_qty: r3(r.received_qty), accepted_qty: r3(r.accepted_qty), rejected_qty: r3(r.rejected_qty),
    pending_qty: Math.max(r3(num(r.po_qty) - num(r.accepted_qty)), 0),
  }));
}

const sumLines = (lines) => {
  const t = lines.reduce((a, l) => ({ po: a.po + l.po_qty, rec: a.rec + l.received_qty, acc: a.acc + l.accepted_qty, rej: a.rej + l.rejected_qty, pen: a.pen + l.pending_qty }),
    { po: 0, rec: 0, acc: 0, rej: 0, pen: 0 });
  return { po_qty: r3(t.po), received_qty: r3(t.rec), accepted_qty: r3(t.acc), rejected_qty: r3(t.rej), pending_qty: r3(t.pen) };
};

/* ---------- POs for the GRN screen: open POs that still have something pending ---------- */
async function openPOs(q = {}) {
  const where = ["p.status = 'OPEN'",
    `EXISTS (SELECT 1 FROM po_items x WHERE x.po_id = p.id
              AND x.qty > COALESCE((SELECT SUM(gi.accepted_qty) FROM grn_items gi WHERE gi.po_item_id = x.id), 0))`];
  const args = [];
  const s = v.clean(q.search);
  if (s) { where.push('(p.po_no LIKE ? OR vd.vendor_name LIKE ? OR i.indent_no LIKE ?)'); args.push(`%${s}%`, `%${s}%`, `%${s}%`); }
  const [rows] = await pool.query(
    `SELECT p.id, p.po_no, vd.vendor_name, i.indent_no, DATE_FORMAT(p.po_date, '%Y-%m-%d') AS po_date, DATE_FORMAT(p.delivery_date, '%Y-%m-%d') AS delivery_date
       FROM po_master p JOIN vendors vd ON vd.id = p.vendor_id JOIN indents i ON i.id = p.indent_id
      WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT 300`, args);
  return { items: rows };
}

/* ---------- pick a PO: vendor, indent, materials, PO qty and what is already received / pending ---------- */
async function prefill(poIdRaw) {
  const poId = v.toId(poIdRaw, 'purchase order');
  const [[p]] = await pool.query(
    `SELECT p.id, p.po_no, p.status, p.vendor_id, p.indent_id, DATE_FORMAT(p.po_date, '%Y-%m-%d') AS po_date,
            DATE_FORMAT(p.delivery_date, '%Y-%m-%d') AS delivery_date, vd.vendor_name, vd.vendor_code, i.indent_no
       FROM po_master p JOIN vendors vd ON vd.id = p.vendor_id JOIN indents i ON i.id = p.indent_id WHERE p.id = ?`, [poId]);
  if (!p) throw new AppError('Purchase order not found', 404);
  if (p.status !== 'OPEN') throw new AppError(`${p.po_no} is cancelled. Goods cannot be received against it`, 409);
  const items = await lineBalances(pool, poId);
  return { po: p, items, summary: sumLines(items) };
}

/* ---------- list of GRNs ---------- */
async function list(q) {
  const { page, limit, offset } = v.paging(q);
  const where = []; const args = [];
  const s = v.clean(q.search);
  if (s) { where.push('(g.grn_no LIKE ? OR g.invoice_no LIKE ? OR p.po_no LIKE ? OR vd.vendor_name LIKE ? OR i.indent_no LIKE ?)'); args.push(...Array(5).fill(`%${s}%`)); }
  if (q.po_id) { where.push('g.po_id = ?'); args.push(v.toId(q.po_id, 'purchase order')); }
  const st = String(q.status || '').toUpperCase();
  const having = ['ACCEPTED', 'PARTIAL', 'REJECTED'].includes(st) ? `HAVING qc_status = '${st}'` : '';
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const base = `
    SELECT g.id, g.grn_no, g.po_id, g.invoice_no, DATE_FORMAT(g.delivery_date, '%Y-%m-%d') AS delivery_date, p.po_no, vd.vendor_name, i.indent_no,
           COALESCE(SUM(gi.received_qty), 0) AS received_qty, COALESCE(SUM(gi.accepted_qty), 0) AS accepted_qty, COALESCE(SUM(gi.rejected_qty), 0) AS rejected_qty,
           COUNT(gi.id) AS line_count,
           CASE WHEN COALESCE(SUM(gi.accepted_qty), 0) <= 0 THEN 'REJECTED' WHEN COALESCE(SUM(gi.rejected_qty), 0) > 0 THEN 'PARTIAL' ELSE 'ACCEPTED' END AS qc_status
      FROM grn_master g
      JOIN po_master p ON p.id = g.po_id JOIN vendors vd ON vd.id = g.vendor_id JOIN indents i ON i.id = g.indent_id
      LEFT JOIN grn_items gi ON gi.grn_id = g.id
      ${w} GROUP BY g.id, g.grn_no, g.po_id, g.invoice_no, g.delivery_date, p.po_no, vd.vendor_name, i.indent_no ${having}`;
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM (${base}) x`, args);
  const [rows] = await pool.query(`${base} ORDER BY g.id DESC LIMIT ? OFFSET ?`, [...args, limit, offset]);
  const [[sum]] = await pool.query(
    `SELECT COUNT(DISTINCT g.id) AS n, COALESCE(SUM(gi.accepted_qty), 0) AS accepted, COALESCE(SUM(gi.rejected_qty), 0) AS rejected
       FROM grn_master g LEFT JOIN grn_items gi ON gi.grn_id = g.id`);
  return {
    items: rows.map((r) => ({ ...r, received_qty: r3(r.received_qty), accepted_qty: r3(r.accepted_qty), rejected_qty: r3(r.rejected_qty), line_count: Number(r.line_count) })),
    page, limit, total, total_pages: Math.max(Math.ceil(total / limit), 1),
    summary: { count: Number(sum.n), accepted_qty: r3(sum.accepted), rejected_qty: r3(sum.rejected) },
  };
}

/* ---------- one GRN, with the running balance of its PO ---------- */
async function detail(idRaw, db = pool) {
  const id = v.toId(idRaw, 'GRN');
  const [[g]] = await db.query(
    `SELECT g.id, g.grn_no, g.po_id, g.vendor_id, g.indent_id, g.invoice_no, g.remarks, g.status, DATE_FORMAT(g.delivery_date, '%Y-%m-%d') AS delivery_date,
            DATE_FORMAT(g.created_at, '%Y-%m-%d %H:%i') AS created_at, p.po_no, p.status AS po_status, vd.vendor_name, vd.vendor_code, i.indent_no, u.full_name AS created_by_name
       FROM grn_master g JOIN po_master p ON p.id = g.po_id JOIN vendors vd ON vd.id = g.vendor_id JOIN indents i ON i.id = g.indent_id
       LEFT JOIN users u ON u.id = g.created_by WHERE g.id = ?`, [id]);
  if (!g) throw new AppError('GRN not found', 404);
  const [items] = await db.query(
    `SELECT gi.id, gi.po_item_id, gi.material_id, m.material_code, m.material_name, gi.po_qty, gi.received_qty, gi.accepted_qty, gi.rejected_qty,
            gi.unit, gi.stock_txn_id, gi.remarks
       FROM grn_items gi JOIN materials m ON m.id = gi.material_id WHERE gi.grn_id = ? ORDER BY gi.id`, [id]);
  const lines = await lineBalances(db, g.po_id);
  const byItem = new Map(lines.map((l) => [l.po_item_id, l]));
  const out = items.map((x) => {
    const b = byItem.get(x.po_item_id);
    return { ...x, po_qty: num(x.po_qty), received_qty: num(x.received_qty), accepted_qty: num(x.accepted_qty), rejected_qty: num(x.rejected_qty),
      total_received: b ? b.received_qty : null, total_accepted: b ? b.accepted_qty : null, pending_qty: b ? b.pending_qty : null };
  });
  const t = out.reduce((a, x) => ({ rec: a.rec + x.received_qty, acc: a.acc + x.accepted_qty, rej: a.rej + x.rejected_qty }), { rec: 0, acc: 0, rej: 0 });
  return { grn: { ...g, received_qty: r3(t.rec), accepted_qty: r3(t.acc), rejected_qty: r3(t.rej), qc_status: qcOf(t.rec, t.acc, t.rej) }, items: out, po_summary: sumLines(lines) };
}

/* ---------- save a GRN ---------- */
async function create(body, userId, ip) {
  const poId = v.toId(body.po_id, 'purchase order');
  const invoiceNo = v.reqStr(body.invoice_no, 'Invoice number', 50);
  const deliveryDate = v.date(body.delivery_date, 'Delivery date');
  const remarks = v.optStr(body.remarks, 'Remarks', 500);
  if (!Array.isArray(body.items) || !body.items.length) throw new AppError('Enter the received quantity of at least one material');

  // 1) normalise what was typed (received = accepted + rejected; a missing one is worked out from the other two)
  const seen = new Set();
  const typed = [];
  for (const x of body.items) {
    const poItemId = v.toId(x.po_item_id, 'PO line');
    if (seen.has(poItemId)) throw new AppError('The same material line is sent twice');
    seen.add(poItemId);
    const received = v.num(x.received_qty, 'Received quantity');
    let accepted = blank(x.accepted_qty) ? null : v.num(x.accepted_qty, 'Accepted quantity');
    let rejected = blank(x.rejected_qty) ? null : v.num(x.rejected_qty, 'Rejected quantity');
    if (accepted === null && rejected === null) { accepted = received; rejected = 0; }
    else if (accepted === null) accepted = r3(received - rejected);
    else if (rejected === null) rejected = r3(received - accepted);
    if (received <= EPS && accepted <= EPS && rejected <= EPS) continue;           // line not received in this GRN
    typed.push({ poItemId, received, accepted, rejected, remarks: v.optStr(x.remarks, 'Line remarks', 255) });
  }
  if (!typed.length) throw new AppError('Enter the received quantity of at least one material');

  return withTransaction(async (conn) => {
    // 2) lock the PO: two GRNs of the same PO are saved one after the other, so quantities and the duplicate check stay true
    const [[po]] = await conn.query(
      `SELECT id, po_no, status, vendor_id, indent_id, DATE_FORMAT(po_date, '%Y-%m-%d') AS po_date FROM po_master WHERE id = ? FOR UPDATE`, [poId]);
    if (!po) throw new AppError('Purchase order not found', 404);
    if (po.status !== 'OPEN') throw new AppError(`${po.po_no} is cancelled. Goods cannot be received against it`, 409);
    if (deliveryDate < po.po_date) throw new AppError(`Delivery date cannot be before the PO date (${po.po_date})`);
    const [[vendor]] = await conn.query('SELECT id, vendor_name FROM vendors WHERE id = ?', [po.vendor_id]);
    if (!vendor) throw new AppError('Vendor not found', 404);

    // 3) duplicate guard: same invoice for this PO, or the same vendor + invoice + material (also catches manual stock receipts)
    const [dupPo] = await conn.query('SELECT grn_no FROM grn_master WHERE po_id = ? AND invoice_no = ? LIMIT 1', [poId, invoiceNo]);
    if (dupPo.length) throw new AppError(`Invoice ${invoiceNo} is already entered for this PO (${dupPo[0].grn_no})`, 409);

    const lines = await lineBalances(conn, poId);
    const byId = new Map(lines.map((l) => [l.po_item_id, l]));
    const work = [];
    for (const t of typed) {
      const l = byId.get(t.poItemId);
      if (!l) throw new AppError('A material line does not belong to this purchase order');
      // 4) quantity rules
      if (Math.abs(r3(t.accepted + t.rejected) - t.received) > EPS) throw new AppError(`${l.material_name}: Accepted + Rejected must be equal to Received`);
      if (t.received > l.pending_qty + EPS) {
        throw new AppError(`${l.material_name}: cannot receive ${r3(t.received)} ${l.unit || ''}. PO qty ${l.po_qty}, already accepted ${l.accepted_qty}, pending only ${l.pending_qty}`.replace(/\s+\./, '.'));
      }
      const [dup] = await conn.query(
        `SELECT g.grn_no FROM grn_master g JOIN grn_items gi ON gi.grn_id = g.id
          WHERE g.vendor_id = ? AND g.invoice_no = ? AND gi.material_id = ? LIMIT 1`, [po.vendor_id, invoiceNo, l.material_id]);
      if (dup.length) throw new AppError(`Invoice ${invoiceNo} is already entered for ${l.material_name} and this vendor (${dup[0].grn_no})`, 409);
      if (t.accepted > EPS) {
        const [dupTxn] = await conn.query(
          `SELECT id FROM material_stock_transactions WHERE txn_type = 'INWARD' AND vendor_id = ? AND reference_no = ? AND material_id = ? LIMIT 1`,
          [po.vendor_id, invoiceNo, l.material_id]);
        if (dupTxn.length) throw new AppError(`This invoice is already entered in Material Stock for ${l.material_name} and this vendor`, 409);
      }
      work.push({ ...t, line: l });
    }

    // 5) header
    const grnNo = await nextNumber(conn, 'GRN');
    const [hr] = await conn.query(
      `INSERT INTO grn_master (grn_no, po_id, vendor_id, indent_id, invoice_no, delivery_date, remarks, created_by) VALUES (?,?,?,?,?,?,?,?)`,
      [grnNo, poId, po.vendor_id, po.indent_id, invoiceNo, deliveryDate, remarks, userId]);
    const grnId = hr.insertId;

    // 6) lines + stock: ONLY the accepted quantity goes into Material Stock (through stockService)
    for (const w of work) {
      const l = w.line;
      let txnId = null;
      if (w.accepted > EPS) {
        // a material has its unit fixed by its first receipt; here the PO unit is used when the material has none yet
        const [[mu]] = await conn.query('SELECT unit FROM materials WHERE id = ? FOR UPDATE', [l.material_id]);
        const curUnit = String((mu && mu.unit) || '').trim();
        const poUnit = String(l.unit || '').trim();
        if (!curUnit && poUnit) await conn.query('UPDATE materials SET unit = ? WHERE id = ?', [poUnit, l.material_id]);
        else if (curUnit && poUnit && curUnit.toUpperCase() !== poUnit.toUpperCase()) {
          throw new AppError(`${l.material_name} is stocked in ${curUnit} but the PO is in ${poUnit}. Correct the unit before receiving it`);
        }
        const res = await stock.postTxn(conn, {
          material_id: l.material_id, direction: 'IN', txn_type: 'INWARD', qty: w.accepted, txn_date: deliveryDate,
          vendor_id: po.vendor_id, agency_supplier: vendor.vendor_name, purpose: `GRN ${grnNo} - PO ${po.po_no} - ${vendor.vendor_name}`,
          reference_type: 'GRN', reference_no: invoiceNo, po_id: poId, entered_by: userId,
          remarks: w.rejected > EPS ? `${r3(w.rejected)} rejected${w.remarks ? ` - ${w.remarks}` : ''}` : w.remarks,
        });
        txnId = res.txn_id;
        await conn.query('UPDATE material_stock_transactions SET grn_no = ? WHERE id = ?', [grnNo, txnId]);
      }
      await conn.query(
        `INSERT INTO grn_items (grn_id, po_item_id, material_id, po_qty, received_qty, accepted_qty, rejected_qty, unit, stock_txn_id, remarks) VALUES (?,?,?,?,?,?,?,?,?,?)`,
        [grnId, l.po_item_id, l.material_id, l.po_qty, w.received, w.accepted, w.rejected, l.unit || null, txnId, w.remarks]);
    }

    await audit({ userId, action: 'CREATE', table: 'grn_master', recordId: grnId,
      newValues: { grn_no: grnNo, po_id: poId, invoice_no: invoiceNo, delivery_date: deliveryDate,
        items: work.map((w) => ({ po_item_id: w.poItemId, received: w.received, accepted: w.accepted, rejected: w.rejected })) }, ip }, conn);
    return detail(grnId, conn);
  });
}

/* ---------- used by the Purchase Order screen ---------- */

// GRN totals of many POs at once (PO list). Never throws: a PO list must keep working even if the GRN tables are missing.
async function summaries(poIds, db = pool) {
  const out = new Map();
  if (!poIds.length) return out;
  try {
    const [rows] = await db.query(
      `SELECT x.po_id, SUM(x.qty) AS po_qty, COALESCE(SUM(t.rec), 0) AS received, COALESCE(SUM(t.acc), 0) AS accepted, COALESCE(SUM(t.rej), 0) AS rejected,
              COALESCE(SUM(GREATEST(x.qty - COALESCE(t.acc, 0), 0)), 0) AS pending
         FROM po_items x
         LEFT JOIN (SELECT po_item_id, SUM(received_qty) AS rec, SUM(accepted_qty) AS acc, SUM(rejected_qty) AS rej FROM grn_items GROUP BY po_item_id) t ON t.po_item_id = x.id
        WHERE x.po_id IN (?) GROUP BY x.po_id`, [poIds]);
    const [cnt] = await db.query('SELECT po_id, COUNT(*) AS n FROM grn_master WHERE po_id IN (?) GROUP BY po_id', [poIds]);
    const n = new Map(cnt.map((c) => [c.po_id, Number(c.n)]));
    for (const r of rows) {
      const grnCount = n.get(r.po_id) || 0;
      const s = { po_qty: r3(r.po_qty), received_qty: r3(r.received), accepted_qty: r3(r.accepted), rejected_qty: r3(r.rejected), pending_qty: r3(r.pending), grn_count: grnCount };
      s.grn_status = poStatusOf(grnCount, s.accepted_qty, s.pending_qty);
      out.set(r.po_id, s);
    }
  } catch (e) { console.error(`WARNING: GRN totals not available: ${e.message}`); }
  return out;
}

// GRN history + per-material received / pending of one PO (PO detail). Never throws, same reason.
async function poInfo(poId, db = pool) {
  try {
    const lines = await lineBalances(db, poId);
    const [hist] = await db.query(
      `SELECT g.id, g.grn_no, g.invoice_no, DATE_FORMAT(g.delivery_date, '%Y-%m-%d') AS delivery_date, u.full_name AS created_by_name,
              COALESCE(SUM(gi.received_qty), 0) AS received_qty, COALESCE(SUM(gi.accepted_qty), 0) AS accepted_qty, COALESCE(SUM(gi.rejected_qty), 0) AS rejected_qty
         FROM grn_master g LEFT JOIN grn_items gi ON gi.grn_id = g.id LEFT JOIN users u ON u.id = g.created_by
        WHERE g.po_id = ? GROUP BY g.id, g.grn_no, g.invoice_no, g.delivery_date, u.full_name ORDER BY g.id`, [poId]);
    const history = hist.map((h) => ({ ...h, received_qty: r3(h.received_qty), accepted_qty: r3(h.accepted_qty), rejected_qty: r3(h.rejected_qty),
      qc_status: qcOf(h.received_qty, h.accepted_qty, h.rejected_qty) }));
    const t = sumLines(lines);
    return { status: poStatusOf(history.length, t.accepted_qty, t.pending_qty), grn_count: history.length, ...t, lines, history };
  } catch (e) {
    console.error(`WARNING: GRN history not available: ${e.message}`);
    return null;
  }
}

// has any GRN been posted against this PO? (a PO with GRNs cannot be cancelled: its stock is already in)
async function hasGrn(poId, db = pool) {
  try { const [r] = await db.query('SELECT 1 FROM grn_master WHERE po_id = ? LIMIT 1', [poId]); return r.length > 0; }
  catch { return false; }
}

/* ---------- Tracker: every PO line with ordered / received / pending (read only) ---------- */
async function tracker(q = {}) {
  const where = ["p.status = 'OPEN'"]; const args = [];
  const s = v.clean(q.search);
  if (s) { where.push('(p.po_no LIKE ? OR vd.vendor_name LIKE ? OR i.indent_no LIKE ? OR m.material_name LIKE ?)'); args.push(...Array(4).fill(`%${s}%`)); }
  if (!blank(q.from)) { where.push('p.po_date >= ?'); args.push(v.date(q.from, 'From date')); }
  if (!blank(q.to)) { where.push('p.po_date <= ?'); args.push(v.date(q.to, 'To date')); }
  const [rows] = await pool.query(
    `SELECT x.id AS po_item_id, p.id AS po_id, p.po_no, i.indent_no, vd.vendor_name, m.material_name, x.unit, x.qty AS po_qty, x.net_amount,
            COALESCE(SUM(gi.received_qty), 0) AS received_qty, COALESCE(SUM(gi.accepted_qty), 0) AS accepted_qty,
            COALESCE(SUM(gi.rejected_qty), 0) AS rejected_qty, COUNT(DISTINCT gi.grn_id) AS grn_count
       FROM po_items x
       JOIN po_master p ON p.id = x.po_id JOIN vendors vd ON vd.id = p.vendor_id JOIN indents i ON i.id = p.indent_id
       JOIN materials m ON m.id = x.material_id LEFT JOIN grn_items gi ON gi.po_item_id = x.id
      WHERE ${where.join(' AND ')}
      GROUP BY x.id, p.id, p.po_no, i.indent_no, vd.vendor_name, m.material_name, x.unit, x.qty, x.net_amount
      ORDER BY p.id DESC, x.id LIMIT 500`, args);
  const items = rows.map((r) => {
    const accepted = r3(r.accepted_qty); const pending = Math.max(r3(num(r.po_qty) - accepted), 0); const grnCount = Number(r.grn_count);
    return { ...r, po_qty: num(r.po_qty), net_amount: num(r.net_amount), received_qty: r3(r.received_qty), accepted_qty: accepted, rejected_qty: r3(r.rejected_qty),
      pending_qty: pending, grn_count: grnCount, status: !grnCount ? 'NOT_STARTED' : pending <= EPS ? 'COMPLETED' : 'PARTIAL' };
  });
  const poIds = [...new Set(items.map((x) => x.po_id))];
  let grns = 0;
  if (poIds.length) { const [[c]] = await pool.query('SELECT COUNT(*) AS n FROM grn_master WHERE po_id IN (?)', [poIds]); grns = Number(c.n); }
  return { items, summary: {
    lines: items.length, completed: items.filter((x) => x.status === 'COMPLETED').length, pending: items.filter((x) => x.status !== 'COMPLETED').length,
    po_amount: r3(items.reduce((a, x) => a + x.net_amount, 0)), grns } };
}

/* ---------- Report: one row per received material of every GRN (read only) ---------- */
async function report(q = {}) {
  const where = []; const args = [];
  const s = v.clean(q.search);
  if (s) { where.push('(g.grn_no LIKE ? OR g.invoice_no LIKE ? OR p.po_no LIKE ? OR vd.vendor_name LIKE ? OR i.indent_no LIKE ? OR m.material_name LIKE ?)'); args.push(...Array(6).fill(`%${s}%`)); }
  if (!blank(q.from)) { where.push('g.delivery_date >= ?'); args.push(v.date(q.from, 'From date')); }
  if (!blank(q.to)) { where.push('g.delivery_date <= ?'); args.push(v.date(q.to, 'To date')); }
  const [rows] = await pool.query(
    `SELECT g.id AS grn_id, gi.id, g.grn_no, DATE_FORMAT(g.delivery_date, '%Y-%m-%d') AS delivery_date, g.invoice_no, p.po_no, i.indent_no, vd.vendor_name,
            m.material_name, gi.unit, gi.po_qty, gi.received_qty, gi.accepted_qty, gi.rejected_qty
       FROM grn_items gi JOIN grn_master g ON g.id = gi.grn_id JOIN po_master p ON p.id = g.po_id JOIN vendors vd ON vd.id = g.vendor_id
       JOIN indents i ON i.id = g.indent_id JOIN materials m ON m.id = gi.material_id
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY g.id DESC, gi.id LIMIT 1000`, args);
  const items = rows.map((r) => ({ ...r, po_qty: num(r.po_qty), received_qty: num(r.received_qty), accepted_qty: num(r.accepted_qty), rejected_qty: num(r.rejected_qty) }));
  return { items, summary: { rows: items.length, accepted_qty: r3(items.reduce((a, x) => a + x.accepted_qty, 0)), rejected_qty: r3(items.reduce((a, x) => a + x.rejected_qty, 0)) } };
}

module.exports = { openPOs, prefill, list, detail, create, summaries, poInfo, hasGrn,tracker,report };
