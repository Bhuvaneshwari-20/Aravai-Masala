import React, { useCallback, useEffect, useState } from 'react';
import { View, ScrollView, StyleSheet, TextInput } from 'react-native';
import { Text, Button } from 'react-native-paper';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import api, { errMsg } from '../../api';
import { useAuth } from '../../AuthContext';
import { useUi } from '../../ui';
import useDebounce from '../../hooks/useDebounce';
import Container from '../../components/Container';
import PageToolbar from '../../components/PageToolbar';
import FilterChips from '../../components/FilterChips';
import LoadingView from '../../components/LoadingView';
import SelectField from '../../components/SelectField';
import ModalShell from '../../components/ModalShell';
import ConfirmDialog from '../../components/ConfirmDialog';
import { COLORS, fmt } from '../../theme';
import { printPOs } from './printPO';
import { StatusTabs, StatusBadge, ActBtn, HEAD_LIGHT, lt } from './listUi';

const HEAD = ['#7F1212', '#B01E1E', '#D1451F'];
const money = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
const COLS = [
  { label: 'Material', flex: 2 }, { label: 'Qty', flex: 0.9, right: true }, { label: 'Unit price', flex: 1, right: true },
  { label: 'Disc %', flex: 0.7, right: true }, { label: 'GST %', flex: 0.7, right: true }, { label: 'Amount', flex: 1, right: true },
  { label: 'Subject', flex: 2 }, { label: 'Advance', flex: 1 },
];
const cell = (c) => ({ flex: c.flex, paddingHorizontal: 4 });
const ST = {
  PENDING: { label: 'Pending Approval', fg: '#B45309', bg: '#FEF3C7' },
  APPROVED: { label: 'Approved', fg: '#15803D', bg: '#DCFCE7' },
  REJECTED: { label: 'Rejected', fg: '#DC2626', bg: '#FEE2E2' },
  OPEN: { label: 'Open', fg: '#15803D', bg: '#DCFCE7' },
  CANCELLED: { label: 'Cancelled', fg: '#6B7280', bg: '#F3F4F6' },
};

const Pill = ({ status }) => {
  const t = ST[status] || ST.PENDING;

  return (
    <View style={[s.pill, { backgroundColor: t.bg }]}>
      <Text style={[s.pillText, { color: t.fg }]}>
        {t.label}
      </Text>
    </View>
  );
};
const StepHead = ({ n, title, sub }) => (
  <View style={s.stepHead}>
    <View style={s.stepNo}><Text style={s.stepNoText}>{n}</Text></View>
    <View style={{ flex: 1 }}><Text style={s.stepTitle}>{title}</Text><Text style={s.stepSub}>{sub}</Text></View>
  </View>
);

