import React, { useCallback, useRef, useState } from 'react';
import { View, ScrollView, Pressable, StyleSheet, ActivityIndicator } from 'react-native';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { errMsg } from '../../api';
import { useAuth } from '../../AuthContext';
import useLayout from '../../hooks/useLayout';
import StatCard from '../../components/StatCard';
import Badge from '../../components/Badge';
import TrendChart from '../../components/SalesCharts';
import { COLORS, SHADOW, fmt } from '../../theme';
import { compactMoney, shortDay, monthLabel, niceDate } from '../sales/salesUtils';
import {
  MODES, rangeOf, shiftAnchor, periodLabel,
  loadStock, loadProduction, loadWeights, loadSales, loadPurchase, loadInvoices, loadActivity,
} from './dashboardApi';

const kg = (n) => `${Number(Math.round(Number(n || 0) * 10) / 10).toLocaleString('en-IN')} kg`;
const inr = (n) => `₹ ${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const PROCESS_COLOR = { BATCH_FILTER: '#0891B2', ROASTING: '#F97316', GRINDING: '#64748B', BLENDING: '#D946EF', PACKING: '#06B6D4' };

const ago = (v) => {
  const t = new Date(String(v).replace(' ', 'T'));
  if (Number.isNaN(t.getTime())) return String(v).slice(0, 10);
  const sec = Math.max(0, (Date.now() - t.getTime()) / 1000);
  if (sec < 60) return 'just now';
  if (sec < 3600) return `${Math.floor(sec / 60)} min ago`;
  if (sec < 86400) return `${Math.floor(sec / 3600)} h ago`;
  if (sec < 86400 * 7) return `${Math.floor(sec / 86400)} d ago`;
  return niceDate(String(v).slice(0, 10));
};

// ---- small building blocks ------------------------------------------------------------------
function Block({ title, icon, st, onRetry, action, onAction, children, style }) {
  return (
    <View style={[s.card, SHADOW.sm, style]}>
      <View style={s.cardHead}>
        <View style={s.cardIcon}><MCI name={icon} size={17} color={COLORS.primary} /></View>
        <Text style={s.cardTitle} numberOfLines={1}>{title}</Text>
        <View style={{ flex: 1 }} />
        {!!action && (
          <Pressable onPress={onAction} hitSlop={8}>
            {({ hovered }) => <Text style={[s.link, hovered && { textDecorationLine: 'underline' }]}>{action} →</Text>}
          </Pressable>
        )}
      </View>
      {!st || st.loading ? (
        <View style={s.center}><ActivityIndicator color={COLORS.primary} /></View>
      ) : st.error ? (
        <View style={s.center}>
          <MCI name="cloud-alert" size={26} color={COLORS.greyLight} />
          <Text style={s.errText}>{st.error}</Text>
          <Pressable onPress={onRetry} style={s.retry}><Text style={s.retryText}>Retry</Text></Pressable>
        </View>
      ) : children}
    </View>
  );
}

const Grid = ({ items, cols, tint }) => (
  <View style={{ flexDirection: 'row', flexWrap: 'wrap', margin: -5 }}>
    {items.map((it) => (
      <View key={it.label} style={{ width: `${100 / cols}%`, padding: 5 }}>
        <StatCard compact icon={it.icon} color={it.color || tint} value={it.value} label={it.label} hint={it.hint} onPress={it.onPress} />
      </View>
    ))}
  </View>
);

// stacked proportional bar + legend, e.g. stock health or batch status
function Split({ parts }) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  return (
    <View style={{ marginTop: 12 }}>
      <View style={s.splitBar}>
        {total > 0 && parts.filter((p) => p.value > 0).map((p) => (
          <View key={p.label} style={{ flex: p.value, backgroundColor: p.color }} />
        ))}
      </View>
      <View style={s.legend}>
        {parts.map((p) => (
          <View key={p.label} style={s.legendItem}>
            <View style={[s.dot, { backgroundColor: p.color }]} />
            <Text style={s.legendText}>{p.label} <Text style={{ fontWeight: '800', color: COLORS.text }}>{p.value}</Text></Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const Empty = ({ text }) => <Text style={s.empty}>{text}</Text>;

const Th = ({ children, flex = 1, right }) => <Text style={[s.th, { flex }, right && { textAlign: 'right' }]} numberOfLines={1}>{children}</Text>;
const Td = ({ children, flex = 1, right, bold, color }) => (
  <Text style={[s.td, { flex }, right && { textAlign: 'right' }, bold && { fontWeight: '800', color: COLORS.text }, color && { color }]} numberOfLines={1}>{children}</Text>
);

// ---- screen section --------------------------------------------------------------------------
export default function MainDashboard({ navigation }) {
  const { can } = useAuth();
  const { width } = useLayout();
  const [mode, setMode] = useState('MONTHLY');
  const [anchor, setAnchor] = useState(new Date());
  const [d, setD] = useState({});
  const [refreshKey, setRefreshKey] = useState(0);
  const req = useRef(0);

  const range = rangeOf(mode, anchor);
  const open = (screen) => navigation && navigation.navigate(screen);

  const run = useCallback((key, fn, id) => {
    setD((p) => ({ ...p, [key]: { ...p[key], loading: true, error: '' } }));
    return fn()
      .then((data) => { if (id === req.current) setD((p) => ({ ...p, [key]: { data } })); return data; })
      .catch((e) => { if (id === req.current) setD((p) => ({ ...p, [key]: { error: errMsg(e) } })); return null; });
  }, []);

  const loaders = useCallback((id) => {
    const r = rangeOf(mode, anchor);
    return {
      stock: () => run('stock', () => loadStock(), id),
      production: () => run('production', () => loadProduction(r), id),
      weights: () => run('weights', () => loadWeights(r), id),
      purchase: () => run('purchase', () => loadPurchase(r), id),
      activity: () => run('activity', () => loadActivity(), id),
      // invoice tracking needs the delivery list that the sales call fetches
      sales: () => run('sales', () => loadSales(r, mode), id).then((sales) => run('invoices', () => loadInvoices(r, sales ? sales.deliveries : []), id)),
    };
  }, [mode, anchor, run]);

  useFocusEffect(useCallback(() => {
    const id = ++req.current;
    const L = loaders(id);
    Object.values(L).forEach((f) => f());
    return () => { req.current += 1; };
  }, [loaders, refreshKey])); // eslint-disable-line react-hooks/exhaustive-deps

  const retry = (key) => { const L = loaders(req.current); (L[key] || L.sales)(); };

  const wide = width >= 1180;
  const half = wide ? { width: '50%' } : { width: '100%' };

  const stock = d.stock?.data;
  const prod = d.production?.data;
  const wt = d.weights?.data;
  const sal = d.sales?.data;
  const pur = d.purchase?.data;
  const inv = d.invoices?.data;
  const sectionState = (key) => d[key];

  const profit = sal?.totals.profit || 0;
  const margin = sal && sal.totals.net > 0 ? (profit / sal.totals.net) * 100 : null;
  const trend = (sal?.trend || []).map((x) => ({
    label: x.date ? shortDay(x.date) : monthLabel(x.month, true),
    values: [x.gross, x.net, x.profit],
    pl: [x.net, x.net - x.profit, x.profit],
  }));

  return (
    <View style={{ paddingTop: 4 }}>
      {/* ---- period filter ---- */}
      <View style={[s.filter, SHADOW.sm]}>
        <View style={s.seg}>
          {MODES.map((m) => {
            const on = m.value === mode;
            return (
              <Pressable key={m.value} onPress={() => { setMode(m.value); setAnchor(new Date()); }} accessibilityRole="button" accessibilityState={{ selected: on }}
                style={[s.segBtn, on && s.segOn]}>
                <Text style={[s.segText, on && { color: '#fff' }]}>{m.label}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={s.stepper}>
          <Pressable onPress={() => setAnchor((a) => shiftAnchor(mode, a, -1))} style={s.stepBtn} accessibilityLabel="Previous period"><MCI name="chevron-left" size={20} color={COLORS.text} /></Pressable>
          <Text style={s.period}>{periodLabel(mode, anchor)}</Text>
          <Pressable onPress={() => setAnchor((a) => shiftAnchor(mode, a, 1))} style={s.stepBtn} accessibilityLabel="Next period"><MCI name="chevron-right" size={20} color={COLORS.text} /></Pressable>
        </View>
        <Pressable onPress={() => setAnchor(new Date())} style={s.todayBtn}><Text style={s.todayText}>Today</Text></Pressable>
        <Pressable onPress={() => setRefreshKey((k) => k + 1)} style={s.todayBtn} accessibilityLabel="Refresh"><MCI name="refresh" size={16} color={COLORS.primary} /></Pressable>
        <Text style={s.range}>{range.from === range.to ? range.from : `${range.from}  to  ${range.to}`}</Text>
      </View>

      <View style={s.row}>
        {/* ---- Stock overview ---- */}
        <View style={[s.col, half]}>
          <Block title="Stock Overview" icon="warehouse" st={sectionState('stock')} onRetry={() => retry('stock')} action={can('stock', 'view') ? 'Material stock' : null} onAction={() => open('StockList')}>
            {stock && (
              <>
                <Grid cols={2} items={[
                  { icon: 'sack', color: '#B45309', value: kg(stock.raw.kg), label: 'Raw Material Stock', hint: `${stock.raw.materials} materials` },
                  { icon: 'package-variant-closed', color: COLORS.green, value: fmt(stock.fg.packs), label: 'Finished Goods Stock', hint: kg(stock.fg.kg) },
                  { icon: 'alert-outline', color: stock.raw.low + stock.raw.out ? COLORS.danger : COLORS.ok, value: stock.raw.low + stock.raw.out, label: 'Low Stock', hint: stock.raw.out ? `${stock.raw.out} out of stock` : 'Needs reorder' },
                  { icon: 'calendar-alert', color: stock.expiry && stock.expiry.expired ? COLORS.danger : COLORS.warn, value: stock.expiry ? stock.expiry.expired + stock.expiry.soon : '–', label: 'Expiry Alerts', hint: stock.expiry ? `${stock.expiry.expired} expired · ${stock.expiry.soon} in 30 days` : 'Not available' },
                ]} />
                <Split parts={[
                  { label: 'In stock', value: Math.max(0, stock.raw.materials - stock.raw.low - stock.raw.out), color: COLORS.ok },
                  { label: 'Low', value: stock.raw.low, color: COLORS.warn },
                  { label: 'Out', value: stock.raw.out, color: COLORS.danger },
                ]} />
                <Text style={s.sub}>Materials needing attention</Text>
                {stock.lowItems.length === 0 ? <Empty text="All materials are above their minimum stock." /> : stock.lowItems.slice(0, 5).map((m) => (
                  <View key={m.id} style={s.line}>
                    <Text style={[s.td, { flex: 2 }]} numberOfLines={1}>{m.material_name}</Text>
                    <Text style={[s.td, { flex: 1, textAlign: 'right' }]}>{fmt(m.current_stock)} {String(m.unit || '').toLowerCase()}</Text>
                    <View style={{ width: 96, alignItems: 'flex-end' }}>
                      <Badge tone={m.state === 'SOON' ? 'warn' : 'danger'} text={m.state === 'OUT' ? 'Out of stock' : m.state === 'LOW' ? 'Low stock' : 'Running low'} />
                    </View>
                  </View>
                ))}
                {stock.expiry && stock.expiry.rows.length > 0 && (
                  <>
                    <Text style={s.sub}>Packed lots by use-by date</Text>
                    {stock.expiry.rows.map((l) => {
                      const gone = String(l.use_by_date).slice(0, 10) < new Date().toISOString().slice(0, 10);
                      return (
                        <View key={l.id} style={s.line}>
                          <Text style={[s.td, { flex: 2 }]} numberOfLines={1}>{l.product_name || l.packing_code || `Lot ${l.id}`}</Text>
                          <Text style={[s.td, { flex: 1, textAlign: 'right' }]}>{niceDate(l.use_by_date)}</Text>
                          <View style={{ width: 96, alignItems: 'flex-end' }}><Badge tone={gone ? 'danger' : 'warn'} text={gone ? 'Expired' : 'Expiring'} /></View>
                        </View>
                      );
                    })}
                  </>
                )}
              </>
            )}
          </Block>
        </View>

        {/* ---- Production overview ---- */}
        <View style={[s.col, half]}>
          <Block title="Production Overview" icon="factory" st={sectionState('production')} onRetry={() => retry('production')} action={can('tracking', 'view') ? 'Batch tracking' : null} onAction={() => open('TrackingList')}>
            {prod && (
              <>
                <Grid cols={2} items={[
                  { icon: 'layers-triple-outline', color: COLORS.primary, value: prod.total, label: 'Total Batches', hint: kg(prod.kg) + ' planned' },
                  { icon: 'progress-clock', color: COLORS.warn, value: prod.running, label: 'Running' },
                  { icon: 'clock-outline', color: COLORS.info, value: prod.pending, label: 'Pending', hint: prod.onHold ? `${prod.onHold} on hold` : 'Not started' },
                  { icon: 'check-circle-outline', color: COLORS.ok, value: prod.completed, label: 'Completed' },
                ]} />
                <Split parts={[
                  { label: 'Completed', value: prod.completed, color: COLORS.ok },
                  { label: 'Running', value: prod.running, color: COLORS.accent },
                  { label: 'Pending', value: prod.pending, color: COLORS.greyLight },
                ]} />
                <Text style={s.sub}>Latest batches</Text>
                {prod.recent.length === 0 ? <Empty text="No batches in this period." /> : prod.recent.map((b) => (
                  <View key={b.id} style={s.line}>
                    <Text style={[s.td, { flex: 1.2, fontWeight: '800', color: COLORS.text }]} numberOfLines={1}>{b.batch_no}</Text>
                    <Text style={[s.td, { flex: 1.6 }]} numberOfLines={1}>{b.product_name}</Text>
                    <Text style={[s.td, { flex: 0.9, textAlign: 'right' }]}>{kg(b.planned_qty_kg)}</Text>
                    <View style={{ width: 104, alignItems: 'flex-end' }}>
                      <Badge tone={b.status === 'COMPLETED' ? 'ok' : b.status === 'ON_HOLD' ? 'danger' : b.status === 'IN_PROGRESS' ? 'warn' : 'grey'}
                        text={String(b.status || '').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (m) => m.toUpperCase())} />
                    </View>
                  </View>
                ))}
              </>
            )}
          </Block>
        </View>

        {/* ---- Production weight tracking ---- */}
        <View style={[s.col, half]}>
          <Block title="Production Weight Tracking" icon="weight-kilogram" st={sectionState('weights')} onRetry={() => retry('weights')}>
            {wt && (!wt.hasData ? <Empty text="No completed process weights in this period." /> : (
              <>
                {(() => {
                  const max = Math.max(1, ...wt.tracking.map((p) => Math.max(p.in_kg, p.out_kg)));
                  return wt.tracking.map((p) => (
                    <View key={p.key} style={{ marginBottom: 12 }}>
                      <View style={s.wRow}>
                        <Text style={s.wLabel}>{p.label}</Text>
                        <Text style={s.wVal}>{kg(p.in_kg)} <Text style={{ color: COLORS.greyLight }}>→</Text> <Text style={{ color: PROCESS_COLOR[p.key], fontWeight: '800' }}>{kg(p.out_kg)}</Text></Text>
                      </View>
                      <View style={s.track}>
                        <View style={[s.trackIn, { width: `${(p.in_kg / max) * 100}%` }]} />
                        <View style={[s.trackOut, { width: `${(p.out_kg / max) * 100}%`, backgroundColor: PROCESS_COLOR[p.key] }]} />
                      </View>
                    </View>
                  ));
                })()}
                <View style={s.legend}>
                  <View style={s.legendItem}><View style={[s.dot, { backgroundColor: '#E5E0D9' }]} /><Text style={s.legendText}>Input kg</Text></View>
                  <View style={s.legendItem}><View style={[s.dot, { backgroundColor: COLORS.primary }]} /><Text style={s.legendText}>Output kg</Text></View>
                </View>
              </>
            ))}
          </Block>
        </View>

        {/* ---- Process-wise weight loss ---- */}
        <View style={[s.col, half]}>
          <Block title="Process-wise Weight Loss" icon="chart-line-variant" st={sectionState('weights')} onRetry={() => retry('weights')} action={can('process_loss', 'view') ? 'Details' : null} onAction={() => open('ProcessLossList')}>
            {wt && (!wt.hasData ? <Empty text="No completed process weights in this period." /> : (
              <>
                <View style={s.tHead}>
                  <Th flex={1.3}>Process</Th><Th right>Input KG</Th><Th right>Output KG</Th><Th right>Loss KG</Th><Th right flex={0.8}>Loss %</Th>
                </View>
                {wt.rows.map((r) => {
                  const heavy = r.loss_pct !== null && r.loss_pct >= 5;
                  return (
                    <View key={r.key} style={s.line}>
                      <Td flex={1.3} bold>{r.label}</Td>
                      <Td right>{r.runs ? fmt(r.in_kg) : '-'}</Td>
                      <Td right>{r.runs ? fmt(r.out_kg) : '-'}</Td>
                      <Td right color={r.loss_kg > 0 ? COLORS.danger : undefined} bold={r.loss_kg > 0}>{r.runs ? fmt(r.loss_kg) : '-'}</Td>
                      <View style={{ flex: 0.8, alignItems: 'flex-end' }}>
                        {r.loss_pct === null ? <Text style={s.td}>-</Text> : <Badge tone={heavy ? 'danger' : r.loss_pct > 0 ? 'warn' : 'ok'} text={`${fmt(Math.round(r.loss_pct * 10) / 10)}%`} dot={false} />}
                      </View>
                    </View>
                  );
                })}
                <View style={[s.line, s.totalRow]}>
                  <Td flex={1.3} bold>Total</Td>
                  <Td right bold>{fmt(wt.totals.in_kg)}</Td>
                  <Td right bold>{fmt(wt.totals.out_kg)}</Td>
                  <Td right bold color={COLORS.danger}>{fmt(wt.totals.loss_kg)}</Td>
                  <View style={{ flex: 0.8 }} />
                </View>
              </>
            ))}
          </Block>
        </View>

        {/* ---- Sales overview ---- */}
        <View style={[s.col, half]}>
          <Block title="Sales Overview" icon="cart-outline" st={sectionState('sales')} onRetry={() => retry('sales')} action={can('sales_dashboard', 'view') ? 'Sales dashboard' : null} onAction={() => open('SalesDashboard')}>
            {sal && (
              <>
                <Grid cols={2} items={[
                  { icon: 'cash-multiple', color: COLORS.green, value: compactMoney(sal.totals.net), label: 'Total Sales', hint: `Gross ${compactMoney(sal.totals.gross)}` },
                  { icon: 'file-document-outline', color: COLORS.info, value: sal.orders, label: 'Orders', hint: `${fmt(sal.totals.packs)} packs` },
                  { icon: 'check-circle-outline', color: COLORS.ok, value: sal.delivered, label: 'Delivered' },
                  { icon: 'truck-fast-outline', color: COLORS.warn, value: sal.pendingDispatch + sal.inTransit, label: 'Pending Deliveries', hint: `${sal.pendingDispatch} to dispatch · ${sal.inTransit} in transit` },
                ]} />
                <Text style={s.sub}>{mode === 'YEARLY' ? 'Monthly sales' : mode === 'MONTHLY' ? 'Daily sales' : 'Last 7 days'}</Text>
                <TrendChart type="bar" height={200} data={trend.map((x) => ({ label: x.label, values: [x.gross, x.net] }))}
                  series={[{ name: 'Gross', color: COLORS.accent }, { name: 'Net', color: COLORS.primary }]} />
              </>
            )}
          </Block>
        </View>

        {/* ---- Purchase overview ---- */}
        <View style={[s.col, half]}>
          <Block title="Purchase Overview" icon="cart-arrow-down" st={sectionState('purchase')} onRetry={() => retry('purchase')} action={can('po', 'view') ? 'Purchase orders' : null} onAction={() => open('POList')}>
            {pur && (
              <>
                <Grid cols={3} items={[
                  { icon: 'currency-inr', color: '#6D28D9', value: compactMoney(pur.total), label: 'Total Purchases', hint: `${pur.orders} purchase orders` },
                  { icon: 'package-down', color: COLORS.ok, value: pur.received === null ? '–' : pur.received, label: 'Received', hint: 'Stock receipts (GRN)' },
                  { icon: 'clock-alert-outline', color: pur.pendingGrn ? COLORS.warn : COLORS.ok, value: pur.pendingGrn, label: 'Pending GRN', hint: `${compactMoney(pur.pendingValue)} open POs` },
                ]} />
                <Text style={s.sub}>Purchase orders in this period</Text>
                {pur.rows.length === 0 ? <Empty text="No purchase orders in this period." /> : pur.rows.map((p) => (
                  <View key={p.id} style={s.line}>
                    <Text style={[s.td, { flex: 1, fontWeight: '800', color: COLORS.text }]} numberOfLines={1}>{p.po_no}</Text>
                    <Text style={[s.td, { flex: 1.4 }]} numberOfLines={1}>{p.vendor_name}</Text>
                    <Text style={[s.td, { flex: 1, textAlign: 'right' }]}>{inr(p.net_amount)}</Text>
                    <View style={{ width: 96, alignItems: 'flex-end' }}><Badge tone={p.status === 'OPEN' ? 'warn' : 'ok'} text={p.status === 'OPEN' ? 'Awaiting GRN' : 'Closed'} /></View>
                  </View>
                ))}
              </>
            )}
          </Block>
        </View>

        {/* ---- Profit & loss ---- */}
        <View style={[s.col, half]}>
          <Block title="Profit & Loss" icon="finance" st={sectionState('sales')} onRetry={() => retry('sales')} action={can('sales_report', 'view') ? 'Business report' : null} onAction={() => open('SalesReport')}>
            {sal && (
              <>
                <Grid cols={3} items={[
                  { icon: 'trending-up', color: COLORS.green, value: compactMoney(sal.totals.net), label: 'Revenue', hint: 'Net sales' },
                  { icon: 'factory', color: '#B45309', value: compactMoney(sal.totals.cost), label: 'Expenses', hint: 'Production + packing' },
                  { icon: profit < 0 ? 'trending-down' : 'chart-line', color: profit < 0 ? COLORS.danger : COLORS.ok, value: compactMoney(profit), label: profit < 0 ? 'Actual Loss' : 'Actual Profit', hint: margin === null ? undefined : `${fmt(Math.round(margin * 10) / 10)}% margin` },
                ]} />
                <View style={{ marginTop: 12 }}>
                  <TrendChart type="bar" height={200} data={trend.map((x) => ({ label: x.label, values: x.pl }))}
                    series={[{ name: 'Revenue', color: COLORS.green }, { name: 'Expenses', color: COLORS.accent }, { name: 'Profit', color: COLORS.primary }]} />
                </View>
              </>
            )}
          </Block>
        </View>
      </View>

      {/* ---- Invoice tracking (full width) ---- */}
      <View style={s.col}>
        <Block title="Invoice Tracking" icon="file-clock-outline" st={sectionState('invoices')} onRetry={() => retry('sales')} action={can('sales_history', 'view') ? 'Sales history' : null} onAction={() => open('SalesHistory')}>
          {inv && (inv.length === 0 ? <Empty text="No invoices in this period." /> : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={{ minWidth: 860, flex: 1 }}>
                <View style={s.tHead}>
                  <Th flex={1.2}>Invoice</Th><Th flex={1.5}>Customer</Th><Th>Invoice Date</Th><Th flex={1.3}>Current Stage</Th><Th>Packing Date</Th><Th>Delivery Date</Th><Th right flex={0.8}>Total Days</Th>
                </View>
                {inv.slice(0, 10).map((r) => (
                  <View key={r.id} style={s.line}>
                    <Td flex={1.2} bold>{r.invoice_no}</Td>
                    <Td flex={1.5}>{r.customer || '-'}</Td>
                    <Td>{r.invoice_date ? niceDate(r.invoice_date) : '-'}</Td>
                    <View style={{ flex: 1.3 }}><Badge tone={r.tone} text={r.stage} /></View>
                    <Td>{r.packing_date ? niceDate(r.packing_date) : r.from_stock ? 'From stock' : '-'}</Td>
                    <Td>{r.delivery_date ? niceDate(r.delivery_date) : '-'}</Td>
                    <View style={{ flex: 0.8, alignItems: 'flex-end' }}>
                      {r.days === null ? <Text style={s.td}>-</Text> : <Text style={[s.td, { fontWeight: '800', color: r.open && r.days > 7 ? COLORS.danger : COLORS.text }]}>{r.days} {r.days === 1 ? 'day' : 'days'}{r.open ? '*' : ''}</Text>}
                    </View>
                  </View>
                ))}
                <Text style={s.foot}>* still open: days counted up to today. Showing {Math.min(inv.length, 10)} of {inv.length} invoices.</Text>
              </View>
            </ScrollView>
          ))}
        </Block>
      </View>

      {/* ---- Recent activities (full width) ---- */}
      <View style={s.col}>
        <Block title="Recent Activities" icon="history" st={sectionState('activity')} onRetry={() => retry('activity')}>
          {d.activity?.data && (d.activity.data.length === 0 ? <Empty text="No recent activity." /> : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', margin: -4 }}>
              {d.activity.data.map((a) => {
                const c = a.tone === 'ok' ? COLORS.ok : a.tone === 'danger' ? COLORS.danger : a.tone === 'warn' ? COLORS.warn : COLORS.info;
                return (
                  <View key={a.key} style={{ width: wide ? '50%' : '100%', padding: 4 }}>
                    <View style={s.act}>
                      <View style={[s.actIcon, { backgroundColor: `${c}1A` }]}><MCI name={a.icon} size={17} color={c} /></View>
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Text style={s.actTitle} numberOfLines={1}>{a.title}</Text>
                        {!!a.text && <Text style={s.actText} numberOfLines={1}>{a.text}</Text>}
                      </View>
                      <Text style={s.actTime}>{ago(a.at)}</Text>
                    </View>
                  </View>
                );
              })}
            </View>
          ))}
        </Block>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  filter: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: COLORS.border, padding: 10, marginBottom: 12 },
  seg: { flexDirection: 'row', backgroundColor: COLORS.greyBg, borderRadius: 12, padding: 3, marginRight: 10 },
  segBtn: { paddingHorizontal: 16, paddingVertical: 7, borderRadius: 10 },
  segOn: { backgroundColor: COLORS.primary },
  segText: { fontSize: 13, fontWeight: '800', color: COLORS.textSoft },
  stepper: { flexDirection: 'row', alignItems: 'center', marginRight: 8 },
  stepBtn: { width: 32, height: 32, borderRadius: 10, borderWidth: 1, borderColor: COLORS.border, alignItems: 'center', justifyContent: 'center' },
  period: { minWidth: 104, textAlign: 'center', fontSize: 14, fontWeight: '800', color: COLORS.text },
  todayBtn: { height: 32, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: COLORS.primary100, backgroundColor: COLORS.primarySoft, alignItems: 'center', justifyContent: 'center', marginRight: 6 },
  todayText: { fontSize: 12.5, fontWeight: '800', color: COLORS.primary },
  range: { marginLeft: 'auto', fontSize: 12, fontWeight: '600', color: COLORS.grey },

  row: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -8 },
  col: { paddingHorizontal: 8, marginBottom: 16 },
  card: { flex: 1, backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: COLORS.border, padding: 16 },
  cardHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  cardIcon: { width: 30, height: 30, borderRadius: 9, backgroundColor: COLORS.primarySoft, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { marginLeft: 10, fontSize: 15.5, fontWeight: '800', color: COLORS.text },
  link: { fontSize: 12.5, fontWeight: '800', color: COLORS.primary },
  center: { minHeight: 120, alignItems: 'center', justifyContent: 'center', paddingVertical: 16 },
  errText: { marginTop: 6, fontSize: 12.5, color: COLORS.grey, textAlign: 'center', maxWidth: 280 },
  retry: { marginTop: 10, paddingHorizontal: 14, paddingVertical: 6, borderRadius: 10, borderWidth: 1, borderColor: COLORS.primary },
  retryText: { fontSize: 12.5, fontWeight: '800', color: COLORS.primary },
  empty: { fontSize: 13, color: COLORS.grey, paddingVertical: 14, textAlign: 'center' },

  sub: { marginTop: 16, marginBottom: 4, fontSize: 11, fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', color: COLORS.grey },
  splitBar: { flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', backgroundColor: COLORS.greyBg },
  legend: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 },
  legendItem: { flexDirection: 'row', alignItems: 'center', marginRight: 16, marginBottom: 2 },
  dot: { width: 9, height: 9, borderRadius: 5, marginRight: 6 },
  legendText: { fontSize: 12, fontWeight: '600', color: COLORS.textSoft },

  tHead: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.surface2, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 8, marginBottom: 2 },
  th: { fontSize: 10.5, fontWeight: '800', letterSpacing: 0.6, textTransform: 'uppercase', color: COLORS.grey, paddingHorizontal: 4 },
  line: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 9, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  td: { fontSize: 13, fontWeight: '500', color: COLORS.textSoft, paddingHorizontal: 4, fontVariant: ['tabular-nums'] },
  totalRow: { backgroundColor: COLORS.surface2, borderBottomWidth: 0, borderRadius: 8, marginTop: 4 },
  foot: { fontSize: 11.5, color: COLORS.grey, marginTop: 10, paddingHorizontal: 8 },

  wRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 5 },
  wLabel: { fontSize: 13, fontWeight: '800', color: COLORS.text },
  wVal: { fontSize: 12.5, fontWeight: '600', color: COLORS.textSoft },
  track: { height: 12, borderRadius: 6, backgroundColor: COLORS.greyBg, overflow: 'hidden', justifyContent: 'center' },
  trackIn: { position: 'absolute', left: 0, top: 0, bottom: 0, backgroundColor: '#E5E0D9' },
  trackOut: { position: 'absolute', left: 0, top: 3, bottom: 3, borderRadius: 3 },

  act: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: COLORS.line, borderRadius: 12, padding: 10 },
  actIcon: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  actTitle: { fontSize: 13, fontWeight: '800', color: COLORS.text },
  actText: { fontSize: 12, color: COLORS.grey, marginTop: 1 },
  actTime: { fontSize: 11.5, fontWeight: '600', color: COLORS.greyLight, marginLeft: 8 },
});
