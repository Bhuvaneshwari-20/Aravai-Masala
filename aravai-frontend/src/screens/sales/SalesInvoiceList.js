import React, { useEffect, useRef, useState } from 'react';
import { View, TextInput, Pressable, StyleSheet } from 'react-native';
import { Text, ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import api, { errMsg } from '../../api';
import { useAuth } from '../../AuthContext';
import { useUi } from '../../ui';
import Badge from '../../components/Badge';
import LoadingView from '../../components/LoadingView';
import EmptyView from '../../components/EmptyView';
import SalesDetailModal from '../../components/SalesDetailModal';
import usePagedList from '../../hooks/usePagedList';
import useDebounce from '../../hooks/useDebounce';
import useLayout from '../../hooks/useLayout';
import printInvoice from './printInvoice';
import { COLORS, SHADOW, fmt, money } from '../../theme';

// Invoice list of "New Sales Entry" - same look as the Batch list:
//   [ Search invoice no / customer ]                          [ + Add Invoice ]
//   S.No | Invoice No. | Customer | Qty | Date | Amount | Status | View / Print
// GET /sales?search&page&limit -> { items, total, total_pages }   (same API as Sales History)
const dmy = (d) => { if (!d) return '-'; const [y, m, x] = String(d).slice(0, 10).split('-'); return `${x}-${m}-${y}`; };
const pill = (r) => (r.status === 'CANCELLED' ? ['danger', 'Cancelled'] : ['ok', 'Active']);

const COL = {
  idx: { width: 60 }, no: { flex: 1.3 }, cust: { flex: 1.8 }, qty: { flex: 1 }, date: { flex: 1 }, amt: { flex: 1.1 }, st: { flex: 1 },
  act: { width: 100, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' },
};

export default function SalesInvoiceList({ onAdd, refreshKey = 0, active = true, search: extSearch, hideBar }) {
  const { can } = useAuth();
  const { toast } = useUi();
  const { isWide } = useLayout();
  const [ownSearch, setSearch] = useState('');
  const search = extSearch !== undefined ? extSearch : ownSearch;   // the page header can drive the search
  const [focus, setFocus] = useState(false);
  const [viewId, setViewId] = useState(null);
  const dSearch = useDebounce(search, 400);
  const list = usePagedList('/sales', { search: dSearch || undefined });

  // reload when the Add Invoice window closes / when this tab is shown again
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    if (active) list.silentReload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey, active]);

  const printOne = async (id) => {
    try { if (!(await printInvoice(id))) toast('Printing is available in the web app'); } catch (e) { toast(errMsg(e)); }
  };

  // the server filters by `search`; this keeps the search working even if it ignores it
  const term = dSearch.trim().toLowerCase();
  const rows = list.items.filter((r) => !term || String(r.invoice_no || '').toLowerCase().includes(term) || String(r.customer_name || '').toLowerCase().includes(term));
  const canAdd = can('sales_entry', 'create');

  return (
    <View>
      {/* search + add (hidden when the page header already shows them) */}
      {!hideBar && <View style={s.bar}>
        <View style={[s.search, focus && { borderColor: COLORS.primary }, isWide ? { width: 440 } : { flex: 1 }]}>
          <MCI name="magnify" size={19} color={focus ? COLORS.primary : COLORS.grey} />
          <TextInput value={search} onChangeText={setSearch} placeholder="Search invoice no / customer" placeholderTextColor="#9AAAA0"
            autoCapitalize="none" autoCorrect={false} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} style={s.input} />
          {!!search && <Pressable onPress={() => setSearch('')} hitSlop={10}><MCI name="close-circle" size={17} color={COLORS.grey} /></Pressable>}
        </View>
        {canAdd && (
          <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="Add Invoice"
            style={({ pressed }) => [s.add, SHADOW.sm, { opacity: pressed ? 0.85 : 1 }, !isWide && { marginLeft: 10 }]}>
            <MCI name="plus" size={19} color="#fff" />
            <Text style={s.addText}>Add Invoice</Text>
          </Pressable>
        )}
      </View>}

      {list.loading ? <LoadingView /> : list.error && !list.items.length ? <EmptyView error={list.error} onRetry={list.reload} /> : (
        <View style={[s.table, SHADOW.sm]}>
          {isWide && (
            <View style={[s.row, s.head]}>
              <Text style={[s.th, COL.idx]}>S.No</Text>
              <Text style={[s.th, COL.no]}>Invoice No.</Text>
              <Text style={[s.th, COL.cust]}>Customer</Text>
              <Text style={[s.th, COL.qty]}>Qty</Text>
              <Text style={[s.th, COL.date]}>Date</Text>
              <Text style={[s.th, COL.amt]}>Amount</Text>
              <Text style={[s.th, COL.st]}>Status</Text>
              <Text style={[s.th, { width: 100, textAlign: 'right', paddingRight: 0 }]}>View / Print</Text>
            </View>
          )}

          {rows.length === 0 && <EmptyView icon="🧾" message={term ? 'No invoice matches your search' : 'No invoices yet. Tap "Add Invoice" to create one.'} />}

          {rows.map((r, i) => {
            const [tone, label] = pill(r);
            const actions = (
              <View style={isWide ? COL.act : s.actPhone}>
                <Pressable onPress={() => setViewId(r.id)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`View invoice ${r.invoice_no}`} style={s.eye}>
                  <MCI name="eye-outline" size={18} color={COLORS.primary} />
                </Pressable>
                <Pressable onPress={() => printOne(r.id)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Print invoice ${r.invoice_no}`} style={s.print}>
                  <MCI name="printer-outline" size={18} color={COLORS.textSoft} />
                </Pressable>
              </View>
            );
            return isWide ? (
              <Pressable key={r.id} onPress={() => setViewId(r.id)} style={({ hovered }) => [s.row, s.body, hovered && { backgroundColor: '#FDF8F3' }]}>
                <Text style={[s.idx, COL.idx]}>{i + 1}</Text>
                <View style={COL.no}><Text style={s.no} numberOfLines={1}>{r.invoice_no}</Text></View>
                <View style={[COL.cust, { paddingRight: 10 }]}><Text style={s.cell} numberOfLines={1}>{r.customer_name}</Text></View>
                <View style={COL.qty}><Text style={s.cell} numberOfLines={1}>{fmt(r.total_packs)} packs</Text></View>
                <View style={COL.date}><Text style={s.cell} numberOfLines={1}>{dmy(r.sale_date)}</Text></View>
                <View style={COL.amt}><Text style={[s.cell, { fontWeight: '800', color: COLORS.text }]} numberOfLines={1}>{money(r.total_amount)}</Text></View>
                <View style={COL.st}><Badge tone={tone} text={label} /></View>
                {actions}
              </Pressable>
            ) : (
              <Pressable key={r.id} onPress={() => setViewId(r.id)} style={[s.card, i === rows.length - 1 && { borderBottomWidth: 0 }]}>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <View style={s.cardTop}>
                    <Text style={s.no} numberOfLines={1}>{r.invoice_no}</Text>
                    <Badge tone={tone} text={label} style={{ marginLeft: 8 }} />
                  </View>
                  <Text style={[s.cell, { marginTop: 3 }]} numberOfLines={1}>{r.customer_name}</Text>
                  <Text style={[s.cell, { marginTop: 2 }]} numberOfLines={1}>{`${dmy(r.sale_date)}  •  ${fmt(r.total_packs)} packs  •  ${money(r.total_amount)}`}</Text>
                </View>
                {actions}
              </Pressable>
            );
          })}

          {list.hasMore && (
            <Pressable onPress={list.loadMore} disabled={list.loadingMore} style={s.more}>
              {list.loadingMore ? <ActivityIndicator color={COLORS.primary} /> : <Text style={s.moreText}>{`Load more  (${rows.length} of ${fmt(list.total)})`}</Text>}
            </Pressable>
          )}
        </View>
      )}

      <SalesDetailModal visible={viewId !== null} id={viewId} onDismiss={() => setViewId(null)} />
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 },
  search: { flexDirection: 'row', alignItems: 'center', height: 46, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1.5, borderColor: COLORS.border, paddingHorizontal: 13 },
  input: { flex: 1, marginLeft: 9, fontSize: 14.5, color: COLORS.text, outlineStyle: 'none', minWidth: 0 },
  add: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 46, borderRadius: 14, paddingHorizontal: 18, minWidth: 46, backgroundColor: COLORS.primary },
  addText: { color: '#fff', fontWeight: '800', marginLeft: 6, fontSize: 14.5 },

  table: { backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: COLORS.border, overflow: 'hidden', marginBottom: 20 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18 },
  head: { height: 44, backgroundColor: '#FBF8F4', borderBottomWidth: 1, borderBottomColor: COLORS.border },
  body: { minHeight: 56, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  th: { fontSize: 13, fontWeight: '800', color: COLORS.text, paddingRight: 12 },
  idx: { fontSize: 13, fontWeight: '700', color: COLORS.textSoft },
  no: { fontSize: 14.5, fontWeight: '800', color: COLORS.text, flexShrink: 1 },
  cell: { fontSize: 14, fontWeight: '600', color: COLORS.textSoft },
  eye: { width: 34, height: 34, borderRadius: 17, backgroundColor: COLORS.primarySoft, alignItems: 'center', justifyContent: 'center' },
  print: { width: 34, height: 34, borderRadius: 17, backgroundColor: COLORS.greyBg, alignItems: 'center', justifyContent: 'center', marginLeft: 8 },

  card: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  cardTop: { flexDirection: 'row', alignItems: 'center' },
  actPhone: { flexDirection: 'row', alignItems: 'center', marginLeft: 8 },
  more: { alignItems: 'center', justifyContent: 'center', height: 48, borderTopWidth: 1, borderTopColor: COLORS.line },
  moreText: { color: COLORS.primary, fontWeight: '800', fontSize: 14 },
});