/* ------------------------------------------------ Add PO (one PO per awarded vendor) */
function AddPO({ onSaved }) {
  const { toast } = useUi();
  const [quos, setQuos] = useState(null);
  const [sel, setSel] = useState(null);          // "quotationId:vendorId"
  const [d, setD] = useState(null);
  const [rows, setRows] = useState({});          // indent_item_id -> { subject, advance }
  const [delivery, setDelivery] = useState('');
  const [terms, setTerms] = useState('');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  useEffect(() => { api.get('/purchase-orders/quotations').then((r) => setQuos(r.data.data.items)).catch((e) => { setQuos([]); setErr(errMsg(e)); }); }, []);
  useEffect(() => {
    if (!sel) { setD(null); return; }
    setErr(''); setD(null);
    const [qn, vn] = String(sel).split(':');
    api.get(`/purchase-orders/quotations/${qn}`, { params: { vendor_id: vn } }).then((r) => {
      const x = r.data.data; setD(x); setTerms(x.quotation.terms || '');
      setDelivery(new Date(Date.now() + (Number(x.vendor.delivery_days) || 0) * 86400000).toISOString().slice(0, 10));
      setRows(Object.fromEntries(x.items.map((it) => [it.indent_item_id, { subject: `Supply of ${it.material_name}`, advance: '' }])));
    }).catch((e) => setErr(errMsg(e)));
  }, [sel]);

  const setRow = (id, patch) => setRows((r) => ({ ...r, [id]: { ...r[id], ...patch } }));

  // the advance of a line cannot be more than the amount of that line
  const advanceError = (it) => {
    const advance = Number(rows[it.indent_item_id]?.advance || 0);
    const maxAdvance = Number(it.net_amount || 0);
    if (advance < 0) return 'Advance cannot be negative';
    if (advance > maxAdvance) return `Maximum advance allowed: ${money(maxAdvance)}`;
    return '';
  };
  const hasAdvanceError = !!(d && d.items && d.items.some((it) => advanceError(it)));

  const reload = () => api.get('/purchase-orders/quotations').then((r) => setQuos(r.data.data.items)).catch(() => {});
  const save = async () => {
    setErr(''); setSaving(true);
    try {
      const [qn, vn] = String(sel).split(':');
      const r = await api.post('/purchase-orders', {
        quotation_id: Number(qn), vendor_id: Number(vn), delivery_date: delivery, terms,
        items: d.items.map((it) => ({ indent_item_id: it.indent_item_id, ...rows[it.indent_item_id] })),
      });
      toast(`${r.data.data.po.po_no} saved`); setSel(null); reload(); onSaved();
    } catch (e) { setErr(errMsg(e)); }
    setSaving(false);
  };

  if (!quos) return <LoadingView />;
  const opts = quos.map((q) => ({ value: `${q.quotation_id}:${q.vendor_id}`, label: `${q.quotation_no} · ${q.indent_no} · ${q.vendor_name}` }));
  const gross = d ? d.items.reduce((t, i) => t + i.total_amount, 0) : 0;
  const net = d ? d.items.reduce((t, i) => t + i.net_amount, 0) + d.freight : 0;

  return (
    <ScrollView contentContainerStyle={{ padding: 12, paddingBottom: 60 }}>
      <View style={s.panel}>
        <StepHead n="1" title="Approved quotation" sub="One entry per awarded vendor that does not have a purchase order yet" />
<View style={s.selectWrapper}>
  <SelectField
    label="Quotation / vendor *"
    value={sel}
    options={opts}
    onChange={setSel}
  />
</View>
        {!quos.length && <Text style={s.muted}>No approved quotation is waiting for a purchase order.</Text>}
      </View>
      {!!err && <Text style={s.err}>{err}</Text>}
      {sel && !d && !err && <LoadingView />}
      {d && (<>
        <View style={s.panel}>
          <StepHead n="2" title="Materials & vendor" sub="Only the materials awarded to this vendor, at the approved prices" />
          <Text style={s.vendor}>{d.vendor.vendor_name} <Text style={s.mfLabel}>({d.vendor.vendor_code})</Text></Text>

<ScrollView horizontal showsHorizontalScrollIndicator={false}>
  <View style={{ minWidth: 900, flex: 1 }}>
    {/* Table Header */}
    <View style={s.poTableHead}>
      {COLS.map((c) => (
        <Text
          key={c.label}
          style={[
            s.poTh,
            cell(c),
            { textAlign: c.right ? 'right' : 'left' },
          ]}
        >
          {c.label}
        </Text>
      ))}
    </View>

    {/* Table Rows */}
    {d.items.map((it, i) => {
      const advErr = advanceError(it);

      return (
        <View
          key={it.indent_item_id}
          style={[
            s.poTableRow,
            i % 2 === 1 && { backgroundColor: '#FAFBFC' },
          ]}
        >
          <Text style={[
            s.poTd,
            cell(COLS[0]),
            { fontWeight: '800', color: '#0F172A' },
          ]}>
            {it.material_name}
          </Text>

          <Text style={[s.poTd, cell(COLS[1]), { textAlign: 'right' }]}>
            {fmt(it.qty)} {it.unit}
          </Text>

          <Text style={[s.poTd, cell(COLS[2]), { textAlign: 'right' }]}>
            {money(it.unit_price)}
          </Text>

          <Text style={[s.poTd, cell(COLS[3]), { textAlign: 'right' }]}>
            {it.disc_pct}
          </Text>

          <Text style={[s.poTd, cell(COLS[4]), { textAlign: 'right' }]}>
            {it.gst_pct}
          </Text>

          <Text style={[
            s.poTd,
            cell(COLS[5]),
            { textAlign: 'right', fontWeight: '800' },
          ]}>
            {money(it.net_amount)}
          </Text>

          <View style={cell(COLS[6])}>
            <TextInput
              value={rows[it.indent_item_id]?.subject || ''}
              onChangeText={(t) =>
                setRow(it.indent_item_id, { subject: t })
              }
              style={s.input}
            />
          </View>

          <View style={cell(COLS[7])}>
            <TextInput
              value={String(rows[it.indent_item_id]?.advance ?? '')}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={COLORS.grey}
              onChangeText={(t) =>
                setRow(it.indent_item_id, {
                  advance: t.replace(/[^0-9.]/g, ''),
                })
              }
              style={[
                s.input,
                !!advErr && {
                  borderColor: COLORS.danger,
                  borderWidth: 1.5,
                },
              ]}
            />

            {!!advErr && (
              <Text style={{
                color: COLORS.danger,
                fontSize: 10,
                marginTop: 4,
              }}>
                {advErr}
              </Text>
            )}
          </View>
        </View>
      );
    })}
  </View>
</ScrollView>
        </View>

        <View style={s.panel}>
          <StepHead n="3" title="Delivery & terms" sub={`${d.vendor.vendor_name} · ${d.vendor.grn_type === 'WITH_GRN' ? 'With GRN' : 'Without GRN'}`} />
          <Text style={s.mfLabel}>Delivery date (YYYY-MM-DD)</Text>
          <TextInput value={delivery} onChangeText={setDelivery} placeholder="2026-12-05" placeholderTextColor={COLORS.grey} style={[s.input, { maxWidth: 220, marginBottom: 12 }]} />
          <Text style={s.mfLabel}>Terms & conditions</Text>
          <TextInput value={terms} onChangeText={setTerms} multiline style={[s.input, { height: 90, paddingTop: 10, textAlignVertical: 'top' }]} />
        </View>

        <View style={s.panel}>
          <StepHead n="4" title="Summary" sub="Preview only - the server recomputes every amount when the order is saved" />
          <View style={s.sumCard}>
            <Text style={s.vendor}>{d.vendor.vendor_name}</Text>
            <Text style={s.sumNet}>{money(net)}</Text>
            <Text style={s.mfLabel}>Items {money(gross)} · freight {money(d.freight)} (net incl. GST)</Text>
          </View>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Button mode="contained" icon="send" buttonColor="#6D28D9" loading={saving} disabled={saving || hasAdvanceError} onPress={save} contentStyle={{ height: 46 }}>
            Save purchase order
          </Button>
        </View>
      </>)}
    </ScrollView>
  );
}

