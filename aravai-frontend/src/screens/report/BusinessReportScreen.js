import React, { useCallback, useEffect, useState } from 'react';
import { View, ScrollView, StyleSheet, RefreshControl, Pressable, Platform } from 'react-native';
import { Text, ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import api, { errMsg } from '../../api';
import useLayout from '../../hooks/useLayout';
import PageToolbar from '../../components/PageToolbar';
import FilterChips from '../../components/FilterChips';
import DateField from '../../components/DateField';
import FormRow from '../../components/FormRow';
import EmptyView from '../../components/EmptyView';
import FadeIn from '../../components/FadeIn';
import LinesTable from '../../components/purchase/LinesTable';
// kg formatter (local, no extra file needed)
const kgText = (n) => `${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })} kg`;
import { COLORS, FONT, SHADOW, GRADIENT_INK, money, fmt } from '../../theme';

/* Business report: how much was spent, how much was sold, profit or loss - for any period.
 *   Sales / profit use the taxable value (GST is not income). Cost of goods = material + pouch + packing of the packets sold. */
const pad2 = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const lastDay = (y, m) => new Date(y, m + 1, 0); // m = 0-based

function rangeOf(key) {
  const t = new Date();
  const y = t.getFullYear(); const m = t.getMonth();
  if (key === 'last_month') return { from: ymd(new Date(y, m - 1, 1)), to: ymd(lastDay(y, m - 1)) };
  if (key === 'last3') return { from: ymd(new Date(y, m - 2, 1)), to: ymd(t) };
  if (key === 'fy') { const fy = m >= 3 ? y : y - 1; return { from: `${fy}-04-01`, to: ymd(t) }; } // Indian financial year Apr - Mar
  return { from: ymd(new Date(y, m, 1)), to: ymd(t) };
}
const PERIODS = [
  { value: 'month', label: 'This month' }, { value: 'last_month', label: 'Last month' },
  { value: 'last3', label: 'Last 3 months' }, { value: 'fy', label: 'This year (Apr–Mar)' }, { value: 'custom', label: 'Custom' },
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (ym) => { const [y, m] = ym.split('-'); return `${MONTHS[Number(m) - 1]} ${y.slice(2)}`; };
const niceDate = (d) => { const [y, m, dd] = String(d).split('-'); return `${Number(dd)} ${MONTHS[Number(m) - 1]} ${y}`; };
const short = (n) => {
  const a = Math.abs(n);
  if (a >= 10000000) return `₹${(n / 10000000).toFixed(1)}Cr`;
  if (a >= 100000) return `₹${(n / 100000).toFixed(1)}L`;
  if (a >= 1000) return `₹${(n / 1000).toFixed(1)}k`;
  return `₹${Math.round(n)}`;
};
const signed = (n) => (n < 0 ? `− ${money(Math.abs(n))}` : money(n));
const pct = (x) => (x === null || x === undefined ? '—' : `${x}%`);
const SALES_C = COLORS.primary;
const COST_C = COLORS.accent;
const PROFIT_C = COLORS.ok;
const blur = (px) => (Platform.OS === 'web' ? { filter: `blur(${px}px)` } : null);

/* ------------------------------------------------------------------ small parts */
function Card({ title, icon, right, children, style, sub }) {
  return (
    <View style={[s.card, SHADOW.sm, style]}>
      {!!title && (
        <View style={s.cardHead}>
          {!!icon && <View style={s.cardIcon}><MCI name={icon} size={17} color={COLORS.primary} /></View>}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.cardTitle}>{title}</Text>
            {!!sub && <Text style={s.cardSub}>{sub}</Text>}
          </View>
          {right}
        </View>
      )}
      {children}
    </View>
  );
}

// label ......... value   (with optional icon and a thin share bar)
function Line({ icon, label, value, color, strong, share, shareColor, hint }) {
  return (
    <View style={[s.line, strong && s.lineStrong]}>
      {!!icon && <View style={[s.lineIcon, { backgroundColor: `${color || COLORS.grey}12` }]}><MCI name={icon} size={16} color={color || COLORS.grey} /></View>}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={[s.lineLabel, strong && { color: COLORS.text, fontWeight: '700' }]} numberOfLines={2}>{label}</Text>
        {!!hint && <Text style={s.lineHint}>{hint}</Text>}
        {share !== undefined && (
          <View style={s.shareTrack}><View style={[s.shareFill, { width: `${Math.max(0, Math.min(100, share))}%`, backgroundColor: shareColor || color || COLORS.grey }]} /></View>
        )}
      </View>
      <Text style={[s.lineValue, strong && { fontSize: 16 }, color && { color }]}>{value}</Text>
    </View>
  );
}

function Tile({ icon, label, value, sub, color }) {
  return (
    <View style={[s.tile, SHADOW.sm]}>
      <View style={s.tileTop}>
        <Text style={s.tileLabel} numberOfLines={1}>{label}</Text>
        <View style={[s.tileIcon, { backgroundColor: `${color}14` }]}><MCI name={icon} size={17} color={color} /></View>
      </View>
      <Text style={s.tileValue} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
      {!!sub && <Text style={s.tileSub} numberOfLines={1}>{sub}</Text>}
    </View>
  );
}

/* ------------------------------------------------------------------ 12-month chart */
function Trend({ data, compact, height }) {
  const [hover, setHover] = useState(null);
  const max = Math.max(1, ...data.map((m) => Math.max(m.sales, m.cost)));
  const step = (() => { const raw = max / 4; const p = 10 ** Math.floor(Math.log10(raw)); return Math.ceil(raw / p) * p; })();
  const top = step * 4;
  const H = height || (compact ? 170 : 220);
  const active = hover !== null ? data[hover] : null;
  return (
    <View>
      <View style={s.legend}>
        <View style={[s.dot, { backgroundColor: SALES_C }]} /><Text style={s.legT}>Sales</Text>
        <View style={[s.dot, { backgroundColor: COST_C, marginLeft: 14 }]} /><Text style={s.legT}>Cost of goods</Text>
        <View style={[s.dot, { backgroundColor: PROFIT_C, marginLeft: 14, borderRadius: 5 }]} /><Text style={s.legT}>Profit</Text>
      </View>
      <View style={{ flexDirection: 'row', marginTop: 12 }}>
        {/* y axis */}
        {!compact && (
          <View style={{ width: 52, height: H, justifyContent: 'space-between' }}>
            {[4, 3, 2, 1, 0].map((i) => <Text key={i} style={s.yLabel}>{short(step * i)}</Text>)}
          </View>
        )}
        <View style={{ flex: 1 }}>
          <View style={{ height: H }}>
            {[0, 1, 2, 3, 4].map((i) => <View key={i} style={[s.grid, { top: (H / 4) * i - (i === 4 ? 1 : 0) }]} />)}
            <View style={s.cols}>
              {data.map((m, i) => {
                const on = hover === i;
                return (
                  <Pressable key={m.month} style={s.col} onHoverIn={() => setHover(i)} onHoverOut={() => setHover(null)} onPress={() => setHover(on ? null : i)}
                    accessibilityLabel={`${monthLabel(m.month)}: sales ${money(m.sales)}, cost ${money(m.cost)}, profit ${money(m.profit)}`}>
                    {on && <View style={s.colOn} />}
                    <View style={s.pair}>
                      <View style={[s.bar, { height: Math.max(m.sales ? 3 : 0, (m.sales / top) * H), backgroundColor: SALES_C, opacity: hover === null || on ? 1 : 0.45 }]} />
                      <View style={[s.bar, { height: Math.max(m.cost ? 3 : 0, (m.cost / top) * H), backgroundColor: COST_C, opacity: hover === null || on ? 1 : 0.45 }]} />
                    </View>
                    {(m.sales || m.cost) ? (
                      <View style={[s.pDot, { bottom: Math.max(0, Math.min(H - 8, (Math.max(m.profit, 0) / top) * H - 4)), backgroundColor: m.profit < 0 ? COLORS.danger : PROFIT_C }]} />
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
            {active && (
              <View pointerEvents="none" style={[s.tip, SHADOW.lg, hover > data.length / 2 ? { left: 8 } : { right: 8 }]}>
                <Text style={s.tipTitle}>{monthLabel(active.month)}</Text>
                {[['Sales', active.sales, SALES_C], ['Cost of goods', active.cost, COST_C], ['Profit', active.profit, active.profit < 0 ? COLORS.danger : PROFIT_C],
                  ['Purchases', active.purchases, '#A79C93'], ['Received', active.received, '#A79C93'], ['Paid', active.paid, '#A79C93']].map(([l, v, c]) => (
                  <View key={l} style={s.tipRow}>
                    <View style={[s.dot, { backgroundColor: c, width: 8, height: 8 }]} />
                    <Text style={s.tipL}>{l}</Text>
                    <Text style={s.tipV}>{money(v)}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
          <View style={{ flexDirection: 'row', marginTop: 8 }}>
            {data.map((m, i) => (
              <Text key={m.month} style={[s.xLabel, hover === i && { color: COLORS.text, fontWeight: '800' }]} numberOfLines={1}>
                {compact ? MONTHS[Number(m.month.slice(5)) - 1].slice(0, 1) : MONTHS[Number(m.month.slice(5)) - 1]}
              </Text>
            ))}
          </View>
        </View>
      </View>
    </View>
  );
}

/* ------------------------------------------------------------------ screen */
export default function BusinessReportScreen() {
  const { pad, isPhone, isWide, contentWidth, width } = useLayout();
  const [period, setPeriod] = useState('month');
  const [range, setRange] = useState(rangeOf('month'));
  const [rp, setRp] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(range.from) || !/^\d{4}-\d{2}-\d{2}$/.test(range.to)) return;
    setLoading(true);
    try { setRp((await api.get('/sales/report', { params: range })).data.data); setError(''); } catch (e) { setError(errMsg(e)); }
    setLoading(false);
  }, [range]);
  useEffect(() => { load(); }, [load]);

  const pick = (p) => { setPeriod(p); if (p !== 'custom') setRange(rangeOf(p)); };
  const room = isWide ? contentWidth : width;
  const two = room >= 1080;          // two-column cards
  const four = room >= 820;          // four headline tiles in a row

  const loss = rp && rp.profit.is_loss;
  const pc = loss ? '#FF8A80' : '#5FD3A0';

  const col = (flex = 1) => (two ? { flex, marginHorizontal: 8 } : { marginBottom: 16 });
  const rowWrap = { flexDirection: two ? 'row' : 'column', marginHorizontal: two ? -8 : 0, marginBottom: two ? 16 : 0, alignItems: two ? 'stretch' : undefined };

  let body = null;
  if (error && !rp) body = <EmptyView error={error} onRetry={load} />;
  else if (!rp) body = <ActivityIndicator style={{ margin: 40 }} color={COLORS.primary} />;
  else {
    const P = rp.profit;
    const totalBar = Math.max(P.sales, P.cost_of_goods, 1);
    const costW = (P.cost_of_goods / totalBar) * 100;
    const profitW = Math.max(0, ((P.sales - P.cost_of_goods) / totalBar) * 100);
    const cashMax = Math.max(rp.cash.received, rp.cash.paid, 1);
    const prodMax = Math.max(1, ...rp.by_product.map((r) => r.sales));
    const custMax = Math.max(1, ...rp.by_customer.map((r) => r.sales));
    const vendMax = Math.max(1, ...rp.by_vendor.map((r) => r.value));
    const matMax = Math.max(1, ...rp.by_material.map((r) => r.value));
    const spendBase = Math.max(1, rp.spend.purchases_value);
    const share = (v, m) => <View style={s.cellBarTrack}><View style={[s.cellBarFill, { width: `${Math.max(2, (v / m) * 100)}%` }]} /></View>;

    body = (
      <ScrollView contentContainerStyle={{ paddingHorizontal: pad, paddingTop: 14, paddingBottom: 48 }}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} colors={[COLORS.primary]} />}>

        {/* ---------- hero: profit / loss ---------- */}
        <FadeIn from={10}>
          <LinearGradient colors={GRADIENT_INK} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.hero, isPhone && { padding: 18 }]}>
            <View pointerEvents="none" style={[s.glowA, blur(60)]} />
            <View pointerEvents="none" style={[s.glowB, blur(70), { backgroundColor: loss ? 'rgba(200,41,29,0.28)' : 'rgba(11,138,85,0.22)' }]} />
            <View style={{ flexDirection: two ? 'row' : 'column' }}>
              <View style={{ flex: 1.1, paddingRight: two ? 28 : 0 }}>
                <View style={s.heroKick}>
                  <MCI name="calendar-range" size={14} color={COLORS.accent} />
                  <Text style={s.heroKickText}>{niceDate(rp.from)} – {niceDate(rp.to)}</Text>
                </View>
                <Text style={s.heroLabel}>{loss ? 'Net loss' : 'Net profit'}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                  <Text style={[s.heroValue, { color: pc }, isPhone && { fontSize: 36 }]}>{loss ? '− ' : ''}{money(Math.abs(P.profit))}</Text>
                  {P.margin_percent !== null && (
                    <View style={[s.marginPill, { borderColor: `${pc}55`, backgroundColor: `${pc}1F` }]}>
                      <MCI name={loss ? 'arrow-bottom-right' : 'arrow-top-right'} size={14} color={pc} />
                      <Text style={[s.marginText, { color: pc }]}>{pct(P.margin_percent)} margin</Text>
                    </View>
                  )}
                </View>
                <Text style={s.heroNote}>Sales without GST minus the cost of the packets sold (material + pouch + packing).</Text>
              </View>

              {/* sales -> cost -> profit, as one bar */}
              <View style={[s.split, !two && { marginTop: 22 }]}>
                <View style={s.splitRow}><Text style={s.splitL}>Sales (without GST)</Text><Text style={s.splitV}>{money(P.sales)}</Text></View>
                <View style={s.splitRow}><Text style={s.splitL}>− Cost of goods sold</Text><Text style={[s.splitV, { color: COLORS.accent }]}>{money(P.cost_of_goods)}</Text></View>
                <View style={s.splitTrack}>
                  <View style={[s.splitSeg, { width: `${costW}%`, backgroundColor: COLORS.accent }]} />
                  <View style={[s.splitSeg, { width: `${profitW}%`, backgroundColor: '#5FD3A0' }]} />
                </View>
                <View style={s.splitLegend}>
                  <Text style={s.splitLeg}><Text style={{ color: COLORS.accent }}>■</Text> Cost {P.sales ? `${Math.round((P.cost_of_goods / P.sales) * 100)}%` : ''}</Text>
                  <Text style={s.splitLeg}><Text style={{ color: '#5FD3A0' }}>■</Text> {loss ? 'Loss' : 'Profit'} {P.margin_percent !== null ? pct(P.margin_percent) : ''}</Text>
                </View>
                <View style={[s.splitRow, s.splitTotal]}><Text style={[s.splitL, { color: '#fff', fontWeight: '700' }]}>{loss ? 'Loss' : 'Profit'}</Text><Text style={[s.splitV, { color: pc, fontSize: 18 }]}>{signed(P.profit)}</Text></View>
              </View>
            </View>
          </LinearGradient>
        </FadeIn>

        {/* ---------- headline tiles ---------- */}
        <View style={[s.tiles, { marginTop: 16 }]}>
          {[
            ['trending-up', 'Sales (taxable)', money(rp.sales.taxable), `${fmt(rp.sales.invoices)} invoice${rp.sales.invoices === 1 ? '' : 's'} · GST ${money(rp.sales.gst)}`, SALES_C],
            ['truck-delivery-outline', 'Goods bought', money(rp.spend.purchases_value), `${rp.spend.grns} GRN${rp.spend.grns === 1 ? '' : 's'} · incl. GST`, COLORS.info],
            ['cash-plus', 'Money received', money(rp.cash.received), 'from customers', COLORS.ok],
            ['cash-minus', 'Money paid', money(rp.cash.paid), `${rp.spend.payments} vendor payment${rp.spend.payments === 1 ? '' : 's'}`, COLORS.danger],
          ].map(([icon, label, value, sub, color]) => (
            <View key={label} style={{ width: four ? '25%' : '50%', padding: 6 }}>
              <Tile icon={icon} label={label} value={value} sub={sub} color={color} />
            </View>
          ))}
        </View>

        {/* ---------- trend + cash / position ---------- */}
        <View style={[rowWrap, { marginTop: 10 }]}>
          <FadeIn from={10} delay={60} style={col(1.7)}>
            <Card title="Last 12 months" icon="chart-bar" sub={isPhone ? 'Tap a month for details' : 'Hover a month for details'} style={{ flex: 1 }}>
              <Trend data={rp.trend} compact={isPhone} height={two ? 384 : undefined} />
            </Card>
          </FadeIn>
          <View style={col(1)}>
            <FadeIn from={10} delay={100}>
              <Card title="Cash flow" icon="swap-vertical" sub="Money in and out in this period">
                <Line icon="arrow-down-bold-circle-outline" label="Received from customers" value={money(rp.cash.received)} color={COLORS.ok} share={(rp.cash.received / cashMax) * 100} />
                <Line icon="arrow-up-bold-circle-outline" label="Paid to vendors" value={money(rp.cash.paid)} color={COLORS.danger} share={(rp.cash.paid / cashMax) * 100} />
                <Line strong label="Net cash" value={signed(rp.cash.net)} color={rp.cash.net < 0 ? COLORS.danger : COLORS.ok} />
              </Card>
            </FadeIn>
            <FadeIn from={10} delay={140} style={{ marginTop: 16 }}>
              <Card title="Position today" icon="scale-balance" sub="Not limited to the period">
                <Line icon="account-cash-outline" label="To collect from customers" value={money(rp.position.receivable)} color={rp.position.receivable > 0 ? COLORS.warn : COLORS.ok} />
                <Line icon="store-outline" label="To pay vendors" value={money(rp.position.payable)} color={rp.position.payable > 0 ? COLORS.danger : COLORS.ok} />
                <Line icon="cube-outline" label="Raw material stock value" value={money(rp.position.raw_stock_value)} color={COLORS.info} />
                <Line icon="package-variant-closed" label="Finished goods value" hint={`${fmt(rp.position.fg_packets)} packets`} value={money(rp.position.fg_stock_value)} color="#6D4FA3" />
              </Card>
            </FadeIn>
          </View>
        </View>

        {/* ---------- sales / spend / production ---------- */}
        <View style={rowWrap}>
          <FadeIn from={10} delay={80} style={col(1)}>
            <Card title="Sales" icon="receipt-text-outline" style={{ flex: 1 }}>
              <Line icon="file-document-outline" label="Invoices" value={fmt(rp.sales.invoices)} />
              <Line icon="trending-up" label="Sales (without GST)" value={money(rp.sales.taxable)} color={SALES_C} />
              <Line icon="percent-outline" label="GST collected" value={money(rp.sales.gst)} />
              <Line icon="receipt" label="Billed (with GST)" value={money(rp.sales.billed)} />
              <Line icon="package-variant" label="Packets sold" hint={kgText(rp.sales.kg)} value={fmt(rp.sales.packets)} />
              <Line icon="clipboard-list-outline" label="Orders received" hint={money(rp.sales.orders_value)} value={fmt(rp.sales.orders)} />
            </Card>
          </FadeIn>
          <FadeIn from={10} delay={120} style={col(1)}>
            <Card title="Spend" icon="cart-outline" style={{ flex: 1 }}
              sub={`${rp.spend.grns} GRN${rp.spend.grns === 1 ? '' : 's'} · ${rp.spend.payments} payment${rp.spend.payments === 1 ? '' : 's'}${rp.spend.manual_receipts ? ` · ${rp.spend.manual_receipts} receipt(s) without price` : ''}`}>
              <Line icon="truck-check-outline" label="Goods received (with GST)" value={money(rp.spend.purchases_value)} color={COLORS.danger} share={100} />
              <Line icon="minus-circle-outline" label="Same, without GST" value={money(rp.spend.purchases_taxable)} share={(rp.spend.purchases_taxable / spendBase) * 100} shareColor="#C9C0B7" />
              <Line icon="cash-check" label="Paid to vendors" value={money(rp.spend.paid_to_vendors)} share={(rp.spend.paid_to_vendors / spendBase) * 100} shareColor="#C9C0B7" />
              <Line icon="pot-mix-outline" label="Raw material used" value={money(rp.spend.material_used)} />
              <Line icon="shopping-outline" label="Pouch cost" value={money(rp.spend.pouch_cost)} />
              <Line icon="package-variant-closed" label="Packing cost" value={money(rp.spend.packing_cost)} />
            </Card>
          </FadeIn>
          <FadeIn from={10} delay={160} style={col(0.9)}>
            <Card title="Production" icon="factory" style={{ flex: 1 }}>
              <Line icon="layers-triple-outline" label="Batches started" value={fmt(rp.production.batches_started)} />
              <Line icon="check-decagram-outline" label="Batches packed" value={fmt(rp.production.batches_packed)} color={COLORS.ok} />
              <Line icon="package-variant" label="Packets packed" value={fmt(rp.production.packets)} />
              <Line icon="weight-kilogram" label="Packed quantity" value={kgText(rp.production.kg)} />
              <Line icon="close-octagon-outline" label="Rejected at packing" value={kgText(rp.production.rejected_kg)} color={rp.production.rejected_kg > 0 ? COLORS.danger : undefined} />
            </Card>
          </FadeIn>
        </View>

        {/* ---------- profit by product ---------- */}
        <FadeIn from={10} delay={80} style={{ marginBottom: 16 }}>
          <Card title="Profit by product" icon="tag-multiple-outline" sub="What sold, what it cost, what it earned">
            <LinesTable rows={rp.by_product} empty="Nothing sold in this period" columns={[
              { key: 'product_name', label: 'Product', flex: 2.2, bold: true, render: (r) => (
                <View>
                  <Text style={s.tStrong} numberOfLines={1}>{r.product_name} · {r.packing_size_label}</Text>
                  {share(r.sales, prodMax)}
                </View>
              ) },
              { key: 'packets', label: 'Packets', flex: 0.8, align: 'right', render: (r) => fmt(r.packets) },
              { key: 'kg', label: 'Kg', flex: 0.8, align: 'right', render: (r) => fmt(r.kg) },
              { key: 'sales', label: 'Sales', flex: 1.1, align: 'right', render: (r) => money(r.sales) },
              { key: 'cost', label: 'Cost', flex: 1.1, align: 'right', render: (r) => money(r.cost) },
              { key: 'profit', label: 'Profit', flex: 1.1, align: 'right', bold: true, render: (r) => money(r.profit), color: (r) => (r.profit < 0 ? COLORS.danger : COLORS.ok) },
              { key: 'margin', label: 'Margin', flex: 0.8, align: 'right', render: (r) => (
                <View style={[s.mPill, { backgroundColor: r.profit < 0 ? COLORS.dangerBg : COLORS.okBg }]}>
                  <Text style={[s.mPillText, { color: r.profit < 0 ? COLORS.danger : COLORS.ok }]}>{pct(r.margin_percent)}</Text>
                </View>
              ) },
            ]} />
          </Card>
        </FadeIn>

        {/* ---------- customers / vendors ---------- */}
        <View style={rowWrap}>
          <FadeIn from={10} delay={80} style={col(1)}>
            <Card title="Top customers" icon="account-group-outline" style={{ flex: 1 }}>
              <LinesTable rows={rp.by_customer} empty="No sales in this period" columns={[
                { key: 'customer_name', label: 'Customer', flex: 2, render: (r) => (
                  <View><Text style={s.tStrong} numberOfLines={1}>{r.customer_name}</Text>{share(r.sales, custMax)}</View>
                ) },
                { key: 'invoices', label: 'Inv.', flex: 0.6, align: 'right' },
                { key: 'sales', label: 'Sales', flex: 1.2, align: 'right', render: (r) => money(r.sales) },
                { key: 'profit', label: 'Profit', flex: 1.1, align: 'right', render: (r) => money(r.profit), color: (r) => (r.profit < 0 ? COLORS.danger : COLORS.ok) },
                { key: 'received', label: 'Received', flex: 1.1, align: 'right', render: (r) => money(r.received) },
              ]} />
            </Card>
          </FadeIn>
          <FadeIn from={10} delay={120} style={col(1)}>
            <Card title="Purchases by vendor" icon="store-outline" style={{ flex: 1 }}>
              <LinesTable rows={rp.by_vendor} empty="Nothing received in this period" columns={[
                { key: 'vendor_name', label: 'Vendor', flex: 2, render: (r) => (
                  <View><Text style={s.tStrong} numberOfLines={1}>{r.vendor_name}</Text>{share(r.value, vendMax)}</View>
                ) },
                { key: 'grns', label: 'GRNs', flex: 0.6, align: 'right' },
                { key: 'value', label: 'Value (with GST)', flex: 1.3, align: 'right', bold: true, render: (r) => money(r.value) },
              ]} />
            </Card>
          </FadeIn>
        </View>

        <FadeIn from={10} delay={80} style={{ marginBottom: 16 }}>
          <Card title="Purchases by material" icon="package-variant" sub="Raw material received in this period">
            <LinesTable rows={rp.by_material} empty="Nothing received in this period" columns={[
              { key: 'material_name', label: 'Material', flex: 2.2, render: (r) => (
                <View><Text style={s.tStrong} numberOfLines={1}>{r.material_name}</Text>{share(r.value, matMax)}</View>
              ) },
              { key: 'qty', label: 'Quantity', flex: 1.1, align: 'right', render: (r) => `${fmt(r.qty)} ${r.unit || ''}` },
              { key: 'value', label: 'Value (with GST)', flex: 1.3, align: 'right', bold: true, render: (r) => money(r.value) },
            ]} />
          </Card>
        </FadeIn>

        {/* ---------- how to read ---------- */}
        {rp.notes.length > 0 && (
          <View style={s.notes}>
            <MCI name="information-outline" size={18} color={COLORS.info} style={{ marginTop: 1 }} />
            <View style={{ flex: 1, marginLeft: 10 }}>
              <Text style={s.notesTitle}>How these numbers are worked out</Text>
              {rp.notes.map((n) => <Text key={n} style={s.noteText}>• {n}</Text>)}
            </View>
          </View>
        )}
      </ScrollView>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: COLORS.bg }}>
      <PageToolbar icon="chart-areaspline" title="Business Report" desc="Profit / loss, spend, cash and stock position for any period">
        <FilterChips value={period} onChange={pick} style={{ marginTop: 12 }} options={PERIODS} />
        {period === 'custom' && (
          <View style={{ marginTop: 10, maxWidth: 560 }}>
            <FormRow>
              <DateField label="From" value={range.from} onChangeText={(t) => setRange((r) => ({ ...r, from: t }))} max={range.to} />
              <DateField label="To" value={range.to} onChangeText={(t) => setRange((r) => ({ ...r, to: t }))} min={range.from} />
            </FormRow>
          </View>
        )}
      </PageToolbar>
      {body}
    </View>
  );
}

const s = StyleSheet.create({
  // hero
  hero: { borderRadius: 22, padding: 26, overflow: 'hidden' },
  glowA: { position: 'absolute', right: -80, top: -120, width: 360, height: 360, borderRadius: 180, backgroundColor: 'rgba(233,162,31,0.16)' },
  glowB: { position: 'absolute', left: '25%', bottom: -180, width: 340, height: 340, borderRadius: 170 },
  heroKick: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.08)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)', borderRadius: 20, paddingHorizontal: 10, paddingVertical: 5 },
  heroKickText: { color: 'rgba(255,255,255,0.85)', fontSize: 12.5, fontWeight: '600', marginLeft: 6 },
  heroLabel: { color: 'rgba(255,255,255,0.65)', fontSize: 14, fontWeight: '600', marginTop: 18 },
  heroValue: { fontFamily: FONT.display, fontSize: 48, fontWeight: '800', letterSpacing: -1.5, fontVariant: ['tabular-nums'], marginRight: 12 },
  marginPill: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 20, paddingHorizontal: 10, paddingVertical: 4, marginBottom: 10 },
  marginText: { fontSize: 13, fontWeight: '700', marginLeft: 4 },
  heroNote: { color: 'rgba(255,255,255,0.5)', fontSize: 12.5, marginTop: 8, maxWidth: 440, lineHeight: 18 },
  split: { flex: 1, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.1)', borderRadius: 16, padding: 18 },
  splitRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 },
  splitL: { color: 'rgba(255,255,255,0.72)', fontSize: 13.5, fontWeight: '500' },
  splitV: { color: '#fff', fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  splitTrack: { flexDirection: 'row', height: 12, borderRadius: 6, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.1)', marginTop: 12 },
  splitSeg: { height: '100%' },
  splitLegend: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 },
  splitLeg: { color: 'rgba(255,255,255,0.6)', fontSize: 12, fontWeight: '600' },
  splitTotal: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.12)' },

  // tiles
  tiles: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -6 },
  tile: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, padding: 16 },
  tileTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  tileLabel: { flex: 1, fontSize: 12.5, fontWeight: '600', color: COLORS.grey },
  tileIcon: { width: 32, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center', marginLeft: 8 },
  tileValue: { fontFamily: FONT.display, fontSize: 24, fontWeight: '800', color: COLORS.text, letterSpacing: -0.6, marginTop: 8, fontVariant: ['tabular-nums'] },
  tileSub: { fontSize: 12, color: COLORS.grey, fontWeight: '500', marginTop: 3 },

  // cards
  card: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: COLORS.border, padding: 18 },
  cardHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  cardIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: COLORS.primarySoft, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  cardTitle: { fontFamily: FONT.display, fontSize: 16, fontWeight: '800', color: COLORS.text, letterSpacing: -0.2 },
  cardSub: { fontSize: 12.5, color: COLORS.grey, fontWeight: '500', marginTop: 1 },
  line: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  lineStrong: { borderBottomWidth: 0, backgroundColor: COLORS.surface2, borderRadius: 10, paddingHorizontal: 12, marginTop: 8 },
  lineIcon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center', marginRight: 11 },
  lineLabel: { fontSize: 13.5, color: COLORS.textSoft, fontWeight: '500' },
  lineHint: { fontSize: 12, color: COLORS.grey, marginTop: 1 },
  lineValue: { fontSize: 14.5, fontWeight: '700', color: COLORS.text, fontVariant: ['tabular-nums'], marginLeft: 10 },
  shareTrack: { height: 5, borderRadius: 3, backgroundColor: COLORS.greyBg, marginTop: 6, overflow: 'hidden', marginRight: 8 },
  shareFill: { height: '100%', borderRadius: 3 },

  // chart
  legend: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  dot: { width: 10, height: 10, borderRadius: 3, marginRight: 6 },
  legT: { fontSize: 12.5, fontWeight: '600', color: COLORS.textSoft },
  yLabel: { fontSize: 11, color: COLORS.greyLight, fontWeight: '600', marginTop: -7, fontVariant: ['tabular-nums'] },
  grid: { position: 'absolute', left: 0, right: 0, height: 1, backgroundColor: COLORS.line },
  cols: { ...StyleSheet.absoluteFillObject, flexDirection: 'row', alignItems: 'flex-end' },
  col: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'flex-end' },
  colOn: { position: 'absolute', top: 0, bottom: 0, left: 2, right: 2, backgroundColor: 'rgba(184,38,26,0.05)', borderRadius: 8 },
  pair: { flexDirection: 'row', alignItems: 'flex-end' },
  bar: { width: 11, marginHorizontal: 1.5, borderTopLeftRadius: 4, borderTopRightRadius: 4 },
  pDot: { position: 'absolute', width: 9, height: 9, borderRadius: 5, borderWidth: 2, borderColor: '#fff' },
  xLabel: { flex: 1, textAlign: 'center', fontSize: 11.5, color: COLORS.grey, fontWeight: '600' },
  tip: { position: 'absolute', top: 6, width: 220, backgroundColor: COLORS.ink2, borderRadius: 12, padding: 12, zIndex: 10 },
  tipTitle: { color: '#fff', fontWeight: '800', fontSize: 13.5, marginBottom: 6 },
  tipRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 2 },
  tipL: { flex: 1, color: 'rgba(255,255,255,0.7)', fontSize: 12.5 },
  tipV: { color: '#fff', fontSize: 12.5, fontWeight: '700', fontVariant: ['tabular-nums'] },

  // tables
  tStrong: { fontSize: 13.5, fontWeight: '700', color: COLORS.text },
  cellBarTrack: { height: 3, borderRadius: 2, backgroundColor: COLORS.greyBg, marginTop: 6, overflow: 'hidden', maxWidth: 200 },
  cellBarFill: { height: '100%', borderRadius: 2, backgroundColor: '#D98A80' },
  mPill: { borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  mPillText: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },

  notes: { flexDirection: 'row', backgroundColor: COLORS.infoBg, borderRadius: 14, borderWidth: 1, borderColor: '#C9D8F8', padding: 14 },
  notesTitle: { fontSize: 13.5, fontWeight: '700', color: COLORS.info, marginBottom: 4 },
  noteText: { fontSize: 13, color: COLORS.textSoft, lineHeight: 20 },
});LinesTable