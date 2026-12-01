import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Pressable, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { errMsg } from '../../api';
import { useAuth } from '../../AuthContext';
import { useUi } from '../../ui';
import LoadingView from '../../components/LoadingView';
import EmptyView from '../../components/EmptyView';
import { KpiGrid, KV } from '../../components/SalesBits';
import useLayout from '../../hooks/useLayout';
import { StepStrip, StageStrip, Pill, MaterialCheckTable, qty } from '../../components/WorkflowBits';
import IndentFormModal from '../../components/IndentFormModel';
import StartBatchModal from '../../components/StartBatchModal';
import { toProduce, packsKg } from '../../salesRequirements';
import { loadWorkflow, buildSteps, headline, procurementSummary, batchStages, totalShortage } from '../../workflowData';
import { COLORS, SHADOW, fmt } from '../../theme';

// "Production Workflow" tab of New Sales Entry: follows every sales line from Sales Entry to Delivery.
//   Sales Entry -> FG Stock -> Raw Material Check -> Indent / Quotation / PO / GRN -> Batching ... Packing -> FG Stock -> Delivery
// The raw material check comes from the server (production requirement -> material_check): needed kg from the product's latest batch,
// against live stock, so it re-checks by itself after a GRN. A shortage is raised as an Indent automatically when the sale is saved.
// Quotation, PO, GRN, Batch and Delivery are still started by the user with a button (they need vendor prices / a decision).
const plusDays = (d) => {
  const x = new Date(); x.setDate(x.getDate() + d);
  const p = (v) => String(v).padStart(2, '0');
  return `${x.getFullYear()}-${p(x.getMonth() + 1)}-${p(x.getDate())}`;
};
const hhmm = (d) => (d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '');
const stateText = { NONE: 'Not created', OPEN: 'Waiting', DONE: 'Done', WAITING: 'Waiting for GRN' };

// Use the server's raw material check for a line that still has packs to produce. `unchecked` = a recipe exists but the product has no
// batch yet, so there are no quantities to scale: it is shown like "no recipe" for the steps, but Create Batch stays open (stock is checked when weighing).
const serverCheck = (l) => {
  const mc = l.req && l.req.material_check;
  if (!mc) return l;
  const ok = mc.state === 'OK' || mc.state === 'SHORT';
  return { ...l, check: { ...l.check, state: ok ? mc.state : 'NO_RECIPE', unchecked: mc.state === 'NO_BASIS',
    rows: (mc.rows || []).map((r) => ({ ...r, required: Number(r.required) || 0, available: Number(r.available) || 0, shortage: Number(r.shortage) || 0 })) } };
};

