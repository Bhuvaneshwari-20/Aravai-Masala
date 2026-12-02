const { pool } = require('../config/db');
const AppError = require('../utils/AppError');
const { sendMail } = require('../utils/mailer');

let notifications = null;
try { notifications = require('./notificationService'); } catch (e) { notifications = null; }

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function load(id, vendorId) {
  const [[q]] = await pool.query(
    `SELECT q.id, q.quotation_no, q.status, q.terms, i.indent_no, DATE_FORMAT(q.decided_at, '%d-%m-%Y') AS approved_on
       FROM quotations q JOIN indents i ON i.id = q.indent_id WHERE q.id = ?`, [id]);
  if (!q) throw new AppError('Quotation not found', 404);
  if (q.status !== 'APPROVED') throw new AppError('Only an approved quotation can be emailed', 409);
  const [[qv]] = await pool.query(
    `SELECT qv.id, qv.delivery_days, qv.freight, qv.grn_type, vd.vendor_name, vd.vendor_code, vd.email
       FROM quotation_vendors qv JOIN vendors vd ON vd.id = qv.vendor_id WHERE qv.quotation_id = ? AND qv.vendor_id = ?`, [id, vendorId]);
  if (!qv) throw new AppError('Vendor not found', 409);
  // ONLY the materials awarded to this vendor
  const [items] = await pool.query(
    `SELECT m.material_name, qi.qty, qi.unit, qi.unit_price, qi.disc_pct, qi.gst_pct, qi.net_amount
       FROM quotation_items qi
       JOIN materials m ON m.id = qi.material_id
       JOIN quotation_awards a ON a.quotation_id = ? AND a.indent_item_id = qi.indent_item_id AND a.vendor_id = ?
      WHERE qi.quotation_vendor_id = ? ORDER BY qi.id`, [id, vendorId, qv.id]);
  return { q, qv, items };
}

function build({ q, qv, items }) {
  const company = process.env.COMPANY_NAME || 'Aravai Masala';
  const freight = Number(qv.freight) || 0;
  const net = items.reduce((t, i) => t + Number(i.net_amount), 0) + freight;
  const terms = String(q.terms || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const rows = items.map((i) => `<tr><td>${esc(i.material_name)}</td><td align="right">${Number(i.qty)} ${esc(i.unit)}</td>
    <td align="right">${money(i.unit_price)}</td><td align="right">${Number(i.disc_pct)}</td><td align="right">${Number(i.gst_pct)}</td>
    <td align="right">${money(i.net_amount)}</td></tr>`).join('');
  const html = `
  <div style="font-family:Arial,sans-serif;font-size:14px;color:#222">
    <p>Dear ${esc(qv.vendor_name)},</p>
    <p>We are pleased to inform you that your quotation against indent <b>${esc(q.indent_no)}</b> has been <b>approved</b> on ${esc(q.approved_on)}.</p>
    <p>Quotation No: <b>${esc(q.quotation_no)}</b><br>Indent No: <b>${esc(q.indent_no)}</b></p>
    <table cellpadding="8" cellspacing="0" border="1" style="border-collapse:collapse;border-color:#ddd;width:100%;max-width:640px">
      <tr style="background:#7F1212;color:#fff"><th align="left">Item</th><th align="right">Qty</th><th align="right">Unit price</th>
        <th align="right">Disc %</th><th align="right">GST %</th><th align="right">Net amount</th></tr>
      ${rows}
      <tr><td colspan="5" align="right">Delivery charge</td><td align="right">${money(freight)}</td></tr>
      <tr><td colspan="5" align="right"><b>Net total</b></td><td align="right"><b>${money(net)}</b></td></tr>
    </table>
    <p>Delivery: within <b>${Number(qv.delivery_days)}</b> day(s) of the purchase order<br>
       GRN type: <b>${qv.grn_type === 'WITH_GRN' ? 'With GRN' : 'Without GRN'}</b></p>
    ${terms.length ? `<p><b>Terms &amp; conditions</b></p><ul>${terms.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
    <p>A formal purchase order will be sent to you shortly. Please do not dispatch material until you receive the purchase order.</p>
    <p>Regards,<br>Purchase Department<br>${esc(company)}<br>${esc(process.env.COMPANY_PHONE || '')}<br>${esc(process.env.COMPANY_ADDRESS || '')}</p>
  </div>`;
  return { subject: `Quotation ${q.quotation_no} approved - ${qv.vendor_name} - ${company}`, html };
}

async function sendOne(id, vendorId) {
  let status; let sent = false; let name = '';
  try {
    const d = await load(id, vendorId);
    name = d.qv.vendor_name;
    const to = String(d.qv.email || '').trim();
    if (!to) throw new Error(`${d.qv.vendor_name} has no email address in Vendor Master`);
    if (!EMAIL_RE.test(to)) throw new Error(`${d.qv.vendor_name} has an invalid email address (${to})`);
    const { subject, html } = build(d);
    await sendMail({ to, subject, html });
    sent = true; status = `Sent to ${to}`;
  } catch (e) {
    status = `Not sent: ${e.message}`.slice(0, 250);
    console.error('Quotation vendor email:', e.message);
  }
  await pool.query('UPDATE quotation_vendors SET emailed_at = ?, email_status = ? WHERE quotation_id = ? AND vendor_id = ?',
    [sent ? new Date() : null, status, id, vendorId]);
  return { vendor_id: vendorId, vendor_name: name, sent, message: status };
}

// one email per awarded vendor
async function sendWinnerEmails(idRaw, onlyFailed = false) {
  const id = Number(idRaw);
  const [vs] = await pool.query(
    `SELECT DISTINCT a.vendor_id, qv.emailed_at FROM quotation_awards a
       JOIN quotation_vendors qv ON qv.quotation_id = a.quotation_id AND qv.vendor_id = a.vendor_id WHERE a.quotation_id = ?`, [id]);
  const out = [];
  for (const r of vs) {
    if (onlyFailed && r.emailed_at) continue;
    out.push(await sendOne(id, r.vendor_id));
  }
  if (out.length && notifications) {
    try {
      const [[qn]] = await pool.query('SELECT quotation_no FROM quotations WHERE id = ?', [id]);
      const ok = out.filter((x) => x.sent).map((x) => x.vendor_name);
      const bad = out.filter((x) => !x.sent).map((x) => x.vendor_name);
      await notifications.notify({
        type: 'QUOTATION_EMAIL', severity: bad.length ? 'warning' : 'success',
        title: bad.length ? 'Vendor email not sent' : 'Vendor email sent',
        message: `${qn.quotation_no}: ${ok.length ? `mail sent to ${ok.join(', ')}.` : ''}${bad.length ? ` Not sent to ${bad.join(', ')}. Press Resend email.` : ''}`.trim(),
        screen: 'QuotationList', roles: ['Manager'], dedupeKey: `QUOTATION_EMAIL:${id}:${Date.now()}`,
      });
    } catch (e) { console.error('Quotation email notification:', e.message); }
  }
  return out;
}

module.exports = { sendWinnerEmails };