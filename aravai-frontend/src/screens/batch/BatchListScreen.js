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
import { toProduce, pendingPack, pct, packsKg, reqReady, reqPending, loadDirectReleases, removeDirectRelease } from '../../salesRequirements';
import { loadRequirementChecks, loadDirectCheck, setEntered } from '../../requirementMaterials';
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

// the two production sources shown as cards above the batch list
const SRC = {
  SALES: { label: 'SALES INVOICE', fg: '#1D4ED8', bg: '#DBEAFE', accent: '#2563EB', icon: 'receipt' },
  DIRECT: { label: 'DIRECT BATCHING', fg: '#6D28D9', bg: '#EDE9FE', accent: '#7C3AED', icon: 'flask-outline' },
};

const count = (params) => api.get('/batches', { params: { ...params, limit: 1 } }).then((r) => r.data.data.total);

// Yes / No confirmation that works on web (window.confirm) and on phones (Alert)
const confirmAction = (message, title = 'Delete batch', okText = 'Delete') => new Promise((resolve) => {
  if (Platform.OS === 'web') { resolve(window.confirm(message)); return; }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
    { text: okText, style: 'destructive', onPress: () => resolve(true) },
  ], { cancelable: true, onDismiss: () => resolve(false) });
});
const confirmDelete = (message) => confirmAction(message);

const stamp16 = (iso) => (iso ? String(iso).replace('T', ' ').slice(0, 16) : '');

// ---------- tabs: Production (ready to start cards)  |  Batching (batch list) ----------
const TABS = [
  { value: 'production', label: 'Production', icon: 'clipboard-play-outline' },
  { value: 'batching', label: 'Batching', icon: 'scale-balance' },
];

