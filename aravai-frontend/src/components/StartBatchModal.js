import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, TextInput, Pressable, StyleSheet } from 'react-native';
import { Text, ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import api, { errMsg } from '../api';
import ModalShell from './ModalShell';
import AddMaterialModal from './AddMaterialModal';
import FormField from './FormField';
import SelectField from './SelectField';
import FormRow from './FormRow';
import useOptions from '../hooks/useOptions';
import useLayout from '../hooks/useLayout';
import WeightImageVerify from './WeightImageVerify';
import RoastPlanSection, { cleanPairs, pairError, suggestPairs } from './RoastPlanSection';
import { ErrorBox, ModalFooter } from './FormBits';
import { COLORS, fmt } from '../theme';
import { REQUIRE_WEIGHT_PHOTO } from '../config';
import { toProduce, packsKg, materialsVerified } from '../salesRequirements';

const r3 = (n) => Math.round(n * 1000) / 1000;
const lineQty = (b, w) => (Number(b) || 0) * (Number(w) || 0);
// weighed qty of a material = first line + the extra bag-size lines
const sumQty = (cur) => lineQty(cur.bags, cur.wt) + (cur.extra || []).reduce((a, l) => a + lineQty(l.bags, l.wt), 0);
const recalc = (cur) => {
  if (!cur.touched || (cur.extra || []).length) { const q = sumQty(cur); cur.qty = q > 0 ? String(r3(q)) : ''; }
  return cur;
};
// weighing is in kg; a GRAM material keeps its stock in grams
const stockKg = (i) => Number(i.current_stock || 0) / (String(i.unit || '').toUpperCase() === 'GRAM' ? 1000 : 1);
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// Compact sheet-style table, like the paper "ARAVAI BATCHING PROCESS PLAN":
// CODE | MATERIAL NAME | NO OF BAGS | WEIGHT | WEIGHED QTY | ACTIONS (photo / add bag size / delete)
// Filtering is NOT chosen here any more: it comes from the recipe (Recipe Management).
// Lives outside the modal component so the inputs keep focus while typing.
const COL = { code: 76, bags: 72, wt: 90, qty: 100, photo: 120 };

// Calm, neutral note box (replaces the coloured InfoBox in this screen)
function Note({ text }) {
  return (
    <View style={t.note}>
      <Text style={t.noteText}>{text}</Text>
    </View>
  );
}

function Stat({ label, value, sub, color }) {
  return (
    <View style={t.stat}>
      <Text style={t.statL} numberOfLines={1}>{label}</Text>
      <Text style={[t.statV, color && { color }]} numberOfLines={1}>{value}</Text>
      {!!sub && <Text style={t.statS} numberOfLines={1}>{sub}</Text>}
    </View>
  );
}

// the sales requirement this batch is made for (replaces the long note)
function ReqSummary({ r, packs }) {
  const left = toProduce(r);
  const mine = Math.min(Math.floor(Number(packs) || 0), left);
  return (
    <View style={t.req}>
      <View style={t.reqHead}>
        <MCI name="receipt" size={18} color="#1D4ED8" />
        <Text style={t.reqTitle} numberOfLines={1}>{`${r.product_name} · ${r.packing_size_label}`}</Text>
        {!!r.invoice_no && <View style={t.reqChip}><Text style={t.reqChipText}>{`Invoice ${r.invoice_no}`}</Text></View>}
        {!!r.customer_name && <View style={t.reqChip}><Text style={t.reqChipText} numberOfLines={1}>{r.customer_name}</Text></View>}
      </View>
      <View style={t.stats}>
        <Stat label="SALES QTY" value={fmt(r.required_packs)} sub="packs" />
        <Stat label="FG STOCK" value={fmt(r.available_stock)} sub="packs" />
        <Stat label="STILL TO PRODUCE" value={fmt(left)} sub={`≈ ${fmt(packsKg(r, left))} kg`} color={COLORS.warn} />
        <Stat label="THIS BATCH" value={fmt(mine)} sub={`≈ ${fmt(packsKg(r, mine))} kg`} color={COLORS.primary} />
      </View>
      <Text style={t.reqHint}>Produce less now to split this requirement into several batches.</Text>
    </View>
  );
}

function Cell({ value, onChange, placeholder, digits, error, width, readOnly }) {
  const clean = (t) => {
    if (digits) return t.replace(/[^0-9]/g, '');
    let x = t.replace(/[^0-9.]/g, '');
    const i = x.indexOf('.');
    return i === -1 ? x : x.slice(0, i + 1) + x.slice(i + 1).replace(/\./g, '');
  };
  return (
    <TextInput value={value || ''} onChangeText={(t) => onChange(clean(t))} placeholder={placeholder} placeholderTextColor="#B8A99C"
      keyboardType={digits ? 'number-pad' : 'decimal-pad'} textAlign="center" editable={!readOnly}
      style={[t.cell, { width }, readOnly && { backgroundColor: COLORS.greyBg }, !!error && { borderColor: COLORS.danger, backgroundColor: COLORS.dangerBg }]} />
  );
}

function SheetHeader({ wide }) {
  if (!wide) return null;
  return (
    <View style={t.head}>
      <Text style={[t.th, { width: COL.code }]}>CODE</Text>
      <Text style={[t.th, { flex: 1 }]}>MATERIAL NAME</Text>
      <Text style={[t.th, { width: COL.bags, textAlign: 'center' }]}>NO OF BAGS</Text>
      <Text style={[t.th, { width: COL.wt, textAlign: 'center' }]}>WEIGHT (KG)</Text>
      <Text style={[t.th, { width: COL.qty, textAlign: 'center' }]}>WEIGHED QTY</Text>
      <Text style={[t.th, { width: COL.photo, textAlign: 'center' }]}>ACTIONS</Text>
    </View>
  );
}

// Weighing machine photo button of one material row: grey upload icon (not checked) / green tick (MATCH or verified) / red or amber alert
// Colour is only used for a real status; the default state stays neutral.
function PhotoBtn({ photo, onPress }) {
  const st = photo && photo.status;
  const stale = !!(photo && photo.stale);
  const name = photo && photo.passed ? 'check-circle' : (st || stale) ? 'alert-circle' : 'image-plus';
  const color = photo && photo.passed ? COLORS.ok : (st === 'MISMATCH' || (photo && photo.machineStatus === 'MISMATCH')) ? COLORS.danger : (st === 'UNREADABLE' || stale) ? COLORS.warn : COLORS.grey;
  return (
    <Pressable onPress={onPress} hitSlop={4} style={t.iconBtn} accessibilityRole="button" accessibilityLabel="Weighing machine photo">
      <MCI name={name} size={18} color={color} />
    </Pressable>
  );
}

function SheetRow({ item, row, errors, wide, onChange, onLine, onAddLine, onRemoveLine, onRemoveMaterial, canRemove, photo, panel, onTogglePhoto, onPhoto }) {
  const extra = row.extra || [];
  const stock = stockKg(item);
  const used = Number(row.qty) || 0;
  const left = r3(stock - used);   // raw material stock after this batch
  const filter = Number(item.needs_filtering) === 1; // set in Recipe Management, read only here
  const inputs = (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Cell width={COL.bags} digits placeholder="Bags" value={row.bags} onChange={(x) => onChange('bags', x)} error={errors.bags} />
      <Text style={t.x}>×</Text>
      <Cell width={COL.wt} placeholder="kg/bag" value={row.wt} onChange={(x) => onChange('wt', x)} error={errors.wt} />
      <Text style={t.x}>=</Text>
      <Cell width={COL.qty} placeholder="Qty kg" value={extra.length > 0 ? (lineQty(row.bags, row.wt) > 0 ? String(r3(lineQty(row.bags, row.wt))) : '') : row.qty} onChange={(x) => onChange('qty', x)} error={errors.qty} readOnly={extra.length > 0} />
    </View>
  );
  const tail = wide ? COL.photo : 32;
  const camBtn = <PhotoBtn photo={photo} onPress={onTogglePhoto} />;
  // more bag sizes of the same material (icon beside the photo button)
  const addBtn = (
    <Pressable onPress={onAddLine} hitSlop={8} accessibilityRole="button" accessibilityLabel="Add bag size" style={[t.iconBtn, { marginLeft: 8 }]}>
      <MCI name="plus" size={18} color={COLORS.grey} />
    </Pressable>
  );
  // delete icon beside the photo button (hidden when only one material is left)
  const delBtn = canRemove ? (
    <Pressable onPress={onRemoveMaterial} hitSlop={8} accessibilityRole="button" accessibilityLabel="Remove this material from the batch" style={[t.iconBtn, { marginLeft: 8 }]}>
      <MCI name="trash-can-outline" size={18} color={COLORS.grey} />
    </Pressable>
  ) : null;
  const process = `${item.process_type === 'FILTER_ONLY' ? 'Filtering Only' : filter ? 'Filtering + Roasting' : 'Roasting Only'}${item.roast_type === 'ROAST_PARTNER' ? ' · Roasting with Partner' : ''}`;
  return (
    <View style={t.row}>
      <View style={[t.rowMain, !wide && { flexDirection: 'column', alignItems: 'flex-start' }]}>
        <View style={[{ flexDirection: 'row', alignItems: 'center' }, wide ? { flex: 1 } : { marginBottom: 6, alignSelf: 'stretch' }]}>
          <View style={t.code}><Text style={t.codeText}>{item.material_code}</Text></View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={t.name} numberOfLines={1}>{item.material_name}</Text>
            <Text style={t.meta} numberOfLines={2}>
              <Text>{`Stock ${fmt(stock)} kg`}</Text>
              {used > 0 && <Text style={[t.after, left < 0 && { color: COLORS.danger }]}>{` → ${fmt(left)} kg after this batch`}</Text>}
              <Text>{' · '}</Text>
              <Text style={t.fTag}>{`${process} (from recipe)`}</Text>
            </Text>
          </View>
          {!wide && <View style={{ flexDirection: 'row', alignItems: 'center', marginLeft: 8 }}>{camBtn}{addBtn}{delBtn}</View>}
        </View>
        {inputs}
        {wide && <View style={{ width: COL.photo, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>{camBtn}{addBtn}{delBtn}</View>}
      </View>
      {/* more bag sizes of the same material: 10 kg x 3 = 30, then 5 kg x 4 = 20 -> weighed qty 50 */}
      {extra.map((l, n) => (
        <View key={n} style={t.extraRow}>
          <Cell width={COL.bags} digits placeholder="Bags" value={l.bags} onChange={(x) => onLine(n, 'bags', x)} error={errors.lines && !(Number(l.bags) >= 1)} />
          <Text style={t.x}>×</Text>
          <Cell width={COL.wt} placeholder="kg/bag" value={l.wt} onChange={(x) => onLine(n, 'wt', x)} error={errors.lines && !(Number(l.wt) > 0)} />
          <Text style={t.x}>=</Text>
          <View style={[t.lineQty, { width: COL.qty }]}><Text style={t.lineQtyText}>{fmt(lineQty(l.bags, l.wt))}</Text></View>
          <Pressable onPress={() => onRemoveLine(n)} hitSlop={8} accessibilityLabel="Remove bag size" style={{ width: tail, alignItems: 'center' }}>
            <MCI name="close-circle-outline" size={19} color={COLORS.grey} />
          </Pressable>
        </View>
      ))}
      {extra.length > 0 && <Text style={t.matTotal}>{`Total ${item.material_name}: ${fmt(Number(row.qty) || 0)} kg`}</Text>}
      {!!(errors.bags || errors.wt || errors.qty || errors.photo) && <Text style={t.err}>{errors.qty || errors.bags || errors.wt || errors.photo}</Text>}
      {/* kept mounted once opened, so a verified photo is not lost when the panel is closed */}
      {panel !== undefined && (
        <View style={panel === 'open' ? { marginTop: 8 } : { display: 'none' }}>
          <WeightImageVerify key={item.material_id} batchId={null} materialId={item.material_id} enteredWeight={row.qty} required={REQUIRE_WEIGHT_PHOTO} error={errors.photo} onChange={onPhoto} />
        </View>
      )}
    </View>
  );
}

const t = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 8, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  th: { fontSize: 11, fontWeight: '900', letterSpacing: 0.6, color: COLORS.grey },
  row: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: COLORS.border, paddingVertical: 12, paddingHorizontal: 8 },
  rowMain: { flexDirection: 'row', alignItems: 'center' },
  code: { width: COL.code - 8, marginRight: 8 },
  codeText: { fontSize: 11, fontWeight: '700', letterSpacing: 0.5, color: COLORS.grey },
  name: { fontSize: 14.5, fontWeight: '800', color: COLORS.text },
  meta: { fontSize: 11, fontWeight: '600', color: COLORS.grey, marginTop: 1 },
  fTag: { fontSize: 11, fontWeight: '600', color: COLORS.grey },
  cell: { height: 34, borderWidth: 1, borderColor: COLORS.border, borderRadius: 6, backgroundColor: '#fff', fontSize: 14, fontWeight: '600', color: COLORS.text, paddingHorizontal: 4, outlineStyle: 'none' },
  x: { width: 14, textAlign: 'center', color: COLORS.grey, fontWeight: '800' },
  err: { color: COLORS.danger, fontSize: 11.5, fontWeight: '700', marginTop: 2, marginLeft: 4 },
  extraRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', marginTop: 4 },
  lineQty: { height: 34, borderWidth: 1, borderColor: COLORS.border, borderRadius: 6, backgroundColor: COLORS.greyBg, alignItems: 'center', justifyContent: 'center' },
  lineQtyText: { fontSize: 13.5, fontWeight: '700', color: COLORS.text },
  iconBtn: { width: 32, height: 32, borderRadius: 8, borderWidth: 1, borderColor: COLORS.border, alignItems: 'center', justifyContent: 'center' },
  matTotal: { alignSelf: 'flex-end', marginTop: 3, marginRight: 4, fontSize: 12, fontWeight: '800', color: COLORS.text },
  fcheck: { flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderTopColor: COLORS.border, paddingVertical: 12, paddingHorizontal: 8, marginTop: 4 },
  fcheckOn: {},
  addMat: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 10 },
  addMatText: { marginLeft: 6, fontSize: 13.5, fontWeight: '700', color: COLORS.grey },
  removed: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', marginTop: 6 },
  undo: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: COLORS.border, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4, marginRight: 6, marginTop: 4 },
  note: { borderLeftWidth: 3, borderLeftColor: COLORS.border, paddingLeft: 10, paddingVertical: 2, marginBottom: 10 },
  noteText: { fontSize: 12.5, fontWeight: '600', color: COLORS.grey, lineHeight: 18 },
  totalBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderTopWidth: 1, borderTopColor: COLORS.border, paddingVertical: 12, paddingHorizontal: 8, marginTop: 4, marginBottom: 8 },
  totalLabel: { fontWeight: '700', fontSize: 13, color: COLORS.grey },
  totalValue: { fontWeight: '800', fontSize: 17, color: COLORS.text },
  totalSub: { fontSize: 11.5, fontWeight: '600', color: COLORS.grey, marginTop: 2 },
  after: { fontSize: 11, fontWeight: '800', color: COLORS.ok },
  impact: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.okBg, borderRadius: 10, padding: 10, marginBottom: 10 },
  impactText: { flex: 1, marginLeft: 8, fontSize: 12.5, fontWeight: '700', color: COLORS.ok },
  secHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, marginBottom: 2, paddingHorizontal: 8 },
  secTitle: { fontSize: 13.5, fontWeight: '900', color: COLORS.text },
  secSub: { fontSize: 12, fontWeight: '700', color: COLORS.grey },
  req: { backgroundColor: '#F4F8FF', borderWidth: 1, borderColor: '#D6E4FF', borderRadius: 14, padding: 12, marginBottom: 12 },
  reqHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
  reqTitle: { flexShrink: 1, marginLeft: 8, marginRight: 8, fontSize: 15, fontWeight: '900', color: COLORS.text },
  reqChip: { backgroundColor: '#fff', borderWidth: 1, borderColor: '#D6E4FF', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, marginRight: 6, maxWidth: 200 },
  reqChipText: { fontSize: 11.5, fontWeight: '700', color: '#1D4ED8' },
  stats: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 },
  stat: { flexGrow: 1, flexBasis: 120, backgroundColor: '#fff', borderRadius: 10, paddingVertical: 8, paddingHorizontal: 10, marginRight: 8, marginBottom: 4 },
  statL: { fontSize: 9.5, fontWeight: '800', letterSpacing: 0.5, color: COLORS.grey },
  statV: { fontSize: 20, fontWeight: '900', color: COLORS.text, marginTop: 2 },
  statS: { fontSize: 11, fontWeight: '600', color: COLORS.grey, marginTop: 1 },
  reqHint: { fontSize: 12, fontWeight: '600', color: COLORS.grey, marginTop: 6 },
});

