import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, FlatList, Pressable, RefreshControl, StyleSheet, Alert, Platform, ScrollView } from 'react-native';
import { Text, ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import api, { errMsg } from '../../api';
import { useAuth } from '../../AuthContext';
import { useUi } from '../../ui';
import StartBatchModal from '../../components/StartBatchModal';
import PageToolbar from '../../components/PageToolbar';
import StatCard from '../../components/StatCard';
import usePagedList from '../../hooks/usePagedList';
import useDebounce from '../../hooks/useDebounce';
import useLayout from '../../hooks/useLayout';
import Container from '../../components/Container';
import PressableScale from '../../components/PressableScale';
import LoadingView from '../../components/LoadingView';
import EmptyView from '../../components/EmptyView';
import Badge from '../../components/Badge';
import InfoCard, { CardList, InfoLine, ChevronDot, toneOf, useCardCols } from '../../components/InfoCard';
import { toProduce, pendingPack, pct, packsKg, reqReady, reqPending } from '../../salesRequirements';
import { loadRequirementChecks } from '../../requirementMaterials';
import { COLORS, SHADOW, fmt } from '../../theme';

export const STATUS = {
  IN_PROGRESS: { label: 'IN PROGRESS', color: COLORS.ok, bg: COLORS.okBg },
  ON_HOLD: { label: 'ON HOLD', color: COLORS.warn, bg: COLORS.warnBg },
  COMPLETED: { label: 'COMPLETED', color: COLORS.grey, bg: COLORS.greyBg },
  CANCELLED: { label: 'CANCELLED', color: COLORS.danger, bg: COLORS.dangerBg },
  OPEN: { label: 'OPEN', color: COLORS.grey, bg: COLORS.greyBg },
};

// Process (stage) a batch is currently in. Order: Batching -> Roasting -> Blending -> Grinding -> Final Blending -> Packing
export const stageLabel = (st) => String(st || '').toLowerCase().split('_').map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');

// Stage text for a batch. In PARALLEL roasting mode, Filtering runs alongside Roasting, so show both.
export const stageText = (b) => (b.roasting_mode === 'PARALLEL' && b.current_stage === 'ROASTING'
  ? 'Filtering + Roasting'
  : stageLabel(b.current_stage));

// What the card badge shows: the running process while the batch is IN_PROGRESS, else the status (Hold / Completed / Cancelled)
export const badgeFor = (b) => (b.status === 'IN_PROGRESS' && b.current_stage && b.current_stage !== 'COMPLETED'
  ? { label: stageText(b).toUpperCase(), color: COLORS.ok, bg: COLORS.okBg }
  : STATUS[b.status] || STATUS.OPEN);

// status pill of the desktop table: In Progress (yellow) / Completed (green) / On Hold (orange) / Cancelled (red) / Open (grey)
const PILL = { IN_PROGRESS: ['warn', 'In Progress'], COMPLETED: ['ok', 'Completed'], ON_HOLD: ['warn', 'On Hold'], CANCELLED: ['danger', 'Cancelled'], OPEN: ['grey', 'Open'] };

const count = (params) => api.get('/batches', { params: { ...params, limit: 1 } }).then((r) => r.data.data.total);

// Yes / No confirmation that works on web (window.confirm) and on phones (Alert)
const confirmDelete = (message) => new Promise((resolve) => {
  if (Platform.OS === 'web') { resolve(window.confirm(message)); return; }
  Alert.alert('Delete batch', message, [
    { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
    { text: 'Delete', style: 'destructive', onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) });
});

// ---------- desktop table ----------
const COL = { idx: { width: 60 }, no: { flex: 1.4 }, product: { flex: 1.6 }, qty: { flex: 1 }, stage: { flex: 1.4 }, status: { flex: 1.2 }, view: { width: 100, flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end' } };

function TableHead({ showActions }) {
  return (
    <View style={[t.row, t.head]}>
      <Text style={[t.th, COL.idx]}>S.No</Text>
      <Text style={[t.th, COL.no]}>Batch No.</Text>
      <Text style={[t.th, COL.product]}>Product</Text>
      <Text style={[t.th, COL.qty]}>Qty</Text>
      <Text style={[t.th, COL.stage]}>Current Stage</Text>
      <Text style={[t.th, COL.status]}>Status</Text>
      <Text style={[t.th, { width: 100, textAlign: 'right', paddingRight: 0 }]}>{showActions ? 'View / Del' : 'View'}</Text>
    </View>
  );
}

function TableRow({ item, index, onOpen, onDelete }) {
  const running = item.status === 'IN_PROGRESS' || item.status === 'ON_HOLD';
  const [tone, label] = PILL[item.status] || PILL.OPEN;
  return (
    <Pressable onPress={onOpen} style={({ hovered }) => [t.row, t.body, hovered && { backgroundColor: '#FDF8F3' }]}>
      <Text style={[t.idx, COL.idx]}>{index + 1}</Text>
      <View style={COL.no}><Text style={t.no} numberOfLines={1}>{item.batch_no}</Text></View>
      <View style={[COL.product, { paddingRight: 10 }]}><Text style={t.cell} numberOfLines={1}>{item.product_name}</Text></View>
      <View style={COL.qty}><Text style={t.cell} numberOfLines={1}>{fmt(item.planned_qty_kg)} kg</Text></View>
      <View style={COL.stage}><Text style={t.cell} numberOfLines={1}>{running || item.status === 'COMPLETED' ? stageText(item) : '–'}</Text></View>
      <View style={COL.status}><Badge tone={tone} text={label} /></View>
      <View style={COL.view}>
        <View style={t.eye}><MCI name="eye-outline" size={18} color={COLORS.primary} /></View>
        {!!onDelete && (
          <Pressable onPress={onDelete} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Delete batch ${item.batch_no}`} style={t.del}>
            <MCI name="trash-can-outline" size={18} color={COLORS.danger} />
          </Pressable>
        )}
      </View>
    </Pressable>
  );
}

// ---------- sales production requirements (only the shortage, never the whole sales quantity) ----------
function Bar({ label, done, total, color }) {
  return (
    <View style={{ marginTop: 6 }}>
      <View style={q.barHead}><Text style={q.barLabel}>{label}</Text><Text style={q.barVal}>{fmt(done)} / {fmt(total)} packs</Text></View>
      <View style={q.track}><View style={[q.fill, { width: `${pct(done, total)}%`, backgroundColor: color }]} /></View>
    </View>
  );
}

function RequirementCard({ r, canStart, busy, onStart }) {
  const left = toProduce(r);
  return (
    <View style={[q.card, { borderColor: COLORS.ok }]}>
      <View style={q.top}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={q.name} numberOfLines={1}>{r.product_name} · {r.packing_size_label}</Text>
          <Text style={q.sub} numberOfLines={1}>{r.invoice_no ? `Invoice ${r.invoice_no}` : 'Sales order'}{r.customer_name ? ` · ${r.customer_name}` : ''}</Text>
        </View>
        <Badge tone="ok" text={left > 0 ? 'READY FOR PRODUCTION' : 'IN PRODUCTION'} />
      </View>
      <View style={q.stats}>
        <View style={q.stat}><Text style={q.sl}>SALES QTY</Text><Text style={q.sv}>{fmt(r.required_packs)}</Text></View>
        <View style={q.stat}><Text style={q.sl}>AVAILABLE STOCK</Text><Text style={q.sv}>{fmt(r.available_stock)}</Text></View>
        <View style={q.stat}><Text style={q.sl}>PRODUCTION REQUIRED</Text><Text style={[q.sv, { color: left > 0 ? COLORS.warn : COLORS.ok }]}>{fmt(left)}</Text></View>
      </View>
      <Bar label="Production" done={r.batched_packs} total={r.shortage_packs} color={COLORS.primary} />
      <Bar label="Packing" done={r.packed_packs} total={r.shortage_packs} color={COLORS.ok} />
      {pendingPack(r) > 0 && <Text style={q.note}>{fmt(pendingPack(r))} packs produced in batches are waiting to be packed (Packing page).</Text>}
      {left > 0 && canStart && (
        <Pressable onPress={onStart} disabled={busy} accessibilityRole="button" style={[q.btn, busy && { opacity: 0.5 }]}>
          <MCI name="play-circle-outline" size={18} color="#fff" />
          <Text style={q.btnText}>{`Start production · ${fmt(left)} packs (≈ ${fmt(packsKg(r, left))} kg)`}</Text>
        </Pressable>
      )}
    </View>
  );
}

export default function BatchListScreen({ navigation, route }) {
  const { can } = useAuth();
  const { toast } = useUi();
  const { isWide, isPhone, pad } = useLayout();
  const grid = useCardCols({ min: 260, phoneMin: 280 });
  const [search, setSearch] = useState('');
  const [showStart, setShowStart] = useState(false);
  const [active, setActive] = useState(null);
  const [counts, setCounts] = useState({});
  const [reqs, setReqs] = useState(null);          // sales requirements with a production shortage (null = loading)
  const [reqErr, setReqErr] = useState('');
  const [startReq, setStartReq] = useState(null);   // requirement the New Batch popup is opened for
  const [busyId, setBusyId] = useState(null);       // requirement whose stock is being verified before the batch popup opens
  const [directProduct, setDirectProduct] = useState(null); // product released from Production Preparation (Direct Batching)
  const dSearch = useDebounce(search, 400);
  const list = usePagedList('/batches', { search: dSearch || undefined });
  const canDelete = can('batching', 'delete');

  const loadActive = useCallback(async () => {
    try { setActive((await api.get('/batches/active')).data.data); } catch (e) { /* banner is optional */ }
  }, []);
  const loadReqs = useCallback(async () => {
    try { const items = await loadRequirementChecks({ withProcurement: false }); setReqs(items); setReqErr(''); return items; } catch (e) { setReqErr(errMsg(e)); setReqs((p) => p || []); return null; }
  }, []);

  // Start Production: the stock is read once more, so a batch is never created on an old check
  const startFor = async (r) => {
    if (busyId || startReq) return;
    setBusyId(r.id);
    const items = await loadReqs();
    setBusyId(null);
    const now = items && items.find((x) => x.id === r.id);
    if (now && reqReady(now)) setStartReq(now);
    else toast(items ? 'Raw material is not fully available. The requirement is back in Production Preparation.' : 'Could not verify the raw material. Try again.');
  };

  const loadCounts = useCallback(() => {
    Promise.allSettled([count({}), count({ status: 'IN_PROGRESS' }), count({ status: 'COMPLETED' }), count({ status: 'ON_HOLD' }), count({ status: 'OPEN' })]).then((r) => {
      const v = (i) => (r[i].status === 'fulfilled' ? r[i].value : undefined);
      setCounts({ all: v(0), running: v(1), done: v(2), pending: v(3) === undefined && v(4) === undefined ? undefined : (v(3) || 0) + (v(4) || 0) });
    });
  }, []);

  const first = useRef(true);
  useFocusEffect(useCallback(() => {
    loadActive(); loadCounts(); loadReqs();
    if (first.current) { first.current = false; return; }
    list.silentReload();
  }, [list.silentReload, loadActive, loadCounts, loadReqs]));

  // Release from Production Preparation: opens the batch popup for the verified requirement (or the chosen product for Direct Batching)
  const handled = useRef(null);
  const stamp = route && route.params && route.params.at;
  useEffect(() => {
    const p = route && route.params;
    if (!p || !p.at || handled.current === p.at) return;
    handled.current = p.at;
    (async () => {
      if (p.releaseRequirementId) {
        const items = await loadReqs();
        const now = items && items.find((x) => x.id === p.releaseRequirementId);
        if (now && reqReady(now) && can('batching', 'create')) setStartReq(now);
        else toast('This requirement is not verified. Complete it in Production Preparation first.');
      } else if (p.releaseProductId && can('batching', 'create')) {
        setDirectProduct(p.releaseProductId); setShowStart(true);
      }
      navigation.setParams({ releaseRequirementId: undefined, releaseProductId: undefined, at: undefined });
    })();
  }, [stamp]); // eslint-disable-line react-hooks/exhaustive-deps

  const open = (item) => navigation.navigate('BatchDetail', { id: item.id });

  // delete a batch after confirmation, then refresh list / banner / counts
  const deletingRef = useRef(false);
  const remove = async (item) => {
    if (deletingRef.current) return;
    if (!(await confirmDelete(`Delete batch ${item.batch_no}? Its materials go back to stock. This cannot be undone.`))) return;
    deletingRef.current = true;
    try {
      await api.delete(`/batches/${item.id}`);
      toast(`Batch ${item.batch_no} deleted`);
      list.reload(); loadActive(); loadCounts(); loadReqs();
    } catch (e) { toast(errMsg(e)); }
    deletingRef.current = false;
  };

  // pending (not verified) requirements stay in Production Preparation; Batching lists the verified ones and those already in production
  const visibleReqs = (reqs || []).filter((r) => toProduce(r) <= 0 || reqReady(r));
  const pendingN = (reqs || []).filter(reqPending).length;

  const empty = <EmptyView icon="⚖️" message="No batches yet" />;
  const footer = list.loadingMore ? <ActivityIndicator style={{ margin: 16 }} color={COLORS.primary} /> : null;

  return (
    <View style={s.wrap}>
      <PageToolbar icon="scale-balance" title="Batch Management" desc="Create and track production batches" count={list.total} noun="batch" search={search} onSearch={setSearch}
        placeholder="Search batch no / product" addLabel="New Batch" onAdd={can('batching', 'create') ? () => setShowStart(true) : null}>
        {!isPhone && (
          <View style={s.stats}>
            <StatCard icon="layers-triple-outline" color="#E8942A" value={counts.all === undefined ? undefined : fmt(counts.all)} label="Total Batches" />
            <View style={{ width: 12 }} />
            <StatCard icon="progress-clock" color="#F2A900" value={counts.running === undefined ? undefined : fmt(counts.running)} label="In Progress" />
            <View style={{ width: 12 }} />
            <StatCard icon="check-circle" color="#2E9E5B" value={counts.done === undefined ? undefined : fmt(counts.done)} label="Completed" />
            <View style={{ width: 12 }} />
            <StatCard icon="arrow-up-circle" color="#D93B3B" value={counts.pending === undefined ? undefined : fmt(counts.pending)} label="Pending" />
          </View>
        )}
      </PageToolbar>

      {!!active && (
        <Container>
          <PressableScale to={0.98} style={s.banner} onPress={() => navigation.navigate('BatchDetail', { id: active.id })}>
            <Text style={s.bannerTitle}>Active batch: {active.batch_no}</Text>
            <Text style={s.bannerSub}>{active.product_name}  •  {active.status === 'ON_HOLD' ? 'ON HOLD' : 'Running'}  •  Process: {stageText(active)}</Text>
            <Text style={s.bannerHint}>Tap to open.</Text>
          </PressableScale>
        </Container>
      )}

      {!!reqs && (visibleReqs.length > 0 || pendingN > 0) && (
        <Container>
          <View style={[q.wrap, { marginHorizontal: pad }]}>
            <Text style={q.title}>Sales production requirements ({visibleReqs.length})</Text>
            <Text style={q.hint}>Only requirements released from Production Preparation (all raw material verified) are listed here.</Text>
            {pendingN > 0 && (
              <Pressable onPress={() => navigation.navigate('PreparationList')} disabled={!can('production_prep', 'view')} accessibilityRole="button" style={q.pending}>
                <MCI name="clipboard-clock-outline" size={18} color={COLORS.warn} />
                <Text style={q.pendingText}>{`${pendingN} requirement${pendingN > 1 ? 's are' : ' is'} pending raw material verification`}{can('production_prep', 'view') ? ' · open Production Preparation' : ''}</Text>
              </Pressable>
            )}
            <ScrollView style={{ maxHeight: isPhone ? 300 : 280 }} nestedScrollEnabled showsVerticalScrollIndicator={false}>
              {visibleReqs.map((r) => <RequirementCard key={r.id} r={r} canStart={can('batching', 'create')} busy={!!busyId || !!startReq || showStart} onStart={() => startFor(r)} />)}
            </ScrollView>
          </View>
        </Container>
      )}
      {!!reqErr && !reqs?.length && <Container><Text style={q.errText}>{`Sales requirements could not be loaded: ${reqErr}`}</Text></Container>}

      <Container fill>
        {list.loading ? <LoadingView /> : list.error && !list.items.length ? <EmptyView error={list.error} onRetry={list.reload} /> : isWide ? (
          <View style={[s.table, SHADOW.sm, { marginHorizontal: pad }]}>
            <TableHead showActions={canDelete} />
            <FlatList
              data={list.items}
              keyExtractor={(i) => String(i.id)}
              refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => { list.refresh(); loadActive(); loadCounts(); }} colors={[COLORS.primary]} />}
              onEndReached={list.loadMore} onEndReachedThreshold={0.4}
              ListEmptyComponent={empty}
              ListFooterComponent={footer}
              renderItem={({ item, index }) => <TableRow item={item} index={index} onOpen={() => open(item)} onDelete={canDelete ? () => remove(item) : null} />}
            />
          </View>
        ) : (
          <CardList {...grid} data={list.items} keyExtractor={(i) => String(i.id)}
            refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => { list.refresh(); loadActive(); loadCounts(); }} colors={[COLORS.primary]} />}
            onEndReached={list.loadMore} onEndReachedThreshold={0.4}
            ListEmptyComponent={empty}
            ListFooterComponent={footer}
            renderItem={(item, i) => {
              const st = badgeFor(item);
              const running = item.status === 'IN_PROGRESS' || item.status === 'ON_HOLD';
              return (
                <InfoCard index={i} icon="scale-balance" color={COLORS.primary} value={item.batch_no} size="md"
                  caption={`${item.product_name}  •  ${fmt(item.planned_qty_kg)} kg`}
                  right={<ChevronDot />} onPress={() => open(item)}
                  footer={<Badge tone={toneOf(st.color)} text={st.label} />}>
                  <InfoLine icon="calendar-blank-outline" text={String(item.production_date).slice(0, 10)} />
                  <InfoLine icon="progress-clock" text={`Process: ${running ? stageText(item) : st.label.charAt(0) + st.label.slice(1).toLowerCase()}`} />
                </InfoCard>
              );
            }} />
        )}
      </Container>

      <StartBatchModal visible={showStart || !!startReq} requirement={startReq} initialProductId={directProduct} onDismiss={() => { setShowStart(false); setStartReq(null); setDirectProduct(null); }}
        onSaved={(b) => { setShowStart(false); setStartReq(null); setDirectProduct(null); list.reload(); loadActive(); loadCounts(); loadReqs(); toast(`Batch ${b.batch_no} saved - next: ${stageText(b)}`); }} />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: COLORS.bg },
  stats: { flexDirection: 'row', marginTop: 14 },
  table: { flex: 1, backgroundColor: '#fff', borderRadius: 20, borderWidth: 1, borderColor: COLORS.border, overflow: 'hidden', marginTop: 8, marginBottom: 20 },
  banner: { backgroundColor: COLORS.primaryDark, borderRadius: 16, marginHorizontal: 12, marginTop: 10, marginBottom: 6, padding: 14 },
  bannerTitle: { color: '#fff', fontSize: 16, fontWeight: '900' },
  bannerSub: { color: '#FFD9A0', fontWeight: '700', marginTop: 3 },
  bannerHint: { color: 'rgba(255,255,255,0.7)', fontSize: 12, marginTop: 4 },
});

const q = StyleSheet.create({
  wrap: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: COLORS.border, padding: 12, marginTop: 8 },
  title: { fontSize: 15, fontWeight: '900', color: COLORS.text },
  hint: { fontSize: 12, fontWeight: '600', color: COLORS.grey, marginBottom: 8 },
  errText: { color: COLORS.danger, fontWeight: '700', fontSize: 12.5, marginHorizontal: 16, marginTop: 8 },
  card: { borderWidth: 1.5, borderRadius: 12, padding: 12, marginBottom: 8, backgroundColor: '#FFFDFB' },
  top: { flexDirection: 'row', alignItems: 'center' },
  name: { fontSize: 15, fontWeight: '800', color: COLORS.text },
  sub: { fontSize: 12, fontWeight: '600', color: COLORS.grey, marginTop: 2 },
  stats: { flexDirection: 'row', marginTop: 10 },
  stat: { flex: 1, backgroundColor: COLORS.greyBg, borderRadius: 8, paddingVertical: 6, paddingHorizontal: 8, marginRight: 6 },
  sl: { fontSize: 9.5, fontWeight: '800', letterSpacing: 0.5, color: COLORS.grey },
  sv: { fontSize: 16, fontWeight: '900', color: COLORS.text, marginTop: 2 },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  barLabel: { fontSize: 11.5, fontWeight: '800', color: COLORS.textSoft },
  barVal: { fontSize: 11.5, fontWeight: '700', color: COLORS.grey },
  track: { height: 7, borderRadius: 4, backgroundColor: COLORS.greyBg, overflow: 'hidden' },
  fill: { height: 7, borderRadius: 4 },
  note: { fontSize: 12, fontWeight: '700', color: COLORS.warn, marginTop: 6 },
  pending: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.warnBg, borderRadius: 10, padding: 10, marginBottom: 8 },
  pendingText: { flex: 1, marginLeft: 8, fontSize: 12.5, fontWeight: '700', color: COLORS.warn },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 40, borderRadius: 10, backgroundColor: COLORS.primary, marginTop: 10 },
  btnText: { color: '#fff', fontWeight: '800', fontSize: 13.5, marginLeft: 6 },
});

const t = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18 },
  head: { height: 44, backgroundColor: '#FBF8F4', borderBottomWidth: 1, borderBottomColor: COLORS.border },
  body: { minHeight: 56, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  th: { fontSize: 13, fontWeight: '800', color: COLORS.text, paddingRight: 12 },
  idx: { fontSize: 13, fontWeight: '700', color: COLORS.textSoft },
  no: { fontSize: 14.5, fontWeight: '800', color: COLORS.text },
  cell: { fontSize: 14, fontWeight: '600', color: COLORS.textSoft },
  eye: { width: 34, height: 34, borderRadius: 17, backgroundColor: COLORS.primarySoft, alignItems: 'center', justifyContent: 'center' },
  del: { width: 34, height: 34, borderRadius: 17, backgroundColor: COLORS.dangerBg, alignItems: 'center', justifyContent: 'center', marginLeft: 8 },
});