const { pool, withTransaction } = require('../config/db');
const { audit } = require('../utils/audit');
const AppError = require('../utils/AppError');
const v = require('../utils/validate');

const num = (x) => (x === null || x === undefined || x === '' ? 0 : Number(x));
const r2 = (n) => Math.round(n * 100) / 100;
const needEmail = () => process.env.REQUIRE_EMAIL_FOR_PO === 'true';
const notificationService = require('./notificationService');
const { SUPER } = require('../utils/roles');
// one entry per (approved quotation, awarded vendor) that has no active PO yet
async function approvedQuotations() {
  const [rows] = await pool.query(
    `SELECT q.id AS quotation_id, q.quotation_no, i.indent_no, vd.id AS vendor_id, vd.vendor_name,
            DATE_FORMAT(q.decided_at, '%Y-%m-%d') AS approved_on
       FROM quotations q
       JOIN indents i ON i.id = q.indent_id
       JOIN (SELECT DISTINCT quotation_id, vendor_id FROM quotation_awards) a ON a.quotation_id = q.id
       JOIN vendors vd ON vd.id = a.vendor_id
       JOIN quotation_vendors qv ON qv.quotation_id = q.id AND qv.vendor_id = a.vendor_id
      WHERE q.status = 'APPROVED'
        ${needEmail() ? 'AND qv.emailed_at IS NOT NULL' : ''}
        AND NOT EXISTS (SELECT 1 FROM po_master p WHERE p.quotation_id = q.id AND p.vendor_id = a.vendor_id AND p.status <> 'CANCELLED')
      ORDER BY q.id DESC, vd.vendor_name`);
  return { items: rows };
}

// ONLY the materials awarded to this vendor
async function winnerLines(db, quotationId, vendorId) {
  const [[q]] = await db.query(
    `SELECT q.id, q.quotation_no, q.status, q.terms, q.indent_id, i.indent_no
       FROM quotations q JOIN indents i ON i.id = q.indent_id WHERE q.id = ?`, [quotationId]);
  if (!q) throw new AppError('Quotation not found', 404);
  if (q.status !== 'APPROVED') throw new AppError('Only an approved quotation can become a purchase order', 409);
  const [[qv]] = await db.query(
    `SELECT qv.id, qv.delivery_days, qv.freight, qv.grn_type, qv.emailed_at, vd.id AS vendor_id, vd.vendor_name, vd.vendor_code
       FROM quotation_vendors qv JOIN vendors vd ON vd.id = qv.vendor_id
      WHERE qv.quotation_id = ? AND qv.vendor_id = ?`, [quotationId, vendorId]);
  if (!qv) throw new AppError('Vendor not found in this quotation', 409);
  if (needEmail() && !qv.emailed_at) throw new AppError('Email the vendor first (use Resend email on the quotation)', 409);
  const [items] = await db.query(
    `SELECT qi.indent_item_id, qi.material_id, m.material_name, qi.qty, qi.unit, qi.unit_price, qi.disc_pct, qi.gst_pct,
            qi.total_amount, qi.disc_amount, qi.gst_amount, qi.net_amount
       FROM quotation_items qi
       JOIN materials m ON m.id = qi.material_id
       JOIN quotation_awards a ON a.quotation_id = ? AND a.indent_item_id = qi.indent_item_id AND a.vendor_id = ?
      WHERE qi.quotation_vendor_id = ? ORDER BY qi.id`, [quotationId, vendorId, qv.id]);
  if (!items.length) throw new AppError('No material was awarded to this vendor', 409);
  return { q, qv, items };
}

