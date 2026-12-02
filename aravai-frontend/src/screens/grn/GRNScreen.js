import React, { useCallback, useRef, useState } from 'react';
import { View, RefreshControl, ScrollView, Pressable, StyleSheet } from 'react-native';
import { ActivityIndicator, Text } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useFocusEffect } from '@react-navigation/native';
import { useAuth } from '../../AuthContext';
import { useUi } from '../../ui';
import usePagedList from '../../hooks/usePagedList';
import useDebounce from '../../hooks/useDebounce';
import Container from '../../components/Container';
import PageToolbar from '../../components/PageToolbar';
import LoadingView from '../../components/LoadingView';
import EmptyView from '../../components/EmptyView';
import Badge from '../../components/Badge';
import GRNFormModal from '../../components/GRNFormModal';
import GRNDetailModal, { QC_TONE, QC_LABEL } from '../../components/GRNDetailModal';
import { COLORS, fmt } from '../../theme';

const HEAD = ['#F1F5F9', '#F1F5F9'];
const TABS = [['', 'All GRNs'], ['PENDING_PO', 'Awaiting goods'], ['ACCEPTED', 'Accepted'], ['PARTIAL', 'Partly rejected'], ['REJECTED', 'Rejected']];
const GRN_COLS = [['S.NO', 0.5], ['GRN No', 1.3], ['PO No', 1.2], ['Vendor', 1.6], ['Invoice', 1.2], ['Date', 1], ['Received', 0.9], ['Accepted', 0.9], ['Rejected', 0.9], ['Status', 1.4], ['Action', 1]];
const PO_COLS = [['S.NO', 0.5], ['PO No', 1.3], ['Vendor', 1.8], ['Indent', 1.2], ['PO date', 1], ['Expected', 1], ['Action', 1.2]];

function ActBtn({ icon, label, color, onPress }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [t.act, { borderColor: color }, pressed && { opacity: 0.6 }]}>
      <MCI name={icon} size={14} color={color} /><Text style={[t.actText, { color }]}>{label}</Text>
    </Pressable>
  );
}

// Purchase Order -> GRN -> Material Stock
export default function GRNScreen() {
  const { can } = useAuth();
  const { toast } = useUi();
  const canCreate = can('grn', 'create');
  const [tab, setTab] = useState('');
  const [search, setSearch] = useState('');
  const dSearch = useDebounce(search, 400);
  const [form, setForm] = useState(null);       // null = closed, { poId } = open (poId may be undefined)
  const [openId, setOpenId] = useState(null);
  const pending = tab === 'PENDING_PO';

  const list = usePagedList(pending ? '/grn/purchase-orders' : '/grn', pending ? { search: dSearch || undefined } : { status: tab || undefined, search: dSearch || undefined });
  const first = useRef(true);
  useFocusEffect(useCallback(() => {
    if (first.current) { first.current = false; return; }
    list.silentReload();
  }, [list.silentReload]));   // eslint-disable-line react-hooks/exhaustive-deps

  const sum = (!pending && list.summary) || {};
  return (
    <View style={s.wrap}>
      <PageToolbar icon="package-down" title="GRN" count={list.total} noun={pending ? 'purchase order' : 'GRN'}
        subtitle={pending ? 'Purchase orders still waiting for goods' : `Goods received against purchase orders${sum.count ? ` · ${fmt(sum.accepted_qty)} accepted, ${fmt(sum.rejected_qty)} rejected in total` : ''}`}
        search={search} onSearch={setSearch} placeholder={pending ? 'Search PO / vendor / indent' : 'Search GRN / PO / invoice / vendor'}
        addLabel="New GRN" onAdd={canCreate ? () => setForm({}) : null} />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={s.tabs} contentContainerStyle={{ paddingHorizontal: 16 }}>
        {TABS.map(([key, label]) => (
          <Pressable key={key || 'all'} onPress={() => setTab(key)} style={[s.tab, tab === key && s.tabOn]}>
            <Text style={[s.tabText, tab === key && { color: '#fff' }]}>{label}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <Container fill>
        {list.loading ? <LoadingView /> : list.error && !list.items.length ? (
          <EmptyView error={list.error} onRetry={list.reload} />
        ) : (
          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16 }}
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={list.refresh} colors={[COLORS.primary]} />}>
            {pending
              ? <PendingTable rows={list.items} canCreate={canCreate} onReceive={(r) => setForm({ poId: r.id })} />
              : <GrnTable rows={list.items} onView={setOpenId} hasMore={list.hasMore} loadingMore={list.loadingMore} onMore={list.loadMore} />}
          </ScrollView>
        )}
      </Container>

      <GRNFormModal visible={!!form} poId={form && form.poId} onDismiss={() => setForm(null)}
        onSaved={(d) => { setForm(null); list.reload(); toast(`${d.grn.grn_no} saved - accepted quantity added to stock`); }} />
      <GRNDetailModal visible={!!openId} id={openId} onDismiss={() => setOpenId(null)} />
    </View>
  );
}