/* ------------------------------------------------ Purchase orders list + detail */
const KV = ({ k, v }) => (<View style={s.kv}><Text style={s.kvK}>{k}</Text><Text style={s.kvV}>{v}</Text></View>);

function PODetail({ id, canEdit, onDismiss, onChanged }) {
  const { toast } = useUi();
  const [d, setD] = useState(null);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => { setD(null); if (id) api.get(`/purchase-orders/${id}`).then((r) => setD(r.data.data)).catch((e) => toast(errMsg(e))); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  const cancel = async () => {
    setBusy(true);
    try { await api.post(`/purchase-orders/${id}/cancel`); setAsk(false); toast('Purchase order cancelled'); onChanged(); onDismiss(); }
    catch (e) { setAsk(false); toast(errMsg(e)); }
    setBusy(false);
  };
  const decidePO = async (action) => {
  setBusy(true);

  try {
    await api.post(`/purchase-orders/${id}/${action}`);

    toast(
      action === 'approve'
        ? 'Purchase order approved successfully'
        : 'Purchase order rejected successfully'
    );

    onChanged();
    onDismiss();
  } catch (e) {
    toast(errMsg(e));
  } finally {
    setBusy(false);
  }
};
  const printThis = (asPdf) => {
    if (!printPOs([d])) toast('Printing is available in the web version');
    else if (asPdf) toast('In the print window, choose "Save as PDF" as the destination');
  };
  const printAll = async () => {
    setBusy(true);
    try {
      const r = await api.get(`/purchase-orders/indent/${d.po.indent_id}`);
      if (!printPOs(r.data.data.items)) toast('Printing is available in the web version');
    } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  };
  const p = d && d.po;
  const terms = String((p && p.terms) || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const subjects = d ? [...new Set(d.items.map((i) => i.subject).filter(Boolean))].join('; ') : '';
  return (
    <>
      <ModalShell visible={!!id} onDismiss={onDismiss} icon="file-document-outline" maxWidth={900} title={p ? `PO ${p.po_no}` : 'Purchase order'}
        subtitle={p ? `${p.vendor_name} · Quotation ${p.quotation_no} · Indent ${p.indent_no}` : 'Loading...'}
        footer={(
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <Button mode="outlined" icon="file-pdf-box" textColor="#DC2626" style={s.fBtn} disabled={!d} onPress={() => printThis(true)}>Download PDF</Button>
            <Button mode="outlined" icon="printer" style={s.fBtn} disabled={!d || busy} onPress={printAll}>Print all POs of the indent</Button>

            {p && p.status === 'PENDING' && d?.can_approve && (
  <>
    <Button
      mode="contained"
      buttonColor="#15803D"
      icon="check"
      style={s.fBtn}
      loading={busy}
      disabled={busy}
      onPress={() => decidePO('approve')}
    >
      Approve
    </Button>

    <Button
      mode="contained"
      buttonColor="#DC2626"
      icon="close"
      style={s.fBtn}
      loading={busy}
      disabled={busy}
      onPress={() => decidePO('reject')}
    >
      Reject
    </Button>
  </>
)}
            {p && p.status === 'OPEN' && canEdit && <Button mode="outlined" textColor={COLORS.danger} style={s.fBtn} onPress={() => setAsk(true)}>Cancel PO</Button>}
            <Button mode="outlined" textColor={COLORS.text} style={s.fBtn} onPress={onDismiss}>Close</Button>
          </View>
        )}>
        {!d ? <LoadingView /> : (
          <View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
              <Pill status={p.status} />
              <View style={s.chip}><Text style={s.chipText}>{p.vendor_name}</Text></View>
              <View style={[s.chip, { backgroundColor: '#DBEAFE' }]}><Text style={[s.chipText, { color: '#1D4ED8' }]}>{p.grn_type === 'WITH_GRN' ? 'With GRN' : 'Without GRN'}</Text></View>
              <View style={{ flex: 1 }} />
              <Button compact icon="printer" onPress={() => printThis(false)}>Print</Button>
              <Button compact icon="file-pdf-box" textColor="#DC2626" onPress={() => printThis(true)}>PDF</Button>
            </View>
            <KV k="Quotation" v={p.quotation_no} />
            <KV k="Indent" v={p.indent_no} />
            {!!subjects && <KV k="Subject" v={subjects} />}
            <KV k="PO date" v={p.po_date} />
            <KV k="Delivery date" v={p.delivery_date || '-'} />
            <KV k="Created by" v={p.created_by_name || '-'} />

            <LinearGradient colors={HEAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={[s.tHead, { marginTop: 12 }]}>
              {['Material', 'Qty', 'Unit price', 'Disc %', 'GST %', 'Advance', 'Amount'].map((h, i) => <Text key={h} style={[s.th, { flex: i === 0 ? 2 : 1, textAlign: i === 0 ? 'left' : 'right' }]}>{h}</Text>)}
            </LinearGradient>
            {d.items.map((it) => (
              <View key={it.id} style={s.tRow}>
                <Text style={[s.td, { flex: 2, fontWeight: '800', color: '#222' }]}>{it.material_name}</Text>
                <Text style={[s.td, { flex: 1, textAlign: 'right' }]}>{fmt(it.qty)} {it.unit}</Text>
                <Text style={[s.td, { flex: 1, textAlign: 'right' }]}>{money(it.unit_price)}</Text>
                <Text style={[s.td, { flex: 1, textAlign: 'right' }]}>{it.disc_pct}</Text>
                <Text style={[s.td, { flex: 1, textAlign: 'right' }]}>{it.gst_pct}</Text>
                <Text style={[s.td, { flex: 1, textAlign: 'right' }]}>{money(it.advance)}</Text>
                <Text style={[s.td, { flex: 1, textAlign: 'right', fontWeight: '800' }]}>{money(it.net_amount)}</Text>
              </View>
            ))}
            <Text style={[s.bestSplit, { marginTop: 10, textAlign: 'right' }]}>Freight {money(p.freight)} · Total <Text style={{ color: '#16A34A' }}>{money(p.net_amount)}</Text></Text>

            {terms.length > 0 && (
              <View style={{ marginTop: 14 }}>
                <Text style={s.kvK}>TERMS</Text>
                {terms.map((t, i) => <Text key={i} style={[s.td, { paddingVertical: 2 }]}>{i + 1}. {t}</Text>)}
              </View>
            )}
          </View>
        )}
      </ModalShell>
      <ConfirmDialog visible={ask} busy={busy} title="Cancel this purchase order?" confirmText="Yes, cancel"
        message="This vendor's materials become available again for a new purchase order." onConfirm={cancel} onCancel={() => setAsk(false)} />
    </>
  );
}

const PCOLS = [['S.NO', 0.5], ['PO No', 1.2], ['Vendor', 1.4], ['Quotation', 1.2], ['PO date', 1], ['Net amount', 1], ['Status', 1], ['Action', 2.4]];

function POList({ search, tick, canEdit, onChanged }) {
  const { toast } = useUi();
  const [rows, setRows] = useState(null);
  const [status, setStatus] = useState('');
  const [openId, setOpenId] = useState(null);
const [canApprove, setCanApprove] = useState(false);
const load = useCallback(async () => {
  try {
    const r = await api.get('/purchase-orders', {
      params: {
        search: search || undefined,
        status: status || undefined
      }
    });

    setRows(r.data.data.items);
    setCanApprove(!!r.data.data.summary?.can_approve);
  } catch (e) {
    setRows([]);
    setCanApprove(false);
    toast(errMsg(e));
  }
}, [search, status]);
  useFocusEffect(useCallback(() => { load(); }, [load, tick]));

  const quickPrint = async (poId, asPdf) => {
    try {
      const r = await api.get(`/purchase-orders/${poId}`);
      if (!printPOs([r.data.data])) toast('Printing is available in the web version');
      else if (asPdf) toast('In the print window, choose "Save as PDF" as the destination');
    } catch (e) { toast(errMsg(e)); }
  };

  if (rows === null) return <LoadingView />;
  return (
    <ScrollView contentContainerStyle={{ padding: 12, paddingBottom: 40 }}>
<StatusTabs
  value={status}
  onChange={setStatus}
  tabs={[
    ['', 'All'],
    ['PENDING', 'Pending Approval'],
    ['APPROVED', 'Approved'],
    ['REJECTED', 'Rejected'],
    ['OPEN', 'Open'],
    ['CANCELLED', 'Cancelled']
  ]}
/>
      <View style={lt.panel}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, minWidth: '100%' }}>
          <View style={{ flex: 1, minWidth: 980 }}>
            <LinearGradient colors={HEAD_LIGHT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={lt.head}>
              {PCOLS.map(([label, f]) => <Text key={label} style={[lt.th, { flex: f, paddingHorizontal: 4 }]}>{label}</Text>)}
            </LinearGradient>
            {rows.length === 0 ? (
              <View style={lt.empty}><MCI name="clipboard-text-outline" size={30} color="#94A3B8" /><Text style={lt.emptyText}>No purchase order here</Text></View>
            ) : rows.map((r, i) => (
              <View key={r.id} style={[lt.row, i % 2 === 1 && { backgroundColor: '#FAFBFC' }]}>
                <Text style={[lt.td, { flex: PCOLS[0][1], paddingHorizontal: 4, color: '#94A3B8' }]}>{i + 1}</Text>
                <Text style={[lt.td, { flex: PCOLS[1][1], paddingHorizontal: 4, fontWeight: '800', color: '#0F172A' }]}>{r.po_no}</Text>
                <Text style={[lt.td, { flex: PCOLS[2][1], paddingHorizontal: 4 }]}>{r.vendor_name}</Text>
                <Text style={[lt.td, { flex: PCOLS[3][1], paddingHorizontal: 4 }]}>{r.quotation_no}</Text>
                <Text style={[lt.td, { flex: PCOLS[4][1], paddingHorizontal: 4 }]}>{r.po_date}</Text>
                <Text style={[lt.td, { flex: PCOLS[5][1], paddingHorizontal: 4 }]}>{money(r.net_amount)}</Text>
                <View style={{ flex: PCOLS[6][1], paddingHorizontal: 4, alignItems: 'flex-start' }}>
<StatusBadge
  text={r.status}
  tone={
    r.status === 'APPROVED' || r.status === 'OPEN'
      ? 'green'
      : r.status === 'PENDING'
        ? 'warning'
        : r.status === 'REJECTED'
          ? 'red'
          : 'grey'
  }
/>
                </View>
                <View style={{ flex: PCOLS[7][1], paddingHorizontal: 4, flexDirection: 'row', flexWrap: 'wrap' }}>
                  <ActBtn icon="eye-outline" label="View" onPress={() => setOpenId(r.id)} />
                  <ActBtn icon="file-pdf-box" label="PDF" color="#DC2626" onPress={() => quickPrint(r.id, true)} />
                  <ActBtn icon="printer" label="Print" onPress={() => quickPrint(r.id, false)} />
                </View>
              </View>
            ))}
          </View>
        </ScrollView>
      </View>
<PODetail
  id={openId}
  canEdit={canEdit}
  onDismiss={() => setOpenId(null)}
  onChanged={() => {
    load();
    onChanged();
  }}
/>    </ScrollView>
  );
}

/* ------------------------------------------------ screen */
export default function PurchaseOrderScreen() {
  const { can } = useAuth();
  const canCreate = can('po', 'create');
  const canEdit = can('po', 'edit');
  const [tab, setTab] = useState(canCreate ? 'add' : 'list');
  const [search, setSearch] = useState('');
  const dSearch = useDebounce(search, 400);
  const [tick, setTick] = useState(0);
  const tabs = canCreate ? [{ value: 'add', label: 'Add PO' }, { value: 'list', label: 'Purchase orders' }] : [{ value: 'list', label: 'Purchase orders' }];
  return (
    <View style={s.wrap}>
      <PageToolbar icon="file-document-outline" title="Purchase Order" subtitle="Raise a purchase order for each awarded vendor"
        search={search} onSearch={setSearch} placeholder="Search PO / quotation / vendor" />
      <Container><View style={{ paddingHorizontal: 23 }}><FilterChips options={tabs} value={tab} onChange={setTab} /></View></Container>
      <Container fill>
        {tab === 'add' && canCreate
          ? <AddPO key={tick} onSaved={() => { setTick((n) => n + 1); setTab('list'); }} />
          : <POList search={dSearch} tick={tick} canEdit={canEdit} onChanged={() => setTick((n) => n + 1)} />}
      </Container>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: COLORS.bg },
  panel: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: COLORS.border, padding: 14, marginBottom: 12, overflow: 'hidden' },
  stepHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  stepNo: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#EDE9FE', alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  stepNoText: { fontWeight: '900', color: '#6D28D9', fontSize: 14 },
  stepTitle: { fontSize: 16, fontWeight: '800', color: COLORS.text },
  stepSub: { fontSize: 12.5, fontWeight: '500', color: COLORS.grey },
  vendor: { fontSize: 15, fontWeight: '800', color: COLORS.text, marginBottom: 8 },
  mfLabel: { fontSize: 11.5, fontWeight: '700', color: COLORS.grey, marginBottom: 4 },
  input: { height: 40, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, paddingHorizontal: 10, fontSize: 13.5, color: COLORS.text, backgroundColor: '#fff', outlineStyle: 'none' },
  tHead: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, paddingVertical: 13, paddingHorizontal: 10 },
  th: { fontSize: 11.5, fontWeight: '800', color: '#fff', letterSpacing: 0.8, textTransform: 'uppercase', paddingHorizontal: 4 },
  tRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: '#F0ECF2' },
  td: { fontSize: 13.5, fontWeight: '600', color: '#3A3A4A', paddingHorizontal: 4 },
  muted: { textAlign: 'center', color: COLORS.grey, fontWeight: '600', padding: 18 },
  err: { color: COLORS.danger, fontWeight: '800', fontSize: 13, marginBottom: 10 },
  pill: { alignSelf: 'flex-start', paddingVertical: 3, paddingHorizontal: 10, borderRadius: 999 },
  pillText: { fontSize: 11.5, fontWeight: '800' },
  sumCard: { alignSelf: 'flex-start', minWidth: 240, borderWidth: 1.5, borderColor: COLORS.border, borderRadius: 14, padding: 12 },
  sumNet: { fontSize: 22, fontWeight: '800', color: '#6D28D9', marginVertical: 2 },
  bestSplit: { fontSize: 13.5, fontWeight: '700', color: COLORS.text },
  fBtn: { borderRadius: 10, marginLeft: 8, marginBottom: 4 },
  kv: { flexDirection: 'row', paddingVertical: 3 },
  kvK: { width: 120, fontSize: 11.5, fontWeight: '800', color: COLORS.grey, letterSpacing: 0.6 },
  kvV: { flex: 1, fontSize: 13.5, fontWeight: '600', color: COLORS.text },
  chip: { backgroundColor: '#F3F4F6', borderRadius: 999, paddingVertical: 3, paddingHorizontal: 10, marginLeft: 8 },
  chipText: { fontSize: 11.5, fontWeight: '800', color: '#374151' },

poTableHead: {
  flexDirection: 'row',
  alignItems: 'center',
  backgroundColor: '#F1F5F9',
  borderRadius: 10,
  paddingVertical: 12,
  paddingHorizontal: 10,
},

poTh: {
  fontSize: 11,
  fontWeight: '800',
  color: '#475569',
  letterSpacing: 0.5,
  textTransform: 'uppercase',
  paddingHorizontal: 4,
},

poTableRow: {
  flexDirection: 'row',
  alignItems: 'center',
  paddingVertical: 13,
  paddingHorizontal: 10,
  borderBottomWidth: 1,
  borderBottomColor: '#EEF2F7',
},

poTd: {
  fontSize: 13,
  fontWeight: '500',
  color: '#334155',
  paddingHorizontal: 4,
},
selectWrapper: {
  width: 380,
  maxWidth: '100%',
  alignSelf: 'flex-start',
},

});