async function prefill(idRaw, vendorRaw) {
  const id = v.toId(idRaw, 'quotation');
  const vendorId = v.toId(vendorRaw, 'vendor');
  const { q, qv, items } = await winnerLines(pool, id, vendorId);
  const [[dup]] = await pool.query("SELECT po_no FROM po_master WHERE quotation_id = ? AND vendor_id = ? AND status <> 'CANCELLED'", [id, vendorId]);
  if (dup) throw new AppError(`${dup.po_no} is already raised for this vendor`, 409);
  return {
    quotation: { id: q.id, quotation_no: q.quotation_no, indent_no: q.indent_no, terms: q.terms },
    vendor: { id: qv.vendor_id, vendor_name: qv.vendor_name, vendor_code: qv.vendor_code, delivery_days: qv.delivery_days, grn_type: qv.grn_type },
    freight: num(qv.freight),
    items: items.map((x) => ({ ...x, qty: num(x.qty), unit_price: num(x.unit_price), disc_pct: num(x.disc_pct), gst_pct: num(x.gst_pct),
      total_amount: num(x.total_amount), net_amount: num(x.net_amount) })),
  };
}

async function list(q) {
  const where = []; const args = [];
  const s = v.clean(q.search);
  if (s) { where.push('(p.po_no LIKE ? OR qm.quotation_no LIKE ? OR vd.vendor_name LIKE ?)'); args.push(`%${s}%`, `%${s}%`, `%${s}%`); }
  const st = String(q.status || '').toUpperCase();
  if (['PENDING', 'APPROVED', 'REJECTED', 'OPEN', 'CANCELLED'].includes(st)) {
     where.push('p.status = ?'); args.push(st); }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const [rows] = await pool.query(
    `SELECT p.id, p.po_no, p.status, p.net_amount, DATE_FORMAT(p.po_date, '%Y-%m-%d') AS po_date, DATE_FORMAT(p.delivery_date, '%Y-%m-%d') AS delivery_date,
            qm.quotation_no, i.indent_no, vd.vendor_name
       FROM po_master p JOIN quotations qm ON qm.id = p.quotation_id JOIN indents i ON i.id = p.indent_id JOIN vendors vd ON vd.id = p.vendor_id
       ${w} ORDER BY p.id DESC LIMIT 200`, args);
  const [[sum]] = await pool.query("SELECT COUNT(*) AS n, COALESCE(SUM(net_amount),0) AS total FROM po_master WHERE status <> 'CANCELLED'");
  return { items: rows.map((r) => ({ ...r, net_amount: num(r.net_amount) })), summary: { count: Number(sum.n), total: num(sum.total) } };
}

async function detail(idRaw, db = pool) {
  const id = v.toId(idRaw, 'purchase order');
  const [[p]] = await db.query(
    `SELECT p.*, DATE_FORMAT(p.po_date, '%Y-%m-%d') AS po_date, DATE_FORMAT(p.delivery_date, '%Y-%m-%d') AS delivery_date,
            qm.quotation_no, i.indent_no, vd.vendor_name, vd.vendor_code, u.full_name AS created_by_name
       FROM po_master p JOIN quotations qm ON qm.id = p.quotation_id JOIN indents i ON i.id = p.indent_id
       JOIN vendors vd ON vd.id = p.vendor_id LEFT JOIN users u ON u.id = p.created_by WHERE p.id = ?`, [id]);
  if (!p) throw new AppError('Purchase order not found', 404);
  const [items] = await db.query(
    `SELECT x.*, m.material_name FROM po_items x JOIN materials m ON m.id = x.material_id WHERE x.po_id = ? ORDER BY x.id`, [id]);
  return { po: p, items };
}

