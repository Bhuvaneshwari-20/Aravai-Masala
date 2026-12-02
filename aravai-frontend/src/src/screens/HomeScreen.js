
import React, { useCallback, useMemo, useState } from 'react';
import { View, ScrollView, StyleSheet, Pressable, Image, Platform } from 'react-native';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import api from '../api';
import { useAuth } from '../AuthContext';
import { useUi } from '../ui';
import { MENU, GROUPS } from '../menu';
import { ICON } from '../icons';
import useLayout from '../hooks/useLayout';
import FadeIn from '../components/FadeIn';
import FeatureCard from '../components/FeatureCard';
import Badge from '../components/Badge';
import { NotificationBell } from '../components/NotificationCenter';
import MainDashboard from './dashboard/MainDashboard';
import { COLORS, FONT, SHADOW, GRADIENT_INK, fmt } from '../theme';

const LOGO = require('../../assets/chilli-logo.png');

const FLOW = [
  ['batching', 'Batching', 'scale-balance', 'BatchList'],
  ['filtering', 'Filtering', 'filter-variant', 'FilteringList'],
  ['roasting', 'Roasting', 'fire', 'RoastingList'],
  ['grinding', 'Grinding', 'mortar-pestle', 'GrindingList'],
  ['blending', 'Blending', 'blender', 'BlendingList'],
  ['packing', 'Packing', 'package-variant-closed', 'PackingList'],
];

const BATCH_TONE = {
  IN_PROGRESS: 'warn',
  COMPLETED: 'ok',
  ON_HOLD: 'danger',
  OPEN: 'grey'
};

const STOCK = {
  OK: ['In stock', 'ok'],
  SOON: ['Running low', 'warn'],
  LOW: ['Low stock', 'warn'],
  OUT: ['Out of stock', 'danger']
};

const total = (path, params) =>
  api.get(path, { params: { ...params, limit: 1 } })
    .then((r) => r.data.data.total);

const kg = (n) =>
  `${Number(Math.round(Number(n || 0) * 10) / 10).toLocaleString('en-IN')} kg`;

const inr = (n) => {
  const v = Number(n || 0);
  if (Math.abs(v) >= 1e7) return `₹${(v / 1e7).toFixed(2)} Cr`;
  if (Math.abs(v) >= 1e5) return `₹${(v / 1e5).toFixed(2)} L`;
  return `₹${Math.round(v).toLocaleString('en-IN')}`;
};

const cap = (t) =>
  String(t || '').toLowerCase().replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());

