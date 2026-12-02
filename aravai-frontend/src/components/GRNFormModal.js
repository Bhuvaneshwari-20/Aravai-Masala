import React, { useEffect, useMemo, useState } from 'react';
import { View, ScrollView, TextInput, StyleSheet } from 'react-native';
import { Text, Button } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import api, { errMsg } from '../api';
import ModalShell from './ModalShell';
import FormField from './FormField';
import DateField from './DateField';
import SelectField from './SelectField';
import LoadingView from './LoadingView';
import { COLORS, fmt } from '../theme';

const HEAD = ['#F1F5F9', '#F1F5F9'];
const BORDER = '#E5E7EB';
const EPS = 0.0005;
const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const r3 = (n) => Math.round(Number(n) * 1000) / 1000;
const n0 = (t) => (t === '' || t === undefined || t === null ? 0 : Number(t));
const show = (n) => String(r3(n));                       // 12.5 -> "12.5", 3 -> "3"
const clean = (t) => { let x = String(t).replace(/[^0-9.]/g, ''); const i = x.indexOf('.'); if (i !== -1) x = x.slice(0, i + 1) + x.slice(i + 1).replace(/\./g, ''); return x; };

const COLS = [
  { label: 'Material', flex: 2.2 }, { label: 'PO Qty', flex: 1, right: true }, { label: 'Accepted so far', flex: 1.1, right: true },
  { label: 'Pending', flex: 1, right: true }, { label: 'Received *', flex: 1.2 }, { label: 'Accepted', flex: 1.2 },
  { label: 'Rejected', flex: 1.2 }, { label: 'Balance after', flex: 1.1, right: true },
];
const cell = (i) => ({ flex: COLS[i].flex, paddingHorizontal: 4 });

