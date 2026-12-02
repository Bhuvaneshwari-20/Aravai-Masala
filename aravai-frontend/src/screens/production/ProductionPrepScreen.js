import React, { useCallback, useRef, useState } from 'react';
import { View, ScrollView, Pressable, RefreshControl, StyleSheet, TextInput, Platform, Modal } from 'react-native';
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
import SelectField from '../../components/SelectField';
import FormField from '../../components/FormField';
import IndentFormModal from '../../components/IndentFormModel';
import RequirementMaterials from '../../components/RequirementMaterials';
import useOptions from '../../hooks/useOptions';
import useLayout from '../../hooks/useLayout';
import { toProduce, pendingPack, pct, packsKg, reqReady, addDirectRelease, loadDirectReleases, loadReleasedReqs, markReqReleased, unmarkReqReleased } from '../../salesRequirements';
import { loadRequirementChecks, loadDirectCheck, indentLines, setEntered, getEntered, clearEntered, applyEntered } from '../../requirementMaterials';
import { COLORS, fmt, colorFor } from '../../theme';

// Production Preparation (sidebar: Production -> Production Preparation, before Batching).
// Nothing reaches Batch Management until every raw material is verified:
//   Sales Invoice Production : sales lines with a production shortage -> card -> tap -> popup: recipe check -> Indent -> GRN -> Recheck Stock -> Release to Batch Management
//   Direct Batching          : product + kg (no sales invoice)        -> the same check and release
// A released requirement shows up as a clickable production card in Batch Management; clicking it opens the New Batch popup.
const MODES = [
  { value: 'SALES', label: 'Sales Invoice Production' },
  { value: 'DIRECT', label: 'Direct Batching' },
];

const DIRECT_TONE = { fg: '#6D28D9', bg: '#EDE9FE' };
const ORANGE = '#E8710A';   // accent of the list screens (invoice no, selected tile) - change this one value to re-colour them
const ORANGE_BG = '#FDEBDD';

const saleDate = (v) => (v ? String(v).slice(0, 10) : '');

// small "icon + text" chip
function Meta({ icon, text }) {
  if (!text) return null;
  return (
    <View style={s.meta}>
      <MCI name={icon} size={14} color={COLORS.grey} />
      <Text style={s.metaText} numberOfLines={1}>{text}</Text>
    </View>
  );
}

function Tile({ label, value, sub, color }) {
  return (
    <View style={s.tile}>
      <Text style={s.tl} numberOfLines={1}>{label}</Text>
      <Text style={[s.tv, color && { color }]} numberOfLines={1}>{value}</Text>
      {!!sub && <Text style={s.ts} numberOfLines={1}>{sub}</Text>}
    </View>
  );
}

// 1 - 2 - 3 guide of the Direct Batching form
function Steps({ labels, active }) {
  return (
    <View style={s.steps}>
      {labels.map((l, i) => {
        const done = i + 1 < active;
        const on = i + 1 === active;
        return (
          <View key={l} style={s.step}>
            <View style={[s.stepDot, (done || on) && { backgroundColor: COLORS.primary, borderColor: COLORS.primary }]}>
              {done ? <MCI name="check" size={12} color="#fff" /> : <Text style={[s.stepNo, on && { color: '#fff' }]}>{i + 1}</Text>}
            </View>
            <Text style={[s.stepText, on && { color: COLORS.text }]} numberOfLines={1}>{l}</Text>
          </View>
        );
      })}
    </View>
  );
}

// shared "release" button + reason
function ReleaseBar({ ready, canRelease, busy, label, onRelease }) {
  if (!canRelease) return <Text style={s.note}>You do not have permission to release to Batch Management.</Text>;
  return (
    <View>
      <Pressable onPress={onRelease} disabled={!ready || busy} accessibilityRole="button" accessibilityState={{ disabled: !ready || busy }}
        style={[s.btn, (!ready || busy) && { opacity: ready ? 0.5 : 0.4 }]}>
        <MCI name="send-check-outline" size={18} color="#fff" />
        <Text style={s.btnText} numberOfLines={1}>{busy ? 'Verifying…' : label}</Text>
      </Pressable>
      {!ready && <Text style={s.note}>Release unlocks when every raw material is available and verified.</Text>}
    </View>
  );
}

function Bar({ label, done, total, color }) {
  return (
    <View style={{ marginTop: 8 }}>
      <View style={s.barHead}><Text style={s.barLabel}>{label}</Text><Text style={s.barVal}>{fmt(done)} / {fmt(total)} packs</Text></View>
      <View style={s.track}><View style={[s.fill, { width: `${pct(done, total)}%`, backgroundColor: color }]} /></View>
    </View>
  );
}

