import { Platform } from 'react-native';

const COMPANY = { name: 'Aravai Masala', address: 'Your address, GSTIN' };   // change to your company details
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);

const CSS = `body{font-family:Arial,sans-serif;font-size:12px;color:#222;margin:24px}
h1{font-size:18px;margin:0}h2{font-size:13px;margin:14px 0 6px}
table{width:100%;border-collapse:collapse;margin-bottom:8px}th,td{border:1px solid #ccc;padding:6px;text-align:left;vertical-align:top}
th{background:#7F1212;color:#fff}.r{text-align:right}
.head{display:flex;justify-content:space-between;border-bottom:2px solid #7F1212;padding-bottom:8px;margin-bottom:10px}
.pg{page-break-after:always}`;

const poHtml = ({ po, items }) => {
  const terms = String(po.terms || '').split('\\n').map((x) => x.trim()).filter(Boolean);
  const adv = items.some((i) => Number(i.advance) > 0);
  const rows = items.map((i, n) => `<tr><td>${n + 1}</td><td>${esc(i.material_name)}${i.subject ? `<br><small>${esc(i.subject)}</small>` : ''}</td>
    <td class="r">${Number(i.qty)} ${esc(i.unit)}</td><td class="r">${money(i.unit_price)}</td><td class="r">${Number(i.disc_pct)}</td>
    <td class="r">${Number(i.gst_pct)}</td>${adv ? `<td class="r">${money(i.advance)}</td>` : ''}<td class="r">${money(i.net_amount)}</td></tr>`).join('');
  return `<div class="pg">
    <div class="head"><div><h1>${esc(COMPANY.name)}</h1><div>${esc(COMPANY.address)}</div></div>
      <div style="text-align:right"><h1>PURCHASE ORDER</h1><div><b>${esc(po.po_no)}</b></div><div>Date: ${esc(po.po_date)}</div></div></div>
    <table><tr><td><b>Vendor</b><br>${esc(po.vendor_name)} (${esc(po.vendor_code)})</td>
      <td><b>Quotation / Indent</b><br>${esc(po.quotation_no)} / ${esc(po.indent_no)}</td>
      <td><b>Delivery date</b><br>${esc(po.delivery_date || '-')}</td>
      <td><b>GRN</b><br>${po.grn_type === 'WITH_GRN' ? 'With GRN' : 'Without GRN'}</td></tr></table>
    <table><tr><th>#</th><th>Material</th><th class="r">Qty</th><th class="r">Unit price</th><th class="r">Disc %</th><th class="r">GST %</th>${adv ? '<th class="r">Advance</th>' : ''}<th class="r">Amount</th></tr>
      ${rows}
      <tr><td colspan="${adv ? 7 : 6}" class="r">Freight</td><td class="r">${money(po.freight)}</td></tr>
      <tr><td colspan="${adv ? 7 : 6}" class="r"><b>Net total</b></td><td class="r"><b>${money(po.net_amount)}</b></td></tr></table>
    ${terms.length ? `<h2>Terms &amp; conditions</h2><ol>${terms.map((t) => `<li>${esc(t)}</li>`).join('')}</ol>` : ''}
  </div>`;
};

// list = [{ po, items }, ...]. Returns false when printing is not possible (not the web build)
export function printPOs(list) {
  if (Platform.OS !== 'web' || typeof document === 'undefined' || !list.length) return false;
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  const doc = f.contentWindow.document;
  doc.open();
  doc.write(`<html><head><title>${esc(list[0].po.po_no)}</title><style>${CSS}</style></head><body>${list.map(poHtml).join('')}</body></html>`);
  doc.close();
  setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); setTimeout(() => document.body.removeChild(f), 2000); }, 300);
  return true;
}