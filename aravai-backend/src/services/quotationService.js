const { pool, withTransaction } = require('../config/db');
const { audit } = require('../utils/audit');
const AppError = require('../utils/AppError');
const v = require('../utils/validate');

// notifications are a nicety: if the service is missing or fails, the quotation work must still go through
let notifications = null;
try { notifications = require('./notificationService'); } catch (e) { notifications = null; }
async function tell(payload) {
  if (!notifications) return;
  try { await notifications.notify(payload); } catch (e) { console.error('Quotation notification:', e.message); }
}

const STATUSES = ['SAVED', 'APPROVED', 'REJECTED', 'CANCELLED'];   // SAVED = waiting for the Manager
const r2 = (n) => Math.round(n * 100) / 100;
const rate = (it) => Math.round((it.net_amount / (it.qty || 1)) * 10000) / 10000;   // net amount per unit
const num = (x) => (x === null || x === undefined || x === '' ? 0 : Number(x));

// qty x price -> total, discount, GST, net (the same formula the screen shows)
function amounts(qty, price, discPct, gstPct) {
  const total = r2(qty * price);
  const disc = r2((total * discPct) / 100);
  const taxable = r2(total - disc);
  const gst = r2((taxable * gstPct) / 100);
  return { total, disc, gst, net: r2(taxable + gst) };
}

/* ---------------------------------------------------------- picking an indent */
async function approvedIndents() {
  const [rows] = await pool.query(
    `SELECT i.id, i.indent_no, DATE_FORMAT(i.indent_date, '%Y-%m-%d') AS indent_date, u.full_name AS requested_by_name,
            (SELECT COUNT(*) FROM indent_items ii WHERE ii.indent_id = i.id) AS item_count,
            (SELECT COUNT(*) FROM quotations q WHERE q.indent_id = i.id AND q.status IN ('SAVED','APPROVED')) AS quotation_count
       FROM indents i LEFT JOIN users u ON u.id = i.requested_by
      WHERE i.status = 'APPROVED'
        AND NOT EXISTS (SELECT 1 FROM quotations q WHERE q.indent_id = i.id AND q.status <> 'CANCELLED')
      ORDER BY i.id DESC`);
        return { items: rows.map((r) => ({ ...r, item_count: Number(r.item_count), quotation_count: Number(r.quotation_count) })) };
}

// items of one approved indent + the active vendors who supply at least one of those materials
async function indentItems(idRaw) {
  const id = v.toId(idRaw, 'indent');
  const [[ind]] = await pool.query('SELECT id, indent_no, status FROM indents WHERE id = ?', [id]);
  if (!ind) throw new AppError('Indent not found', 404);
  if (ind.status !== 'APPROVED') throw new AppError('Only an approved indent can be quoted', 409);
  const [items] = await pool.query(
    `SELECT ii.id, ii.material_id, m.material_code, m.material_name, ii.specification, ii.available_qty, ii.required_qty, ii.unit,
            DATE_FORMAT(ii.required_date, '%Y-%m-%d') AS required_date
       FROM indent_items ii JOIN materials m ON m.id = ii.material_id WHERE ii.indent_id = ? ORDER BY ii.id`, [id]);
  let vendors = [];
  if (items.length) {
    const [vs] = await pool.query(
      `SELECT vd.id, vd.vendor_code, vd.vendor_name, GROUP_CONCAT(vm.material_id) AS material_ids
         FROM vendors vd JOIN vendor_materials vm ON vm.vendor_id = vd.id
        WHERE vd.status = 'ACTIVE' AND vm.material_id IN (?) GROUP BY vd.id ORDER BY vd.vendor_name`, [items.map((i) => i.material_id)]);
    vendors = vs.map((x) => ({ ...x, material_ids: String(x.material_ids).split(',').map(Number) }));
  }
  return {
    indent: ind,
    items: items.map((i) => ({ ...i, available_qty: num(i.available_qty), required_qty: num(i.required_qty) })),
    vendors,
  };
}