// list order: what needs action first
const RANK = { READY: 0, PENDING: 1, RELEASED: 2, PRODUCTION: 3 };
const STATUS = {
  READY: { label: 'READY', fg: COLORS.ok, bg: COLORS.okBg },
  PENDING: { label: 'PENDING', fg: COLORS.warn, bg: COLORS.warnBg },
  RELEASED: { label: 'RELEASED', fg: COLORS.info, bg: COLORS.infoBg },
  PRODUCTION: { label: 'IN PRODUCTION', fg: COLORS.primary, bg: COLORS.primarySoft },
};

function StatusChip({ status }) {
  const c = STATUS[status];
  return <View style={[s.chip, { backgroundColor: c.bg }]}><Text style={[s.chipText, { color: c.fg }]} numberOfLines={1}>{c.label}</Text></View>;
}

// icon + label + big number + sub line + share bar. Tap = filter the list by it.
function StatCard({ icon, label, value, sub, color, bg, share, on, onPress }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={({ hovered }) => [s.stat, on && { backgroundColor: bg, borderColor: color }, !on && hovered && { backgroundColor: COLORS.surface2 }]}>
      <View style={s.statTop}>
        <View style={[s.statIcon, { backgroundColor: on ? '#fff' : bg }]}><MCI name={icon} size={22} color={color} /></View>
        <View style={{ flex: 1, minWidth: 0, marginLeft: 12 }}>
          <Text style={s.statLabel} numberOfLines={1}>{label}</Text>
          <Text style={s.statVal} numberOfLines={1}>{value}</Text>
        </View>
      </View>
      <Text style={s.statSub} numberOfLines={1}>{sub}</Text>
      <View style={s.statTrack}><View style={[s.statFill, { width: `${share}%`, backgroundColor: color }]} /></View>
    </Pressable>
  );
}

function Avatar({ text }) {
  const c = colorFor(String(text || '?'));
  return <View style={[s.avatar, { backgroundColor: `${c}22` }]}><Text style={[s.avatarText, { color: c }]}>{String(text || '?').charAt(0).toUpperCase()}</Text></View>;
}

// one dot per recipe material (green = available, red = short, orange = quantity not set) + "3/4 materials"
function MatDots({ r }) {
  const rows = (r.check && r.check.rows) || [];
  if (!rows.length) return <Text style={s.cellSub}>-</Text>;
  const unset = (m) => m.qtyNotSet || m.required === null || m.required === undefined;
  const okN = rows.filter((m) => !unset(m) && !(m.shortage > 0)).length;
  return (
    <View style={s.dots}>
      {rows.map((m) => <View key={m.material_id} style={[s.dot, { backgroundColor: unset(m) ? COLORS.warn : m.shortage > 0 ? COLORS.danger : COLORS.ok }]} />)}
      <Text style={s.dotsText}>{`${okN}/${rows.length}`}</Text>
    </View>
  );
}

// table columns (wide screens); a phone gets a two-line row instead
const COLS = [
  { label: 'INVOICE', flex: 1.2 },
  { label: 'PRODUCT', flex: 2 },
  { label: 'CUSTOMER', flex: 1.4 },
  { label: 'TO PRODUCE', flex: 1.1 },
  { label: 'RAW MATERIAL', flex: 1.4 },
  { label: 'STATUS', flex: 1.2 },
  { label: 'ACTION', width: 120, center: true },
];
const cs = (c) => (c.width ? { width: c.width } : { flex: c.flex });

function TableHead() {
  return (
    <View style={s.tHead}>
      {COLS.map((c) => <Text key={c.label} style={[s.th, cs(c), c.center && { textAlign: 'center' }]} numberOfLines={1}>{c.label}</Text>)}
    </View>
  );
}

