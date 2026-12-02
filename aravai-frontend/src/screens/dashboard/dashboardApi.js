import api from '../../api';

// ================================================================================================
//  Main Dashboard data layer.
//  Every number comes from the existing backend endpoints already used by the other modules
//  (no new endpoints, no dummy data). Each section loads on its own, so one failing API never
//  blanks the whole dashboard.
//
//    GET /material-overview/summary        raw material stock, low / out
//    GET /sales/dashboard                  finished goods stock (packs / kg)
//    GET /packing                          packed lots with use_by_date (expiry alerts) + packing dates
//    GET /batches                          batch status counts
//    GET /tracking/process-weights         input / output / loss per process
//    GET /sales/reports/monthly            revenue, production cost, profit, trend
//    GET /sales                            invoices (orders) in the period
//    GET /sales/deliveries                 delivered / in transit / pending dispatch
//    GET /sales/production-requirements    invoice -> production batches link
//    GET /purchase-orders                  purchases
//    GET /material-overview/transactions   stock receipts (GRN)
//    GET /notifications                    recent alerts
// ================================================================================================

const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => iso(new Date());
const num = (v) => Number(v) || 0;
const day = (v) => (v ? String(v).slice(0, 10) : '');

// ---- period ---------------------------------------------------------------------------------
export const MODES = [
  { value: 'DAILY', label: 'Daily' },
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'YEARLY', label: 'Yearly' },
];

// anchor = any date inside the period
export const rangeOf = (mode, anchor) => {
  const y = anchor.getFullYear();
  const m = anchor.getMonth();
  if (mode === 'DAILY') return { from: iso(anchor), to: iso(anchor) };
  if (mode === 'MONTHLY') return { from: iso(new Date(y, m, 1)), to: iso(new Date(y, m + 1, 0)) };
  return { from: `${y}-01-01`, to: `${y}-12-31` };
};

export const shiftAnchor = (mode, anchor, n) => {
  const y = anchor.getFullYear();
  const m = anchor.getMonth();
  const d = anchor.getDate();
  if (mode === 'DAILY') return new Date(y, m, d + n);
  if (mode === 'MONTHLY') return new Date(y, m + n, 1);
  return new Date(y + n, 0, 1);
};

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const periodLabel = (mode, anchor) => {
  if (mode === 'DAILY') return `${anchor.getDate()} ${MON[anchor.getMonth()]} ${anchor.getFullYear()}`;
  if (mode === 'MONTHLY') return `${MON[anchor.getMonth()]} ${anchor.getFullYear()}`;
  return String(anchor.getFullYear());
};

const inRange = (value, { from, to }) => {
  const v = day(value);
  return !!v && v >= from && v <= to;
};

// reads every page of a list endpoint (capped, so a huge table can never hang the dashboard)
const fetchAll = async (path, params = {}, { limit = 100, maxPages = 10 } = {}) => {
  const out = [];
  let pages = 1;
  for (let p = 1; p <= Math.min(pages, maxPages); p += 1) {
    const d = (await api.get(path, { params: { ...params, page: p, limit } })).data.data;
    out.push(...(d.items || []));
    pages = d.total_pages || 1;
  }
  return out;
};