/* ------------------------------------------------------------------ compare */
// cheapest vendor for EACH material (compares net amount: price, discount and GST included)
function materialMatrix(vendors) {
  const map = new Map();
  vendors.forEach((vd) => vd.items.forEach((it) => {
    if (!map.has(it.indent_item_id)) map.set(it.indent_item_id, { indent_item_id: it.indent_item_id, material_name: it.material_name, unit: it.unit, qty: it.qty, offers: [] });
    map.get(it.indent_item_id).offers.push({ vendor_id: vd.vendor_id, vendor_name: vd.vendor_name, qty: it.qty, unit_price: it.unit_price, net_amount: it.net_amount, rate: rate(it), delivery_days: vd.delivery_days });
  }));
  const rows = [...map.values()].map((m) => {
    // vendors may quote different quantities, so the cheapest one is found on the net rate per unit
    const rates = m.offers.map((o) => o.rate);
    const min = Math.min(...rates); const max = Math.max(...rates);
    m.offers.forEach((o) => { o.best = o.rate === min; });
    const bestNet = Math.min(...m.offers.filter((o) => o.best).map((o) => o.net_amount));
    return { ...m, best_net: bestNet, saving_vs_highest: r2((max - min) * m.qty) };
  });
  const splitTotal = r2(rows.reduce((t, m) => t + m.best_net, 0));
  return { rows, splitTotal };
}

// recommended vendor:
//  - if some vendors quoted EVERY material: the lowest net total (incl. freight) among them
//  - otherwise (partial quotes): the vendor who is cheapest on the most materials, ties by lowest net total
function compare(vendors, itemCount) {
  const minRate = new Map();   // indent_item_id -> lowest net rate per unit
  const minNet = new Map();    // indent_item_id -> net amount of that cheapest offer
  vendors.forEach((vd) => vd.items.forEach((it) => {
    const r = rate(it); const m = minRate.get(it.indent_item_id);
    if (m === undefined || r < m) { minRate.set(it.indent_item_id, r); minNet.set(it.indent_item_id, it.net_amount); }
    else if (r === m && it.net_amount < minNet.get(it.indent_item_id)) minNet.set(it.indent_item_id, it.net_amount);
  }));
  const rows = vendors.map((vd) => ({
    vendor_id: vd.vendor_id, vendor_name: vd.vendor_name, freight: vd.freight,
    gross_total: r2(vd.items.reduce((t, i) => t + i.total_amount, 0)),
    net_total: r2(vd.items.reduce((t, i) => t + i.net_amount, 0) + vd.freight),
    items_quoted: vd.items.length, complete: vd.items.length === itemCount,
    best_count: vd.items.filter((it) => rate(it) === minRate.get(it.indent_item_id)).length,
  }));
  const full = rows.filter((r) => r.complete && r.items_quoted);
  let rec = null;
  if (full.length) rec = full.reduce((a, b) => (b.net_total < a.net_total ? b : a));
  else {
    const part = rows.filter((r) => r.items_quoted);
    if (part.length) rec = part.reduce((a, b) => (b.best_count > a.best_count || (b.best_count === a.best_count && b.net_total < a.net_total) ? b : a));
  }
  rows.forEach((r) => { r.recommended = r === rec; });
  return { vendors: rows, best_split_total: r2([...minNet.values()].reduce((t, n) => t + n, 0)) };
}