// outlined action button with a disabled look + reason
function Act({ icon, label, onPress, disabled, tone = COLORS.primary, filled }) {
  return (
    <Pressable onPress={disabled ? undefined : onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }}
      style={({ hovered, pressed }) => [s.act, { borderColor: tone }, filled && { backgroundColor: tone }, hovered && !filled && !disabled && { backgroundColor: `${tone}12` }, pressed && { opacity: 0.85 }, disabled && { opacity: 0.4 }]}>
      <MCI name={icon} size={16} color={filled ? '#fff' : tone} />
      <Text style={[s.actText, { color: filled ? '#fff' : tone }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

// numbered block inside a card
const Block = ({ no, title, right, children }) => (
  <View style={s.block}>
    <View style={s.blockHead}>
      <View style={s.no}><Text style={s.noText}>{no}</Text></View>
      <Text style={s.blockTitle} numberOfLines={1}>{title}</Text>
      {!!right && <View style={{ marginLeft: 'auto' }}>{right}</View>}
    </View>
    {children}
  </View>
);

function LineCard({ line, open, onToggle, perms, go, onIndent, onBatch, pad }) {
  const r = line.req;
  const steps = buildSteps(line);
  const head = headline(steps);
  const left = toProduce(r);
  const shortage = Number(r.shortage_packs) || 0;
  const batched = Number(r.batched_packs) || 0;
  const packed = Number(r.packed_packs) || 0;
  const rows = line.check.rows;
  const short = rows.filter((m) => m.shortage > 0);
  const proc = procurementSummary(line);
  const materialsOk = left > 0 && (line.check.state === 'OK' || !!line.check.unchecked);
  const fgNow = line.fg ? Number(line.fg.stock_packs) || 0 : null;
  const stockReady = shortage <= 0 || packed >= shortage;
  const dels = line.deliveries;

  const procSteps = [
    { key: 'indent', label: 'Indent', info: proc.indent.items.map((x) => `${x.indent_no} · ${x.status}`).join(', '), state: proc.indent.state,
      btn: { label: 'Create Indent', icon: 'plus', disabled: !perms.indent || !short.length, onPress: () => onIndent(short.map((m) => ({ ...m }))), why: !short.length ? 'No shortage' : !perms.indent ? 'No permission' : '' } },
    { key: 'quotation', label: 'Quotation', info: proc.quotation.items.map((x) => `${x.quotation_no} · ${x.status}`).join(', '), state: proc.quotation.state,
      btn: { label: 'Open Quotation', icon: 'open-in-new', disabled: !perms.quotation || proc.indent.state !== 'DONE', onPress: () => go('QuotationList'), why: proc.indent.state !== 'DONE' ? 'Indent must be approved' : '' } },
    { key: 'po', label: 'Purchase Order', info: proc.po.items.map((x) => `${x.po_no} · ${x.status}`).join(', '), state: proc.po.state,
      btn: { label: 'Open PO', icon: 'open-in-new', disabled: !perms.po || proc.quotation.state !== 'DONE', onPress: () => go('POList'), why: proc.quotation.state !== 'DONE' ? 'Quotation must be approved' : '' } },
    { key: 'grn', label: 'GRN', info: proc.grn.state === 'DONE' ? 'Material received' : proc.grn.state === 'WAITING' ? 'Material not received yet' : '', state: proc.grn.state,
      btn: { label: 'Material Receipt', icon: 'package-down', disabled: !perms.grn || proc.po.state !== 'DONE', onPress: () => go('StockList', { receipt: true }), why: proc.po.state !== 'DONE' ? 'Create the PO first' : '' } },
  ];

  return (
    <View style={[s.card, SHADOW.sm, { marginHorizontal: pad, borderColor: head.tone === 'danger' ? COLORS.danger : COLORS.border }]}>
      <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }} style={s.cardTop}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.name} numberOfLines={1}>{r.product_name} · {r.packing_size_label}</Text>
          <Text style={s.sub} numberOfLines={1}>{r.invoice_no ? `Invoice ${r.invoice_no}` : 'Sales order'}{r.customer_name ? ` · ${r.customer_name}` : ''}</Text>
        </View>
        <Pill tone={head.tone} text={head.text.toUpperCase()} />
        <MCI name={open ? 'chevron-up' : 'chevron-down'} size={22} color={COLORS.grey} style={{ marginLeft: 8 }} />
      </Pressable>

      {/* Sales Entry: what was sold, what is in stock, what has to be produced */}
      <View style={s.stats}>
        <View style={s.stat}><Text style={s.sl}>SALES QTY</Text><Text style={s.sv}>{fmt(r.required_packs)}<Text style={s.su}> packs</Text></Text></View>
        <View style={s.stat}><Text style={s.sl}>FG STOCK</Text><Text style={s.sv}>{fmt(r.available_stock)}<Text style={s.su}> packs</Text></Text></View>
        <View style={s.stat}><Text style={s.sl}>PRODUCTION SHORTAGE</Text><Text style={[s.sv, { color: shortage > 0 ? COLORS.warn : COLORS.ok }]}>{fmt(shortage)}<Text style={s.su}> packs</Text></Text></View>
      </View>

      <View style={{ paddingHorizontal: 14, paddingBottom: 14 }}>
        <StepStrip steps={steps} />
      </View>

      {open && (
        <View style={s.body}>
          {/* 1. Raw material check */}
          <Block no="1" title="Raw material check (from recipe)"
            right={left > 0 && line.check.state !== 'NO_RECIPE' ? <Pill tone={short.length ? 'danger' : 'ok'} text={short.length ? `${short.length} MATERIAL${short.length > 1 ? 'S' : ''} SHORT` : 'SUFFICIENT'} /> : null}>
            {shortage <= 0 && <Text style={s.muted}>Finished goods stock covers this sale. No production and no raw material needed.</Text>}
            {shortage > 0 && left <= 0 && <Text style={s.muted}>All {fmt(shortage)} packs are already in production batches, so the raw material has been issued.</Text>}
            {left > 0 && line.check.state === 'NO_RECIPE' && !line.check.unchecked && <Text style={[s.muted, { color: COLORS.danger }]}>This product has no active recipe. Add it in Recipe Management to check the raw material.</Text>}
            {left > 0 && !!line.check.unchecked && <Text style={[s.muted, { color: COLORS.warn }]}>This product has no batch yet, so the raw material needed cannot be worked out. The stock is checked when each material is weighed in the batch.</Text>}
            {left > 0 && rows.length > 0 && (
              <View>
                <Text style={[s.muted, { marginBottom: 8 }]}>{`To produce ${fmt(left)} packs (${fmt(packsKg(r, left))} kg) you need:`}</Text>
                <MaterialCheckTable rows={rows} />
              </View>
            )}
            {short.length > 0 && (
              <View style={s.warnBox}>
                <MCI name="alert-outline" size={18} color={COLORS.warn} />
                <Text style={s.warnText}>Raw material is not enough for this production. An Indent for the shortage is raised when the sale is saved (see Purchase below); you can also create one here. After the GRN the stock is rechecked and Create Batch opens.</Text>
              </View>
            )}
          </Block>

          {/* 2. Purchase: all four are manual */}
          {(short.length > 0 || proc.any) && (
            <Block no="2" title="Purchase (Indent → Quotation → PO → GRN)">
              <View style={s.procGrid}>
                {procSteps.map((p) => {
                  const tone = p.state === 'DONE' ? 'ok' : p.state === 'NONE' ? 'grey' : 'warn';
                  return (
                    <View key={p.key} style={s.proc}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={s.procName}>{p.label}</Text>
                        <Pill tone={tone} text={(stateText[p.state] || p.state).toUpperCase()} />
                      </View>
                      {!!p.info && <Text style={s.procInfo} numberOfLines={3}>{p.info}</Text>}
                      <View style={{ marginTop: 8 }}><Act icon={p.btn.icon} label={p.btn.label} disabled={p.btn.disabled} onPress={p.btn.onPress} /></View>
                      {!!p.btn.why && p.btn.disabled && <Text style={s.why}>{p.btn.why}</Text>}
                    </View>
                  );
                })}
              </View>
              {proc.grn.state === 'DONE' && <Text style={[s.muted, { marginTop: 10, color: COLORS.ok }]}>GRN confirmed. The raw material stock in the table above is the updated stock.</Text>}
            </Block>
          )}

          {/* 3. Batches (manual) and the six production stages */}
          <Block no={short.length > 0 || proc.any ? '3' : '2'} title="Production (Batching → Filtering → Roasting → Grinding → Blending → Packing)"
            right={shortage > 0 && left > 0 ? <Act icon="play-circle-outline" filled label={`Create Batch · ${fmt(left)} packs`} disabled={!perms.batch || !materialsOk} onPress={onBatch} /> : null}>
            {shortage <= 0 && <Text style={s.muted}>No production needed.</Text>}
            {shortage > 0 && left > 0 && !materialsOk && <Text style={[s.muted, { color: COLORS.warn }]}>{line.check.state === 'NO_RECIPE' ? 'Create Batch unlocks when the product has a recipe.' : 'Create Batch unlocks when every raw material is available.'}</Text>}
            {shortage > 0 && left > 0 && materialsOk && <Text style={[s.muted, { color: COLORS.ok }]}>Raw material is sufficient. You can create the batch now.</Text>}
            {line.batches.map((b) => {
              const bp = Number(b.packed_packs) || 0;
              const planned = Number(b.planned_packs) || 0;
              const stages = batchStages(b.info, planned > 0 && bp >= planned);
              return (
                <View key={b.batch_id} style={s.batchRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Text style={s.batchNo}>{b.batch_no}</Text>
                    <Text style={s.batchMeta}>{`${fmt(planned)} packs planned · ${fmt(bp)} packed`}</Text>
                    <View style={{ marginLeft: 'auto' }}><Act icon="open-in-new" label="Open batch" onPress={() => go('BatchDetail', { id: b.batch_id })} /></View>
                  </View>
                  <StageStrip stages={stages} />
                </View>
              );
            })}
            {shortage > 0 && line.batches.length === 0 && <Text style={s.muted}>No batch created yet.</Text>}
          </Block>

          {/* 4. Packing -> finished goods stock */}
          <Block no={short.length > 0 || proc.any ? '4' : '3'} title="Packing and finished goods stock"
            right={shortage > 0 && batched > packed ? <Act icon="package-variant-closed" label="Open Packing" disabled={!perms.packing} onPress={() => go('PackingList')} /> : null}>
            <KV label="Packed (accepted)" value={`${fmt(packed)} of ${fmt(shortage)} packs`} />
            {fgNow !== null && <KV label="Finished goods stock now" value={`${fmt(fgNow)} packs`} bold color={COLORS.ok} />}
            {shortage > 0 && packed < shortage && <Text style={[s.muted, { marginTop: 4 }]}>Finished goods stock is updated after the packing is confirmed in Packing.</Text>}
          </Block>

          {/* 5. Delivery (manual) */}
          <Block no={short.length > 0 || proc.any ? '5' : '4'} title="Sales delivery"
            right={line.pendingDelivery
              ? <Act icon="truck-delivery-outline" filled label="Create Delivery" disabled={!perms.delivery || !stockReady} onPress={() => go('SalesDelivery', { invoiceId: line.pendingDelivery.invoice_id })} />
              : (dels.length ? <Act icon="truck-delivery-outline" label="Open Deliveries" disabled={!perms.deliveryView} onPress={() => go('SalesDelivery')} /> : null)}>
            {dels.map((d) => (
              <View key={d.id || d.delivery_no} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 4 }}>
                <Text style={[s.batchNo, { flex: 1 }]} numberOfLines={1}>{d.delivery_no || `Delivery ${d.id}`}</Text>
                <Pill tone={String(d.status).toUpperCase() === 'DELIVERED' ? 'ok' : String(d.status).toUpperCase() === 'CANCELLED' ? 'danger' : 'info'} text={String(d.status || '').replace(/_/g, ' ').toUpperCase()} />
              </View>
            ))}
            {!dels.length && !line.pendingDelivery && <Text style={s.muted}>No delivery for this invoice yet.</Text>}
            {!!line.pendingDelivery && !stockReady && <Text style={[s.muted, { color: COLORS.warn }]}>Delivery can be created after the packing is confirmed and the stock is available.</Text>}
            {!!line.pendingDelivery && stockReady && <Text style={[s.muted, { color: COLORS.ok }]}>Stock is ready. Create the delivery, then confirm it as delivered in Sales Delivery.</Text>}
          </Block>
        </View>
      )}
    </View>
  );
}