// latest active recipe version of a product (null when there is none)
const fetchRecipe = async (productId) => {
  const l = (await api.get('/recipes', { params: { product_id: productId, active: 'true', limit: 1 } })).data.data.items;
  if (!l.length) return null;
  return (await api.get(`/recipes/${l[0].id}`)).data.data;
};

// New batch (follows the Aravai batching sheet): date, product -> its recipe materials -> bags / weight / weighed qty
// for each -> save.  Saving closes BATCHING; the batch continues at FILTERING and/or ROASTING.
// Which materials need Filtering is read from the recipe (Recipe Management); it is not asked here.
// requirement (optional) = a sales production requirement: the product is fixed and the batch covers only the packs typed below (partial production allowed).
// initialProductId (optional, no requirement) = product preselected by Production Preparation (Direct Batching).
export default function StartBatchModal({ visible, onDismiss, onSaved, requirement, initialProductId }) {
  const { isWide } = useLayout();
  const products = useOptions('/products', { active: 'true' }, (p) => ({ value: p.id, label: p.product_name }), visible);
  // any active weighing machine can be chosen, also one that was used for an earlier batch (no "in use" lock)
  const machines = useOptions('/batches/weighing-machines', {}, (m) => ({ value: m.id, label: `${m.machine_code} - ${m.machine_name}`, code: m.machine_code, name: m.machine_name }), visible);
  const [date, setDate] = useState(today());
  const [productId, setProductId] = useState(null);
  const [machineId, setMachineId] = useState(null);
  const [removed, setRemoved] = useState({}); // material_id -> true when the material is left out of this batch
  const [recipe, setRecipe] = useState(null); // { id, ingredients: [...] }
  const [loadingRecipe, setLoadingRecipe] = useState(false);
  const [rows, setRows] = useState({}); // material_id -> { bags, wt, qty, touched }
  const [photos, setPhotos] = useState({}); // material_id -> { imageId, passed, status } weighing machine photo check
  const [panels, setPanels] = useState({}); // material_id -> 'open' | 'closed' (undefined = photo panel never opened)
  const [errors, setErrors] = useState({});
  const [packs, setPacks] = useState('');   // packs of the sales requirement this batch is for
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false); // double-tap guard: a second Save press while the first request runs must not create a second batch (stock would be deducted twice)
  const [err, setErr] = useState('');
  const [processMode, setProcessMode] = useState('SEQUENTIAL'); // Sequential | Simultaneous
  const [pairs, setPairs] = useState([]);                       // roasting partner pairs [{ a, b }]
  const [addOpen, setAddOpen] = useState(false); // "Add Material" popup

  useEffect(() => {
    if (visible) {
      setAddOpen(false);
      setDate(today()); setProductId(requirement ? requirement.product_id : (initialProductId || null)); setPacks(requirement ? String(toProduce(requirement)) : ''); setRecipe(null); setRows({}); setPhotos({}); setPanels({}); setErrors({}); setErr(''); setSaving(false); savingRef.current = false;
      setMachineId(null); setRemoved({}); setProcessMode('SEQUENTIAL'); setPairs([]);
    }
  }, [visible]); // eslint-disable-line

  useEffect(() => {
    setRecipe(null); setRows({}); setPhotos({}); setPanels({}); setErrors({}); setRemoved({});
    setPairs([]); setProcessMode('SEQUENTIAL');
    setLoadingRecipe(false); // a cancelled request never clears the spinner itself
    if (!visible || !productId) return undefined;
    let live = true;
    (async () => {
      setLoadingRecipe(true); setErr('');
      try {
        const r = await fetchRecipe(productId);
        if (!r) { if (live) setErr('This product has no active recipe. Create the recipe first.'); }
        else if (live) { setRecipe(r); setPairs(suggestPairs(r.ingredients)); }   // A+B, C+D ... suggested from the recipe; the operator can change them
      } catch (e) { if (live) setErr(errMsg(e)); }
      if (live) setLoadingRecipe(false);
    })();
    return () => { live = false; };
  }, [productId, visible]);

  // bags x weight fills "weighed qty" until the user types a weighed qty by hand
  const change = (id) => (k, t) => setRows((p) => {
    const cur = { ...(p[id] || {}), [k]: t };
    if (k === 'qty') cur.touched = true;
    else recalc(cur);
    return { ...p, [id]: cur };
  });
  // extra bag sizes (3 x 10 kg + 4 x 5 kg = 50 kg)
  const addLine = (id) => () => setRows((p) => {
    const cur = { ...(p[id] || {}), extra: [...((p[id] || {}).extra || []), { bags: '', wt: '' }] };
    return { ...p, [id]: recalc(cur) };
  });
  const changeLine = (id) => (n, k, t) => setRows((p) => {
    const cur = { ...(p[id] || {}), extra: ((p[id] || {}).extra || []).map((l, j) => (j === n ? { ...l, [k]: t } : l)) };
    return { ...p, [id]: recalc(cur) };
  });
  const removeLine = (id) => (n) => setRows((p) => {
    const cur = { ...(p[id] || {}), extra: ((p[id] || {}).extra || []).filter((_, j) => j !== n) };
    if (!cur.extra.length) cur.touched = false;
    return { ...p, [id]: recalc(cur) };
  });

  const total = useMemo(() => r3(Object.entries(rows).reduce((a, [id, x]) => a + (removed[id] ? 0 : (Number(x.qty) || 0)), 0)), [rows, removed]);

  const togglePhoto = (id) => () => setPanels((p) => ({ ...p, [id]: p[id] === 'open' ? 'closed' : 'open' }));
  const onPhoto = (id) => (st) => {
    setPhotos((p) => ((p[id] && p[id].imageId === st.imageId && p[id].passed === st.passed && p[id].status === st.status && p[id].machineStatus === st.machineStatus && !!p[id].hasPhoto === !!st.hasPhoto && !!p[id].stale === !!st.stale) ? p : { ...p, [id]: st }));
    if (st.stale) setPanels((p) => (p[id] === 'open' ? p : { ...p, [id]: 'open' })); // weighed qty changed (e.g. bag size added): ask for the photo check again
  };

  // The weight read from the photo is only compared with the weighed qty; it never replaces it.
  // QR scanning / machine identification on the photo is switched off (MACHINE_QR_ENABLED in config.js); the machine chosen above is only stored with the batch.

  // materials that are part of this batch (a material can be removed with the delete icon beside the photo button)
  const active = recipe ? recipe.ingredients.filter((i) => !removed[i.material_id]) : [];
  const removedItems = recipe ? recipe.ingredients.filter((i) => removed[i.material_id]) : [];
  const removeMaterial = (id) => () => {
    setRemoved((p) => ({ ...p, [id]: true }));
    setPairs((p) => p.map((x) => (x.a === id ? { ...x, a: null } : x.b === id ? { ...x, b: null } : x))); // a removed material leaves its pair
    setRows((p) => { const n = { ...p }; delete n[id]; return n; });
    setPhotos((p) => { const n = { ...p }; delete n[id]; return n; });
    setErrors({});
  };
  const restoreMaterial = (id) => () => setRemoved((p) => ({ ...p, [id]: false }));

  // A material was added to the product recipe (the server saves a NEW recipe version; earlier batches keep the recipe version
  // they were made with, so the new material never shows up in them). Reload the recipe but keep everything typed so far.
  const onMaterialAdded = async () => {
    setAddOpen(false);
    try {
      const r = await fetchRecipe(productId);
      if (r) setRecipe(r);
    } catch (e) { setErr(errMsg(e)); }
  };

  // Filtering comes from the recipe: materials flagged there go to Filtering, the others go straight to Roasting.
  const filterItems = active.filter((i) => Number(i.needs_filtering) === 1);
  const needsFiltering = filterItems.length > 0;

  // Weighing machine photo check is OFF for now (REQUIRE_WEIGHT_PHOTO = false in config.js):
  // a photo is optional and never blocks Save Batch. Turn it on by setting REQUIRE_WEIGHT_PHOTO = true.
  const photoPending = !REQUIRE_WEIGHT_PHOTO ? [] : active.filter((i) => {
    const p = photos[i.material_id];
    return !(p && p.passed && String(p.materialId) === String(i.material_id));
  });
  // Save Batch stays clickable for the other fields so that every empty / wrong one is highlighted when it is pressed,
  // but it is locked until QR and weight verification have passed for the materials above.
  // A sales requirement that came from Batching carries its raw material verification (requirement.check): no batch until every ingredient is available.
  const notVerified = !!requirement && !!requirement.check && !materialsVerified(requirement);
  const canSave = !!recipe && active.length > 0 && photoPending.length === 0 && !notVerified;
  const usedCount = active.filter((i) => Number((rows[i.material_id] || {}).qty) > 0).length;
  const target = requirement ? packsKg(requirement, Math.min(Math.floor(Number(packs) || 0), toProduce(requirement))) : 0;   // finished powder planned for this batch

  const save = async () => {
    if (savingRef.current) return; // already saving: ignore the second tap
    if (notVerified) { setErr('Raw material is not fully available. Verify the stock (Recheck Stock) before creating the batch.'); return; }
    const e = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) e.date = 'Use YYYY-MM-DD';
    if (!productId) e.product = 'Select the product';
    const reqPacks = requirement ? Math.floor(Number(packs) || 0) : 0;
    if (requirement) {
      if (!(reqPacks >= 1)) e.packs = 'Enter the packs to produce';
      else if (reqPacks > toProduce(requirement)) e.packs = `Only ${fmt(toProduce(requirement))} packs still need production`;
    }
    if (!machineId) e.machine = 'Select the weighing machine';
    if (recipe) {
      if (!active.length) e.total = 'A batch needs at least one material';
      // every material of the batch must be completely filled: bags, kg/bag and weighed qty
      active.forEach((i) => {
        const x = rows[i.material_id] || {};
        const k = `m${i.material_id}`;
        const multi = (x.extra || []).length > 0;
        if (!(Number(x.bags) >= 1)) e[`${k}bags`] = 'Enter number of bags';
        if (!(Number(x.wt) > 0)) e[`${k}wt`] = 'Enter weight per bag';
        if (!x.qty || !(Number(x.qty) > 0)) e[`${k}qty`] = 'Enter weighed qty';
        else if (Number(x.qty) > stockKg(i) + 0.0005) e[`${k}qty`] = `Only ${fmt(stockKg(i))} kg in stock`;
        if (multi && (x.extra || []).some((l) => !(Number(l.bags) >= 1) || !(Number(l.wt) > 0))) { e[`${k}qty`] = 'Fill bags and kg/bag in every bag size line'; e[`${k}lines`] = true; }
      });
      if (!e.total && !(total > 0)) e.total = 'Enter the quantity for every material';
      if (pairError(pairs)) e.pairs = pairError(pairs);
      // the photo weight must be a MATCH with the weighed qty - checked again by the server
      {
        const missing = photoPending;
        if (missing.length) {
          e.photo = `Weight MATCH with the weighing machine photo is needed for: ${missing.map((i) => i.material_name).join(', ')}`;
          missing.forEach((i) => { e[`m${i.material_id}photo`] = 'Verify the weighed qty with the weighing machine photo (MATCH needed)'; });
          setPanels((p) => ({ ...p, ...Object.fromEntries(missing.map((i) => [i.material_id, 'open'])) }));
        }
      }
    }
    setErrors(e);
    if (Object.keys(e).length || !recipe) return;
    // DIRECT = nothing to filter | AFTER_FILTERING = filtered materials go Filtering -> Roasting, the others roast straight away.
    // The server reads the per-material Filtering flags from the recipe and works this out again.
    const finalMode = needsFiltering ? 'AFTER_FILTERING' : 'DIRECT';
    savingRef.current = true; setSaving(true); setErr('');
    try {
      const r = await api.post('/batches', { product_id: productId, recipe_id: recipe.id, production_date: date, weighing_machine_id: machineId,
        roasting_mode: finalMode, process_mode: needsFiltering ? processMode : 'SEQUENTIAL', roast_pairs: cleanPairs(pairs),
        ...(requirement ? { sales_requirement_id: requirement.id, packing_rate_id: requirement.packing_rate_id, planned_packs: reqPacks } : {}),
        ingredients: active.map((i) => {
          const x = rows[i.material_id] || {};
          const multi = (x.extra || []).length > 0;
          return { material_id: i.material_id, no_of_bags: multi ? undefined : (x.bags || undefined), weight_per_bag: multi ? undefined : (x.wt || undefined), weighed_qty: x.qty || 0,
            bag_lines: multi ? [{ bags: x.bags, weight: x.wt }, ...x.extra].map((l) => ({ bags: Number(l.bags), weight: Number(l.wt) })) : undefined,
            weight_image_id: photos[i.material_id] && photos[i.material_id].passed && String(photos[i.material_id].materialId) === String(i.material_id) ? photos[i.material_id].imageId : undefined };
        }) });
      setSaving(false); savingRef.current = false;
      onSaved && onSaved(r.data.data);
    } catch (x) { setErr(errMsg(x)); setSaving(false); savingRef.current = false; }
  };

  return (
    <View>

    <ModalShell visible={visible} onDismiss={onDismiss} busy={saving} icon="scale-balance" maxWidth={1000} title="New Batch"
      subtitle="Aravai Batching Process Plan"
      footer={<ModalFooter onCancel={onDismiss} onSave={() => save()} saving={saving} disabled={!canSave} label="Save Batch" />}>
      <View>
        <FormRow>
          <FormField label="Date (YYYY-MM-DD) *" value={date} onChangeText={setDate} error={errors.date} maxLength={10} />
          <SelectField label="Product *" value={productId} options={products} onChange={setProductId} error={errors.product} disabled={!!requirement} />
          <SelectField label="Weighing machine *" value={machineId} options={machines} onChange={setMachineId} error={errors.machine} />
        </FormRow>
        {notVerified && <Note text="Batch creation is locked: raw material is not fully available / verified for this requirement. Use Recheck Stock in Batching after the GRN." />}
        {!!requirement && (
          <View style={{ marginBottom: 6 }}>
            <ReqSummary r={requirement} packs={packs} />
            <FormField label="Packs to produce in this batch *" digits value={packs} onChangeText={setPacks} error={errors.packs}
              hint={Number(packs) > 0 ? `≈ ${fmt(packsKg(requirement, Math.floor(Number(packs))))} kg` : undefined} />
          </View>
        )}
        {loadingRecipe && (
          <View style={{ alignItems: 'center', margin: 16 }}>
            <ActivityIndicator color={COLORS.grey} />
            <Text style={{ color: COLORS.grey, fontWeight: '600', marginTop: 6 }}>Loading recipe…</Text>
          </View>)}
        {!!recipe && (
          <View>
            <View style={t.secHead}>
              <Text style={t.secTitle}>{`Materials to weigh · ${active.length}`}</Text>
              <Text style={t.secSub}>{`${usedCount} of ${active.length} filled`}</Text>
            </View>
            <SheetHeader wide={isWide} />
            {active.map((i) => {
              const k = `m${i.material_id}`;
              return <SheetRow key={i.material_id} item={i} row={rows[i.material_id] || {}} wide={isWide} onChange={change(i.material_id)}
                onLine={changeLine(i.material_id)} onAddLine={addLine(i.material_id)} onRemoveLine={removeLine(i.material_id)}
                onRemoveMaterial={removeMaterial(i.material_id)} canRemove={active.length > 1}
                errors={{ bags: errors[`${k}bags`], wt: errors[`${k}wt`], qty: errors[`${k}qty`], lines: errors[`${k}lines`], photo: errors[`${k}photo`] }}
                photo={photos[i.material_id]} panel={panels[i.material_id]} onTogglePhoto={togglePhoto(i.material_id)} onPhoto={onPhoto(i.material_id)} />;
            })}
            {/* a material that is not in the recipe yet (e.g. Salt): added to the recipe as a new version, used from this batch onwards */}
            <Pressable onPress={() => setAddOpen(true)} style={t.addMat} accessibilityRole="button" accessibilityLabel="Add material">
              <MCI name="plus-circle-outline" size={18} color={COLORS.grey} />
              <Text style={t.addMatText}>Add Material</Text>
            </Pressable>
            {removedItems.length > 0 && (
              <View style={t.removed}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.grey, marginRight: 6, marginTop: 4 }}>Left out of this batch:</Text>
                {removedItems.map((i) => (
                  <Pressable key={i.material_id} onPress={restoreMaterial(i.material_id)} style={t.undo} accessibilityLabel={`Add ${i.material_name} back`}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.text }}>{i.material_name}</Text>
                    <MCI name="undo-variant" size={14} color={COLORS.grey} style={{ marginLeft: 5 }} />
                  </Pressable>
                ))}
              </View>
            )}

            <View style={t.totalBar}>
              <View>
                <Text style={t.totalLabel}>Total weighed</Text>
                {target > 0 && <Text style={t.totalSub}>{`Finished powder planned ≈ ${fmt(target)} kg`}</Text>}
              </View>
              <Text style={t.totalValue}>{fmt(total)} kg</Text>
            </View>
            {total > 0 && (
              <View style={t.impact}>
                <MCI name="warehouse" size={18} color={COLORS.ok} />
                <Text style={t.impactText}>{`When you save, ${fmt(total)} kg is issued from raw material stock (${usedCount} material${usedCount === 1 ? '' : 's'}). The stock shown beside each material reduces.`}</Text>
              </View>
            )}

            {photoPending.length > 0 && <Note text={`Save Batch unlocks when the weight read from the weighing machine photo is a MATCH with the weighed qty. Pending: ${photoPending.map((i) => i.material_name).join(', ')}`} />}

            <RoastPlanSection active={active} needsFiltering={needsFiltering} mode={processMode} onMode={setProcessMode} pairs={pairs} onPairs={setPairs} error={errors.pairs} />
 
            {/* Read-only: Filtering is configured in Recipe Management. Flagged materials go to the Filtering cards; the others go to Roasting. */}
            <View style={[t.fcheck, needsFiltering && t.fcheckOn]}>
              <MCI name={needsFiltering ? 'filter-variant' : 'arrow-right-bold-circle-outline'} size={22} color={COLORS.grey} />
              <Text style={{ flex: 1, marginLeft: 10, fontWeight: '700', fontSize: 13, color: COLORS.text }}>
                {needsFiltering
                  ? `Filtering (from recipe): ${filterItems.map((i) => i.material_name).join(', ')}. The other materials go straight to Roasting.`
                  : 'No filtering in this recipe. Roasting starts directly.'}
              </Text>
            </View>
          </View>
        )}
        <ErrorBox text={errors.total || errors.photo || err} />
      </View>
    </ModalShell>
    <AddMaterialModal visible={visible && addOpen} productId={productId} productName={(products.find((o) => o.value === productId) || {}).label}
      onDismiss={() => setAddOpen(false)} onAdded={onMaterialAdded} />
    </View>
  );
}