/* ------------------------------------------------------------ read / list */
async function detail(idRaw, db = pool) {
  const id = v.toId(idRaw, 'quotation');
  const [[q]] = await db.query(
    `SELECT q.id, q.quotation_no, q.status, q.terms, q.indent_id, i.indent_no, u.full_name AS created_by_name,
            DATE_FORMAT(q.created_at, '%Y-%m-%d %H:%i') AS created_at, q.revision, q.selected_vendor_id, q.decision_remark,
            DATE_FORMAT(q.decided_at, '%Y-%m-%d %H:%i') AS decided_at, du.full_name AS decided_by_name
       FROM quotations q JOIN indents i ON i.id = q.indent_id LEFT JOIN users u ON u.id = q.created_by LEFT JOIN users du ON du.id = q.decided_by
      WHERE q.id = ?`, [id]);
  if (!q) throw new AppError('Quotation not found', 404);
  const [vs] = await db.query(
    `SELECT qv.id, qv.vendor_id, qv.delivery_days, qv.freight, qv.grn_type, vd.vendor_name, vd.vendor_code
       FROM quotation_vendors qv JOIN vendors vd ON vd.id = qv.vendor_id WHERE qv.quotation_id = ? ORDER BY qv.id`, [id]);
  const [qi] = vs.length ? await db.query(
    `SELECT qi.*, m.material_name, m.material_code FROM quotation_items qi JOIN materials m ON m.id = qi.material_id
      WHERE qi.quotation_vendor_id IN (?) ORDER BY qi.id`, [vs.map((x) => x.id)]) : [[]];
  const [[cnt]] = await db.query('SELECT COUNT(*) AS n FROM indent_items WHERE indent_id = ?', [q.indent_id]);
  const vendors = vs.map((vd) => ({
    ...vd, freight: num(vd.freight),
    items: qi.filter((x) => x.quotation_vendor_id === vd.id).map((x) => ({
      indent_item_id: x.indent_item_id, material_name: x.material_name, material_code: x.material_code, unit: x.unit,
      qty: num(x.qty), unit_price: num(x.unit_price), make: x.make, mrp: num(x.mrp), disc_pct: num(x.disc_pct), gst_pct: num(x.gst_pct),
      total_amount: num(x.total_amount), disc_amount: num(x.disc_amount), gst_amount: num(x.gst_amount), net_amount: num(x.net_amount),
      warranty: x.warranty, remark: x.remark,
    })),
  }));

  const comparison = compare(vendors, Number(cnt.n));
  const matrix = materialMatrix(vendors);
  const rec = comparison.vendors.find((x) => x.recommended);
  const [aw] = await db.query('SELECT indent_item_id, vendor_id FROM quotation_awards WHERE quotation_id = ?', [id]);
  q.awards = aw;

    const [hist] = await db.query(
    `SELECT h.id, h.revision, h.action, h.remark, h.snapshot, DATE_FORMAT(h.decided_at, '%Y-%m-%d %H:%i') AS decided_at, u.full_name AS decided_by_name
       FROM quotation_history h LEFT JOIN users u ON u.id = h.decided_by WHERE h.quotation_id = ? ORDER BY h.id DESC`, [id]);
  q.history = hist.map((h) => { let snapshot = null; try { snapshot = h.snapshot ? JSON.parse(h.snapshot) : null; } catch (e) { snapshot = null; } return { ...h, snapshot }; });

  return {
    quotation: q, vendors,
    comparison: { ...comparison, materials: matrix.rows, split_total: matrix.splitTotal,
      split_saving: rec ? r2(rec.net_total - matrix.splitTotal) : 0 },
  };
}