async function create(body, userId, ip) {
  const qid = v.toId(body.quotation_id, 'quotation');
  const vendorId = v.toId(body.vendor_id, 'vendor');
  const terms = v.optStr(body.terms, 'Terms', 4000) || null;
  const result = await withTransaction(async (conn) => {
    await conn.query('SELECT id FROM quotations WHERE id = ? FOR UPDATE', [qid]);   // stops two POs for the same quotation + vendor
    const [[dup]] = await conn.query("SELECT po_no FROM po_master WHERE quotation_id = ? AND vendor_id = ? AND status <> 'CANCELLED'", [qid, vendorId]);
    if (dup) throw new AppError(`${dup.po_no} is already raised for this vendor`, 409);
    const { q, qv, items } = await winnerLines(conn, qid, vendorId);

const extra = new Map((Array.isArray(body.items) ? body.items : []).map((x) => [Number(x.indent_item_id), x]));

const lines = items.map((it) => {
  const x = extra.get(it.indent_item_id) || {};
  const advance = num(x.advance);

  if (advance < 0) {
    throw new AppError('Advance cannot be negative');
  }

  // Advance cannot exceed the material's final amount
  const maxAdvance = r2(num(it.net_amount));

  if (advance > maxAdvance) {
    throw new AppError(
      `Advance for ${it.material_name} cannot exceed ₹${maxAdvance.toFixed(2)}`
    );
  }

  return {
    ...it,
    subject: v.optStr(x.subject, 'Subject', 255) || null,
    advance: r2(advance)
  };
});
    const gross = r2(lines.reduce((t, l) => t + num(l.total_amount), 0));
    const freight = num(qv.freight);
    const net = r2(lines.reduce((t, l) => t + num(l.net_amount), 0) + freight);
    const delivery = body.delivery_date
      ? v.date(body.delivery_date, 'Delivery date', { allowFuture: true })
      : new Date(Date.now() + Number(qv.delivery_days || 0) * 86400000).toISOString().slice(0, 10);

    const [r] = await conn.query(
`INSERT INTO po_master (
  quotation_id, indent_id, vendor_id, po_date,
  delivery_date, grn_type, freight, terms,
  total_amount, net_amount, created_by, status
)
VALUES (?,?,?,CURDATE(),?,?,?,?,?,?,?,'PENDING')`,
      [qid, q.indent_id, qv.vendor_id, delivery, qv.grn_type, freight, terms, gross, net, userId]);
    const no = `PO-${new Date().getFullYear()}-${String(r.insertId).padStart(4, '0')}`;
    await conn.query('UPDATE po_master SET po_no = ? WHERE id = ?', [no, r.insertId]);
    for (const l of lines) {
      await conn.query(
        `INSERT INTO po_items (po_id, indent_item_id, material_id, qty, unit, unit_price, disc_pct, gst_pct, total_amount, disc_amount, gst_amount, net_amount, subject, advance)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        [r.insertId, l.indent_item_id, l.material_id, l.qty, l.unit, l.unit_price, l.disc_pct, l.gst_pct, l.total_amount, l.disc_amount, l.gst_amount, l.net_amount, l.subject, l.advance]);
    }
    await audit({ userId, action: 'CREATE', table: 'po_master', recordId: r.insertId, newValues: { po_no: no, quotation_id: qid, vendor_id: vendorId }, ip }, conn);
    return detail(r.insertId, conn);
});

// Transaction is committed before sending notifications.
try {
  const [approvers] = await pool.query(
    `SELECT DISTINCT a.user_id
       FROM approval_assignments a
       JOIN users u ON u.id = a.user_id
      WHERE a.step_key = ?
        AND u.is_active = 1`,
    ['purchase_order']
  );

  const approverIds = approvers.map((x) => Number(x.user_id));

  await notificationService.notify({
    type: 'PURCHASE_ORDER_APPROVAL',
    severity: 'warning',
    title: 'Purchase Order Approval Required',
    message: `Purchase Order ${result.po.po_no} is waiting for your approval.`,
    screen: 'PurchaseOrders',
    params: {
      po_id: result.po.id
    },
    dedupeKey: `po-approval-${result.po.id}`,
    userIds: approverIds,
    roles: [SUPER],
    phone: true
  });
} catch (e) {
  // PO is already saved. Notification failure must not undo PO creation.
  console.error('PO approval notification failed:', e.message);
}

return result;
}

async function cancel(idRaw, userId, ip) {
  const id = v.toId(idRaw, 'purchase order');
  const [r] = await pool.query("UPDATE po_master SET status = 'CANCELLED' WHERE id = ? AND status = 'OPEN'", [id]);
  if (!r.affectedRows) throw new AppError('Only an open purchase order can be cancelled', 409);
  await audit({ userId, action: 'CANCEL', table: 'po_master', recordId: id, ip });
  return detail(id);
}


const decidePO = async (action) => {
  setBusy(true);

  try {
    await api.post(`/purchase-orders/${id}/${action}`);

    toast(
      action === 'approve'
        ? 'Purchase order approved'
        : 'Purchase order rejected'
    );

    onChanged();
    onDismiss();
  } catch (e) {
    toast(errMsg(e));
  }

  setBusy(false);
};

async function decide(idRaw, userId, ip, decision) {
  const id = v.toId(idRaw, 'purchase order');

  // First update the PO and commit the transaction.
  const result = await withTransaction(async (conn) => {
    const [[po]] = await conn.query(
      `SELECT id, po_no, status, created_by
         FROM po_master
        WHERE id = ?
        FOR UPDATE`,
      [id]
    );

    if (!po) {
      throw new AppError('Purchase order not found', 404);
    }

    if (po.status !== 'PENDING') {
      throw new AppError(
        'Only pending purchase orders can be approved or rejected',
        409
      );
    }

    await conn.query(
      'UPDATE po_master SET status = ? WHERE id = ?',
      [decision, id]
    );

    await audit({
      userId,
      action: decision,
      table: 'po_master',
      recordId: id,
      oldValues: { status: 'PENDING' },
      newValues: { status: decision },
      ip
    }, conn);

    return {
      detail: await detail(id, conn),
      creatorId: Number(po.created_by)
    };
  });

  // Transaction is committed. Now notify both users.
  try {
    const approved = decision === 'APPROVED';

    const title = approved
      ? 'Purchase Order Approved'
      : 'Purchase Order Rejected';

    // Notify the person who created the PO.
    await notificationService.notify({
      type: `PURCHASE_ORDER_${decision}`,
      severity: approved ? 'success' : 'danger',
      title,
      message: `Purchase Order ${result.detail.po.po_no} has been ${decision.toLowerCase()}.`,
      screen: 'PurchaseOrders',
      params: { po_id: id },
      dedupeKey: `po-${decision}-${id}`,
      userIds: [result.creatorId],
      phone: true
    });

    // Notify the person who approved/rejected it.
    // Avoid sending twice if the creator and approver are the same user.
    if (Number(userId) !== result.creatorId) {
      await notificationService.notify({
        type: `PURCHASE_ORDER_${decision}`,
        severity: approved ? 'success' : 'danger',
        title: approved
          ? 'You Approved a Purchase Order'
          : 'You Rejected a Purchase Order',
        message: `You have ${decision.toLowerCase()} Purchase Order ${result.detail.po.po_no}.`,
        screen: 'PurchaseOrders',
        params: { po_id: id },
        dedupeKey: `po-${decision}-${id}`,
        userIds: [Number(userId)],
        phone: true
      });
    }

  } catch (e) {
    console.error('PO decision notification failed:', e);
  }

  return result.detail;
}


async function approve(id, userId, ip) {
  return decide(id, userId, ip, 'APPROVED');
}

async function reject(id, userId, ip) {
  return decide(id, userId, ip, 'REJECTED');
}
// every active PO of one indent (for "Print all POs of the indent")
async function byIndent(indentRaw) {
  const id = v.toId(indentRaw, 'indent');
  const [rows] = await pool.query("SELECT id FROM po_master WHERE indent_id = ? AND status <> 'CANCELLED' ORDER BY id", [id]);
  const out = [];
  for (const r of rows) out.push(await detail(r.id));
  return { items: out };
}


module.exports = {
  approvedQuotations,
  prefill,
  list,
  detail,
  create,
  cancel,
  approve,
  reject
};