// ---- sections -------------------------------------------------------------------------------
export async function loadStock() {
  const [mat, sales, lots] = await Promise.all([
    api.get('/material-overview/summary').then((r) => r.data.data),
    api.get('/sales/dashboard').then((r) => r?.data?.data ?? r?.data ?? {}),
    fetchAll('/packing', {}, { maxPages: 5 }).catch(() => null),
  ]);
  const items = mat.items || [];
  const sm = mat.summary || {};
  const lowItems = items
    .filter((i) => ['OUT', 'LOW', 'SOON'].includes(i.state))
    .sort((a, b) => ['OUT', 'LOW', 'SOON'].indexOf(a.state) - ['OUT', 'LOW', 'SOON'].indexOf(b.state));

  // expiry: packed lots carry a use_by_date. Expired = past it, soon = within the next 30 days.
  const t = todayISO();
  const soonLimit = iso(new Date(Date.now() + 30 * 864e5));
  const dated = (lots || []).filter((l) => l.use_by_date);
  const expired = dated.filter((l) => day(l.use_by_date) < t);
  const soon = dated.filter((l) => day(l.use_by_date) >= t && day(l.use_by_date) <= soonLimit);

  return {
    raw: { kg: num(sm.stock_kg), materials: num(sm.total) || items.length, low: num(sm.low), out: num(sm.out) },
    fg: { packs: num(sales.stock_total_packs), kg: num(sales.stock_total_kg), products: (sales.stock_by_product || []).length },
    lowItems,
    expiry: lots === null ? null : {
      expired: expired.length,
      soon: soon.length,
      rows: [...expired, ...soon]
        .sort((a, b) => day(a.use_by_date).localeCompare(day(b.use_by_date)))
        .slice(0, 6),
    },
  };
}

export async function loadProduction(range) {
  const all = await fetchAll('/batches', {}, { maxPages: 10 });
  const rows = all.filter((b) => b.status !== 'CANCELLED' && inRange(b.production_date, range));
  const c = (st) => rows.filter((b) => b.status === st).length;
  return {
    total: rows.length,
    running: c('IN_PROGRESS'),
    pending: c('OPEN') + c('ON_HOLD'),
    onHold: c('ON_HOLD'),
    completed: c('COMPLETED'),
    kg: rows.reduce((a, b) => a + num(b.planned_qty_kg), 0),
    recent: [...rows].sort((a, b) => num(b.id) - num(a.id)).slice(0, 6),
  };
}

const PROCESS_ORDER = ['BATCHING', 'FILTERING', 'ROASTING', 'GRINDING', 'BLENDING', 'PACKING'];
const PROCESS_LABEL = { BATCHING: 'Batching', FILTERING: 'Filtering', ROASTING: 'Roasting', GRINDING: 'Grinding', BLENDING: 'Blending', PACKING: 'Packing' };

export async function loadWeights(range) {
  const items = (await api.get('/tracking/process-weights', { params: { from: range.from, to: range.to } })).data.data.items || [];
  const done = items.filter((r) => r.status !== 'CURRENT' && r.in_kg !== null && r.out_kg !== null);
  const by = {};
  PROCESS_ORDER.forEach((p) => { by[p] = { key: p, label: PROCESS_LABEL[p], in_kg: 0, out_kg: 0, loss_kg: 0, runs: 0 }; });
  done.forEach((r) => {
    const b = by[r.process];
    if (!b) return;
    b.in_kg += num(r.in_kg);
    b.out_kg += num(r.out_kg);
    b.loss_kg += num(r.loss_kg);
    b.runs += 1;
  });
  const rows = PROCESS_ORDER.map((p) => ({ ...by[p], loss_pct: by[p].in_kg > 0 ? (by[p].loss_kg / by[p].in_kg) * 100 : null }));

  // "Batching to Filtering" is one tracked leg: it enters at Batching and leaves at Filtering
  const bf = { key: 'BATCH_FILTER', label: 'Batching to Filtering', in_kg: by.BATCHING.in_kg, out_kg: by.FILTERING.out_kg || by.BATCHING.out_kg, runs: by.BATCHING.runs + by.FILTERING.runs };
  const tracking = [
    bf,
    ...['ROASTING', 'GRINDING', 'BLENDING', 'PACKING'].map((p) => ({ key: p, label: PROCESS_LABEL[p], in_kg: by[p].in_kg, out_kg: by[p].out_kg, runs: by[p].runs })),
  ];
  const totals = rows.reduce((a, r) => ({ in_kg: a.in_kg + r.in_kg, out_kg: a.out_kg + r.out_kg, loss_kg: a.loss_kg + r.loss_kg }), { in_kg: 0, out_kg: 0, loss_kg: 0 });
  return { rows, tracking, totals, hasData: done.length > 0, pendingRuns: items.length - done.length };
}