async function list(q) {
  const search = v.clean(q.search);
  const where = []; const args = [];
  if (search) { where.push('(q.quotation_no LIKE ? OR i.indent_no LIKE ?)'); args.push(`%${search}%`, `%${search}%`); }
  const st = String(q.status || '').toUpperCase();
  if (STATUSES.includes(st)) { where.push('q.status = ?'); args.push(st); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT q.id, q.quotation_no, q.status, q.revision, DATE_FORMAT(q.created_at, '%Y-%m-%d') AS created_on, i.indent_no, u.full_name AS created_by_name,
            (SELECT COUNT(*) FROM quotation_vendors qv WHERE qv.quotation_id = q.id) AS vendor_count,
            (SELECT COUNT(*) FROM indent_items ii WHERE ii.indent_id = q.indent_id) AS item_count,
            (SELECT vd.vendor_name FROM vendors vd WHERE vd.id = q.selected_vendor_id) AS selected_vendor_name
       FROM quotations q JOIN indents i ON i.id = q.indent_id LEFT JOIN users u ON u.id = q.created_by
       ${w} ORDER BY (q.status = 'SAVED') DESC, q.id DESC LIMIT 200`, args);
  const [cnt] = await pool.query('SELECT status, COUNT(*) AS n FROM quotations GROUP BY status');
  const summary = { SAVED: 0, APPROVED: 0, REJECTED: 0, CANCELLED: 0 };
  cnt.forEach((c) => { summary[c.status] = Number(c.n); });
  return { items: rows.map((r) => ({ ...r, vendor_count: Number(r.vendor_count), item_count: Number(r.item_count) })), summary };
}

/* ------------------------------------------------- validate + price the vendor blocks */
async function prepare(conn, indentId, vendors) {
  if (!Array.isArray(vendors) || !vendors.length) throw new AppError('Add at least one vendor');
  if (vendors.length > 10) throw new AppError('A quotation can compare up to 10 vendors');
  const [items] = await conn.query('SELECT id, material_id, required_qty, unit FROM indent_items WHERE indent_id = ?', [indentId]);
  const byId = new Map(items.map((i) => [i.id, i]));

  const seen = new Set();
  const prepared = vendors.map((vb) => {
    const vendorId = v.toId(vb.vendor_id, 'vendor');
    if (seen.has(vendorId)) throw new AppError('The same vendor is added twice');
    seen.add(vendorId);
    const days = Math.floor(Number(vb.delivery_days));
    if (!(days >= 1 && days <= 365)) throw new AppError('Enter the delivery days of every vendor (1 to 365)');
    const freight = num(vb.freight);
    if (!(freight >= 0)) throw new AppError('Delivery charge cannot be negative');
        const grn = vb.grn_type === 'WITHOUT_GRN' ? 'WITHOUT_GRN' : 'WITH_GRN';
    const lines = [];
    const used = new Set();
    (Array.isArray(vb.items) ? vb.items : []).forEach((x) => {
      const it = byId.get(Number(x.indent_item_id));
      if (!it) throw new AppError('A quoted line does not belong to this indent');
      if (used.has(it.id)) throw new AppError('The same material is quoted twice for one vendor');
      used.add(it.id);
      const price = num(x.unit_price);
      const disc = num(x.disc_pct); const gst = num(x.gst_pct); const mrp = num(x.mrp);
      if (!(price > 0)) throw new AppError('Every quoted line needs a unit price above 0');
      if (disc < 0 || disc > 100 || gst < 0 || gst > 100) throw new AppError('Discount and GST must be between 0 and 100 %');
      if (mrp < 0) throw new AppError('MRP cannot be negative');
      const qty = x.qty === undefined || x.qty === null || x.qty === '' ? num(it.required_qty) : num(x.qty);
      if (!(qty > 0)) throw new AppError('Quantity must be above 0');
      if (qty > num(it.required_qty)) throw new AppError('Quantity cannot be more than the quantity needed in the indent');
      const a = amounts(qty, price, disc, gst);
      lines.push({ it, qty, price, disc, gst, mrp, total: a.total, disc_amount: a.disc, gst_amount: a.gst, net: a.net,
        make: v.optStr(x.make, 'Make', 100) || null, warranty: v.optStr(x.warranty, 'Warranty', 50) || null, remark: v.optStr(x.remark, 'Remark', 255) || null });
    });
    if (!lines.length) throw new AppError('Enter the price of at least one material for every vendor');
    return { vendorId, days, freight, grn, lines };
  });
  const [ok] = await conn.query("SELECT id FROM vendors WHERE id IN (?) AND status = 'ACTIVE'", [prepared.map((p) => p.vendorId)]);
  if (ok.length !== prepared.length) throw new AppError('Every vendor must be an active vendor');
  return prepared;
}

async function insertVendors(conn, quotationId, prepared) {
  for (const p of prepared) {
    const [qv] = await conn.query('INSERT INTO quotation_vendors (quotation_id, vendor_id, delivery_days, freight, grn_type) VALUES (?,?,?,?,?)',
      [quotationId, p.vendorId, p.days, p.freight, p.grn]);
    for (const l of p.lines) {
      await conn.query(
        `INSERT INTO quotation_items (quotation_vendor_id, indent_item_id, material_id, qty, unit, unit_price, make, mrp, disc_pct, gst_pct,
           total_amount, disc_amount, gst_amount, net_amount, warranty, remark) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [qv.insertId, l.it.id, l.it.material_id, l.qty, l.it.unit, l.price, l.make, l.mrp, l.disc, l.gst, l.total, l.disc_amount, l.gst_amount, l.net, l.warranty, l.remark]);
    }
  }
}

