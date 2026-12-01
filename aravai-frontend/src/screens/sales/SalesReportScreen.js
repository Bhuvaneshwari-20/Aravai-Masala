import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  View,
  ScrollView,
  Pressable,
  RefreshControl,
  Linking,
  StyleSheet,
  Platform,
  TextInput,
} from 'react-native';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import api, { errMsg, getToken } from '../../api';
import { API_URL } from '../../config';
import { useUi } from '../../ui';
import PageToolbar from '../../components/PageToolbar';
import Container from '../../components/Container';
import LoadingView from '../../components/LoadingView';
import EmptyView from '../../components/EmptyView';
import SelectField from '../../components/SelectField';
import TrendChart from '../../components/SalesCharts';
import { Panel, KpiGrid, SoftBtn } from '../../components/SalesBits';
import useLayout from '../../hooks/useLayout';
import { monthLabel, shortDay, profitColor } from './salesUtils';
import { COLORS, fmt, money } from '../../theme';

// Date range based Monthly Sales & Profit Report

const pad2 = (n) => String(n).padStart(2, '0');

const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
};

const monthStartISO = () => `${todayISO().slice(0, 7)}-01`;

const prettyDate = (value) => {
  if (!value) return '';
  const [y, m, d] = value.split('-');
  return `${d}-${m}-${y}`;
};

const isoOf = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

// One-tap ranges shown above the date boxes
const QUICK = [
  { key: 'today', label: 'Today', range: () => ({ from: todayISO(), to: todayISO() }) },
  {
    key: '7d',
    label: 'Last 7 days',
    range: () => {
      const t = new Date();
      return { from: isoOf(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 6)), to: todayISO() };
    },
  },
  { key: 'month', label: 'This month', range: () => ({ from: monthStartISO(), to: todayISO() }) },
  {
    key: 'last',
    label: 'Last month',
    range: () => {
      const t = new Date();
      return {
        from: isoOf(new Date(t.getFullYear(), t.getMonth() - 1, 1)),
        to: isoOf(new Date(t.getFullYear(), t.getMonth(), 0)),
      };
    },
  },
];

function DateInput({ label, value, onChange }) {
  const [draft, setDraft] = useState(prettyDate(value));

  // a quick range (or any outside change) must show in the box too
  useEffect(() => {
    setDraft(prettyDate(value));
  }, [value]);

  if (Platform.OS === 'web') {
    return (
      <View style={s.dateField}>
        <Text style={s.dateLabel}>{label}</Text>

        {React.createElement('input', {
          type: 'date',
          value,
          max: todayISO(),
          onChange: (event) => onChange(event?.target?.value || ''),
          style: {
            width: '100%',
            height: 42,
            border: '1px solid #E5E0D9',
            borderRadius: 9,
            padding: '0 10px',
            background: '#FFFFFF',
            color: '#29231F',
            fontSize: 14,
            boxSizing: 'border-box',
            outline: 'none',
          },
        })}
      </View>
    );
  }

  return (
    <View style={s.dateField}>
      <Text style={s.dateLabel}>{label} (DD-MM-YYYY)</Text>

      <TextInput
        value={draft}
        onChangeText={(text) => {
          const digits = text.replace(/\D/g, '').slice(0, 8);

          const formatted = digits.length > 4
            ? `${digits.slice(0, 2)}-${digits.slice(2, 4)}-${digits.slice(4)}`
            : digits.length > 2
              ? `${digits.slice(0, 2)}-${digits.slice(2)}`
              : digits;

          setDraft(formatted);

          if (digits.length === 8) {
            const dd = digits.slice(0, 2);
            const mm = digits.slice(2, 4);
            const yyyy = digits.slice(4, 8);

            onChange(`${yyyy}-${mm}-${dd}`);
          }
        }}
        placeholder="dd-mm-yyyy"
        keyboardType="numeric"
        style={s.nativeDateInput}
      />
    </View>
  );
}