// One sales line = one table row. The single action button (or the row) opens the popup: raw material check, qty entry, Indent, Release.
// NOTE: the outer row Pressable has NO accessibilityRole. On web a role of "button" renders a real <button>,
// and the inner action button would then be a <button> nested inside a <button> (invalid HTML / validateDOMNesting error).
function SalesRow({ r, wide, status, onOpen }) {
  const left = toProduce(r);
  const kgText = left > 0 ? `≈ ${fmt(packsKg(r, left))} kg` : 'in production';
  const needsAction = status === 'READY' || status === 'PENDING';
  const action = (
    <Pressable onPress={onOpen} accessibilityRole="button" accessibilityLabel={`Open ${r.product_name} raw material check`}
      style={[s.openBtn, needsAction && { backgroundColor: ORANGE, borderColor: ORANGE }]}>
      <MCI name={needsAction ? 'clipboard-check-outline' : 'eye-outline'} size={16} color={needsAction ? '#fff' : ORANGE} />
      <Text style={[s.openBtnText, needsAction && { color: '#fff' }]} numberOfLines={1}>{needsAction ? 'Check' : 'View'}</Text>
    </Pressable>
  );
  return (
    <View style={s.tRow}>
      <Pressable onPress={onOpen} style={({ hovered }) => [s.tLine, hovered && s.rowHover]}>
        {wide ? (
          <>
            <View style={cs(COLS[0])}>
              <Text style={s.inv} numberOfLines={1}>{r.invoice_no || 'Sales order'}</Text>
              <Text style={s.cellSub} numberOfLines={1}>{saleDate(r.sale_date)}</Text>
            </View>
            <View style={[cs(COLS[1]), s.prodCell]}>
              <Avatar text={r.product_name} />
              <View style={{ flex: 1, minWidth: 0, marginLeft: 10 }}>
                <Text style={s.pName} numberOfLines={1}>{r.product_name}</Text>
                <Text style={s.cellSub} numberOfLines={1}>{r.packing_size_label}</Text>
              </View>
            </View>
            <View style={cs(COLS[2])}><Text style={s.td} numberOfLines={1}>{r.customer_name || '—'}</Text></View>
            <View style={cs(COLS[3])}>
              <Text style={[s.packs, { color: left > 0 ? COLORS.warn : COLORS.ok }]}>{fmt(left > 0 ? left : r.shortage_packs)}</Text>
              <Text style={s.cellSub} numberOfLines={1}>{kgText}</Text>
            </View>
            <View style={cs(COLS[4])}><MatDots r={r} /></View>
            <View style={cs(COLS[5])}><StatusChip status={status} /></View>
            <View style={[cs(COLS[6]), { alignItems: 'center' }]}>{action}</View>
          </>
        ) : (
          <View style={{ flex: 1 }}>
            <View style={s.nHead}>
              <Avatar text={r.product_name} />
              <View style={{ flex: 1, minWidth: 0, marginLeft: 10, marginRight: 8 }}>
                <Text style={s.pName} numberOfLines={1}>{`${r.product_name} · ${r.packing_size_label}`}</Text>
                <Text style={s.cellSub} numberOfLines={1}>{[r.invoice_no, r.customer_name].filter(Boolean).join(' · ')}</Text>
              </View>
              <StatusChip status={status} />
            </View>
            <View style={s.nFoot}>
              <Text style={s.td}><Text style={[s.packs, { fontSize: 15, color: left > 0 ? COLORS.warn : COLORS.ok }]}>{fmt(left > 0 ? left : r.shortage_packs)}</Text>{` packs · ${kgText}`}</Text>
              <MatDots r={r} />
              {action}
            </View>
          </View>
        )}
      </Pressable>
    </View>
  );
}