const pendingNote = (no, indentNo, revision, vendorCount) => ({
  type: 'QUOTATION_PENDING', severity: 'warning', title: revision > 1 ? 'Quotation sent again for approval' : 'Quotation waiting for approval',
  message: `${no} (indent ${indentNo}) with ${vendorCount} vendor quotation(s) is waiting for your approval. Open Quotation to compare the vendors.`,
  screen: 'QuotationList', roles: ['Manager', 'Super Admin'],
});

/* ------------------------------------------------------------------ create (Purchase) */
async function create(body, userId, ip) {
  const indentId = v.toId(body.indent_id, 'indent');
  const result = await withTransaction(async (conn) => {
    const [[ind]] = await conn.query('SELECT id, status FROM indents WHERE id = ? FOR UPDATE', [indentId]);
    if (!ind) throw new AppError('Indent not found', 404);
    if (ind.status !== 'APPROVED') throw new AppError('Only an approved indent can be quoted', 409);
        const [[dupQ]] = await conn.query("SELECT quotation_no FROM quotations WHERE indent_id = ? AND status <> 'CANCELLED' LIMIT 1", [indentId]);
    if (dupQ) throw new AppError(`${dupQ.quotation_no} already exists for this indent. Edit that quotation instead of creating a new one.`, 409);
    const prepared = await prepare(conn, indentId, body.vendors);

    const [r] = await conn.query('INSERT INTO quotations (indent_id, terms, created_by) VALUES (?,?,?)',
      [indentId, v.optStr(body.terms, 'Terms', 4000) || null, userId]);
    const no = `QUO-${new Date().getFullYear()}-${String(r.insertId).padStart(4, '0')}`;
    await conn.query('UPDATE quotations SET quotation_no = ? WHERE id = ?', [no, r.insertId]);
    await insertVendors(conn, r.insertId, prepared);
    await audit({ userId, action: 'CREATE', table: 'quotations', recordId: r.insertId, newValues: { quotation_no: no, indent_id: indentId, vendors: prepared.length }, ip }, conn);
    return detail(r.insertId, conn);
  });
  const q = result.quotation;
  await tell({ ...pendingNote(q.quotation_no, q.indent_no, 1, result.vendors.length), dedupeKey: `QUOTATION_PENDING:${q.id}:1` });
  return result;
}