const COLS = [
  { k: 'name', label: 'Product · SKU', w: 200, left: true },
  { k: 'opening_packs', label: 'Opening', w: 82 },
  { k: 'produced_packs', label: 'Production', w: 92 },
  { k: 'sold_packs', label: 'Sold', w: 78 },
  { k: 'returned_packs', label: 'Returned', w: 86 },
  { k: 'closing_packs', label: 'Closing', w: 82 },
  { k: 'gross_sales', label: 'Gross sales', w: 118, money: true },
  { k: 'net_sales', label: 'Net sales', w: 118, money: true },
  { k: 'production_cost', label: 'Prod. cost', w: 118, money: true },
  { k: 'estimated_profit', label: 'Est. profit', w: 118, money: true, profit: true },
];

const TABLE_W = COLS.reduce((a, c) => a + c.w, 0);

const MCOLS = [
  { k: 'label', label: 'Month', w: 96, left: true },
  { k: 'opening_stock', label: 'Opening', w: 82 },
  { k: 'production_received', label: 'Production', w: 92 },
  { k: 'production_kg', label: 'Prod. kg', w: 86 },
  { k: 'packs_sold', label: 'Sold', w: 78 },
  { k: 'sold_kg', label: 'Sold kg', w: 86 },
  { k: 'packs_returned', label: 'Returned', w: 86 },
  { k: 'closing_stock', label: 'Closing', w: 82 },
  { k: 'invoices', label: 'Invoices', w: 82 },
  { k: 'gross_sales', label: 'Gross sales', w: 118, money: true },
  { k: 'net_sales', label: 'Net sales', w: 118, money: true },
  { k: 'estimated_profit', label: 'Est. profit', w: 118, money: true, profit: true },
];

const MTABLE_W = MCOLS.reduce((a, c) => a + c.w, 0);