const greeting = () => {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function Card({ title, icon, action, onAction, children, style }) {
  return (
    <View style={[s.card, SHADOW.sm, style]}>
      {!!title && (
        <View style={s.cardHead}>
          {!!icon && (
            <View style={s.cardIcon}>
              <MCI name={icon} size={17} color={COLORS.primary} />
            </View>
          )}
          <Text style={s.cardTitle}>{title}</Text>
          <View style={{ flex: 1 }} />
          {!!action && (
            <Pressable onPress={onAction} hitSlop={8}>
              {({ hovered }) => (
                <Text style={[s.link, hovered && { textDecorationLine: 'underline' }]}>
                  {action} →
                </Text>
              )}
            </Pressable>
          )}
        </View>
      )}
      {children}
    </View>
  );
}

export default function HomeScreen({ navigation }) {
  const { user, logout, can } = useAuth();
  const { toast } = useUi();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const { isWide, isPhone, isTiny, pad, contentWidth, width } = useLayout();

  const [d, setD] = useState({});

  useFocusEffect(
    useCallback(() => {
      let on = true;

      const job = (key, p) =>
        p.then((val) => {
          if (on) setD((prev) => ({ ...prev, [key]: val }));
        }).catch(() => {});

      if (can('material', 'view')) {
        job('materials', total('/materials'));
        job('mats', api.get('/material-overview/summary')
          .then((r) => r.data.data.items || []));
      }

      if (can('vendor', 'view')) {
        job('vendors', total('/vendors'));
      }

      if (can('batching', 'view')) {
        job('today', api.get('/dashboard/today').then((r) => r.data.data));
        job('recent', api.get('/batches', {
          params: { limit: 6 }
        }).then((r) => r.data.data.items || []));
        job('inProgress', total('/batches', { status: 'IN_PROGRESS' }));
        job('hold', total('/batches', { status: 'ON_HOLD' }));
      }

      if (can('purchase', 'approve')) {
        job('indentsPending', total('/indents', { status: 'PENDING' }));
      }

      if (can('quotation', 'approve')) {
        job('quosPending', api.get('/quotations', {
          params: { status: 'SAVED' }
        }).then((r) => (r.data.data.items || []).length));
      }

      if (can('po', 'view')) {
        job('posOpen', api.get('/purchase-orders', {
          params: { status: 'OPEN' }
        }).then((r) => (r.data.data.items || []).length));
      }

      // Sales dashboard
      if (
        ['sales_dashboard', 'sales_delivery', 'sales_return']
          .some((m) => can(m, 'view'))
      ) {
        job(
          'sal',
          api.get('/sales/dashboard')
            .then((r) => r?.data?.data ?? r?.data ?? {})
        );
      }

      return () => {
        on = false;
      };
    }, [])
  ); // eslint-disable-line react-hooks/exhaustive-deps

  const first = (user.full_name || '').split(' ')[0] || user.full_name;
  const open = (screen) => navigation.navigate(screen);

  const now = new Date();
  const dateText = `${DAY[now.getDay()]}, ${now.getDate()} ${MONTH[now.getMonth()]} ${now.getFullYear()}`;

  // Phone module grid
  const gutter = 10;
  const usable = contentWidth - pad * 2;
  const cols = Math.max(
    isTiny ? 1 : 2,
    Math.min(5, Math.floor((usable + gutter) / (150 + gutter)))
  );

  const groups = useMemo(() =>
    GROUPS.map((g) => {
      const items = g.modules
        .map((key, i) => ({
          ...MENU.find((x) => x.module === key),
          stage: i + 1
        }))
        .filter((it) => it.module && can(it.module, 'view'));

      return { ...g, total: items.length, items };
    }).filter((g) => g.total),
    [user]
  ); // eslint-disable-line

  const caption = (it) => {
    if (it.module === 'material') {
      return d.materials === undefined
        ? 'Open module'
        : `${fmt(d.materials)} materials`;
    }

    if (it.module === 'vendor') {
      return d.vendors === undefined
        ? 'Open module'
        : `${fmt(d.vendors)} vendors`;
    }

    return it.screen ? 'Open module' : `Stage ${it.stage} • Coming soon`;
  };

  const openModule = (it) =>
    it.screen
      ? navigation.navigate(it.screen)
      : toast(`${it.label} will be available in an upcoming phase`);

  // Production tiles
  const t = d.today;

  const tiles = can('batching', 'view') ? [
    ['layers-triple-outline', 'Batches started', t ? String(t.started) : '—'],
    ['tray-arrow-down', 'Material received', t ? kg(t.received_kg) : '—'],
    ['tray-arrow-up', 'Material used', t ? kg(t.used_kg) : '—'],
    ['package-variant-closed', 'Packed', t ? kg(t.packed_kg) : '—'],
  ] : [];

  // Needs attention
  const lowStock = (d.mats || []).filter((m) =>
    ['LOW', 'OUT', 'SOON'].includes(m.state)
  ).length;

  const sd = d.sal || {};

  const attention = [
    can('purchase', 'approve') && d.indentsPending !== undefined &&
      ['clipboard-check-outline', 'Indents to approve', d.indentsPending, 'IndentList', COLORS.warn],

    can('quotation', 'approve') && d.quosPending !== undefined &&
      ['file-document-multiple-outline', 'Quotations to approve', d.quosPending, 'QuotationList', COLORS.warn],

    can('po', 'view') && d.posOpen !== undefined &&
      ['truck-delivery-outline', 'POs waiting for goods', d.posOpen, 'POList', COLORS.info],

    can('sales_delivery', 'view') && d.sal &&
      ['truck-fast-outline', 'Invoices to dispatch', Number(sd.deliveries?.pending_invoices) || 0, 'SalesDelivery', COLORS.info],

    can('sales_return', 'view') && d.sal &&
      ['keyboard-return', 'Pending returns', Number(sd.pending_returns) || 0, 'SalesReturn', COLORS.warn],

    can('batching', 'view') && d.hold !== undefined &&
      ['pause-circle-outline', 'Batches on hold', d.hold, 'BatchList', COLORS.danger],

    can('stock', 'view') && d.mats &&
      ['alert-outline', 'Materials running low', lowStock, 'StockList', COLORS.danger],
  ].filter(Boolean);

  // Sales snapshot
  const mo = sd.month && typeof sd.month === 'object' ? sd.month : {};

  const salesSnapshot = can('sales_dashboard', 'view') && d.sal ? [
    ['trending-up', 'Gross sales', inr(mo.gross_sales), 'SalesDashboard', COLORS.primary],
    ['finance', 'Net sales', inr(mo.net_sales), 'SalesDashboard', COLORS.ok],
    [
      'chart-line',
      'Estimated profit',
      inr(mo.estimated_profit),
      'SalesDashboard',
      Number(mo.estimated_profit) < 0 ? COLORS.danger : COLORS.ok
    ],
    ['keyboard-return', 'Returns value', inr(mo.returns_amount), 'SalesReturn', COLORS.warn],
    ['file-document-outline', 'Invoices', String(Number(mo.invoices) || 0), 'SalesHistory', COLORS.info],
    [
      'package-variant-closed',
      'Packs sold',
      Number(mo.packs_sold || 0).toLocaleString('en-IN'),
      'SalesHistory',
      COLORS.accentDeep
    ],
  ] : [];

  // Last 7 days net sales chart
  const trend = useMemo(
    () => (Array.isArray(sd.trend) ? sd.trend : [])
      .slice(-7)
      .map((x) => {
        const date = String(x.date || '');
        const day = Number(date.slice(8, 10));
        const monthIndex = Number(date.slice(5, 7)) - 1;

        return {
          key: date,
          label: `${day} ${MONTH[monthIndex] || ''}`,
          sales: Number(x.net ?? x.gross) || 0,
        };
      }),
    [d.sal]
  ); // eslint-disable-line

  const maxT = Math.max(1, ...trend.map((m) => m.sales));

  const flow = FLOW.filter(([m]) => can(m, 'view'));

  const stockRows = [...(d.mats || [])]
    .sort((a, b) =>
      ['OUT', 'LOW', 'SOON', 'OK'].indexOf(a.state) -
      ['OUT', 'LOW', 'SOON', 'OK'].indexOf(b.state)
    )
    .slice(0, 6);

  const twoCol = width >= 1180;

  return (
    <View style={s.wrap}>
      {focused && <StatusBar style={isWide ? 'dark' : 'light'} />}

      <ScrollView
        contentContainerStyle={{ paddingBottom: 48 }}
        showsVerticalScrollIndicator={false}
      >
        {/* Hero */}
        <LinearGradient
          colors={GRADIENT_INK}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={[
            s.hero,
            isWide
              ? { margin: pad, marginBottom: 0, borderRadius: 22 }
              : { paddingTop: insets.top + 12 }
          ]}
        >
          <View pointerEvents="none" style={s.heroGlow} />
          <View pointerEvents="none" style={s.heroGlow2} />

          <View style={s.heroTop}>
            {!isWide && (
              <LinearGradient
                colors={['#F4B740', '#D8461B']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={s.mLogo}
              >
                <Image
                  source={LOGO}
                  style={{ width: 22, height: 22 }}
                  resizeMode="contain"
                />
              </LinearGradient>
            )}

            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={s.heroDate}>{dateText}</Text>
              <Text
                style={[s.heroTitle, isPhone && { fontSize: 24 }]}
                numberOfLines={1}
              >
                {greeting()}, {first}
              </Text>
            </View>

            <View style={{ marginRight: 8 }}>
              <NotificationBell tone="dark" />
            </View>

            <Pressable
              style={s.logoutBtn}
              onPress={logout}
              accessibilityLabel="Logout"
            >
              <MCI name="logout" size={18} color={COLORS.inkText} />
            </Pressable>
          </View>

          <Text style={s.heroSub}>
            {user.role_name} · here is what is happening in the factory today.
          </Text>

          {tiles.length > 0 && (
            <View style={[s.tiles, isPhone && { marginHorizontal: -4 }]}>
              {tiles.map(([icon, label, value]) => (
                <View
                  key={label}
                  style={{
                    width: isPhone ? '50%' : '25%',
                    padding: isPhone ? 4 : 6
                  }}
                >
                  <View style={s.tile}>
                    <View style={s.tileIcon}>
                      <MCI name={icon} size={18} color={COLORS.accent} />
                    </View>
                    <Text style={s.tileValue} numberOfLines={1}>
                      {value}
                    </Text>
                    <Text style={s.tileLabel} numberOfLines={1}>
                      {label} today
                    </Text>
                  </View>
                </View>
              ))}
            </View>
          )}
        </LinearGradient>

        <View style={{ paddingHorizontal: pad, paddingTop: 18 }}>
          {/* Main Dashboard: every section reads live data from the backend (see screens/dashboard) */}
          <MainDashboard navigation={navigation} />

          {/* Phone only module list */}
          {isPhone && groups.map((g, gi) => (
            <View key={g.title}>
              <FadeIn delay={gi * 80} from={10}>
                <View style={s.secRow}>
                  <View style={[
                    s.secIcon,
                    { backgroundColor: `${g.color}1A` }
                  ]}>
                    <MCI name={g.icon} size={19} color={g.color} />
                  </View>
                  <Text style={s.secTitle} numberOfLines={1}>
                    {g.title}
                  </Text>
                </View>
              </FadeIn>

              <View style={[
                s.grid,
                { marginHorizontal: -gutter / 2 }
              ]}>
                {g.items.map((it, i) => (
                  <View
                    key={it.module}
                    style={{
                      width: `${100 / cols}%`,
                      padding: gutter / 2
                    }}
                  >
                    <FeatureCard
                      compact
                      delay={gi * 90 + i * 60}
                      title={it.label}
                      caption={caption(it)}
                      icon={ICON[it.module]}
                      color={g.color}
                      ready={!!it.screen}
                      onPress={() => openModule(it)}
                    />
                  </View>
                ))}
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: COLORS.bg
  },

  hero: {
    padding: 24,
    paddingBottom: 22,
    overflow: 'hidden'
  },

  heroGlow: {
    position: 'absolute',
    right: -60,
    top: -140,
    width: 380,
    height: 380,
    borderRadius: 190,
    backgroundColor: 'rgba(233,162,31,0.10)',
    ...(Platform.OS === 'web' ? { filter: 'blur(60px)' } : null)
  },

  heroGlow2: {
    position: 'absolute',
    left: '30%',
    bottom: -200,
    width: 340,
    height: 340,
    borderRadius: 170,
    backgroundColor: 'rgba(184,38,26,0.20)',
    ...(Platform.OS === 'web' ? { filter: 'blur(70px)' } : null)
  },

  heroTop: {
    flexDirection: 'row',
    alignItems: 'center'
  },

  mLogo: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12
  },

  heroDate: {
    color: COLORS.accent,
    fontSize: 12.5,
    fontWeight: '700',
    letterSpacing: 0.4,
    textTransform: 'uppercase'
  },

  heroTitle: {
    fontFamily: FONT.display,
    color: '#fff',
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.8,
    marginTop: 4
  },

  heroSub: {
    color: 'rgba(255,255,255,0.66)',
    fontSize: 14,
    marginTop: 6
  },

  logoutBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
    justifyContent: 'center'
  },

  tiles: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    marginTop: 18,
    marginHorizontal: -6
  },

  tile: {
    borderRadius: 14,
    padding: 14,
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)'
  },

  tileIcon: {
    width: 32,
    height: 32,
    borderRadius: 9,
    backgroundColor: 'rgba(233,162,31,0.14)',
    alignItems: 'center',
    justifyContent: 'center'
  },

  tileValue: {
    fontFamily: FONT.display,
    color: '#fff',
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.6,
    marginTop: 10,
    fontVariant: ['tabular-nums']
  },

  tileLabel: {
    color: 'rgba(255,255,255,0.6)',
    fontSize: 12.5,
    fontWeight: '500',
    marginTop: 2
  },

  card: {
    backgroundColor: '#fff',
    borderRadius: 16,
    padding: 18,
    borderWidth: 1,
    borderColor: COLORS.border
  },

  cardHead: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 14
  },

  cardIcon: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: COLORS.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10
  },

  cardTitle: {
    fontFamily: FONT.display,
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
    letterSpacing: -0.2
  },

  link: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.primary
  },

  attGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    margin: -4
  },

  att: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.line,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
    backgroundColor: '#fff'
  },

  attIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 11
  },

  attLabel: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.textSoft
  },

  attNum: {
    fontFamily: FONT.display,
    fontSize: 19,
    fontWeight: '800',
    color: COLORS.text,
    marginHorizontal: 6,
    fontVariant: ['tabular-nums']
  },

  moneyGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    borderWidth: 1,
    borderColor: COLORS.line,
    borderRadius: 12,
    overflow: 'hidden'
  },

  moneyCell: {
    padding: 12,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: COLORS.line
  },

  moneyLabel: {
    fontSize: 12,
    color: COLORS.grey,
    fontWeight: '600',
    marginLeft: 6,
    flex: 1
  },

  moneyValue: {
    fontFamily: FONT.display,
    fontSize: 20,
    fontWeight: '800',
    color: COLORS.text,
    marginTop: 6,
    letterSpacing: -0.4,
    fontVariant: ['tabular-nums']
  },

  legend: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 8
  },

  legendDot: {
    width: 9,
    height: 9,
    borderRadius: 3,
    marginRight: 6
  },

  legendText: {
    fontSize: 12,
    color: COLORS.grey,
    fontWeight: '600'
  },

  chart: {
    height: 130,
    flexDirection: 'row',
    alignItems: 'flex-end',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border
  },

  gridLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: COLORS.line
  },

  barCol: {
    flex: 1,
    height: '100%',
    justifyContent: 'flex-end',
    alignItems: 'center'
  },

  barPair: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    height: '100%'
  },

  bar: {
    width: 14,
    marginHorizontal: 2,
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
    minHeight: 2
  },

  barLabel: {
    flex: 1,
    textAlign: 'center',
    fontSize: 11.5,
    color: COLORS.grey,
    marginTop: 6,
    fontWeight: '600'
  },

  flow: {
    alignItems: 'center',
    flexGrow: 1,
    justifyContent: 'space-between'
  },

  step: {
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'transparent',
    minWidth: 104
  },

  stepIcon: {
    width: 50,
    height: 50,
    borderRadius: 15,
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1,
    borderColor: COLORS.primary100,
    alignItems: 'center',
    justifyContent: 'center'
  },

  stepNo: {
    fontSize: 10.5,
    fontWeight: '700',
    color: COLORS.greyLight,
    letterSpacing: 0.8,
    marginTop: 8
  },

  stepName: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
    marginTop: 1
  },

  stepLine: {
    paddingHorizontal: 2
  },

  flowFoot: {
    flexDirection: 'row',
    marginTop: 10,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: COLORS.line
  },

  thead: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface2,
    borderRadius: 8,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderWidth: 1,
    borderColor: COLORS.line
  },

  th: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.grey,
    letterSpacing: 0.5,
    textTransform: 'uppercase'
  },

  trow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line,
    borderRadius: 6
  },

  mRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line
  },

  td: {
    fontSize: 13.5,
    color: COLORS.textSoft,
    fontWeight: '500'
  },

  tdStrong: {
    fontSize: 13.5,
    color: COLORS.text,
    fontWeight: '700'
  },

  tdSub: {
    fontSize: 12.5,
    color: COLORS.grey,
    marginTop: 2
  },

  stockRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.line
  },

  stockDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 10
  },

  empty: {
    textAlign: 'center',
    color: COLORS.grey,
    paddingVertical: 16,
    fontSize: 13
  },

  secRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 24,
    marginBottom: 8
  },

  secIcon: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10
  },

  secTitle: {
    fontFamily: FONT.display,
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.text,
    flexShrink: 1
  },

  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap'
  }
});