// Popup: raw material check -> fill quantities -> Indent / Recheck -> Release (save)
function SalesDetailModal({ r, status, hidden, onClose, canIndent, canRelease, busy, onIndent, onRecheck, onRelease, onEnter, onOpenBatching, onUndo }) {
  if (!r) return null;
  const left = toProduce(r);
  const isReleased = status === 'RELEASED';
  return (
    <Modal visible={!hidden} transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close details" />
        <View style={s.sheet}>
          <View style={s.sheetHead}>
            <Avatar text={r.product_name} />
            <View style={{ flex: 1, minWidth: 0, marginLeft: 10, marginRight: 8 }}>
              <Text style={s.name} numberOfLines={1}>{`${r.product_name}${r.packing_size_label ? ` · ${r.packing_size_label}` : ''}`}</Text>
              <Text style={s.cellSub} numberOfLines={1}>{r.invoice_no || 'Sales order'}</Text>
            </View>
            <StatusChip status={status} />
            <Pressable onPress={onClose} hitSlop={8} accessibilityRole="button" accessibilityLabel="Close details" style={s.closeBtn}>
              <MCI name="close" size={22} color={COLORS.grey} />
            </Pressable>
          </View>

          <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ padding: 16 }} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled">
            <View style={s.metaRow}>
              <Meta icon="receipt" text={r.invoice_no ? `Invoice ${r.invoice_no}` : ''} />
              <Meta icon="account-outline" text={r.customer_name} />
              <Meta icon="calendar-blank-outline" text={saleDate(r.sale_date)} />
            </View>
            <View style={s.tiles}>
              <Tile label="SALES QTY" value={fmt(r.required_packs)} sub="packs" />
              <Tile label="FG STOCK" value={fmt(r.available_stock)} sub="packs" />
              <Tile label="PRODUCTION REQUIRED" value={fmt(left)} sub={left > 0 ? `≈ ${fmt(packsKg(r, left))} kg` : 'packs'} color={left > 0 ? COLORS.warn : COLORS.ok} />
            </View>
            <Bar label="Production" done={r.batched_packs} total={r.shortage_packs} color={COLORS.primary} />
            <Bar label="Packing" done={r.packed_packs} total={r.shortage_packs} color={COLORS.ok} />
            {pendingPack(r) > 0 && <Text style={s.warnNote}>{fmt(pendingPack(r))} packs produced in batches are waiting to be packed (Packing page).</Text>}

            {left > 0 && isReleased && (
              <View style={{ marginTop: 10 }}>
                <View style={s.released}>
                  <MCI name="check-decagram" size={18} color={COLORS.ok} />
                  <Text style={s.releasedText}>{`Released to Batch Management · ${fmt(left)} packs. Tap its card there to start batching.`}</Text>
                </View>
                <Pressable onPress={onOpenBatching} accessibilityRole="button" style={[s.btn, { marginTop: 10 }]}>
                  <MCI name="arrow-right-circle-outline" size={18} color="#fff" />
                  <Text style={s.btnText}>Open Batch Management</Text>
                </Pressable>
                {canRelease && <Pressable onPress={onUndo} accessibilityRole="button"><Text style={s.undo}>Undo release</Text></Pressable>}
              </View>
            )}

            {left > 0 && !isReleased && (
              <>
                <Text style={[s.sub, { marginTop: 10 }]}>{`To produce ${fmt(left)} packs (≈ ${fmt(packsKg(r, left))} kg) the recipe needs:`}</Text>
                <RequirementMaterials r={r} canIndent={canIndent} rechecking={busy} onIndent={onIndent} onRecheck={onRecheck} onEnter={onEnter} />
              </>
            )}
          </ScrollView>

          {left > 0 && !isReleased && (
            <View style={s.sheetFoot}>
              <ReleaseBar ready={reqReady(r)} canRelease={canRelease} busy={busy} label={`Release to Batch Management · ${fmt(left)} packs`} onRelease={onRelease} />
            </View>
          )}
        </View>
      </View>
    </Modal>
  );
}