/* ------------------------------------------------------------------ edit a REJECTED quotation and send it again (Purchase) */
async function update(idRaw, body, userId, ip) {
  const id = v.toId(idRaw, 'quotation');
  const result = await withTransaction(async (conn) => {
    const [[q]] = await conn.query('SELECT id, quotation_no, status, indent_id, revision, decision_remark FROM quotations WHERE id = ? FOR UPDATE', [id]);
    if (!q) throw new AppError('Quotation not found', 404);
    if (q.status !== 'REJECTED') throw new AppError('Only a rejected quotation can be edited and sent again', 409);
    const [[ind]] = await conn.query('SELECT status FROM indents WHERE id = ?', [q.indent_id]);
    if (!ind || ind.status !== 'APPROVED') throw new AppError('The indent of this quotation is no longer approved', 409);
    const prepared = await prepare(conn, q.indent_id, body.vendors);

    await conn.query('DELETE qi FROM quotation_items qi JOIN quotation_vendors qv ON qv.id = qi.quotation_vendor_id WHERE qv.quotation_id = ?', [id]);
    await conn.query('DELETE FROM quotation_vendors WHERE quotation_id = ?', [id]);
    await insertVendors(conn, id, prepared);
    const revision = Number(q.revision) + 1;
    await conn.query(
      `UPDATE quotations SET terms = ?, status = 'SAVED', revision = ?, selected_vendor_id = NULL, decided_by = NULL, decided_at = NULL, decision_remark = NULL WHERE id = ?`,
      [v.optStr(body.terms, 'Terms', 4000) || null, revision, id]);
    await audit({ userId, action: 'RESEND', table: 'quotations', recordId: id, oldValues: { status: 'REJECTED', reason: q.decision_remark }, newValues: { revision, vendors: prepared.length }, ip }, conn);
    return detail(id, conn);
  });
  const q = result.quotation;
  await tell({ ...pendingNote(q.quotation_no, q.indent_no, q.revision, result.vendors.length), dedupeKey: `QUOTATION_PENDING:${q.id}:${q.revision}` });
  return result;
}

/* ------------------------------------------------------------------ Manager: approve (one vendor per material) / reject (reason) */
async function approve(idRaw, body, user, ip) {
  const id = v.toId(idRaw, 'quotation');
  const remark = v.optStr(body.remark, 'Remark', 500);
  const result = await withTransaction(async (conn) => {
const [[q]] = await conn.query('SELECT id, status, revision FROM quotations WHERE id = ? FOR UPDATE', [id]);
    if (!q) throw new AppError('Quotation not found', 404);
    if (q.status !== 'SAVED') throw new AppError('This quotation is not waiting for approval any more', 409);

    const [quoted] = await conn.query(
      `SELECT qi.indent_item_id, qv.vendor_id FROM quotation_items qi
         JOIN quotation_vendors qv ON qv.id = qi.quotation_vendor_id WHERE qv.quotation_id = ?`, [id]);
    const key = (i, vd) => `${i}:${vd}`;
    const valid = new Set(quoted.map((x) => key(x.indent_item_id, x.vendor_id)));

    // the screen sends awards[]; an old client may still send one vendor_id
    let awards = Array.isArray(body.awards) ? body.awards : null;
    if (!awards || !awards.length) {
      const vendorId = v.toId(body.vendor_id, 'vendor');
      awards = quoted.filter((x) => x.vendor_id === vendorId).map((x) => ({ indent_item_id: x.indent_item_id, vendor_id: vendorId }));
    }
    const chosen = new Map();
    awards.forEach((a) => {
      const item = Number(a.indent_item_id); const vendor = Number(a.vendor_id);
      if (!valid.has(key(item, vendor))) throw new AppError('A material is awarded to a vendor who did not quote it', 400);
      if (chosen.has(item)) throw new AppError('A material is awarded twice', 400);
      chosen.set(item, vendor);
    });
    const quotedItems = new Set(quoted.map((x) => x.indent_item_id));
    if ([...quotedItems].some((i) => !chosen.has(i))) throw new AppError('Choose a vendor for every material', 400);

    await conn.query('DELETE FROM quotation_awards WHERE quotation_id = ?', [id]);
    for (const [item, vendor] of chosen) {
      await conn.query('INSERT INTO quotation_awards (quotation_id, indent_item_id, vendor_id) VALUES (?,?,?)', [id, item, vendor]);
    }
    // keep selected_vendor_id for the list screen: the vendor with the most materials
    const count = new Map();
    chosen.forEach((vd) => count.set(vd, (count.get(vd) || 0) + 1));
    const main = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0];
    await conn.query("UPDATE quotations SET status = 'APPROVED', selected_vendor_id = ?, decided_by = ?, decided_at = NOW(), decision_remark = ? WHERE id = ?", [main, user.id, remark, id]);
    await audit({ userId: user.id, action: 'APPROVE', table: 'quotations', recordId: id, newValues: { awards: [...chosen.entries()], remark }, ip }, conn);
    return detail(id, conn);
  });

  const q = result.quotation;
  const names = result.comparison.vendors.filter((x) => q.awards.some((a) => a.vendor_id === x.vendor_id)).map((x) => x.vendor_name).join(', ');
  await tell({ type: 'QUOTATION_APPROVED', severity: 'success', title: 'Quotation approved',
    message: `${q.quotation_no} approved by ${user.full_name}. Vendor(s): ${names}. You can raise the purchase order(s) now.`,
    screen: 'POList', roles: ['Purchase Department', 'Super Admin'], dedupeKey: `QUOTATION_APPROVED:${q.id}` });
  let emails = [];
  try { emails = await require('./quotationEmailService').sendWinnerEmails(id); }
  catch (e) { console.error('Quotation vendor email:', e.stack || e.message); }
  return { ...result, emails };
}