export async function loadSales(range, mode) {
  const calls = [
    api.get('/sales/reports/monthly', { params: { from_date: range.from, to_date: range.to } }).then((r) => r.data.data),
    api.get('/sales', { params: { from: range.from, to: range.to, status: 'ALL', page: 1, limit: 1 } }).then((r) => r.data.data),
    api.get('/sales/deliveries', { params: { limit: 200, page: 1 } }).then((r) => r.data.data),
  ];
  // one day has no trend of its own: show the 7 days that end on it
  if (mode === 'DAILY') {
    const end = new Date(`${range.to}T00:00:00`);
    calls.push(api.get('/sales/reports/monthly', {
      params: { from_date: iso(new Date(end.getFullYear(), end.getMonth(), end.getDate() - 6)), to_date: range.to },
    }).then((r) => r.data.data));
  }
  const [rep, list, del, week] = await Promise.all(calls);
  const t = rep.totals || {};
  const dels = del.items || [];
  const delivered = dels.filter((x) => x.status === 'DELIVERED' && inRange(x.delivered_at || x.delivery_date, range));
  const sum = del.summary || {};
  const trendSrc = mode === 'DAILY' ? (week?.daily || []) : mode === 'MONTHLY' ? (rep.daily || []) : null;
  return {
    totals: {
      gross: num(t.gross_sales), net: num(t.net_sales), returns: num(t.returns_amount),
      cost: num(t.production_cost), profit: num(t.estimated_profit), packs: num(t.sold_packs),
    },
    orders: num(list.summary?.invoices ?? list.total),
    delivered: delivered.length,
    pendingDispatch: num(sum.pending_invoices),
    inTransit: num(sum.in_transit),
    trend: trendSrc
      ? trendSrc.map((x) => ({ key: x.date, date: x.date, gross: num(x.gross), net: num(x.net), profit: num(x.profit) }))
      : (rep.months || []).map((x) => ({ key: x.month, month: x.month, gross: num(x.gross), net: num(x.net), profit: num(x.profit) })),
    trendKind: mode === 'YEARLY' ? 'month' : 'date',
    deliveries: dels,
  };
}

export async function loadPurchase(range) {
  const [pos, txns] = await Promise.all([
    api.get('/purchase-orders').then((r) => r.data.data.items || []),
    api.get('/material-overview/transactions', { params: { type: 'IN', from: range.from, to: range.to } })
      .then((r) => r.data.data.items || []).catch(() => null),
  ]);
  const live = pos.filter((p) => p.status !== 'CANCELLED');
  const inPeriod = live.filter((p) => inRange(p.po_date, range));
  const open = live.filter((p) => p.status === 'OPEN');
  return {
    total: inPeriod.reduce((a, p) => a + num(p.net_amount), 0),
    orders: inPeriod.length,
    received: txns === null ? null : txns.length,
    pendingGrn: open.length,
    pendingValue: open.reduce((a, p) => a + num(p.net_amount), 0),
    rows: [...inPeriod].sort((a, b) => num(b.id) - num(a.id)).slice(0, 5),
  };
}