// underline-style tabs (same look as New Sales Entry / Machine List)
function Tabs({ value, onChange, counts }) {
  const { pad } = useLayout();
  return (
    <Container>
      <View style={[tb.tabs, { marginHorizontal: pad }]}>
        {TABS.map((x) => {
          const on = x.value === value;
          const n = counts && counts[x.value];
          return (
            <Pressable key={x.value} onPress={() => onChange(x.value)} accessibilityRole="tab" accessibilityState={{ selected: on }}
              style={({ hovered }) => [tb.tab, on && tb.tabOn, hovered && !on && tb.tabHover]}>
              <MCI name={x.icon} size={18} color={on ? COLORS.primary : COLORS.grey} />
              <Text style={[tb.tabText, on && { color: COLORS.primary }]} numberOfLines={1}>{x.label}</Text>
              {n !== undefined && n !== null && (
                <View style={[tb.count, on && { backgroundColor: COLORS.primarySoft }]}>
                  <Text style={[tb.countText, on && { color: COLORS.primary }]}>{n}</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </View>
    </Container>
  );
}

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

// ---------- production cards (sales invoice requirements + released direct batches) ----------
function Bar({ label, done, total, color }) {
  return (
    <View style={{ marginTop: 6 }}>
      <View style={q.barHead}><Text style={q.barLabel}>{label}</Text><Text style={q.barVal}>{fmt(done)} / {fmt(total)} packs</Text></View>
      <View style={q.track}><View style={[q.fill, { width: `${pct(done, total)}%`, backgroundColor: color }]} /></View>
    </View>
  );
}

function Line({ icon, text, bold }) {
  if (!text) return null;
  return (
    <View style={q.line}>
      <MCI name={icon} size={15} color={COLORS.grey} />
      <Text style={[q.lineText, bold && { fontWeight: '900', color: COLORS.text }]} numberOfLines={1}>{text}</Text>
    </View>
  );
}

// c = { kind: 'SALES', req } | { kind: 'DIRECT', d }
function ProductionCard({ c, wide, canStart, canCancel, busy, verifying, onStart, onCancel }) {
  const direct = c.kind === 'DIRECT';
  const src = direct ? SRC.DIRECT : SRC.SALES;
  const r = c.req;
  const d = c.d;
  const left = direct ? 0 : toProduce(r);
  const startable = canStart && (direct || left > 0);
  const title = direct ? d.product_name : `${r.product_name} · ${r.packing_size_label}`;
  return (
    <Pressable onPress={startable ? onStart : undefined} disabled={!startable || busy} accessibilityRole="button"
      accessibilityLabel={startable ? `Start batching ${title}` : title}
      style={({ hovered, pressed }) => [q.card, wide && q.cardWide, { borderLeftColor: src.accent }, hovered && startable && { backgroundColor: '#FDF8F3' }, pressed && { opacity: 0.9 }, busy && { opacity: verifying ? 0.75 : 0.6 }]}>
      <View style={q.top}>
        <View style={[q.iconBox, { backgroundColor: src.bg }]}><MCI name={src.icon} size={20} color={src.fg} /></View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={q.name} numberOfLines={2}>{title}</Text>
          <View style={q.badges}>
            <View style={[q.src, { backgroundColor: src.bg }]}><Text style={[q.srcText, { color: src.fg }]}>{src.label}</Text></View>
            {direct
              ? <Badge tone="ok" text="READY FOR BATCHING" />
              : <Badge tone="ok" text={left > 0 ? 'READY FOR PRODUCTION' : 'IN PRODUCTION'} />}
          </View>
        </View>
        {direct && canCancel && (
          <Pressable onPress={onCancel} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Cancel direct batch ${d.id}`} style={q.cancel}>
            <MCI name="close-circle-outline" size={20} color={COLORS.grey} />
          </Pressable>
        )}
      </View>

      {direct ? (
        <View style={{ marginTop: 8 }}>
          <Line icon="pound" text={`Reference ${d.id}`} />
          <Line icon="scale" text={`Planned quantity ${fmt(d.planned_kg)} kg`} bold />
          <Line icon="clock-outline" text={stamp16(d.released_at) ? `Released ${stamp16(d.released_at)}` : ''} />
        </View>
      ) : (
        <View style={{ marginTop: 8 }}>
          <Line icon="receipt" text={r.invoice_no ? `Invoice ${r.invoice_no}` : 'Sales order'} />
          <Line icon="account-outline" text={r.customer_name} />
          <Line icon="package-variant-closed" text={`Production required ${fmt(left)} packs${left > 0 ? ` (≈ ${fmt(packsKg(r, left))} kg)` : ''}`} bold />
          <Bar label="Production" done={r.batched_packs} total={r.shortage_packs} color={COLORS.primary} />
          <Bar label="Packing" done={r.packed_packs} total={r.shortage_packs} color={COLORS.ok} />
          {pendingPack(r) > 0 && <Text style={q.note}>{fmt(pendingPack(r))} packs produced in batches are waiting to be packed (Packing page).</Text>}
        </View>
      )}

      {startable && (
        <View style={[q.cta, { backgroundColor: src.bg }]}>
          <MCI name="play-circle-outline" size={18} color={src.fg} />
          <Text style={[q.ctaText, { color: src.fg }]}>{verifying ? 'Verifying stock…' : 'Tap to start batching'}</Text>
          <MCI name="chevron-right" size={20} color={src.fg} />
        </View>
      )}
    </Pressable>
  );
}

export default function BatchListScreen({ navigation, route }) {
  const { can } = useAuth();
  const { toast } = useUi();
  const { isWide, isPhone, pad } = useLayout();
  const grid = useCardCols({ min: 260, phoneMin: 280 });
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState(route && route.params && route.params.tab === 'batching' ? 'batching' : 'production');   // Production tab opens first
  const [prodRefreshing, setProdRefreshing] = useState(false);
  const [showStart, setShowStart] = useState(false);
  const [active, setActive] = useState(null);
  const [counts, setCounts] = useState({});
  const [reqs, setReqs] = useState(null);          // sales requirements with a production shortage (null = loading)
  const [reqErr, setReqErr] = useState('');
  const [directs, setDirects] = useState([]);      // direct batches released from Production Preparation
  const [startReq, setStartReq] = useState(null);   // sales requirement the New Batch popup is opened for
  const [directCard, setDirectCard] = useState(null); // direct batch card the New Batch popup is opened for
  const [busyId, setBusyId] = useState(null);       // card whose stock is being verified before the batch popup opens
  const [directProduct, setDirectProduct] = useState(null); // product of the direct card (preselected in the popup)
  const dSearch = useDebounce(search, 400);
  const list = usePagedList('/batches', { search: dSearch || undefined });
  const canDelete = can('batching', 'delete');
  const canStart = can('batching', 'create');

  const loadActive = useCallback(async () => {
    try { setActive((await api.get('/batches/active')).data.data); } catch (e) { /* banner is optional */ }
  }, []);
  const loadReqs = useCallback(async () => {
    try { const items = await loadRequirementChecks({ withProcurement: false }); setReqs(items); setReqErr(''); return items; } catch (e) { setReqErr(errMsg(e)); setReqs((p) => p || []); return null; }
  }, []);
  const loadDirect = useCallback(async () => { setDirects(await loadDirectReleases()); }, []);

  // Sales card: the stock is read once more, so a batch is never created on an old check
  const startFor = async (r) => {
    if (busyId || startReq || directCard || showStart) return;
    setBusyId(`s${r.id}`);
    const items = await loadReqs();
    setBusyId(null);
    const now = items && items.find((x) => x.id === r.id);
    if (now && reqReady(now)) setStartReq(now);
    else toast(items ? 'Raw material is not fully available. The requirement is back in Production Preparation.' : 'Could not verify the raw material. Try again.');
  };

  // Direct card: same re-check, then the popup opens with the product already chosen
  const startDirect = async (d) => {
    if (busyId || startReq || directCard || showStart) return;
    setBusyId(d.id);
    try {
      // the kg the user typed for materials without a recipe quantity were kept with the card
      Object.entries(d.entered || {}).forEach(([mid, text]) => setEntered(d.check_id || `direct-${d.product_id}`, mid, text));
      const fresh = await loadDirectCheck(d.product_id, d.product_name, Number(d.planned_kg));
      if (reqReady(fresh)) { setDirectCard(d); setDirectProduct(d.product_id); setShowStart(true); }
      else toast('Raw material is not fully available. Check it again in Production Preparation, or cancel this card.');
    } catch (e) { toast(errMsg(e)); }
    setBusyId(null);
  };

  const cancelDirect = async (d) => {
    if (!(await confirmAction(`Cancel direct batch ${d.id} (${d.product_name}, ${fmt(d.planned_kg)} kg)? It will be removed from Batch Management.`, 'Cancel direct batch', 'Cancel it'))) return;
    await removeDirectRelease(d.id);
    loadDirect();
    toast(`Direct batch ${d.id} cancelled`);
  };

  const loadCounts = useCallback(() => {
    Promise.allSettled([count({}), count({ status: 'IN_PROGRESS' }), count({ status: 'COMPLETED' }), count({ status: 'ON_HOLD' }), count({ status: 'OPEN' })]).then((r) => {
      const v = (i) => (r[i].status === 'fulfilled' ? r[i].value : undefined);
      setCounts({ all: v(0), running: v(1), done: v(2), pending: v(3) === undefined && v(4) === undefined ? undefined : (v(3) || 0) + (v(4) || 0) });
    });
  }, []);

  const first = useRef(true);
  useFocusEffect(useCallback(() => {
    loadActive(); loadCounts(); loadReqs(); loadDirect();
    if (first.current) { first.current = false; return; }
    list.silentReload();
  }, [list.silentReload, loadActive, loadCounts, loadReqs, loadDirect]));

  // Release from Production Preparation: the card is already in the list; just confirm it. The user starts the batch by tapping the card.
  const handled = useRef(null);
  const stamp = route && route.params && route.params.at;
  useEffect(() => {
    const p = route && route.params;
    if (!p || !p.at || handled.current === p.at) return;
    handled.current = p.at;
    if (p.releasedRequirementId || p.releasedDirectId) setTab('production');
    (async () => {
      if (p.releasedRequirementId) {
        const items = await loadReqs();
        const now = items && items.find((x) => x.id === p.releasedRequirementId);
        toast(now && reqReady(now) ? `${now.product_name}: released. Tap its card to start batching.` : 'This requirement is not verified. Complete it in Production Preparation first.');
      } else if (p.releasedDirectId) {
        await loadDirect();
        toast(`Direct batch ${p.releasedDirectId} released. Tap its card to start batching.`);
      }
      navigation.setParams({ releasedRequirementId: undefined, releasedDirectId: undefined, at: undefined });
    })();
  }, [stamp]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const p = route && route.params;
    if (p && (p.tab === 'production' || p.tab === 'batching')) setTab(p.tab);
  }, [route && route.params && route.params.tab]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshProduction = async () => {
    setProdRefreshing(true);
    await Promise.allSettled([loadReqs(), loadDirect()]);
    setProdRefreshing(false);
  };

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
  const cards = [
    ...directs.map((d) => ({ kind: 'DIRECT', key: `d${d.id}`, d })),
    ...visibleReqs.map((r) => ({ kind: 'SALES', key: `s${r.id}`, req: r })),
  ];

  const empty = <EmptyView icon="⚖️" message="No batches yet" />;
  const footer = list.loadingMore ? <ActivityIndicator style={{ margin: 16 }} color={COLORS.primary} /> : null;

  const closeModal = () => { setShowStart(false); setStartReq(null); setDirectProduct(null); setDirectCard(null); };

  return (
    <View style={s.wrap}>
      <PageToolbar icon="scale-balance" title="Batch Management" desc="Create and track production batches" count={list.total} noun="batch" search={search} onSearch={(v) => { setSearch(v); if (v && tab !== 'batching') setTab('batching'); }}
        placeholder="Search batch no / product" addLabel="New Batch" onAdd={canStart ? () => setShowStart(true) : null}>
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

      <Tabs value={tab} onChange={setTab} counts={{ production: reqs === null ? undefined : cards.length, batching: list.total }} />

      {tab === 'production' && (
        <Container fill>
          {reqs === null && !directs.length ? <LoadingView /> : (
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 20 }} showsVerticalScrollIndicator={false}
              refreshControl={<RefreshControl refreshing={prodRefreshing} onRefresh={refreshProduction} colors={[COLORS.primary]} />}>
              {!!reqErr && !reqs?.length && <Text style={q.errText}>{`Sales requirements could not be loaded: ${reqErr}`}</Text>}
              {(cards.length > 0 || pendingN > 0) ? (
                <View style={[q.wrap, { marginHorizontal: pad }]}>
                  <View style={q.headRow}>
                    <Text style={q.title}>Production ready to start ({cards.length})</Text>
                    <View style={{ flexDirection: 'row' }}>
                      <View style={[q.src, { backgroundColor: SRC.SALES.bg, marginRight: 6 }]}><Text style={[q.srcText, { color: SRC.SALES.fg }]}>{`${visibleReqs.length} SALES`}</Text></View>
                      <View style={[q.src, { backgroundColor: SRC.DIRECT.bg }]}><Text style={[q.srcText, { color: SRC.DIRECT.fg }]}>{`${directs.length} DIRECT`}</Text></View>
                    </View>
                  </View>
                  <Text style={q.hint}>Only production released from Production Preparation (all raw material verified) is listed here. Tap a card to start batching.</Text>
                  {pendingN > 0 && (
                    <Pressable onPress={() => navigation.navigate('PreparationList')} disabled={!can('production_prep', 'view')} accessibilityRole="button" style={q.pending}>
                      <MCI name="clipboard-clock-outline" size={18} color={COLORS.warn} />
                      <Text style={q.pendingText}>{`${pendingN} requirement${pendingN > 1 ? 's are' : ' is'} pending raw material verification`}{can('production_prep', 'view') ? ' · open Production Preparation' : ''}</Text>
                    </Pressable>
                  )}
                  <View style={isWide ? q.grid : undefined}>
                    {cards.map((c) => (
                      <ProductionCard key={c.key} c={c} wide={isWide} canStart={canStart} canCancel={can('production_prep', 'create')}
                        busy={!!busyId || !!startReq || !!directCard || showStart}
                        verifying={busyId === (c.kind === 'DIRECT' ? c.d.id : `s${c.req.id}`)}
                        onStart={() => (c.kind === 'DIRECT' ? startDirect(c.d) : startFor(c.req))} onCancel={() => cancelDirect(c.d)} />
                    ))}
                  </View>
                </View>
              ) : (
                <EmptyView icon="🏭" message="No production ready to start" />
              )}
            </ScrollView>
          )}
        </Container>
      )}

      {tab === 'batching' && (
        <Container fill>
          {list.loading ? <LoadingView /> : list.error && !list.items.length ? <EmptyView error={list.error} onRetry={list.reload} /> : isWide ? (
            <View style={[s.table, SHADOW.sm, { marginHorizontal: pad }]}>
              <TableHead showActions={canDelete} />
              <FlatList
                data={list.items}
                keyExtractor={(i) => String(i.id)}
                refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => { list.refresh(); loadActive(); loadCounts(); loadDirect(); }} colors={[COLORS.primary]} />}
                onEndReached={list.loadMore} onEndReachedThreshold={0.4}
                ListEmptyComponent={empty}
                ListFooterComponent={footer}
                renderItem={({ item, index }) => <TableRow item={item} index={index} onOpen={() => open(item)} onDelete={canDelete ? () => remove(item) : null} />}
              />
            </View>
          ) : (
            <CardList {...grid} data={list.items} keyExtractor={(i) => String(i.id)}
              refreshControl={<RefreshControl refreshing={list.refreshing} onRefresh={() => { list.refresh(); loadActive(); loadCounts(); loadDirect(); }} colors={[COLORS.primary]} />}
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
      )}

      <StartBatchModal visible={showStart || !!startReq} requirement={startReq} initialProductId={directProduct}
        directInfo={directCard ? { ref: directCard.id, kg: directCard.planned_kg, product_name: directCard.product_name } : null}
        onDismiss={closeModal}
        onSaved={(b) => {
          const done = directCard;
          closeModal();
          setTab('batching');
          if (done) removeDirectRelease(done.id).then(loadDirect);   // the direct card is used up once its batch exists
          list.reload(); loadActive(); loadCounts(); loadReqs(); loadDirect();
          toast(`Batch ${b.batch_no} saved - next: ${stageText(b)}`);
        }} />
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

const tb = StyleSheet.create({
  tabs: { flexDirection: 'row', marginTop: 4, marginBottom: 6, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  tab: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 14, marginRight: 8, borderBottomWidth: 2, borderBottomColor: 'transparent', marginBottom: -1 },
  tabOn: { borderBottomColor: COLORS.primary },
  tabHover: { backgroundColor: 'rgba(0,0,0,0.03)' },
  tabText: { marginLeft: 8, fontSize: 14, fontWeight: '800', color: COLORS.grey, flexShrink: 1 },
  count: { marginLeft: 8, minWidth: 22, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: COLORS.greyBg },
  countText: { fontSize: 11, fontWeight: '900', color: COLORS.grey },
});

const q = StyleSheet.create({
  wrap: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: COLORS.border, padding: 12, marginTop: 8 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' },
  title: { fontSize: 15, fontWeight: '900', color: COLORS.text, marginRight: 8 },
  hint: { fontSize: 12, fontWeight: '600', color: COLORS.grey, marginTop: 2, marginBottom: 8 },
  errText: { color: COLORS.danger, fontWeight: '700', fontSize: 12.5, marginHorizontal: 16, marginTop: 8 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start' },
  card: { borderWidth: 1, borderColor: COLORS.border, borderLeftWidth: 5, borderRadius: 14, padding: 12, marginBottom: 8, backgroundColor: '#FFFDFB' },
  cardWide: { width: '49.3%' },
  top: { flexDirection: 'row', alignItems: 'flex-start' },
  iconBox: { width: 38, height: 38, borderRadius: 11, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  name: { fontSize: 15, fontWeight: '800', color: COLORS.text },
  badges: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 5 },
  src: { borderRadius: 999, paddingVertical: 3, paddingHorizontal: 10, marginRight: 6 },
  srcText: { fontSize: 11, fontWeight: '900', letterSpacing: 0.4 },
  cancel: { marginLeft: 6, padding: 2 },
  line: { flexDirection: 'row', alignItems: 'center', marginTop: 3 },
  lineText: { marginLeft: 6, fontSize: 12.5, fontWeight: '600', color: COLORS.textSoft, flexShrink: 1 },
  barHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 },
  barLabel: { fontSize: 11.5, fontWeight: '800', color: COLORS.textSoft },
  barVal: { fontSize: 11.5, fontWeight: '700', color: COLORS.grey },
  track: { height: 7, borderRadius: 4, backgroundColor: COLORS.greyBg, overflow: 'hidden' },
  fill: { height: 7, borderRadius: 4 },
  note: { fontSize: 12, fontWeight: '700', color: COLORS.warn, marginTop: 6 },
  pending: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.warnBg, borderRadius: 10, padding: 10, marginBottom: 8 },
  pendingText: { flex: 1, marginLeft: 8, fontSize: 12.5, fontWeight: '700', color: COLORS.warn },
  cta: { flexDirection: 'row', alignItems: 'center', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10, marginTop: 10 },
  ctaText: { flex: 1, marginLeft: 6, fontSize: 13, fontWeight: '800' },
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