export default function SalesReportScreen() {
  const { toast } = useUi();
  const { isWide, isPhone, pad } = useLayout();

  const [fromDate, setFromDate] = useState(monthStartISO());
  const [toDate, setToDate] = useState(todayISO());

  const [appliedFrom, setAppliedFrom] = useState(monthStartISO());
  const [appliedTo, setAppliedTo] = useState(todayISO());

  const [productId, setProductId] = useState(null);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [loading, setLoading] = useState(true);

  const reqId = useRef(0);

  const load = useCallback(async (mode) => {
    const id = ++reqId.current;

    if (mode === 'refresh') {
      setRefreshing(true);
    } else if (mode !== 'silent') {
      setLoading(true);
    }

    try {
      const r = await api.get('/sales/reports/monthly', {
        params: {
          from_date: appliedFrom,
          to_date: appliedTo,
          product_id: productId || undefined,
        },
      });

      if (id !== reqId.current) return;

      setD(r.data.data);
      setError('');
    } catch (e) {
      if (id === reqId.current) {
        setError(errMsg(e));
      }
    }

    if (id === reqId.current) {
      setLoading(false);
      setRefreshing(false);
    }
  }, [appliedFrom, appliedTo, productId]);

  const first = useRef(true);

  useFocusEffect(
    useCallback(() => {
      load(first.current ? 'initial' : 'silent');
      first.current = false;
    }, [load])
  );

  // Apply a date range (Show button and the quick ranges both use this)
  const applyRange = (from, to) => {
    if (!from || !to) {
      toast('Please choose both From Date and To Date');
      return;
    }

    if (from > to) {
      toast('From Date cannot be after To Date');
      return;
    }

    if (to > todayISO()) {
      toast('To Date cannot be in the future');
      return;
    }

    setFromDate(from);
    setToDate(to);

    // same range again: nothing in state changes, so reload by hand (otherwise the loader never stops)
    if (from === appliedFrom && to === appliedTo) {
      load('initial');
      return;
    }

    setLoading(true);
    setAppliedFrom(from);
    setAppliedTo(to);
  };

  const applyDateRange = () => applyRange(fromDate, toDate);

  const pickQuick = (q) => {
    const r = q.range();
    applyRange(r.from, r.to);
  };

  const activeQuick = (QUICK.find((q) => {
    const r = q.range();
    return r.from === appliedFrom && r.to === appliedTo;
  }) || {}).key;

  const pickProduct = (v) => {
    if (v === productId) return;
    setLoading(true);
    setProductId(v);
  };

  const t = d?.totals || {};
  const rows = d?.rows || [];

  const productOptions = [
    { value: null, label: 'All products' },
    ...(d?.products || []).map((p) => ({
      value: p.id,
      label: p.product_name,
    })),
  ];

  const margin = Number(t.net_sales) > 0
    ? Math.round(
        (Number(t.estimated_profit) / Number(t.net_sales)) * 1000
      ) / 10
    : null;

  const adj = d
    ? Number(t.closing_packs) -
      (
        Number(t.opening_packs) +
        Number(t.produced_packs) +
        Number(t.returned_packs) -
        Number(t.sold_packs)
      )
    : 0;

  // CSV export
  const exportCsv = () => {
    const url =
      `${API_URL}/sales/reports/monthly.csv` +
      `?from_date=${encodeURIComponent(appliedFrom)}` +
      `&to_date=${encodeURIComponent(appliedTo)}` +
      `${productId ? `&product_id=${productId}` : ''}` +
      `&token=${getToken()}`;

    Linking.openURL(url).catch(() => {
      toast('Could not open the CSV');
    });
  };

  // Stock flow
  const flow = d ? [
    {
      icon: 'package-down',
      color: '#475569',
      value: fmt(t.opening_packs),
      label: 'Opening Stock',
      hint: 'Packs at start',
    },
    {
      icon: 'factory',
      color: '#B45309',
      value: fmt(t.produced_packs),
      label: 'Production Received',
      hint: 'Packed in selected period',
    },
    {
      icon: 'cart-arrow-up',
      color: COLORS.green,
      value: fmt(t.sold_packs),
      label: 'Total Packs Sold',
      hint: 'Invoiced',
    },
    {
      icon: 'keyboard-return',
      color: COLORS.danger,
      value: fmt(t.returned_packs),
      label: 'Returned Packs',
      hint: 'Resalable returns',
    },
    {
      icon: 'warehouse',
      color: '#0E7490',
      value: fmt(t.closing_packs),
      label: 'Closing Stock',
      hint: adj
        ? `Incl. ${adj > 0 ? '+' : ''}${fmt(adj)} correction`
        : 'Packs at period end',
    },
  ] : [];

  // Sales and profit
  const money6 = d ? [
    {
      icon: 'cash-multiple',
      color: COLORS.green,
      value: money(t.gross_sales),
      label: 'Gross Sales',
    },
    {
      icon: 'chart-line',
      color: COLORS.primary,
      value: money(t.net_sales),
      label: 'Net Sales',
      hint: `Returns ${money(t.returns_amount)}`,
    },
    {
      icon: 'factory',
      color: '#B45309',
      value: money(t.production_cost),
      label: 'Production Cost',
      hint: 'Production + packing',
    },
    {
      icon: 'trending-up',
      color: Number(t.estimated_profit) < 0
        ? COLORS.danger
        : COLORS.ok,
      value: money(t.estimated_profit),
      label: 'Estimated Profit',
      hint: margin === null
        ? undefined
        : `${fmt(margin)}% of net sales`,
    },
  ] : [];

  const productName = productId
    ? (productOptions.find((o) => o.value === productId) || {}).label
    : '';

  const daily = (d?.daily || []).map((x) => ({
    label: shortDay(x.date),
    values: [
      Number(x.gross) || 0,
      Number(x.net) || 0,
      Number(x.profit) || 0,
    ],
  }));

  const yearly = (d?.months || []).map((x) => ({
    label: monthLabel(x.month, true),
    values: [
      Number(x.net) || 0,
      Number(x.profit) || 0,
    ],
  }));

  const hasChartData = [...daily, ...yearly].some((x) => x.values.some((v) => v !== 0));
  const chartHeight = hasChartData ? (isWide ? 240 : 200) : 120;

  const SER3 = [
    { name: 'Gross sales', color: COLORS.green },
    { name: 'Net sales', color: COLORS.primary },
    { name: 'Est. profit', color: COLORS.accent },
  ];

  const tableCol = (c) =>
    isWide
      ? { flex: c.w, minWidth: 0 }
      : { width: c.w };

  const tableWidth = isWide
    ? { width: '100%' }
    : { minWidth: TABLE_W };

  const monthTableWidth = isWide
    ? { width: '100%' }
    : { minWidth: MTABLE_W };

  return (
    <View style={s.wrap}>
      <PageToolbar
        icon="chart-bar"
        title="Monthly Sales & Profit"
        subtitle={`Stock flow, sales and estimated profit · ${prettyDate(appliedFrom)} to ${prettyDate(appliedTo)}${productName ? ` · ${productName}` : ''}`}
        hideSearch
      />

      <Container fill>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 50 }}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => load('refresh')}
              colors={[COLORS.primary]}
            />
          }
        >
          {/* From Date / To Date filters */}
          <View style={{ paddingHorizontal: pad, paddingTop: 8 }}>
            <View style={s.filterCard}>
              <View style={s.quickRow}>
                {QUICK.map((q) => {
                  const on = activeQuick === q.key;
                  return (
                    <Pressable
                      key={q.key}
                      onPress={() => pickQuick(q)}
                      accessibilityRole="button"
                      accessibilityLabel={q.label}
                      style={({ hovered }) => [
                        s.chip,
                        on && s.chipOn,
                        hovered && !on && { backgroundColor: COLORS.greyBg },
                      ]}
                    >
                      <Text style={[s.chipText, on && s.chipTextOn]}>{q.label}</Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={s.filters}>
              <DateInput
                label="From Date"
                value={fromDate}
                onChange={setFromDate}
              />

              <DateInput
                label="To Date"
                value={toDate}
                onChange={setToDate}
              />

              <View style={s.showButtonWrap}>
                <SoftBtn
                  icon="magnify"
                  label="Show"
                  onPress={applyDateRange}
                  tone={COLORS.green}
                  filled
                />
              </View>

              <View style={{ flex: 1, minWidth: 190 }}>
                <SelectField
                  label="Product"
                  value={productId}
                  options={productOptions}
                  onChange={pickProduct}
                />
              </View>

              <View style={s.exportWrap}>
                <SoftBtn
                  icon="download"
                  label="CSV"
                  onPress={exportCsv}
                  tone={COLORS.green}
                />
              </View>
              </View>
            </View>
          </View>

          {loading ? (
            <LoadingView rows={3} />
          ) : !d ? (
            <EmptyView
              error={error}
              onRetry={() => load('initial')}
            />
          ) : (
            <View>
              <Text style={s.section}>STOCK FLOW (PACKS)</Text>

              <KpiGrid
                items={flow}
                min={190}
                phoneMin={150}
                max={flow.length}
              />

              <Text style={s.section}>SALES & PROFIT</Text>

              <KpiGrid
                items={money6}
                min={230}
                phoneMin={150}
                max={money6.length}
              />

              <View style={{ paddingHorizontal: pad }}>
                <Text style={s.formula}>
                  Closing = Opening + Production + Returned - Sold
                  {adj ? ' ± stock corrections' : ''}.
                  Profit = Net sales - actual production & packing cost
                  of the packs sold.
                </Text>

                <View style={isWide ? { flexDirection: 'row' } : null}>
                  <Panel
                    title="Daily sales"
                    icon="chart-line"
                    style={[
                      { marginTop: 12 },
                      isWide && { flex: 1, marginRight: 12 },
                    ]}
                  >
                    <TrendChart
                      type="line"
                      data={daily}
                      series={SER3}
                      height={chartHeight}
                    />
                  </Panel>

                  <Panel
                    title="Selected period trend"
                    icon="chart-bar"
                    style={[
                      { marginTop: 12 },
                      isWide && { flex: 1 },
                    ]}
                  >
                    <TrendChart
                      type="bar"
                      data={yearly}
                      series={[
                        { name: 'Net sales', color: COLORS.primary },
                        { name: 'Est. profit', color: COLORS.accent },
                      ]}
                      height={chartHeight}
                    />
                  </Panel>
                </View>

                {/* SKU-wise report */}
                <Panel
                  title="SKU-wise report"
                  icon="table"
                  style={{ marginTop: 12 }}
                  bodyStyle={{ padding: 0 }}
                  right={
                    <Text style={s.hint}>
                      {`${rows.length} SKU${rows.length === 1 ? '' : 's'}`}
                    </Text>
                  }
                >
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator
                  >
                    <View style={tableWidth}>
                      <View style={[s.tr, s.thead]}>
                        {COLS.map((c) => (
                          <Text
                            key={c.k}
                            style={[
                              s.th,
                              tableCol(c),
                              c.left ? { textAlign: 'left' } : null,
                            ]}
                          >
                            {c.label.toUpperCase()}
                          </Text>
                        ))}
                      </View>

                      {rows.length === 0 && (
                        <Text style={s.empty}>
                          No stock or sales in this date range
                        </Text>
                      )}

                      {rows.map((r) => (
                        <View
                          key={r.packing_rate_id}
                          style={s.tr}
                        >
                          {COLS.map((c) => {
                            if (c.k === 'name') {
                              return (
                                <View
                                  key={c.k}
                                  style={tableCol(c)}
                                >
                                  <Text
                                    style={[
                                      s.td,
                                      {
                                        textAlign: 'left',
                                        fontWeight: '800',
                                      },
                                    ]}
                                    numberOfLines={1}
                                  >
                                    {r.product_name}
                                  </Text>

                                  <Text style={s.sub}>
                                    {`${r.packing_size_label} · ${r.sku_code}`}
                                  </Text>
                                </View>
                              );
                            }

                            const v = r[c.k];

                            const missing =
                              c.k === 'production_cost' &&
                              (v === null || v === undefined);

                            return (
                              <Text
                                key={c.k}
                                style={[
                                  s.td,
                                  tableCol(c),
                                  c.profit && {
                                    color: profitColor(v),
                                    fontWeight: '900',
                                  },
                                  missing && {
                                    color: COLORS.grey,
                                  },
                                ]}
                              >
                                {missing
                                  ? 'n/a'
                                  : c.money
                                    ? money(v)
                                    : fmt(v)}
                              </Text>
                            );
                          })}
                        </View>
                      ))}

                      {rows.length > 0 && (
                        <View style={[s.tr, s.tfoot]}>
                          {COLS.map((c) => (
                            <Text
                              key={c.k}
                              style={[
                                s.td,
                                tableCol(c),
                                { fontWeight: '900' },
                                c.k === 'name' && {
                                  textAlign: 'left',
                                },
                                c.profit && {
                                  color: profitColor(t[c.k]),
                                },
                              ]}
                            >
                              {c.k === 'name'
                                ? 'TOTAL'
                                : c.money
                                  ? money(t[c.k])
                                  : fmt(t[c.k])}
                            </Text>
                          ))}
                        </View>
                      )}
                    </View>
                  </ScrollView>
                </Panel>

                {/* Month-wise sales & stock */}
                <Panel
                  title="Month-wise sales & stock"
                  icon="calendar-month-outline"
                  style={{ marginTop: 12 }}
                  bodyStyle={{ padding: 0 }}
                  right={
                    <Text style={s.hint}>
                      Monthly breakdown for selected date range
                    </Text>
                  }
                >
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator
                    contentContainerStyle={
                      isWide
                        ? { flexGrow: 1, width: '100%' }
                        : undefined
                    }
                  >
                    <View
                      style={[
                        monthTableWidth,
                        isWide && { minWidth: MTABLE_W },
                      ]}
                    >
                      <View style={[s.tr, s.thead]}>
                        {MCOLS.map((c) => (
                          <Text
                            key={c.k}
                            style={[
                              s.th,
                              tableCol(c),
                              c.left ? { textAlign: 'left' } : null,
                            ]}
                          >
                            {c.label.toUpperCase()}
                          </Text>
                        ))}
                      </View>

                      {(d.month_wise || []).length === 0 && (
                        <Text style={s.empty}>No month data</Text>
                      )}

                      {[...(d.month_wise || [])]
                        .reverse()
                        .map((r) => (
                          <View
                            key={r.month}
                            style={s.tr}
                          >
                            {MCOLS.map((c) => (
                              <Text
                                key={c.k}
                                style={[
                                  s.td,
                                  tableCol(c),
                                  c.left && {
                                    textAlign: 'left',
                                    fontWeight: '900',
                                  },
                                  c.profit && {
                                    color: profitColor(r[c.k]),
                                    fontWeight: '900',
                                  },
                                ]}
                                numberOfLines={1}
                              >
                                {c.left
                                  ? r[c.k]
                                  : c.money
                                    ? money(r[c.k])
                                    : fmt(r[c.k])}
                              </Text>
                            ))}
                          </View>
                        ))}

                      {(d.month_wise || []).length > 0 && (
                        <View style={[s.tr, s.tfoot]}>
                          {MCOLS.map((c) => {
                            const mt = d.month_wise_totals || {};

                            const v = c.k === 'label'
                              ? 'TOTAL'
                              : mt[c.k === 'opening_stock'
                                ? 'opening_stock'
                                : c.k];

                            return (
                              <Text
                                key={c.k}
                                style={[
                                  s.td,
                                  tableCol(c),
                                  { fontWeight: '900' },
                                  c.left && { textAlign: 'left' },
                                  c.profit && {
                                    color: profitColor(v),
                                  },
                                ]}
                                numberOfLines={1}
                              >
                                {c.left
                                  ? v
                                  : c.money
                                    ? money(v)
                                    : fmt(v)}
                              </Text>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  </ScrollView>
                </Panel>

                {!!d.cost_note && (
                  <Text style={s.formula}>{d.cost_note}</Text>
                )}
              </View>
            </View>
          )}
        </ScrollView>
      </Container>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },

  filterCard: {
    backgroundColor: '#fff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 12,
  },

  quickRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginBottom: 12,
  },

  chip: {
    height: 32,
    paddingHorizontal: 14,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },

  chipOn: {
    backgroundColor: COLORS.primarySoft,
    borderColor: COLORS.primary,
  },

  chipText: {
    color: COLORS.textSoft,
    fontSize: 12.5,
    fontWeight: '700',
  },

  chipTextOn: {
    color: COLORS.primary,
    fontWeight: '900',
  },

  filters: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-end',
    gap: 10,
  },

  dateField: {
    flex: 1,
    minWidth: 155,
    maxWidth: 260,
  },

  dateLabel: {
    color: COLORS.grey,
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 6,
  },

  nativeDateInput: {
    height: 42,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: 9,
    paddingHorizontal: 10,
    backgroundColor: '#fff',
    color: COLORS.text,
    fontSize: 14,
  },

  showButtonWrap: {
    height: 58,
    justifyContent: 'center',
  },

  exportWrap: {
    height: 58,
    justifyContent: 'center',
    paddingLeft: 4,
  },

  section: {
    fontSize: 11.5,
    fontWeight: '900',
    letterSpacing: 1.3,
    color: COLORS.grey,
    marginLeft: 28,
    marginTop: 16,
    marginBottom: 2,
  },

  formula: {
    marginTop: 12,
    color: COLORS.grey,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
  },

  hint: {
    color: COLORS.grey,
    fontSize: 12,
    fontWeight: '700',
  },

  tr: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line,
  },

  thead: {
    backgroundColor: COLORS.greyBg,
    paddingVertical: 9,
  },

  tfoot: {
    backgroundColor: '#FCFAF7',
    borderBottomWidth: 0,
    borderTopWidth: 1.5,
    borderTopColor: COLORS.border,
  },

  th: {
    fontSize: 10.5,
    fontWeight: '900',
    letterSpacing: 0.7,
    color: COLORS.grey,
    textAlign: 'right',
    paddingRight: 10,
  },

  td: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
    textAlign: 'right',
    paddingRight: 10,
  },

  sub: {
    fontSize: 11,
    color: COLORS.grey,
    fontWeight: '600',
    marginTop: 1,
  },

  empty: {
    textAlign: 'center',
    color: COLORS.grey,
    padding: 26,
    fontWeight: '600',
  },
});