import React, { useCallback, useRef, useState } from 'react';
import { View, ScrollView, Pressable, RefreshControl, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { errMsg } from '../../api';
import { useAuth } from '../../AuthContext';
import { useUi } from '../../ui';
import PageToolbar from '../../components/PageToolbar';
import FilterChips from '../../components/FilterChips';
import Container from '../../components/Container';
import LoadingView from '../../components/LoadingView';
import EmptyView from '../../components/EmptyView';
import Badge from '../../components/Badge';
import SelectField from '../../components/SelectField';
import FormField from '../../components/FormField';
import IndentFormModal from '../../components/IndentFormModel';
import RequirementMaterials from '../../components/RequirementMaterials';
import useOptions from '../../hooks/useOptions';
import useLayout from '../../hooks/useLayout';
import { toProduce, pendingPack, pct, packsKg, reqReady, reqPending } from '../../salesRequirements';
import { loadRequirementChecks, loadDirectCheck, indentLines, setEntered, getEntered, clearEntered, applyEntered } from '../../requirementMaterials';
import { COLORS, SHADOW, fmt } from '../../theme';

// Production Preparation (sidebar: Production -> Production Preparation, before Batching).
// Nothing reaches Batching until every raw material is verified:
//   Sales Invoice Production : sales lines with a production shortage -> recipe check -> Indent for the ticked shortage materials -> GRN -> Recheck Stock -> Release to Batching
//   Direct Batching          : product + kg (no sales invoice)        -> the same check and release
// Release to Batching opens the existing Batching screen, which starts the batch for the verified requirement.
const MODES = [
  { value: 'SALES', label: 'Sales Invoice Production' },
  { value: 'DIRECT', label: 'Direct Batching' },
];

// shared "release" button + reason
function ReleaseBar({ ready, canRelease, busy, label, onRelease }) {
  if (!canRelease) return <Text style={s.note}>You do not have permission to release to Batching.</Text>;
  return (
    <View>
      <Pressable onPress={onRelease} disabled={!ready || busy} accessibilityRole="button" accessibilityState={{ disabled: !ready || busy }}
        style={[s.btn, !ready && s.btnLocked, ready && busy && { opacity: 0.6 }]}>
        <MCI name={ready ? 'send-check-outline' : 'lock-outline'} size={18} color={ready ? '#fff' : COLORS.greyLight} />
        <Text style={[s.btnText, !ready && { color: COLORS.grey }]}>{busy ? 'Verifying…' : label}</Text>
      </Pressable>
      {!ready && <Text style={[s.note, { textAlign: 'center' }]}>Release to Batching unlocks when every raw material is available and verified.</Text>}
    </View>
  );
}

function Bar({ label, done, total, color }) {
  return (
    <View style={{ marginTop: 6 }}>
      <View style={s.barHead}><Text style={s.barLabel}>{label}</Text><Text style={s.barVal}>{fmt(done)} / {fmt(total)} packs</Text></View>
      <View style={s.track}><View style={[s.fill, { width: `${pct(done, total)}%`, backgroundColor: color }]} /></View>
    </View>
  );
}

function SalesCard({ r, canIndent, canRelease, busy, rechecking, onIndent, onRecheck, onRelease, onEnter }) {
  const left = toProduce(r);
  const ready = reqReady(r);
  return (
    <View style={[s.card, { borderLeftColor: left <= 0 || ready ? COLORS.ok : COLORS.accent }]}>
      <View style={s.top}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <View style={s.titleRow}>
            <Text style={s.name} numberOfLines={1}>{r.product_name}</Text>
            <View style={s.chip}><Text style={s.chipText}>{r.packing_size_label}</Text></View>
          </View>
          <Text style={s.sub} numberOfLines={1}>{r.invoice_no ? `Invoice ${r.invoice_no}` : 'Sales order'}{r.customer_name ? ` · ${r.customer_name}` : ''}</Text>
        </View>
        <Badge tone={left <= 0 || ready ? 'ok' : 'warn'} text={left <= 0 ? 'IN PRODUCTION' : ready ? 'READY FOR BATCHING' : 'PENDING · RAW MATERIAL'} />
      </View>
      <View style={s.stats}>
        <View style={s.stat}><Text style={s.sl}>SALES QTY</Text><Text style={s.sv}>{fmt(r.required_packs)}</Text></View>
        <View style={s.stat}><Text style={s.sl}>FG STOCK</Text><Text style={s.sv}>{fmt(r.available_stock)}</Text></View>
        <View style={[s.stat, { marginRight: 0 }]}><Text style={s.sl}>PRODUCTION REQUIRED</Text><Text style={[s.sv, { color: left > 0 ? COLORS.warn : COLORS.ok }]}>{fmt(left)}</Text></View>
      </View>
      <Bar label="Production" done={r.batched_packs} total={r.shortage_packs} color={COLORS.primary} />
      <Bar label="Packing" done={r.packed_packs} total={r.shortage_packs} color={COLORS.ok} />
      {pendingPack(r) > 0 && <Text style={s.warnNote}>{fmt(pendingPack(r))} packs produced in batches are waiting to be packed (Packing page).</Text>}
      {left > 0 && (
        <>
          <Text style={[s.sub, { marginTop: 8 }]}>{`To produce ${fmt(left)} packs (≈ ${fmt(packsKg(r, left))} kg) the recipe needs:`}</Text>
          <RequirementMaterials r={r} canIndent={canIndent} rechecking={rechecking} onIndent={onIndent} onRecheck={onRecheck} onEnter={onEnter} />
          <View style={{ marginTop: 10 }}>
            <ReleaseBar ready={ready} canRelease={canRelease} busy={busy} label={`Release to Batching · ${fmt(left)} packs`} onRelease={onRelease} />
          </View>
        </>
      )}
    </View>
  );
}

export default function ProductionPrepScreen({ navigation }) {
  const { can } = useAuth();
  const { toast } = useUi();
  const { pad } = useLayout();
  const [mode, setMode] = useState('SALES');
  const [reqs, setReqs] = useState(null);              // sales lines with a production shortage + their raw material check (null = loading)
  const [reqErr, setReqErr] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState(null);          // requirement being rechecked / released
  const [indentFor, setIndentFor] = useState(null);    // selected shortage materials for the New Indent popup
  // Direct Batching
  const products = useOptions('/products', { active: 'true' }, (p) => ({ value: p.id, label: p.product_name }), true);
  const [productId, setProductId] = useState(null);
  const [kg, setKg] = useState('');
  const [direct, setDirect] = useState(null);          // result of the direct check
  const [dErr, setDErr] = useState('');
  const seq = useRef(0);

  const loadReqs = useCallback(async () => {
    try { const items = await loadRequirementChecks(); setReqs(items); setReqErr(''); return items; }
    catch (e) { setReqErr(errMsg(e)); setReqs((p) => p || []); return null; }
  }, []);
  useFocusEffect(useCallback(() => { loadReqs(); }, [loadReqs]));   // coming back from Indent / Material Receipt: stock and statuses are read again

  const canIndent = can('purchase', 'create');
  const canRelease = can('production_prep', 'create');

  const recheck = async (r) => {
    if (busyId) return;
    setBusyId(r.id);
    const items = await loadReqs();
    setBusyId(null);
    const now = items && items.find((x) => x.id === r.id);
    if (!items) toast('Could not recheck the stock. Try again.');
    else if (!now) toast('This requirement is no longer pending production');
    else if (reqReady(now)) toast(`${now.product_name}: all ingredients available - ready for Batching`);
    else toast(`${now.product_name}: still not verified - ${now.check.rows.filter((m) => m.shortage > 0).length || 'some'} ingredient(s) insufficient`);
  };

  // Release: the stock is read once more, so only a currently verified requirement reaches Batching
  const release = async (r) => {
    if (busyId) return;
    setBusyId(r.id);
    const items = await loadReqs();
    setBusyId(null);
    const now = items && items.find((x) => x.id === r.id);
    if (now && reqReady(now)) navigation.navigate('BatchList', { releaseRequirementId: r.id, at: Date.now() });
    else toast(items ? 'Raw material is not fully available. The requirement stays pending.' : 'Could not verify the raw material. Try again.');
  };

  // the user typed the required kg of a material: recalculate shortage / state of that card at once (the figures are also kept for Recheck, Release and Batching)
  const enterQty = (r, materialId, text) => {
    setEntered(r.id, materialId, text);
    setReqs((p) => (p || []).map((x) => (x.id === r.id ? { ...x, check: applyEntered(x.check, getEntered(x.id)) } : x)));
  };

  const onRefresh = async () => { setRefreshing(true); await loadReqs(); setRefreshing(false); };

  // ---- Direct Batching ----
  const runDirect = async () => {
    const id = ++seq.current;
    if (!productId) { setDErr('Select the product'); return; }
    if (!(Number(kg) > 0)) { setDErr('Enter the batch quantity in kg'); return; }
    setDErr(''); setBusyId('direct');
    try {
      const r = await loadDirectCheck(productId, (products.find((o) => o.value === productId) || {}).label || 'Product', Number(kg));
      if (id === seq.current) setDirect(r);
    } catch (e) { if (id === seq.current) setDErr(errMsg(e)); }
    if (id === seq.current) setBusyId(null);
  };
  const changeProduct = (v) => { clearEntered(`direct-${productId}`); setProductId(v); setDirect(null); setDErr(''); };
  const changeKg = (v) => { clearEntered(`direct-${productId}`); setKg(v); setDirect(null); setDErr(''); };   // a new batch size = the typed quantities no longer apply
  const enterDirect = (materialId, text) => {
    setEntered(direct.id, materialId, text);
    setDirect((d) => (d ? { ...d, check: applyEntered(d.check, getEntered(d.id)) } : d));
  };
  const releaseDirect = async () => {
    if (busyId || !direct) return;
    setBusyId('direct');
    try {
      const fresh = await loadDirectCheck(productId, direct.product_name, Number(kg));
      setDirect(fresh);
      if (reqReady(fresh)) navigation.navigate('BatchList', { releaseProductId: productId, at: Date.now() });
      else toast('Raw material is not fully available. Batching stays locked.');
    } catch (e) { toast(errMsg(e)); }
    setBusyId(null);
  };

  const salesList = reqs || [];
  const readyN = salesList.filter(reqReady).length;
  const pendingN = salesList.filter(reqPending).length;
  const chips = MODES.map((m) => ({ ...m, count: m.value === 'SALES' && reqs ? salesList.length : undefined }));

  return (
    <View style={s.wrap}>
      <PageToolbar icon="clipboard-check-outline" title="Production Preparation" desc="Check raw material, raise Indents and release verified production to Batching" hideSearch>
        <FilterChips options={chips} value={mode} onChange={setMode} style={{ marginLeft: -pad }} />
      </PageToolbar>

      <Container fill>
        <ScrollView contentContainerStyle={{ paddingHorizontal: pad, paddingBottom: 30 }} showsVerticalScrollIndicator={false}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[COLORS.primary]} />}>

          {mode === 'SALES' && (
            reqs === null ? <LoadingView />
              : (
                <View>
                  {!!reqErr && <Text style={s.err}>{`Sales requirements could not be loaded: ${reqErr}`}</Text>}
                  {salesList.length === 0 && !reqErr
                    ? <EmptyView icon="🧾" title="No sales production requirements" message="Sales lines that need production appear here. Lines covered by finished goods stock are not shown." />
                    : (
                      <View>
                        <Text style={s.hint}>{`Only the shortage after finished goods stock is shown. ${readyN} ready for Batching · ${pendingN} pending raw material.`}</Text>
                        {salesList.map((r) => (
                          <SalesCard key={r.id} r={r} canIndent={canIndent} canRelease={canRelease} busy={busyId === r.id} rechecking={busyId === r.id}
                            onRecheck={() => recheck(r)} onRelease={() => release(r)} onEnter={(mid, t) => enterQty(r, mid, t)}
                            onIndent={(rows) => setIndentFor({ lines: indentLines(rows), remarks: `Raw material shortage for ${r.product_name} ${r.packing_size_label}${r.invoice_no ? ` (invoice ${r.invoice_no})` : ''}` })} />
                        ))}
                      </View>
                    )}
                </View>
              )
          )}

          {mode === 'DIRECT' && (
            <View style={s.card}>
              <Text style={s.name}>Direct Batching</Text>
              <Text style={[s.sub, { marginBottom: 10 }]}>Make a batch without a sales invoice. Pick the product and the batch quantity; the recipe raw material is checked before Batching opens.</Text>
              <SelectField label="Product *" value={productId} options={products} onChange={changeProduct} />
              <FormField label="Batch quantity (kg) *" numeric value={kg} onChangeText={changeKg} />
              {!!dErr && <Text style={s.err}>{dErr}</Text>}
              <Pressable onPress={runDirect} disabled={busyId === 'direct'} accessibilityRole="button" style={[s.btnOutline, busyId === 'direct' && { opacity: 0.5 }]}>
                <MCI name="clipboard-search-outline" size={18} color={COLORS.primary} />
                <Text style={s.btnOutlineText}>{direct ? 'Check again' : 'Check raw material'}</Text>
              </Pressable>
              {!!direct && (
                <View>
                  {direct.check.state === 'NONE'
                    ? null
                    : <RequirementMaterials r={direct} canIndent={canIndent} rechecking={busyId === 'direct'} onIndent={(rows) => setIndentFor({ lines: indentLines(rows), remarks: `Raw material shortage for direct batch of ${direct.product_name} (${fmt(Number(kg))} kg)` })} onRecheck={runDirect} onEnter={enterDirect} />}
                  <View style={{ marginTop: 10 }}>
                    <ReleaseBar ready={reqReady(direct)} canRelease={canRelease} busy={busyId === 'direct'} label={`Release to Batching · ${fmt(Number(kg))} kg`} onRelease={releaseDirect} />
                  </View>
                </View>
              )}
            </View>
          )}
        </ScrollView>
      </Container>

      <IndentFormModal visible={!!indentFor} indent={null} prefill={indentFor} onDismiss={() => setIndentFor(null)}
        onSaved={() => { setIndentFor(null); toast('Indent sent to Manager for the selected materials'); if (mode === 'SALES') loadReqs(); else if (direct) runDirect(); }} />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: COLORS.bg },
  hint: { fontSize: 12.5, fontWeight: '600', color: COLORS.grey, marginTop: 6, marginBottom: 4 },
  err: { color: COLORS.danger, fontWeight: '700', fontSize: 12.5, marginVertical: 6 },
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: COLORS.border, borderLeftWidth: 4, borderRadius: 14, padding: 16, marginTop: 12, ...SHADOW.sm },
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  chip: { backgroundColor: COLORS.greyBg, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2, marginLeft: 8 },
  chipText: { fontSize: 11.5, fontWeight: '800', color: COLORS.textSoft },
  top: { flexDirection: 'row', alignItems: 'center' },
  name: { fontSize: 16, fontWeight: '800', color: COLORS.text, flexShrink: 1 },
  sub: { fontSize: 12.5, fontWeight: '600', color: COLORS.grey, marginTop: 2 },
  stats: { flexDirection: 'row', marginTop: 14 },
  stat: { flex: 1, backgroundColor: COLORS.surface2, borderWidth: 1, borderColor: COLORS.line, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10, marginRight: 8 },
  sl: { fontSize: 9.5, fontWeight: '800', letterSpacing: 0.6, color: COLORS.grey },
  sv: { fontSize: 18, fontWeight: '800', color: COLORS.text, marginTop: 2, fontVariant: ['tabular-nums'] },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  barLabel: { fontSize: 11.5, fontWeight: '800', color: COLORS.textSoft },
  barVal: { fontSize: 11.5, fontWeight: '700', color: COLORS.grey },
  track: { height: 6, borderRadius: 3, backgroundColor: COLORS.greyBg, overflow: 'hidden' },
  fill: { height: 6, borderRadius: 3 },
  warnNote: { fontSize: 12, fontWeight: '700', color: COLORS.warn, marginTop: 6 },
  note: { fontSize: 12, fontWeight: '600', color: COLORS.grey, marginTop: 6 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 44, borderRadius: 10, backgroundColor: COLORS.primary },
  btnLocked: { backgroundColor: COLORS.greyBg, borderWidth: 1, borderColor: COLORS.border },
  btnText: { color: '#fff', fontWeight: '800', fontSize: 13.5, marginLeft: 6 },
  btnOutline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 40, borderRadius: 10, borderWidth: 1, borderColor: COLORS.primary, backgroundColor: '#fff', alignSelf: 'flex-start', paddingHorizontal: 16 },
  btnOutlineText: { color: COLORS.primary, fontWeight: '800', fontSize: 13.5, marginLeft: 6 },
});
