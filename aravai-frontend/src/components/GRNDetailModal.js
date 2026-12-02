import React, { useEffect, useState } from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { LinearGradient } from 'expo-linear-gradient';
import api, { errMsg } from '../api';
import ModalShell from './ModalShell';
import Badge from './Badge';
import LoadingView from './LoadingView';
import { COLORS, fmt } from '../theme';

const HEAD = ['#F1F5F9', '#F1F5F9'];

// GRN quality result (one GRN)
export const QC_TONE = { ACCEPTED: 'ok', PARTIAL: 'warn', REJECTED: 'danger' };
export const QC_LABEL = { ACCEPTED: 'Accepted', PARTIAL: 'Partly rejected', REJECTED: 'Rejected' };
// GRN status of a whole purchase order (shown on the PO screen)
export const PO_GRN_TONE = { NOT_RECEIVED: 'grey', PARTIAL: 'warn', COMPLETED: 'ok' };
export const PO_GRN_LABEL = { NOT_RECEIVED: 'Not received', PARTIAL: 'Partially received', COMPLETED: 'Completed' };

const Row = ({ k, v }) => (!v ? null : (
  <View style={{ width: '50%', minWidth: 220, paddingRight: 12, marginBottom: 12 }}>
    <Text style={{ color: '#64748B', fontSize: 11.5, fontWeight: '700', marginBottom: 2 }}>{k}</Text>
    <Text style={{ color: '#0F172A', fontSize: 14, fontWeight: '700' }}>{v}</Text>
  </View>
));
const COLS = [['Material', 2.2], ['PO Qty', 1], ['Received', 1], ['Accepted', 1], ['Rejected', 1], ['PO pending now', 1.2]];

// View only. GRNs are not edited: a wrong one is corrected with a stock correction.
export default function GRNDetailModal({ visible, id, onDismiss }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!visible || !id) return;
    setD(null); setErr('');
    api.get(`/grn/${id}`).then((r) => setD(r.data.data)).catch((e) => setErr(errMsg(e)));
  }, [visible, id]);

  const g = d && d.grn;
  const ps = d && d.po_summary;
  return (
    <ModalShell visible={visible} onDismiss={onDismiss} icon="package-down" maxWidth={820}
      title={g ? `GRN ${g.grn_no}` : 'GRN'} subtitle={g ? `${g.vendor_name} · PO ${g.po_no} · Invoice ${g.invoice_no}` : 'Loading...'}>
      {!d && !err && <LoadingView rows={2} />}
      {!!err && <Text style={{ color: COLORS.danger, marginBottom: 8, fontWeight: '700' }}>{err}</Text>}
      {g && (
        <View>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
            <Badge tone={QC_TONE[g.qc_status] || 'grey'} text={QC_LABEL[g.qc_status] || g.qc_status} />
            <View style={{ width: 8 }} />
            <Badge tone="green" text="Accepted qty added to stock" dot={false} />
          </View>

          <View style={s.card}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              <Row k="GRN No" v={g.grn_no} />
              <Row k="Purchase order" v={g.po_no} />
              <Row k="Vendor" v={g.vendor_name} />
              <Row k="Indent" v={g.indent_no} />
              <Row k="Invoice number" v={g.invoice_no} />
              <Row k="Delivery date" v={g.delivery_date} />
              <Row k="Received by" v={g.created_by_name} />
              <Row k="Saved on" v={g.created_at} />
              <Row k="Remarks" v={g.remarks} />
            </View>
          </View>

          <Text style={{ fontSize: 11, fontWeight: '800', letterSpacing: 1.2, color: '#64748B', marginTop: 18, marginBottom: 8 }}>MATERIALS</Text>
          <View style={s.table}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View style={{ minWidth: 640, flex: 1 }}>
                <LinearGradient colors={HEAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={s.tHead}>
                  {COLS.map(([label, flex], i) => <Text key={label} style={[s.th, { flex, textAlign: i === 0 ? 'left' : 'right' }]}>{label}</Text>)}
                </LinearGradient>
                {d.items.map((it) => (
                  <View key={it.id} style={s.tRow}>
                    <Text style={[s.td, { flex: COLS[0][1], fontWeight: '800', color: '#0F172A' }]}>{it.material_name}</Text>
                    <Text style={[s.td, { flex: COLS[1][1], textAlign: 'right' }]}>{fmt(it.po_qty)} {it.unit}</Text>
                    <Text style={[s.td, { flex: COLS[2][1], textAlign: 'right' }]}>{fmt(it.received_qty)}</Text>
                    <Text style={[s.td, { flex: COLS[3][1], textAlign: 'right', fontWeight: '800', color: COLORS.ok }]}>{fmt(it.accepted_qty)}</Text>
                    <Text style={[s.td, { flex: COLS[4][1], textAlign: 'right', fontWeight: '800', color: it.rejected_qty > 0 ? COLORS.danger : COLORS.grey }]}>{fmt(it.rejected_qty)}</Text>
                    <Text style={[s.td, { flex: COLS[5][1], textAlign: 'right' }]}>{it.pending_qty === null ? '-' : it.pending_qty > 0 ? `${fmt(it.pending_qty)} ${it.unit}` : 'Done'}</Text>
                  </View>
                ))}
                <View style={[s.tRow, { borderBottomWidth: 0, backgroundColor: '#F8FAFC' }]}>
                  <Text style={[s.td, { flex: COLS[0][1], fontWeight: '900', color: '#0F172A' }]}>Total of this GRN</Text>
                  <Text style={[s.td, { flex: COLS[1][1] }]} />
                  <Text style={[s.td, { flex: COLS[2][1], textAlign: 'right', fontWeight: '900' }]}>{fmt(g.received_qty)}</Text>
                  <Text style={[s.td, { flex: COLS[3][1], textAlign: 'right', fontWeight: '900', color: COLORS.ok }]}>{fmt(g.accepted_qty)}</Text>
                  <Text style={[s.td, { flex: COLS[4][1], textAlign: 'right', fontWeight: '900', color: COLORS.danger }]}>{fmt(g.rejected_qty)}</Text>
                  <Text style={[s.td, { flex: COLS[5][1] }]} />
                </View>
              </View>
            </ScrollView>
          </View>

          {ps && (
            <View style={s.summary}>
              <Text style={{ fontSize: 13, fontWeight: '700', color: '#0F172A' }}>
                Purchase order so far: ordered {fmt(ps.po_qty)} · accepted {fmt(ps.accepted_qty)} · pending <Text style={{ color: ps.pending_qty > 0 ? COLORS.warn : COLORS.ok }}>{fmt(ps.pending_qty)}</Text>
              </Text>
            </View>
          )}
        </View>
      )}
    </ModalShell>
  );
}

const s = StyleSheet.create({
  card: { backgroundColor: '#F8FAFC', borderRadius: 14, borderWidth: 1, borderColor: '#E5E7EB', padding: 14, paddingBottom: 2 },
  table: { borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 14, overflow: 'hidden', backgroundColor: '#fff' },
  summary: { marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E5E7EB' },
  tHead: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' },
  th: { fontSize: 11, fontWeight: '800', color: '#475569', letterSpacing: 0.6, textTransform: 'uppercase', paddingHorizontal: 4 },
  tRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: '#EEF2F7' },
  td: { fontSize: 13.5, fontWeight: '600', color: '#334155', paddingHorizontal: 4 },
});