const Section = ({ no, title, right, children }) => (
  <View style={{ marginBottom: 16, backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: BORDER, padding: 14 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 14 }}>
      <View style={{ width: 26, height: 26, borderRadius: 13, backgroundColor: COLORS.primary, alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>
        <Text style={{ color: '#fff', fontWeight: '800', fontSize: 12 }}>{no}</Text>
      </View>
      <Text style={{ flex: 1, fontSize: 12.5, fontWeight: '800', letterSpacing: 1, color: '#0F172A' }}>{title}</Text>
      {right}
    </View>
    {children}
  </View>
);
const Pair = ({ children }) => (
  <View style={{ flexDirection: 'row' }}>
    {React.Children.map(children, (c, i) => <View style={{ flex: 1, marginRight: i === 0 ? 12 : 0 }}>{c}</View>)}
  </View>
);

/**
 * Purchase Order -> GRN.
 * Pick a PO: vendor, indent, materials, PO qty, already-accepted and pending qty come from the server.
 * Enter Received / Accepted / Rejected per material (Received = Accepted + Rejected; the third box fills itself),
 * Invoice number and Delivery date. Only the Accepted quantity is added to Material Stock.
 * `poId` = open the form with that PO already chosen (used by the Purchase Order screen and the "Awaiting goods" tab).
 */
export default function GRNFormModal({ visible, poId, onDismiss, onSaved }) {
  const [pos, setPos] = useState(null);
  const [sel, setSel] = useState(null);
  const [d, setD] = useState(null);
  const [rows, setRows] = useState({});               // po_item_id -> { received, accepted, rejected } (text)
  const [invoice, setInvoice] = useState('');
  const [date, setDate] = useState(todayStr());
  const [remarks, setRemarks] = useState('');
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  // reset every time the popup opens
  useEffect(() => {
    if (!visible) return;
    setSel(poId || null); setD(null); setRows({}); setInvoice(''); setDate(todayStr()); setRemarks(''); setErrors({}); setErr(''); setSaving(false);
    setPos(null);
    if (!poId) api.get('/grn/purchase-orders').then((r) => setPos(r.data.data.items)).catch((e) => { setPos([]); setErr(errMsg(e)); });
  }, [visible, poId]);

  // choosing a PO fetches vendor, indent, materials and quantities
  useEffect(() => {
    if (!visible || !sel) { setD(null); return; }
    setErr(''); setD(null); setRows({});
    let live = true;
    api.get(`/grn/purchase-orders/${sel}`).then((r) => {
      if (!live) return;
      const x = r.data.data;
      setD(x);
      setRows(Object.fromEntries(x.items.map((it) => [it.po_item_id, { received: '', accepted: '', rejected: '' }])));
    }).catch((e) => { if (live) setErr(errMsg(e)); });
    return () => { live = false; };
  }, [visible, sel]);

  // Received / Accepted / Rejected keep each other in step: Received = Accepted + Rejected
  const setRow = (id, field, raw) => {
    const t = clean(raw);
    setRows((all) => {
      const r = { ...all[id], [field]: t };
      if (field === 'received') {
        if (t === '') { r.accepted = ''; r.rejected = ''; }
        else r.accepted = show(Math.max(n0(t) - n0(r.rejected), 0));
      } else if (field === 'accepted') {
        r.rejected = r.received === '' ? '' : show(Math.max(n0(r.received) - n0(t), 0));
      } else if (field === 'rejected') {
        r.accepted = r.received === '' ? '' : show(Math.max(n0(r.received) - n0(t), 0));
      }
      return { ...all, [id]: r };
    });
    setErrors((e) => ({ ...e, [id]: undefined }));
  };

  const poOptions = useMemo(() => (pos || []).map((p) => ({ value: p.id, label: `${p.po_no} · ${p.vendor_name} · ${p.indent_no}` })), [pos]);

  const lineError = (it) => {
    const r = rows[it.po_item_id] || {};
    const rec = n0(r.received), acc = n0(r.accepted), rej = n0(r.rejected);
    if (rec <= EPS && acc <= EPS && rej <= EPS) return '';
    if (Math.abs(r3(acc + rej) - r3(rec)) > EPS) return 'Accepted + Rejected must be equal to Received';
    if (rec > it.pending_qty + EPS) return `Cannot receive more than the pending ${show(it.pending_qty)} ${it.unit || ''}`;
    return '';
  };

  const tot = useMemo(() => {
    if (!d) return { rec: 0, acc: 0, rej: 0, n: 0 };
    return d.items.reduce((a, it) => {
      const r = rows[it.po_item_id] || {};
      const rec = n0(r.received);
      return { rec: a.rec + rec, acc: a.acc + n0(r.accepted), rej: a.rej + n0(r.rejected), n: a.n + (rec > EPS ? 1 : 0) };
    }, { rec: 0, acc: 0, rej: 0, n: 0 });
  }, [d, rows]);

  const save = async () => {
    const e = {};
    let bad = false;
    d.items.forEach((it) => { const m = lineError(it); if (m) { e[it.po_item_id] = m; bad = true; } });
    setErrors(e);
    if (!invoice.trim()) { setErr('Enter the invoice number'); return; }
    if (!date) { setErr('Select the delivery date'); return; }
    if (date > todayStr()) { setErr('Delivery date cannot be in the future'); return; }
    if (d.po.po_date && date < d.po.po_date) { setErr(`Delivery date cannot be before the PO date (${d.po.po_date})`); return; }
    if (!tot.n) { setErr('Enter the received quantity of at least one material'); return; }
    if (bad) { setErr('Correct the highlighted materials'); return; }
    setSaving(true); setErr('');
    try {
      const items = d.items
        .filter((it) => n0((rows[it.po_item_id] || {}).received) > EPS)
        .map((it) => { const r = rows[it.po_item_id]; return { po_item_id: it.po_item_id, received_qty: n0(r.received), accepted_qty: n0(r.accepted), rejected_qty: n0(r.rejected) }; });
      const r = await api.post('/grn', { po_id: d.po.id, invoice_no: invoice.trim(), delivery_date: date, remarks: remarks.trim() || undefined, items });
      setSaving(false);
      onSaved && onSaved(r.data.data);
    } catch (x) { setErr(errMsg(x)); setSaving(false); }
  };

  const allDone = d && d.summary.pending_qty <= EPS;

  return (
    <ModalShell visible={visible} onDismiss={onDismiss} busy={saving} icon="package-down" maxWidth={940}
      title="New GRN" subtitle="Receive goods against a purchase order - accepted quantity goes into Material Stock"
      footer={(
        <View style={{ flexDirection: 'row' }}>
          <Button mode="outlined" onPress={onDismiss} disabled={saving} textColor="#334155" style={{ borderRadius: 10, borderColor: BORDER, marginRight: 10 }}>Cancel</Button>
          <Button mode="contained" onPress={save} loading={saving} disabled={saving || !d || allDone} buttonColor={COLORS.green} style={{ borderRadius: 10 }} icon="check">Save GRN</Button>
        </View>
      )}>
      {!!err && (
        <View style={s.errBox}>
          <MCI name="alert-circle-outline" size={18} color={COLORS.danger} />
          <Text style={{ color: COLORS.danger, fontWeight: '700', marginLeft: 8, flex: 1 }}>{err}</Text>
        </View>
      )}

      <Section no="1" title="PURCHASE ORDER">
        {poId
          ? <FormField label="Purchase Order" value={d ? `${d.po.po_no} · ${d.po.vendor_name}` : 'Loading...'} editable={false} />
          : (pos === null ? <LoadingView rows={2} /> : (
            <>
              <SelectField label="Purchase Order *" value={sel} options={poOptions} onChange={setSel} />
              {!pos.length && <Text style={{ color: COLORS.grey, fontWeight: '600', marginBottom: 8 }}>No purchase order is waiting for goods.</Text>}
            </>
          ))}
        {!!sel && !d && !err && <LoadingView rows={2} />}
        {d && (
          <>
            <Pair>
              <FormField label="Vendor" value={`${d.po.vendor_name}${d.po.vendor_code ? ` (${d.po.vendor_code})` : ''}`} editable={false} />
              <FormField label="Indent No." value={d.po.indent_no} editable={false} />
            </Pair>
            <Pair>
              <FormField label="PO Date" value={d.po.po_date || ''} editable={false} />
              <FormField label="Expected Delivery" value={d.po.delivery_date || '-'} editable={false} />
            </Pair>
          </>
        )}
      </Section>

      {d && (
        <>
          <Section no="2" title="INVOICE & DELIVERY">
            <Pair>
              <FormField label="Invoice Number *" value={invoice} onChangeText={setInvoice} maxLength={50} autoCapitalize="characters" />
              <DateField label="Delivery Date *" value={date} onChangeText={setDate} min={d.po.po_date || undefined} max={todayStr()} />
            </Pair>
          </Section>

          <Section no="3" title="MATERIALS RECEIVED"
            right={<View style={{ backgroundColor: '#FEF2F2', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 }}><Text style={{ color: COLORS.primary, fontWeight: '800', fontSize: 12 }}>{d.items.length}</Text></View>}>
            {allDone && <Text style={s.allDone}>Everything on this purchase order is already received.</Text>}
            <View style={s.tableWrap}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                <View style={{ minWidth: 860, flex: 1 }}>
                  <LinearGradient colors={HEAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.tHead}>
                    {COLS.map((c) => <Text key={c.label} style={[s.th, { flex: c.flex, textAlign: c.right ? 'right' : 'left' }]}>{c.label}</Text>)}
                  </LinearGradient>
                  {d.items.map((it) => {
                    const r = rows[it.po_item_id] || { received: '', accepted: '', rejected: '' };
                    const msg = errors[it.po_item_id];
                    const done = it.pending_qty <= EPS;
                    const balance = Math.max(it.pending_qty - n0(r.accepted), 0);
                    return (
                      <View key={it.po_item_id} style={[s.tRow, !!msg && { backgroundColor: '#FEF2F2' }]}>
                        <View style={cell(0)}>
                          <Text style={[s.td, { fontWeight: '800', color: '#0F172A', paddingHorizontal: 0 }]}>{it.material_name}</Text>
                          {!!msg && <Text style={s.lineErr}>{msg}</Text>}
                        </View>
                        <Text style={[s.td, cell(1), { textAlign: 'right' }]}>{fmt(it.po_qty)} {it.unit}</Text>
                        <Text style={[s.td, cell(2), { textAlign: 'right' }]}>{fmt(it.accepted_qty)}</Text>
                        <Text style={[s.td, cell(3), { textAlign: 'right', fontWeight: '800', color: done ? COLORS.ok : COLORS.warn }]}>{done ? 'Done' : `${fmt(it.pending_qty)} ${it.unit}`}</Text>
                        {['received', 'accepted', 'rejected'].map((f, k) => (
                          <View key={f} style={cell(4 + k)}>
                            <TextInput value={r[f]} editable={!done && !saving} keyboardType="decimal-pad" placeholder={done ? '-' : '0'} placeholderTextColor="#94A3B8"
                              onChangeText={(t) => setRow(it.po_item_id, f, t)} style={[s.input, done && { backgroundColor: '#F1F5F9' }, f === 'received' && !done && { borderColor: '#94A3B8' }]} />
                          </View>
                        ))}
                        <Text style={[s.td, cell(7), { textAlign: 'right', fontWeight: '700' }]}>{done ? '-' : `${fmt(balance)} ${it.unit}`}</Text>
                      </View>
                    );
                  })}
                </View>
              </ScrollView>
            </View>

            <View style={s.sum}>
              <MCI name="information-outline" size={18} color={COLORS.green} />
              <Text style={s.sumText}>
                Received <Text style={s.sumB}>{fmt(tot.rec)}</Text> · Accepted <Text style={[s.sumB, { color: COLORS.green }]}>{fmt(tot.acc)}</Text> · Rejected <Text style={[s.sumB, { color: COLORS.danger }]}>{fmt(tot.rej)}</Text>
                {'  '}- only the accepted quantity is added to Material Stock.
              </Text>
            </View>
          </Section>

          <Section no="4" title="REMARKS">
            <FormField label="Remarks (optional)" value={remarks} onChangeText={setRemarks} multiline maxLength={500} />
          </Section>
        </>
      )}
    </ModalShell>
  );
}

const s = StyleSheet.create({
  errBox: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA', borderRadius: 12, padding: 10, marginBottom: 12 },
  tableWrap: { borderWidth: 1, borderColor: BORDER, borderRadius: 14, overflow: 'hidden' },
  tHead: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: BORDER },
  th: { fontSize: 11, fontWeight: '800', color: '#475569', letterSpacing: 0.6, textTransform: 'uppercase', paddingHorizontal: 4 },
  tRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: '#EEF2F7', backgroundColor: '#fff' },
  td: { fontSize: 13.5, fontWeight: '600', color: '#334155', paddingHorizontal: 4 },
  input: { height: 40, borderWidth: 1, borderColor: '#D8DEE9', borderRadius: 10, paddingHorizontal: 10, fontSize: 13.5, color: COLORS.text, backgroundColor: '#fff', outlineStyle: 'none' },
  lineErr: { color: COLORS.danger, fontSize: 11.5, fontWeight: '700', marginTop: 3 },
  allDone: { color: COLORS.ok, fontWeight: '800', marginBottom: 8 },
  sum: { flexDirection: 'row', alignItems: 'center', marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: '#F0FDF4', borderWidth: 1, borderColor: '#BBF7D0' },
  sumText: { flex: 1, marginLeft: 8, fontSize: 12.5, fontWeight: '600', color: COLORS.text },
  sumB: { fontWeight: '900' },
});