// Invoice tracking: invoice -> production -> packing -> delivery, with total days taken.
export async function loadInvoices(range, deliveries) {
  const [sales, reqs, lots] = await Promise.all([
    fetchAll('/sales', { from: range.from, to: range.to, status: 'ALL' }, { maxPages: 3 }),
    api.get('/sales/production-requirements').then((r) => r.data.data.items || []).catch(() => []),
    fetchAll('/packing', {}, { maxPages: 5 }).catch(() => []),
  ]);
  const packDate = {};   // batch_id -> latest packing date
  lots.forEach((l) => {
    const d = day(l.packing_date);
    if (l.batch_id && d && (!packDate[l.batch_id] || d > packDate[l.batch_id])) packDate[l.batch_id] = d;
  });
  const today = todayISO();
  const diff = (a, b) => Math.max(0, Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 864e5));

  return sales.map((s) => {
    const lines = reqs.filter((r) => r.invoice_no === s.invoice_no);
    const need = lines.filter((r) => num(r.shortage_packs) > 0);
    const batched = need.reduce((a, r) => a + num(r.batched_packs), 0);
    const short = need.reduce((a, r) => a + num(r.shortage_packs), 0);
    const packed = need.reduce((a, r) => a + num(r.packed_packs), 0);
    const dates = need.flatMap((r) => (r.batches || []).filter((b) => num(b.packed_packs) > 0).map((b) => packDate[b.batch_id])).filter(Boolean).sort();
    const packingDate = dates.length ? dates[dates.length - 1] : '';
    const fromStock = need.length === 0;

    const dl = deliveries.filter((d) => d.invoice_no === s.invoice_no && d.status !== 'CANCELLED');
    const allDelivered = dl.length > 0 && dl.every((d) => d.status === 'DELIVERED');
    const deliveryDate = day(dl.map((d) => d.delivered_at || d.delivery_date).filter(Boolean).sort().pop());

    let stage = 'Invoiced';
    let tone = 'grey';
    if (String(s.status).toUpperCase() === 'CANCELLED') { stage = 'Cancelled'; tone = 'danger'; }
    else if (allDelivered) { stage = 'Delivered'; tone = 'ok'; }
    else if (dl.length) { stage = 'In Transit'; tone = 'info'; }
    else if (fromStock || (short > 0 && packed >= short)) { stage = 'Ready to Dispatch'; tone = 'primary'; }
    else if (batched > 0) { stage = 'In Production'; tone = 'warn'; }
    else if (short > 0) { stage = 'Awaiting Production'; tone = 'warn'; }

    const start = day(s.sale_date);
    const end = allDelivered && deliveryDate ? deliveryDate : today;
    return {
      id: s.id, invoice_no: s.invoice_no, customer: s.customer_name, invoice_date: start,
      stage, tone, packing_date: packingDate, from_stock: fromStock && !packingDate,
      delivery_date: allDelivered ? deliveryDate : '',
      days: start ? diff(start, end) : null, open: !allDelivered && stage !== 'Cancelled',
    };
  }).sort((a, b) => (b.invoice_date || '').localeCompare(a.invoice_date || '') || num(b.id) - num(a.id));
}

export async function loadActivity() {
  const [notes, sales, batches] = await Promise.all([
    api.get('/notifications', { params: { limit: 10 } }).then((r) => r.data.data.items || []).catch(() => []),
    api.get('/sales', { params: { page: 1, limit: 6, status: 'ALL' } }).then((r) => r.data.data.items || []).catch(() => []),
    api.get('/batches', { params: { page: 1, limit: 6 } }).then((r) => r.data.data.items || []).catch(() => []),
  ]);
  const out = [
    ...notes.map((n) => ({ key: `n${n.id}`, icon: 'bell-outline', tone: n.severity === 'danger' || n.severity === 'critical' ? 'danger' : n.severity === 'warning' ? 'warn' : 'info', title: n.title, text: n.message, at: n.created_at })),
    ...sales.map((x) => ({ key: `s${x.id}`, icon: 'file-document-outline', tone: 'ok', title: `Invoice ${x.invoice_no}`, text: `${x.customer_name || 'Customer'} · ${x.total_packs ?? 0} packs`, at: x.created_at || x.sale_date })),
    ...batches.map((b) => ({ key: `b${b.id}`, icon: 'layers-triple-outline', tone: b.status === 'COMPLETED' ? 'ok' : b.status === 'ON_HOLD' ? 'danger' : 'warn', title: `Batch ${b.batch_no}`, text: `${b.product_name || ''} · ${String(b.status || '').replace(/_/g, ' ').toLowerCase()}`, at: b.created_at || b.production_date })),
  ].filter((x) => x.at);
  return out.sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 12);
}