export default function ProductionPrepScreen({ navigation }) {
  const { can } = useAuth();
  const { toast } = useUi();
  const { pad, isWide, isPhone } = useLayout();
  const [mode, setMode] = useState('SALES');
  const [reqs, setReqs] = useState(null);              // sales lines with a production shortage + their raw material check (null = loading)
  const [reqErr, setReqErr] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState(null);          // requirement being rechecked / released
  const [indentFor, setIndentFor] = useState(null);    // selected shortage materials for the New Indent popup
  const [waiting, setWaiting] = useState(0);           // direct batches released and still waiting in Batch Management
  const [releasedIds, setReleasedIds] = useState([]);  // sales requirements released to Batch Management
  const [filter, setFilter] = useState('ALL');         // ALL | READY | PENDING | RELEASED | PRODUCTION
  const [query, setQuery] = useState('');
  const [activeId, setActiveId] = useState(null);      // card whose popup is open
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
  const loadWaiting = useCallback(() => { loadDirectReleases().then((l) => setWaiting(l.length)); }, []);
  const loadReleased = useCallback(() => { loadReleasedReqs().then(setReleasedIds); }, []);
  useFocusEffect(useCallback(() => { loadReqs(); loadWaiting(); loadReleased(); }, [loadReqs, loadWaiting, loadReleased]));   // coming back from Indent / Material Receipt / Batch Management: everything is read again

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
    else if (reqReady(now)) toast(`${now.product_name}: all ingredients available - ready for Batch Management`);
    else toast(`${now.product_name}: still not verified - ${now.check.rows.filter((m) => m.shortage > 0).length || 'some'} ingredient(s) insufficient`);
  };

  // Release: the stock is read once more, so only a currently verified requirement reaches Batch Management
  const release = async (r) => {
    if (busyId) return;
    setBusyId(r.id);
    const items = await loadReqs();
    setBusyId(null);
    const now = items && items.find((x) => x.id === r.id);
    if (now && reqReady(now)) {
      await markReqReleased(r.id);
      setReleasedIds((p) => (p.includes(r.id) ? p : [...p, r.id]));
      setActiveId(null);
      navigation.navigate('BatchList', { releasedRequirementId: r.id, at: Date.now() });
    } else toast(items ? 'Raw material is not fully available. The requirement stays pending.' : 'Could not verify the raw material. Try again.');
  };

  const undoRelease = async (r) => {
    await unmarkReqReleased(r.id);
    setReleasedIds((p) => p.filter((x) => x !== r.id));
    toast(`${r.product_name}: release withdrawn`);
  };

  // the user typed the required kg of a material: recalculate shortage / state of that card at once (the figures are also kept for Recheck, Release and Batching)
  const enterQty = (r, materialId, text) => {
    setEntered(r.id, materialId, text);
    setReqs((p) => (p || []).map((x) => (x.id === r.id ? { ...x, check: applyEntered(x.check, getEntered(x.id)) } : x)));
  };

  const onRefresh = async () => { setRefreshing(true); await Promise.all([loadReqs(), loadWaiting()]); setRefreshing(false); };

  // ---- Direct Batching ----
  const runDirect = async () => {
    const id = ++seq.current;
    if (!productId) { setDErr('Select the product'); return; }
    if (!(Number(kg) > 0)) { setDErr('Enter the planned quantity in kg'); return; }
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
  // Release: stock is read once more; a verified direct batch becomes a card in Batch Management
  const releaseDirect = async () => {
    if (busyId || !direct) return;
    setBusyId('direct');
    try {
      const fresh = await loadDirectCheck(productId, direct.product_name, Number(kg));
      setDirect(fresh);
      if (reqReady(fresh)) {
        const item = await addDirectRelease({
          product_id: productId, product_name: fresh.product_name || direct.product_name, planned_kg: Number(kg),
          check_id: fresh.id, entered: getEntered(fresh.id) || {},
        });
        setProductId(null); setKg(''); setDirect(null); setDErr('');
        setWaiting((n) => n + 1);
        navigation.navigate('BatchList', { releasedDirectId: item.id, at: Date.now() });
      } else toast('Raw material is not fully available. It cannot be released.');
    } catch (e) { toast(errMsg(e)); }
    setBusyId(null);
  };

  const salesList = reqs || [];
  const statusFor = (r) => (toProduce(r) <= 0 ? 'PRODUCTION' : releasedIds.includes(r.id) && reqReady(r) ? 'RELEASED' : reqReady(r) ? 'READY' : 'PENDING');
  const counts = { READY: 0, PENDING: 0, RELEASED: 0, PRODUCTION: 0 };
  const packsBy = { READY: 0, PENDING: 0, RELEASED: 0, PRODUCTION: 0 };   // packs per status (packs in batches for IN PRODUCTION)
  salesList.forEach((r) => { const k = statusFor(r); counts[k] += 1; packsBy[k] += k === 'PRODUCTION' ? Number(r.batched_packs) || 0 : toProduce(r); });
  const totalToProduce = packsBy.READY + packsBy.PENDING + packsBy.RELEASED;
  const share = (k) => pct(counts[k], salesList.length);
  const needle = query.trim().toLowerCase();
  const shownList = salesList
    .filter((r) => (filter === 'ALL' || statusFor(r) === filter)
      && (!needle || [r.product_name, r.packing_size_label, r.invoice_no, r.customer_name].some((t) => String(t || '').toLowerCase().includes(needle))))
    .sort((a, b) => RANK[statusFor(a)] - RANK[statusFor(b)] || a.id - b.id);
  const activeReq = salesList.find((x) => x.id === activeId) || null;   // always the latest data (after Recheck / qty entry)
  const chips = MODES.map((m) => ({ ...m, count: m.value === 'SALES' && reqs ? salesList.length : m.value === 'DIRECT' && waiting ? waiting : undefined }));
  const directStep = !direct ? 1 : reqReady(direct) ? 3 : 2;

  return (
    <View style={s.wrap}>
      <PageToolbar icon="clipboard-check-outline" title="Production Preparation" desc="Check raw material, raise Indents and release verified production to Batch Management" hideSearch>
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
                        <View style={s.stats}>
                          <StatCard icon="format-list-bulleted" label="All lines" value={fmt(salesList.length)} sub={`${fmt(totalToProduce)} packs to produce`} color={ORANGE} bg={ORANGE_BG}
                            share={100} on={filter === 'ALL'} onPress={() => setFilter('ALL')} />
                          <StatCard icon="check-circle-outline" label="Ready to release" value={fmt(counts.READY)} sub={`${fmt(packsBy.READY)} packs · raw material verified`} color={COLORS.ok} bg={COLORS.okBg}
                            share={share('READY')} on={filter === 'READY'} onPress={() => setFilter('READY')} />
                          <StatCard icon="clock-outline" label="Pending material" value={fmt(counts.PENDING)} sub={`${fmt(packsBy.PENDING)} packs · waiting for raw material`} color={COLORS.warn} bg={COLORS.warnBg}
                            share={share('PENDING')} on={filter === 'PENDING'} onPress={() => setFilter('PENDING')} />
                          <StatCard icon="send-check-outline" label="Released" value={fmt(counts.RELEASED)} sub={`${fmt(packsBy.RELEASED)} packs · in Batch Management`} color={COLORS.info} bg={COLORS.infoBg}
                            share={share('RELEASED')} on={filter === 'RELEASED'} onPress={() => setFilter('RELEASED')} />
                          <StatCard icon="factory" label="In production" value={fmt(counts.PRODUCTION)} sub={`${fmt(packsBy.PRODUCTION)} packs in batches`} color={COLORS.primary} bg={COLORS.primarySoft}
                            share={share('PRODUCTION')} on={filter === 'PRODUCTION'} onPress={() => setFilter('PRODUCTION')} />
                        </View>
                        <View style={s.search}>
                          <MCI name="magnify" size={20} color={COLORS.grey} />
                          <TextInput value={query} onChangeText={setQuery} placeholder="Search invoice, product, customer" placeholderTextColor={COLORS.grey}
                            autoCapitalize="none" autoCorrect={false} style={s.searchIn} accessibilityLabel="Search production requirements" />
                          {!!query && <Pressable onPress={() => setQuery('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear search"><MCI name="close-circle" size={18} color={COLORS.greyLight} /></Pressable>}
                        </View>

                        <View style={s.panel}>
                          {isWide && <TableHead />}
                          {shownList.length === 0
                            ? <View style={s.emptyRow}><MCI name="magnify" size={22} color={COLORS.greyLight} /><Text style={s.emptyText}>No matching lines. Change the status filter or the search text.</Text></View>
                            : shownList.map((r) => (
                              <SalesRow key={r.id} r={r} wide={isWide} status={statusFor(r)} onOpen={() => setActiveId(r.id)} />
                            ))}
                        </View>
                      </View>
                    )}
                </View>
              )
          )}

          {mode === 'DIRECT' && (
            <View style={[s.card, { borderTopColor: DIRECT_TONE.fg }, isWide && { maxWidth: 760 }]}>
              <View style={s.top}>
                <View style={[s.iconBox, { backgroundColor: DIRECT_TONE.bg }]}><MCI name="flask-outline" size={20} color={DIRECT_TONE.fg} /></View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={s.name}>Direct Batching</Text>
                  <Text style={s.sub}>Make a batch without a sales invoice</Text>
                </View>
              </View>
              <Steps labels={['Product & kg', 'Verify material', 'Release']} active={directStep} />
              <View style={isPhone ? undefined : s.formRow}>
                <View style={!isPhone && { flex: 1, marginRight: 12 }}>
                  <SelectField label="Product *" value={productId} options={products} onChange={changeProduct} />
                </View>
                <View style={!isPhone && { flex: 1 }}>
                  <FormField label="Planned quantity (kg) *" numeric value={kg} onChangeText={changeKg} />
                </View>
              </View>
              {!!dErr && <Text style={s.err}>{dErr}</Text>}
              <Pressable onPress={runDirect} disabled={busyId === 'direct'} accessibilityRole="button" style={[s.btnOutline, busyId === 'direct' && { opacity: 0.5 }]}>
                <MCI name="clipboard-search-outline" size={18} color={COLORS.primary} />
                <Text style={s.btnOutlineText}>{direct ? 'Check again' : 'Check raw material'}</Text>
              </Pressable>
              {!!direct && (
                <View>
                  <View style={s.metaRow}>
                    <Meta icon="cube-outline" text={direct.product_name} />
                    <Meta icon="scale" text={`${fmt(Number(kg))} kg planned`} />
                  </View>
                  {direct.check.state === 'NONE'
                    ? null
                    : <RequirementMaterials r={direct} canIndent={canIndent} rechecking={busyId === 'direct'} onIndent={(rows) => setIndentFor({ lines: indentLines(rows), remarks: `Raw material shortage for direct batch of ${direct.product_name} (${fmt(Number(kg))} kg)` })} onRecheck={runDirect} onEnter={enterDirect} />}
                  <View style={{ marginTop: 10 }}>
                    <ReleaseBar ready={reqReady(direct)} canRelease={canRelease} busy={busyId === 'direct'} label={`Release to Batch Management · ${fmt(Number(kg))} kg`} onRelease={releaseDirect} />
                  </View>
                </View>
              )}
              {waiting > 0 && (
                <Pressable onPress={() => navigation.navigate('BatchList')} accessibilityRole="button" style={s.waiting}>
                  <MCI name="clock-outline" size={18} color={DIRECT_TONE.fg} />
                  <Text style={s.waitingText}>{`${waiting} direct batch${waiting > 1 ? 'es are' : ' is'} released and waiting in Batch Management · open`}</Text>
                </Pressable>
              )}
            </View>
          )}
        </ScrollView>
      </Container>

      {/* Card popup. It is hidden (not closed) while the Indent form is open, so it comes back after the Indent is saved. */}
      <SalesDetailModal
        r={mode === 'SALES' ? activeReq : null}
        status={activeReq ? statusFor(activeReq) : 'PENDING'}
        hidden={!!indentFor}
        onClose={() => setActiveId(null)}
        canIndent={canIndent}
        canRelease={canRelease}
        busy={!!activeReq && busyId === activeReq.id}
        onRecheck={() => activeReq && recheck(activeReq)}
        onRelease={() => activeReq && release(activeReq)}
        onEnter={(mid, t) => activeReq && enterQty(activeReq, mid, t)}
        onOpenBatching={() => { setActiveId(null); navigation.navigate('BatchList'); }}
        onUndo={() => activeReq && undoRelease(activeReq)}
        onIndent={(rows) => activeReq && setIndentFor({
          lines: indentLines(rows),
          remarks: `Raw material shortage for ${activeReq.product_name} ${activeReq.packing_size_label}${activeReq.invoice_no ? ` (invoice ${activeReq.invoice_no})` : ''}`,
        })}
      />

      <IndentFormModal visible={!!indentFor} indent={null} prefill={indentFor} onDismiss={() => setIndentFor(null)}
        onSaved={() => { setIndentFor(null); toast('Indent sent to Manager for the selected materials'); if (mode === 'SALES') loadReqs(); else if (direct) runDirect(); }} />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: COLORS.bg },
  err: { color: COLORS.danger, fontWeight: '700', fontSize: 12.5, marginVertical: 6 },
  formRow: { flexDirection: 'row', alignItems: 'flex-start' },

  // status tiles
  stats: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 12 },
  stat: { flexGrow: 1, flexBasis: 200, minWidth: 180, backgroundColor: '#fff', borderWidth: 1.5, borderColor: COLORS.line, borderRadius: 16, padding: 14, marginRight: 10, marginBottom: 10 },
  statTop: { flexDirection: 'row', alignItems: 'center' },
  statIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  statLabel: { fontSize: 13.5, fontWeight: '600', color: COLORS.textSoft },
  statVal: { fontSize: 28, fontWeight: '900', color: COLORS.text, marginTop: 1 },
  statSub: { fontSize: 12, fontWeight: '600', color: COLORS.grey, marginTop: 8 },
  statTrack: { height: 5, borderRadius: 3, backgroundColor: COLORS.greyBg, marginTop: 8, overflow: 'hidden' },
  statFill: { height: 5, borderRadius: 3 },

  // search
  search: { flexDirection: 'row', alignItems: 'center', height: 46, backgroundColor: '#fff', borderWidth: 1, borderColor: COLORS.border, borderRadius: 14, paddingHorizontal: 14, marginTop: 4, marginBottom: 12 },
  searchIn: { flex: 1, marginLeft: 8, fontSize: 14, fontWeight: '500', color: COLORS.text, paddingVertical: 0, ...(Platform.OS === 'web' ? { outlineStyle: 'none' } : {}) },
  emptyRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 28 },
  emptyText: { marginLeft: 8, color: COLORS.greyLight, fontWeight: '600' },

  // table
  panel: { backgroundColor: '#fff', borderWidth: 1, borderColor: COLORS.border, borderRadius: 16, overflow: 'hidden' },
  tHead: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.surface2, borderBottomWidth: 1, borderBottomColor: COLORS.border, paddingVertical: 13, paddingHorizontal: 14 },
  th: { fontSize: 11.5, fontWeight: '800', letterSpacing: 0.8, color: COLORS.grey },
  tRow: { borderBottomWidth: 1, borderBottomColor: COLORS.line },
  tLine: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 14 },
  rowHover: { backgroundColor: COLORS.surface2 },
  td: { fontSize: 14, fontWeight: '500', color: COLORS.textSoft },
  prodCell: { flexDirection: 'row', alignItems: 'center' },
  nHead: { flexDirection: 'row', alignItems: 'center' },
  nFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', marginTop: 8 },
  openBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 34, borderRadius: 10, borderWidth: 1.5, borderColor: ORANGE, backgroundColor: '#fff', paddingHorizontal: 12 },
  openBtnText: { marginLeft: 5, fontSize: 13, fontWeight: '800', color: ORANGE },
  inv: { fontSize: 14.5, fontWeight: '800', color: ORANGE },
  cellSub: { fontSize: 11.5, fontWeight: '600', color: COLORS.greyLight, marginTop: 2 },
  pName: { fontSize: 14.5, fontWeight: '800', color: COLORS.text },
  packs: { fontSize: 17, fontWeight: '900' },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 14, fontWeight: '900' },
  chip: { alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  chipText: { fontSize: 11, fontWeight: '900', letterSpacing: 0.4 },
  dots: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  dot: { width: 10, height: 10, borderRadius: 5, marginRight: 4 },
  dotsText: { marginLeft: 4, fontSize: 12, fontWeight: '700', color: COLORS.grey },

  // popup
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  sheet: { width: '100%', maxWidth: 760, maxHeight: '92%', backgroundColor: '#fff', borderRadius: 18, overflow: 'hidden' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', padding: 14, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  sheetFoot: { padding: 14, borderTopWidth: 1, borderTopColor: COLORS.line, backgroundColor: '#fff' },
  closeBtn: { marginLeft: 8, width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },

  // shared blocks (popup body + Direct Batching)
  card: { backgroundColor: '#fff', borderWidth: 1, borderColor: COLORS.border, borderTopWidth: 4, borderRadius: 16, padding: 14, marginTop: 12 },
  top: { flexDirection: 'row', alignItems: 'center' },
  iconBox: { width: 38, height: 38, borderRadius: 11, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  name: { fontSize: 16, fontWeight: '900', color: COLORS.text },
  sub: { fontSize: 12.5, fontWeight: '600', color: COLORS.grey, marginTop: 2 },
  metaRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 },
  meta: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.greyBg, borderRadius: 999, paddingVertical: 4, paddingHorizontal: 10, marginRight: 6, marginBottom: 4, maxWidth: '100%' },
  metaText: { marginLeft: 5, fontSize: 12, fontWeight: '700', color: COLORS.textSoft, flexShrink: 1 },
  tiles: { flexDirection: 'row', marginTop: 10 },
  tile: { flex: 1, backgroundColor: COLORS.greyBg, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10, marginRight: 6 },
  tl: { fontSize: 9.5, fontWeight: '800', letterSpacing: 0.5, color: COLORS.grey },
  tv: { fontSize: 18, fontWeight: '900', color: COLORS.text, marginTop: 2 },
  ts: { fontSize: 11, fontWeight: '600', color: COLORS.grey, marginTop: 1 },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  barLabel: { fontSize: 11.5, fontWeight: '800', color: COLORS.textSoft },
  barVal: { fontSize: 11.5, fontWeight: '700', color: COLORS.grey },
  track: { height: 8, borderRadius: 4, backgroundColor: COLORS.greyBg, overflow: 'hidden' },
  fill: { height: 8, borderRadius: 4 },
  warnNote: { fontSize: 12, fontWeight: '700', color: COLORS.warn, marginTop: 6 },
  note: { fontSize: 12, fontWeight: '600', color: COLORS.grey, marginTop: 6 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 44, borderRadius: 12, backgroundColor: COLORS.primary, paddingHorizontal: 12 },
  btnText: { color: '#fff', fontWeight: '800', fontSize: 13.5, marginLeft: 6, flexShrink: 1 },
  btnOutline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 40, borderRadius: 12, borderWidth: 1.5, borderColor: COLORS.primary, backgroundColor: '#fff', alignSelf: 'flex-start', paddingHorizontal: 16 },
  btnOutlineText: { color: COLORS.primary, fontWeight: '800', fontSize: 13.5, marginLeft: 6 },
  steps: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 12, marginBottom: 12 },
  step: { flexDirection: 'row', alignItems: 'center', marginRight: 16, marginBottom: 4 },
  stepDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: COLORS.border, alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff' },
  stepNo: { fontSize: 11.5, fontWeight: '900', color: COLORS.grey },
  stepText: { marginLeft: 6, fontSize: 12.5, fontWeight: '700', color: COLORS.grey },
  waiting: { flexDirection: 'row', alignItems: 'center', backgroundColor: DIRECT_TONE.bg, borderRadius: 10, padding: 10, marginTop: 12 },
  waitingText: { flex: 1, marginLeft: 8, fontSize: 12.5, fontWeight: '700', color: DIRECT_TONE.fg },
  released: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#E6F4EA', borderRadius: 10, padding: 10 },
  releasedText: { flex: 1, marginLeft: 8, fontSize: 12.5, fontWeight: '700', color: COLORS.ok },
  undo: { marginTop: 10, textAlign: 'center', fontSize: 12.5, fontWeight: '800', color: COLORS.grey, textDecorationLine: 'underline' },
});