async function reject(idRaw, body, user, ip) {
  const id = v.toId(idRaw, 'quotation');
  const remark = v.reqStr(body.remark, 'Reason for rejecting', 500);
  const result = await withTransaction(async (conn) => {
    const [[q]] = await conn.query('SELECT id, status, revision FROM quotations WHERE id = ? FOR UPDATE', [id]);
    if (!q) throw new AppError('Quotation not found', 404);
    if (q.status !== 'SAVED') throw new AppError('This quotation is not waiting for approval any more', 409);

    const before = await detail(id, conn);   // copy of the prices that are being rejected
    const snap = JSON.stringify(before.vendors.map((vd) => ({
      vendor_name: vd.vendor_name, delivery_days: vd.delivery_days, freight: vd.freight, grn_type: vd.grn_type,
      items: vd.items.map((i) => ({ material_name: i.material_name, qty: i.qty, unit: i.unit, unit_price: i.unit_price, disc_pct: i.disc_pct, gst_pct: i.gst_pct, net_amount: i.net_amount })),
    })));
    await conn.query("UPDATE quotations SET status = 'REJECTED', selected_vendor_id = NULL, decided_by = ?, decided_at = NOW(), decision_remark = ? WHERE id = ?", [user.id, remark, id]);
    await conn.query('INSERT INTO quotation_history (quotation_id, revision, action, remark, snapshot, decided_by, decided_at) VALUES (?,?,?,?,?,?,NOW())',
      [id, q.revision, 'REJECTED', remark, snap, user.id]);
    await audit({ userId: user.id, action: 'REJECT', table: 'quotations', recordId: id, newValues: { remark }, ip }, conn);
    return detail(id, conn);
  });

  const q = result.quotation;
  await tell({ type: 'QUOTATION_REJECTED', severity: 'danger', title: 'Quotation rejected',
    message: `${q.quotation_no} was rejected by ${user.full_name}: ${remark}. Edit it and send it again.`,
    screen: 'QuotationList', roles: ['Purchase Department', 'Super Admin'], dedupeKey: `QUOTATION_REJECTED:${q.id}:${q.revision}` });  return result;
}

/* ------------------------------------------------------------------ Purchase: cancel (not once approved) */
async function cancel(idRaw, userId, ip) {
  const id = v.toId(idRaw, 'quotation');
  const [r] = await pool.query("UPDATE quotations SET status = 'CANCELLED' WHERE id = ? AND status IN ('SAVED','REJECTED')", [id]);
  if (!r.affectedRows) throw new AppError('Only a quotation that is waiting for approval or rejected can be cancelled', 409);
  await audit({ userId, action: 'CANCEL', table: 'quotations', recordId: id, ip });
  return detail(id);
}

module.exports = { approvedIndents, indentItems, list, detail, create, update, approve, reject, cancel };