function GrnTable({ rows, onView, hasMore, loadingMore, onMore }) {
  const cell = (n) => ({ flex: GRN_COLS[n][1], paddingHorizontal: 4 });
  return (
    <View style={t.panel}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, minWidth: '100%' }}>
        <View style={{ flex: 1, minWidth: 1080 }}>
          <LinearGradient colors={HEAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={t.head}>
            {GRN_COLS.map(([label], n) => <Text key={label} style={[t.th, cell(n)]}>{label}</Text>)}
          </LinearGradient>
          {rows.length === 0 ? (
            <View style={t.empty}><MCI name="package-variant" size={30} color="#94A3B8" /><Text style={t.emptyText}>No GRN found</Text></View>
          ) : rows.map((r, i) => (
            <View key={r.id} style={[t.row, i % 2 === 1 && { backgroundColor: '#FAFBFC' }]}>
              <Text style={[t.td, cell(0), { color: '#94A3B8' }]}>{i + 1}</Text>
              <Text style={[t.td, cell(1), { fontWeight: '800', color: '#0F172A' }]}>{r.grn_no}</Text>
              <Text style={[t.td, cell(2)]}>{r.po_no}</Text>
              <Text style={[t.td, cell(3)]}>{r.vendor_name}</Text>
              <Text style={[t.td, cell(4)]}>{r.invoice_no}</Text>
              <Text style={[t.td, cell(5)]}>{r.delivery_date}</Text>
              <Text style={[t.td, cell(6)]}>{fmt(r.received_qty)}</Text>
              <Text style={[t.td, cell(7), { color: COLORS.ok, fontWeight: '800' }]}>{fmt(r.accepted_qty)}</Text>
              <Text style={[t.td, cell(8), { color: r.rejected_qty > 0 ? COLORS.danger : COLORS.grey, fontWeight: '800' }]}>{fmt(r.rejected_qty)}</Text>
              <View style={[cell(9), { alignItems: 'flex-start' }]}><Badge tone={QC_TONE[r.qc_status] || 'grey'} text={QC_LABEL[r.qc_status] || r.qc_status} /></View>
              <View style={[cell(10), { flexDirection: 'row', flexWrap: 'wrap' }]}>
                <ActBtn icon="eye-outline" label="View" color="#475569" onPress={() => onView(r.id)} />
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
      {hasMore && (
        <Pressable onPress={onMore} style={t.more}>
          {loadingMore ? <ActivityIndicator color={COLORS.primary} /> : <Text style={{ fontWeight: '800', color: COLORS.primary }}>Load more</Text>}
        </Pressable>
      )}
    </View>
  );
}

// open purchase orders that still have a pending quantity: "Receive" opens the GRN form with that PO chosen
function PendingTable({ rows, canCreate, onReceive }) {
  const cell = (n) => ({ flex: PO_COLS[n][1], paddingHorizontal: 4 });
  return (
    <View style={t.panel}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, minWidth: '100%' }}>
        <View style={{ flex: 1, minWidth: 820 }}>
          <LinearGradient colors={HEAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={t.head}>
            {PO_COLS.map(([label], n) => <Text key={label} style={[t.th, cell(n)]}>{label}</Text>)}
          </LinearGradient>
          {rows.length === 0 ? (
            <View style={t.empty}><MCI name="check-circle-outline" size={30} color="#94A3B8" /><Text style={t.emptyText}>No purchase order is waiting for goods</Text></View>
          ) : rows.map((r, i) => (
            <View key={r.id} style={[t.row, i % 2 === 1 && { backgroundColor: '#FAFBFC' }]}>
              <Text style={[t.td, cell(0), { color: '#94A3B8' }]}>{i + 1}</Text>
              <Text style={[t.td, cell(1), { fontWeight: '800', color: '#0F172A' }]}>{r.po_no}</Text>
              <Text style={[t.td, cell(2)]}>{r.vendor_name}</Text>
              <Text style={[t.td, cell(3)]}>{r.indent_no}</Text>
              <Text style={[t.td, cell(4)]}>{r.po_date}</Text>
              <Text style={[t.td, cell(5)]}>{r.delivery_date || '-'}</Text>
              <View style={[cell(6), { flexDirection: 'row' }]}>
                {canCreate ? <ActBtn icon="package-down" label="Receive" color={COLORS.green} onPress={() => onReceive(r)} /> : <Text style={t.td}>-</Text>}
              </View>
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

const t = StyleSheet.create({
  panel: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: '#E5E7EB', padding: 14, overflow: 'hidden', shadowColor: '#0F172A', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  head: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, paddingVertical: 13, paddingHorizontal: 10 },
  th: { fontSize: 11.5, fontWeight: '800', color: '#475569', letterSpacing: 0.8, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: '#EEF2F7' },
  td: { fontSize: 13.5, fontWeight: '500', color: '#334155' },
  more: { alignItems: 'center', paddingVertical: 14 },
  empty: { alignItems: 'center', paddingVertical: 36 },
  emptyText: { color: '#94A3B8', fontWeight: '600', marginTop: 8 },
  act: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, marginRight: 8, marginVertical: 2, backgroundColor: '#fff' },
  actText: { fontSize: 12, fontWeight: '800', marginLeft: 4 },
});

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#F8FAFC' },
  tabs: { flexGrow: 0, paddingVertical: 12 },
  tab: { paddingHorizontal: 18, paddingVertical: 9, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E5E7EB', marginRight: 8 },
  tabOn: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  tabText: { fontWeight: '700', fontSize: 13, color: '#475569' },
});