export default function SalesWorkflowTab({ active = true, refreshKey = 0 }) {
  const nav = useNavigation();
  const { pad } = useLayout();
  const { can } = useAuth();
  const { toast } = useUi();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [openKey, setOpenKey] = useState({});
  const [indentFor, setIndentFor] = useState(null);   // prefill of the New Indent popup
  const [batchFor, setBatchFor] = useState(null);     // requirement the New Batch popup is opened for
  const lastShort = useRef(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const seq = useRef(0);

  const perms = {
    indent: can('purchase', 'create'), quotation: can('quotation', 'view'), po: can('po', 'view'), grn: can('stock', 'create'),
    batch: can('batching', 'create'), packing: can('packing', 'view'), delivery: can('sales_delivery', 'create'), deliveryView: can('sales_delivery', 'view'),
  };

  const load = useCallback(async (mode) => {
    const id = ++seq.current;
    if (mode === 'refresh') setRefreshing(true); else if (mode === 'initial') setLoading(true);
    try {
      const d = await loadWorkflow();
      if (id !== seq.current) return;
      d.lines = d.lines.map(serverCheck);   // raw material check from the server, before steps / shortages are worked out
      setData(d); setError('');
      // notification: raw material is not enough (only when something changed, never as an action)
      const miss = totalShortage(d.lines.filter((l) => l.check.state === 'SHORT')).length;
      if (miss > 0 && lastShort.current !== miss) toast(`Raw material is insufficient for ${miss} material${miss > 1 ? 's' : ''}. Create an Indent when needed.`);
      lastShort.current = miss;
    } catch (e) { if (id === seq.current) setError(errMsg(e)); }
    if (id === seq.current) { setLoading(false); setRefreshing(false); }
  }, [toast]);

  useEffect(() => { if (active) load(data ? 'silent' : 'initial'); }, [active, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // coming back from Indent / Quotation / PO / Material Receipt / Batch / Packing / Delivery: show the updated status and stock
  const first = useRef(true);
  useFocusEffect(useCallback(() => {
    if (first.current) { first.current = false; return; }
    if (activeRef.current) load('silent');
  }, [load]));

  const go = (name, params) => nav.navigate(name, params);
  const lines = data ? data.lines : [];
  const production = lines.filter((l) => Number(l.req.shortage_packs) > 0);
  const missing = totalShortage(lines.filter((l) => l.check.state === 'SHORT'));
  const steps = lines.map((l) => ({ l, st: buildSteps(l) }));
  const stepOf = (x, k) => x.st.find((z) => z.key === k);
  const kpis = [
    { icon: 'clipboard-list-outline', color: COLORS.info, value: fmt(lines.length), label: 'Sales lines', hint: `${production.length} need production` },
    { icon: 'alert-circle-outline', color: COLORS.danger, value: fmt(missing.length), label: 'Materials short', hint: missing.length ? 'Create Indent' : 'All sufficient' },
    { icon: 'play-circle-outline', color: COLORS.primary, value: fmt(steps.filter((x) => stepOf(x, 'production').text === 'Ready to batch').length), label: 'Ready to batch' },
    { icon: 'factory', color: COLORS.warn, value: fmt(steps.filter((x) => ['active'].includes(stepOf(x, 'production').state) || stepOf(x, 'packing').state === 'active').length), label: 'In production' },
    { icon: 'truck-fast-outline', color: COLORS.ok, value: fmt(steps.filter((x) => stepOf(x, 'delivery').text === 'Ready to deliver').length), label: 'Ready to deliver' },
  ];

  const openIndent = (rows) => setIndentFor({
    lines: rows.map((m) => ({
      material_id: m.material_id, name: m.name, unit: m.unit, available: m.unit === 'GRAM' ? m.available * 1000 : m.available,
      required_qty: String(Number((m.unit === 'GRAM' ? m.shortage * 1000 : m.shortage).toFixed(3))), required_date: plusDays(7), specification: '',
    })),
    remarks: 'Raw material shortage for sales production',
  });

  if (loading) return <LoadingView />;
  if (error && !data) return <EmptyView error={error} onRetry={() => load('initial')} />;

  return (
    <View>
      <View style={[s.topRow, { paddingHorizontal: pad }]}>
        <Text style={s.topText}>{data ? `Updated ${hhmm(data.loadedAt)}` : ''}</Text>
        <Act icon="refresh" label={refreshing ? 'Refreshing…' : 'Refresh'} disabled={refreshing} onPress={() => load('refresh')} />
      </View>

      <KpiGrid items={kpis} min={190} phoneMin={150} />

      {/* notification: raw material is not enough. An Indent was raised when the sale was saved. */}
      {missing.length > 0 && (
        <View style={[s.alert, { marginHorizontal: pad }]} accessibilityRole="alert">
          <MCI name="alert-octagon-outline" size={24} color={COLORS.danger} />
          <View style={{ flex: 1, marginLeft: 10, minWidth: 0 }}>
            <Text style={s.alertTitle}>Raw material is insufficient</Text>
            <Text style={s.alertText}>{missing.slice(0, 6).map((m) => `${m.name}: short ${qty(m.shortage)} kg`).join('  •  ')}{missing.length > 6 ? `  •  +${missing.length - 6} more` : ''}</Text>
            <Text style={[s.alertText, { marginTop: 4 }]}>An Indent is raised automatically when the sale is saved. Follow it through Quotation, PO and GRN.</Text>
          </View>
          {perms.indent && <Act icon="plus" label="Create Indent" tone={COLORS.danger} onPress={() => openIndent(missing)} />}
        </View>
      )}
      {!!data && data.notes.length > 0 && <Text style={[s.note, { marginHorizontal: pad }]}>{`Some details could not be loaded (${data.notes.join(', ')}). Your role may not include them.`}</Text>}

      {lines.length === 0
        ? <EmptyView icon="🧾" title="No sales lines yet" message="Save a sales invoice in the Sales Entry (Invoice) tab. Its stock, production and delivery status will show here." />
        : lines.map((l) => (
          <LineCard key={l.req.id} line={l} open={openKey[l.req.id] ?? (Number(l.req.shortage_packs) > 0 && l === production[0])}
            onToggle={() => setOpenKey((p) => ({ ...p, [l.req.id]: !(p[l.req.id] ?? (Number(l.req.shortage_packs) > 0 && l === production[0])) }))}
            perms={perms} go={go} onIndent={openIndent} onBatch={() => setBatchFor(l.req)} pad={pad} />
        ))}

      <IndentFormModal visible={!!indentFor} indent={null} prefill={indentFor} onDismiss={() => setIndentFor(null)}
        onSaved={() => { setIndentFor(null); toast('Indent sent to Manager'); load('silent'); }} />
      <StartBatchModal visible={!!batchFor} requirement={batchFor} onDismiss={() => setBatchFor(null)}
        onSaved={(b) => { setBatchFor(null); toast(`Batch ${b && b.batch_no ? b.batch_no : ''} saved`); load('silent'); }} />
    </View>
  );
}

const s = StyleSheet.create({
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  topText: { fontSize: 12.5, fontWeight: '700', color: COLORS.grey },
  act: { flexDirection: 'row', alignItems: 'center', height: 36, borderRadius: 12, paddingHorizontal: 12, borderWidth: 1.5, backgroundColor: '#fff' },
  actText: { marginLeft: 6, fontSize: 13, fontWeight: '800' },

  alert: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', backgroundColor: COLORS.dangerBg, borderRadius: 16, borderWidth: 1, borderColor: COLORS.danger, padding: 14, marginHorizontal: 16, marginTop: 6, marginBottom: 6 },
  alertTitle: { fontSize: 15, fontWeight: '900', color: COLORS.danger },
  alertText: { fontSize: 13, fontWeight: '600', color: COLORS.textSoft, marginTop: 2 },
  note: { fontSize: 12.5, fontWeight: '600', color: COLORS.grey, marginHorizontal: 16, marginVertical: 6 },

  card: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, marginHorizontal: 16, marginTop: 12, overflow: 'hidden' },
  cardTop: { flexDirection: 'row', alignItems: 'center', padding: 14 },
  name: { fontSize: 16, fontWeight: '900', color: COLORS.text },
  sub: { fontSize: 12.5, fontWeight: '600', color: COLORS.grey, marginTop: 2 },
  stats: { flexDirection: 'row', paddingHorizontal: 14, paddingBottom: 12 },
  stat: { flex: 1, backgroundColor: COLORS.surface2, borderRadius: 12, padding: 10, marginRight: 8 },
  sl: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6, color: COLORS.grey },
  sv: { fontSize: 20, fontWeight: '900', color: COLORS.text, marginTop: 2 },
  su: { fontSize: 11.5, fontWeight: '700', color: COLORS.grey },

  body: { borderTopWidth: 1, borderTopColor: COLORS.line, padding: 14 },
  block: { marginBottom: 18 },
  blockHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 },
  no: { width: 22, height: 22, borderRadius: 11, backgroundColor: COLORS.primary, alignItems: 'center', justifyContent: 'center', marginRight: 8 },
  noText: { color: '#fff', fontWeight: '900', fontSize: 12 },
  blockTitle: { fontSize: 13.5, fontWeight: '900', color: COLORS.text, flexShrink: 1, marginRight: 8 },
  muted: { fontSize: 13, fontWeight: '600', color: COLORS.grey, lineHeight: 19 },
  warnBox: { flexDirection: 'row', alignItems: 'flex-start', backgroundColor: COLORS.warnBg, borderRadius: 12, padding: 10, marginTop: 10 },
  warnText: { flex: 1, marginLeft: 8, fontSize: 12.5, fontWeight: '700', color: COLORS.warn, lineHeight: 18 },

  procGrid: { flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5 },
  proc: { width: '50%', minWidth: 220, flexGrow: 1, padding: 5 },
  procName: { fontSize: 13.5, fontWeight: '900', color: COLORS.text },
  procInfo: { fontSize: 12, fontWeight: '600', color: COLORS.grey, marginTop: 6 },
  why: { fontSize: 11.5, fontWeight: '600', color: COLORS.greyLight, marginTop: 4 },

  batchRow: { backgroundColor: COLORS.surface2, borderRadius: 12, padding: 10, marginTop: 8 },
  batchNo: { fontSize: 14, fontWeight: '900', color: COLORS.text },
  batchMeta: { fontSize: 12, fontWeight: '600', color: COLORS.grey, marginLeft: 10, flexShrink: 1 },
});