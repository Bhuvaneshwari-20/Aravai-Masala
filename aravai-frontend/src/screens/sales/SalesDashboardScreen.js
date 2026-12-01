
import React, { useCallback, useRef, useState } from 'react';
import {
  View,
  ScrollView,
  StyleSheet,
  RefreshControl,
} from 'react-native';
import { Text, ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from '@react-navigation/native';

import api, { errMsg } from '../../api';
import useLayout from '../../hooks/useLayout';
import PageToolbar from '../../components/PageToolbar';
import EmptyView from '../../components/EmptyView';
import {
  COLORS,
  FONT,
  SHADOW,
  GRADIENT_INK,
  money,
  fmt,
} from '../../theme';

const n = (value) => Number(value) || 0;

const kgText = (value) =>
  `${n(value).toLocaleString('en-IN', {
    maximumFractionDigits: 3,
  })} kg`;

const dateText = (value) => {
  if (!value) return '—';

  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`);

  if (Number.isNaN(d.getTime())) return String(value);

  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
};

// ---------------- CARD ----------------

function Card({ title, icon, subtitle, children, style }) {
  return (
    <View style={[s.card, SHADOW.sm, style]}>
      <View style={s.cardHead}>
        {!!icon && (
          <View style={s.cardIcon}>
            <MCI
              name={icon}
              size={18}
              color={COLORS.primary}
            />
          </View>
        )}

        <View style={{ flex: 1 }}>
          <Text style={s.cardTitle}>{title}</Text>

          {!!subtitle && (
            <Text style={s.cardSub}>{subtitle}</Text>
          )}
        </View>
      </View>

      {children}
    </View>
  );
}

// ---------------- STAT TILE ----------------

function StatTile({ icon, label, value, subtitle, color }) {
  return (
    <View style={[s.tile, SHADOW.sm]}>
      <View style={s.tileTop}>
        <Text style={s.tileLabel}>{label}</Text>

        <View
          style={[
            s.tileIcon,
            { backgroundColor: `${color}18` },
          ]}
        >
          <MCI name={icon} size={18} color={color} />
        </View>
      </View>

      <Text
        style={s.tileValue}
        numberOfLines={1}
        adjustsFontSizeToFit
      >
        {value}
      </Text>

      {!!subtitle && (
        <Text style={s.tileSub}>{subtitle}</Text>
      )}
    </View>
  );
}

// ---------------- DATA ROW ----------------

function DataRow({ title, subtitle, value, valueColor }) {
  return (
    <View style={s.dataRow}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={s.rowTitle} numberOfLines={1}>
          {title || '—'}
        </Text>

        {!!subtitle && (
          <Text style={s.rowSub} numberOfLines={1}>
            {subtitle}
          </Text>
        )}
      </View>

      <Text
        style={[
          s.rowValue,
          valueColor ? { color: valueColor } : null,
        ]}
      >
        {value ?? '—'}
      </Text>
    </View>
  );
}

// ---------------- SALES TREND ----------------

function TrendChart({ data = [] }) {
  const safeData = Array.isArray(data) ? data : [];

  const max = Math.max(
    1,
    ...safeData.map((item) => n(item.net))
  );

  return (
    <View>
      <View style={s.legend}>
        <View
          style={[
            s.legendDot,
            { backgroundColor: COLORS.primary },
          ]}
        />

        <Text style={s.legendText}>
          Net sales – last 14 days
        </Text>
      </View>

      <View style={s.chart}>
        {safeData.map((item, index) => {
          const amount = n(item.net);

          const height = Math.max(
            amount > 0 ? 4 : 0,
            (amount / max) * 112
          );

          return (
            <View
              key={`${item.date || 'day'}-${index}`}
              style={s.chartCol}
            >
              <View style={s.chartBarArea}>
                <View
                  style={[
                    s.chartBar,
                    {
                      height,
                      backgroundColor: COLORS.primary,
                    },
                  ]}
                />
              </View>

              <Text style={s.chartDate}>
                {String(item.date || '').slice(8, 10)}
              </Text>
            </View>
          );
        })}
      </View>

      {safeData.length === 0 && (
        <Text style={s.muted}>
          No sales trend available.
        </Text>
      )}
    </View>
  );
}

// ==================================================
// SALES DASHBOARD SCREEN
// ==================================================

export default function SalesDashboardScreen() {
  const { pad, isPhone } = useLayout();

  const [dashboard, setDashboard] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const requestId = useRef(0);

  // ---------------- LOAD DASHBOARD ----------------

  const load = useCallback(async (mode = 'load') => {
    const currentRequest = ++requestId.current;

    if (mode === 'refresh') {
      setRefreshing(true);
    } else {
      setLoading(true);
    }

    try {
      const response = await api.get('/sales/dashboard');

      // Support both nested API response and direct response
      const payload =
        response?.data?.data ??
        response?.data ??
        {};

      if (currentRequest === requestId.current) {
        setDashboard(payload);
        setError('');
      }
    } catch (e) {
      if (currentRequest === requestId.current) {
        setError(errMsg(e));
      }
    } finally {
      if (currentRequest === requestId.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  // ---------------- SCREEN FOCUS ----------------

  useFocusEffect(
    useCallback(() => {
      load();

      return () => {
        requestId.current += 1;
      };
    }, [load])
  );

  // ---------------- RESPONSE DATA ----------------

  const d = dashboard || {};

  const today = d.today || {};
  const month = d.month || {};
  const delivery = d.deliveries || {};

  const stock = Array.isArray(d.stock) ? d.stock : [];

  const topSkus = Array.isArray(d.top_skus)
    ? d.top_skus
    : [];

  const topCustomers = Array.isArray(d.top_customers)
    ? d.top_customers
    : [];

  const recent = Array.isArray(d.recent)
    ? d.recent
    : [];

  const trend = Array.isArray(d.trend)
    ? d.trend
    : [];

  const stockProducts = Array.isArray(d.stock_by_product)
    ? d.stock_by_product
    : [];

  const hasData = dashboard !== null;

  let body;

  // ---------------- ERROR HANDLING ----------------

  if (error && !hasData) {
    body = (
      <EmptyView
        error={error}
        onRetry={() => load()}
      />
    );
  } else if (!hasData) {
    body = (
      <ActivityIndicator
        style={{ margin: 40 }}
        color={COLORS.primary}
      />
    );
  } else {

    // ---------------- DASHBOARD CARDS ----------------

    const tiles = [
      {
        icon: 'cash-register',
        label: "Today's Sales",
        value: money(today.sales),
        subtitle: `${fmt(today.invoices)} invoices`,
        color: COLORS.primary,
      },
      {
        icon: 'calendar-month',
        label: 'Monthly Net Sales',
        value: money(month.net_sales),
        subtitle: `${fmt(month.invoices)} invoices`,
        color: COLORS.info,
      },
      {
        icon: 'chart-line',
        label: 'Estimated Profit',
        value: money(month.estimated_profit),
        subtitle: `${n(month.profit_margin_pct).toFixed(1)}% margin`,
        color:
          n(month.estimated_profit) < 0
            ? COLORS.danger
            : COLORS.ok,
      },
      {
        icon: 'package-variant',
        label: 'Packs Sold This Month',
        value: fmt(month.packs_sold),
        subtitle: `${fmt(month.returned_packs)} returned`,
        color: COLORS.accentDeep,
      },
      {
        icon: 'warehouse',
        label: 'Finished Goods Stock',
        value: fmt(d.stock_total_packs),
        subtitle: kgText(d.stock_total_kg),
        color: '#6D4FA3',
      },
      {
        icon: 'truck-delivery-outline',
        label: 'Pending Deliveries',
        value: fmt(delivery.pending_invoices),
        subtitle: `${fmt(delivery.in_transit)} in transit`,
        color: COLORS.warn,
      },
    ];

    body = (
      <ScrollView
        contentContainerStyle={{
          paddingHorizontal: pad,
          paddingTop: 14,
          paddingBottom: 40,
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => load('refresh')}
            colors={[COLORS.primary]}
          />
        }
      >

        {!!error && (
          <View style={s.warning}>
            <MCI
              name="alert-circle-outline"
              size={18}
              color={COLORS.danger}
            />

            <Text style={s.warningText}>
              {error}
            </Text>
          </View>
        )}

        {/* HERO */}

        <LinearGradient
          colors={GRADIENT_INK}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            s.hero,
            isPhone && { padding: 18 },
          ]}
        >
          <Text style={s.heroEyebrow}>
            SALES OVERVIEW
          </Text>

          <Text style={s.heroTitle}>
            Sales Dashboard
          </Text>

          <Text style={s.heroSub}>
            {dateText(d.as_of)} · Monthly net sales{' '}
            {money(month.net_sales)}
          </Text>

          <View style={s.heroStats}>
            <View style={s.heroStat}>
              <Text style={s.heroStatLabel}>Today</Text>

              <Text style={s.heroStatValue}>
                {money(today.sales)}
              </Text>
            </View>

            <View style={s.heroDivider} />

            <View style={s.heroStat}>
              <Text style={s.heroStatLabel}>This month</Text>

              <Text style={s.heroStatValue}>
                {money(month.net_sales)}
              </Text>
            </View>
          </View>
        </LinearGradient>

        {/* KPI CARDS */}

        <View style={s.tiles}>
          {tiles.map((tile) => (
            <View
              key={tile.label}
              style={s.tileWrap}
            >
              <StatTile {...tile} />
            </View>
          ))}
        </View>

        {/* SALES TREND */}

        <View style={s.section}>
          <Card
            title="Sales Trend"
            icon="chart-bar"
            subtitle="Daily net sales for the last 14 days"
          >
            <TrendChart data={trend} />
          </Card>
        </View>

        {/* DELIVERY SUMMARY */}

        <View style={s.section}>
          <Card
            title="Delivery Summary"
            icon="truck-delivery-outline"
            subtitle="Current delivery status"
          >
            <DataRow
              title="Pending invoices"
              value={fmt(delivery.pending_invoices)}
            />

            <DataRow
              title="In transit"
              value={fmt(delivery.in_transit)}
            />

            <DataRow
              title="Delivered"
              value={fmt(delivery.delivered)}
            />

            <DataRow
              title="Cancelled"
              value={fmt(delivery.cancelled)}
            />

            <DataRow
              title="Pending return settlements"
              value={fmt(d.pending_returns)}
            />
          </Card>
        </View>

        {/* TOP PRODUCTS */}

        <View style={s.section}>
          <Card
            title="Top Selling Products"
            icon="podium"
            subtitle="This month's highest-selling pack sizes"
          >
            {topSkus.length ? (
              topSkus.map((item, index) => (
                <DataRow
                  key={String(
                    item.packing_rate_id ||
                    item.sku_code ||
                    index
                  )}
                  title={item.product_name}
                  subtitle={`${item.packing_size_label || ''}${
                    item.sku_code
                      ? ` · ${item.sku_code}`
                      : ''
                  }`}
                  value={`${fmt(
                    item.packs ?? item.packs_sold
                  )} packs`}
                />
              ))
            ) : (
              <Text style={s.muted}>
                No product sales found this month.
              </Text>
            )}
          </Card>
        </View>

        {/* TOP CUSTOMERS */}

        <View style={s.section}>
          <Card
            title="Top Customers"
            icon="account-group-outline"
            subtitle="Customers ranked by monthly net sales"
          >
            {topCustomers.length ? (
              topCustomers.map((item, index) => (
                <DataRow
                  key={String(item.id || index)}
                  title={item.customer_name}
                  subtitle={`${fmt(item.packs)} packs`}
                  value={money(item.net_sales)}
                />
              ))
            ) : (
              <Text style={s.muted}>
                No customer sales found this month.
              </Text>
            )}
          </Card>
        </View>

        {/* RECENT SALES */}

        <View style={s.section}>
          <Card
            title="Recent Sales"
            icon="receipt-text-outline"
            subtitle="Latest five active invoices"
          >
            {recent.length ? (
              recent.map((item, index) => (
                <DataRow
                  key={String(item.id || index)}
                  title={item.invoice_no}
                  subtitle={`${
                    item.customer_name || 'Customer'
                  } · ${dateText(
                    item.sale_date || item.invoice_date
                  )}`}
                  value={money(item.net_amount)}
                />
              ))
            ) : (
              <Text style={s.muted}>
                No recent sales available.
              </Text>
            )}
          </Card>
        </View>

        {/* FINISHED GOODS STOCK */}

        <View style={s.section}>
          <Card
            title="Finished Goods Stock"
            icon="warehouse"
            subtitle="Available stock by product and packing size"
          >
            {stock.length ? (
              stock.map((item, index) => (
                <DataRow
                  key={String(
                    item.packing_rate_id || index
                  )}
                  title={item.product_name}
                  subtitle={`${
                    item.packing_size_label || ''
                  }${
                    item.sku_code
                      ? ` · ${item.sku_code}`
                      : ''
                  }`}
                  value={`${fmt(item.stock_packs)} packs`}
                />
              ))
            ) : stockProducts.length ? (
              stockProducts.map((item, index) => (
                <DataRow
                  key={String(item.product_id || index)}
                  title={item.product_name}
                  subtitle={kgText(item.total_kg)}
                  value={`${fmt(item.total_packs)} packs`}
                />
              ))
            ) : (
              <Text style={s.muted}>
                No finished goods stock available.
              </Text>
            )}
          </Card>
        </View>

      </ScrollView>
    );
  }

  // ---------------- MAIN SCREEN ----------------

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: COLORS.bg,
      }}
    >
      <PageToolbar
        icon="chart-areaspline"
        title="Sales Dashboard"
        desc="Sales, deliveries, returns and finished goods stock"
      />

      {body}
    </View>
  );
}

// ==================================================
// STYLES
// ==================================================

const s = StyleSheet.create({

  hero: {
    borderRadius: 20,
    padding: 24,
    overflow: 'hidden',
  },

  heroEyebrow: {
    color: COLORS.accent,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1.4,
  },

  heroTitle: {
    color: '#fff',
    fontFamily: FONT.display,
    fontSize: 27,
    fontWeight: '800',
    marginTop: 7,
  },

  heroSub: {
    color: 'rgba(255,255,255,0.72)',
    fontSize: 13,
    marginTop: 5,
  },

  heroStats: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 22,
  },

  heroStat: {
    flex: 1,
  },

  heroStatLabel: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 12,
    fontWeight: '600',
  },

  heroStatValue: {
    color: '#fff',
    fontSize: 19,
    fontWeight: '800',
    marginTop: 4,
  },

  heroDivider: {
    width: 1,
    height: 38,
    backgroundColor: 'rgba(255,255,255,0.2)',
    marginHorizontal: 18,
  },

  // KPI TILES

  tiles: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginHorizontal: -6,
    marginTop: 12,
  },

  tileWrap: {
    width: '33.333%',
    minWidth: 190,
    flexGrow: 1,
    padding: 6,
  },

  tile: {
    backgroundColor: '#fff',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 14,
    minHeight: 116,
  },

  tileTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },

  tileLabel: {
    flex: 1,
    color: COLORS.grey,
    fontSize: 12,
    fontWeight: '700',
  },

  tileIcon: {
    width: 32,
    height: 32,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 6,
  },

  tileValue: {
    color: COLORS.text,
    fontFamily: FONT.display,
    fontSize: 23,
    fontWeight: '800',
    marginTop: 9,
  },

  tileSub: {
    color: COLORS.grey,
    fontSize: 11.5,
    marginTop: 3,
  },

  // SECTIONS

  section: {
    marginTop: 14,
  },

  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 16,
  },

  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },

  cardIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: COLORS.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },

  cardTitle: {
    color: COLORS.text,
    fontFamily: FONT.display,
    fontSize: 16,
    fontWeight: '800',
  },

  cardSub: {
    color: COLORS.grey,
    fontSize: 11.5,
    marginTop: 2,
  },

  // DATA ROWS

  dataRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line,
    paddingVertical: 8,
  },

  rowTitle: {
    color: COLORS.text,
    fontSize: 13,
    fontWeight: '700',
  },

  rowSub: {
    color: COLORS.grey,
    fontSize: 11.5,
    marginTop: 2,
  },

  rowValue: {
    color: COLORS.text,
    fontSize: 13,
    fontWeight: '800',
    marginLeft: 12,
    textAlign: 'right',
  },

  // CHART

  legend: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 10,
  },

  legendDot: {
    width: 9,
    height: 9,
    borderRadius: 5,
    marginRight: 7,
  },

  legendText: {
    color: COLORS.textSoft,
    fontSize: 12,
    fontWeight: '600',
  },

  chart: {
    height: 142,
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
  },

  chartCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
  },

  chartBarArea: {
    height: 116,
    width: '100%',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },

  chartBar: {
    width: '55%',
    minWidth: 5,
    maxWidth: 18,
    borderTopLeftRadius: 5,
    borderTopRightRadius: 5,
  },

  chartDate: {
    color: COLORS.grey,
    fontSize: 9,
    marginTop: 6,
  },

  muted: {
    color: COLORS.grey,
    fontSize: 12.5,
    paddingVertical: 8,
  },

  warning: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.dangerBg,
    borderRadius: 10,
    padding: 10,
    marginBottom: 10,
  },

  warningText: {
    color: COLORS.danger,
    fontSize: 12,
    marginLeft: 8,
    flex: 1,
  },

});
