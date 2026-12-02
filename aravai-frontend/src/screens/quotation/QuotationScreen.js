import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, ScrollView, Pressable, StyleSheet, TextInput, RefreshControl } from 'react-native';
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
import { StatusTabs, StatusBadge, ActBtn, HEAD_LIGHT, lt } from './listUi';

const HEAD = ['#7F1212', '#B01E1E', '#D1451F'];
const money = (n) => (Math.round((Number(n) || 0) * 100) / 100).toFixed(2);
const EMPTY = { unit_price: '', make: '', disc_pct: '', gst_pct: '', warranty: '', remark: '' };
const TERM_FLAGS = ['Inclusive of all tax net rate', 'Payment after delivery 15 days', 'Cash Payment after delivery', 'Transport charge extra Rs.1000/-'];
const GRN = [{ value: 'WITH_GRN', label: 'With GRN' }, { value: 'WITHOUT_GRN', label: 'Without GRN' }];
const WARRANTY = ['No warranty', '3 months', '6 months', '1 year', '2 years', '3 years', '5 years'];   // edit this list as you like
const COLS = [
  { label: 'Material', flex: 2 }, { label: 'Need', flex: 0.9, right: true }, { label: 'Qty', flex: 1 }, { label: 'Unit price', flex: 1 },
  { label: 'Disc %', flex: 0.7 }, { label: 'GST %', flex: 0.7 }, { label: 'Total', flex: 1, right: true },
  { label: 'Net', flex: 1, right: true }, { label: 'Warranty', flex: 1.2 }, { label: 'Remark', flex: 1.3 },
];
const cell = (c) => ({ flex: c.flex, paddingHorizontal: 4 });
const cw = (label) => cell(COLS.find((c) => c.label === label));   // a column by its name, so removing a column never shifts the others

// small dropdown for a table cell (the big SelectField is too tall here)
function CellSelect({ value, options, onChange, title }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable onPress={() => setOpen(true)} style={s.cellSel}>
        <Text style={[s.cellSelText, !value && { color: COLORS.grey }]} numberOfLines={1}>{value || '—'}</Text>
        <MCI name="menu-down" size={18} color={COLORS.grey} />
      </Pressable>
      <ModalShell visible={open} onDismiss={() => setOpen(false)} title={title} icon="format-list-bulleted" maxWidth={340} noPad>
        <View style={{ paddingVertical: 6 }}>
          {['', ...options].map((o) => {
            const on = o === (value || '');
            return (
              <Pressable key={o || 'none'} onPress={() => { onChange(o); setOpen(false); }} style={[s.cellOpt, on && { backgroundColor: '#FDECEA' }]}>
                <Text style={[s.cellOptText, on && { color: COLORS.primary, fontWeight: '800' }]}>{o || '— (none)'}</Text>
                {on && <MCI name="check-circle" size={20} color={COLORS.primary} />}
              </Pressable>
            );
          })}
        </View>
      </ModalShell>
    </>
  );
}
const ST = {
  SAVED: { label: 'Pending approval', fg: '#92600A', bg: '#FEF3C7' },
  APPROVED: { label: 'Approved', fg: '#15803D', bg: '#DCFCE7' },
  REJECTED: { label: 'Rejected', fg: '#B91C1C', bg: '#FEE2E2' },
  CANCELLED: { label: 'Cancelled', fg: '#6B7280', bg: '#F3F4F6' },
};

const calc = (qty, r) => {
  const total = qty * (Number(r.unit_price) || 0);
  const disc = (total * (Number(r.disc_pct) || 0)) / 100;
  const gst = ((total - disc) * (Number(r.gst_pct) || 0)) / 100;
  return { total, net: total - disc + gst };
};
// quantity this vendor quotes for an indent line (defaults to the quantity needed)
const qtyOf = (it, r) => (r.qty === undefined || r.qty === null ? Number(it.required_qty) : Number(r.qty) || 0);
const In = ({ value, onChange, numeric, placeholder }) => (
  <TextInput value={String(value ?? '')} onChangeText={(t) => onChange(numeric ? t.replace(/[^0-9.]/g, '') : t)} placeholder={placeholder}
    placeholderTextColor={COLORS.grey} keyboardType={numeric ? 'decimal-pad' : 'default'} style={s.input} />
);
const Pill = ({ text, fg, bg }) => <View style={[s.pill, { backgroundColor: bg }]}><Text style={[s.pillText, { color: fg }]}>{text}</Text></View>;
const StatusPill = ({ status }) => { const t = ST[status] || ST.CANCELLED; return <Pill text={t.label} fg={t.fg} bg={t.bg} />; };
const StepHead = ({ n, title, sub, right }) => (
  <View style={s.stepHead}>
    <View style={s.stepNo}><Text style={s.stepNoText}>{n}</Text></View>
    <View style={{ flex: 1 }}><Text style={s.stepTitle}>{title}</Text><Text style={s.stepSub}>{sub}</Text></View>
    {right}
  </View>
);

// terms are saved as text (ticked terms first, then the other lines): split it back for editing
const parseTerms = (text) => {
  const lines = String(text || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const flags = {}; const rest = [];
  lines.forEach((l) => { if (TERM_FLAGS.includes(l)) flags[l] = true; else rest.push(l); });
  return { flags, other: rest.join('\n') };
};
// a saved quotation -> the vendor blocks of the form
const blocksFromQuotation = (ed) => ed.vendors.map((vd) => ({
  key: `e${vd.id}`, vendor_id: vd.vendor_id, delivery_days: String(vd.delivery_days), freight: vd.freight ? String(vd.freight) : '', grn_type: vd.grn_type || 'WITH_GRN',
  removed: {},
  rows: Object.fromEntries(vd.items.map((it) => [it.indent_item_id, {
    qty: String(it.qty), unit_price: String(it.unit_price), make: it.make || '', disc_pct: it.disc_pct ? String(it.disc_pct) : '',
    gst_pct: it.gst_pct ? String(it.gst_pct) : '', warranty: it.warranty || '', remark: it.remark || '',
  }])),
}));

// live comparison while the prices are being typed (same rules as the server)
const liveCompare = (ctx, blocks) => {
  const act = blocks.filter((b) => b.vendor_id).map((b) => {
    const vd = ctx.vendors.find((x) => x.id === b.vendor_id);
    const lines = ctx.items.filter((it) => vd && vd.material_ids.includes(it.material_id)).map((it) => {
      if (b.removed && b.removed[it.id]) return null;
      const r = b.rows[it.id] || EMPTY; const price = Number(r.unit_price) || 0; const qty = qtyOf(it, r);
      return price > 0 && qty > 0 ? { id: it.id, price, qty, ...calc(qty, r) } : null;
    }).filter(Boolean);
    return { key: b.key, name: vd ? vd.vendor_name : '', lines, freight: Number(b.freight) || 0 };
  });

  // cheapest vendor for EACH material (net amount: price, discount and GST included)
  const mats = ctx.items.map((it) => {
    const offers = act.map((a) => { const l = a.lines.find((x) => x.id === it.id); return l ? { key: a.key, name: a.name, net: l.net, qty: l.qty } : null; }).filter(Boolean);
    if (!offers.length) return null;
    // vendors may quote different quantities, so compare the net rate per unit
    const rate = (o) => Math.round((o.net / o.qty) * 10000) / 10000;
    const min = Math.min(...offers.map(rate));
    const max = Math.max(...offers.map(rate));
    offers.forEach((o) => { o.best = rate(o) === min; });
    const bestOffer = offers.filter((o) => o.best).reduce((a, b) => (b.net < a.net ? b : a));
    return { id: it.id, name: it.material_name, qty: it.required_qty, unit: it.unit, offers, bestNet: bestOffer.net, saving: (max - min) * Number(it.required_qty) };
  }).filter(Boolean);

  const cards = act.map((a) => ({
    ...a, net: a.lines.reduce((t, l) => t + l.net, 0) + a.freight, complete: a.lines.length === ctx.items.length,
    bestCount: mats.filter((m) => m.offers.some((o) => o.key === a.key && o.best)).length,
  }));
  // complete quotes -> lowest net total; otherwise cheapest on the most materials
  const full = cards.filter((c) => c.complete && c.lines.length);
  let rec = null;
  if (full.length) rec = full.reduce((a, b) => (b.net < a.net ? b : a));
  else {
    const part = cards.filter((c) => c.lines.length);
    if (part.length) rec = part.reduce((a, b) => (b.bestCount > a.bestCount || (b.bestCount === a.bestCount && b.net < a.net) ? b : a));
  }
  return { cards: cards.map((c) => ({ ...c, rec: c === rec })), mats, bestSplit: mats.reduce((t, m) => t + m.bestNet, 0) };
};

/* ================================================================ new quotation  (or: edit a rejected one and send it again) */
function NewQuotation({ onSaved, editing, onCancelEdit }) {
  const { toast } = useUi();
  const [indents, setIndents] = useState(null);
  const [indentId, setIndentId] = useState(editing ? editing.quotation.indent_id : null);
  const [ctx, setCtx] = useState(null);
  const [blocks, setBlocks] = useState([]);
  const [flags, setFlags] = useState(editing ? parseTerms(editing.quotation.terms).flags : {});
  const [other, setOther] = useState(editing ? parseTerms(editing.quotation.terms).other : '');
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');

  const newBlock = () => ({ key: `${Date.now()}${Math.random()}`, vendor_id: null, delivery_days: '', freight: '', grn_type: 'WITH_GRN', rows: {}, removed: {} });
  useEffect(() => { api.get('/quotations/indents').then((r) => setIndents(r.data.data.items)).catch((e) => { setIndents([]); setErr(errMsg(e)); }); }, []);
  useEffect(() => {
    if (!indentId) { setCtx(null); setBlocks([]); return; }
    setCtx(null); setErr('');
    api.get(`/quotations/indents/${indentId}`).then((r) => {
      setCtx(r.data.data);
      setBlocks(editing && editing.quotation.indent_id === indentId ? blocksFromQuotation(editing) : [newBlock()]);
    }).catch((e) => setErr(errMsg(e)));
  }, [indentId]); // eslint-disable-line react-hooks/exhaustive-deps

  const setBlock = (key, patch) => setBlocks((a) => a.map((b) => (b.key === key ? { ...b, ...patch } : b)));
  const setRow = (key, itemId, patch) => setBlocks((a) => a.map((b) => (b.key === key ? { ...b, rows: { ...b.rows, [itemId]: { ...(b.rows[itemId] || EMPTY), ...patch } } } : b)));
  const cmp = useMemo(() => (ctx ? liveCompare(ctx, blocks) : null), [ctx, blocks]);

  const save = async () => {
    setErr('');
    const used = blocks.filter((b) => b.vendor_id);
    if (!used.length) { setErr('Select at least one vendor'); return; }
    if (used.some((b) => !(Number(b.delivery_days) >= 1))) { setErr('Enter the delivery days of every vendor'); return; }
    const over = used.flatMap((b) => ctx.items.filter((it) => !(b.removed && b.removed[it.id]) && b.rows[it.id] && qtyOf(it, b.rows[it.id]) > Number(it.required_qty)).map((it) => it.material_name));
    if (over.length) { setErr(`Quantity cannot be more than the quantity needed: ${[...new Set(over)].join(', ')}`); return; }
    const termsText = [...TERM_FLAGS.filter((t) => flags[t]), ...other.split('\n').map((x) => x.trim()).filter(Boolean)].join('\n');
    const payload = {
      indent_id: indentId, terms: termsText,
      vendors: used.map((b) => {
        const vd = ctx.vendors.find((x) => x.id === b.vendor_id);
        return { vendor_id: b.vendor_id, delivery_days: b.delivery_days, freight: b.freight, grn_type: b.grn_type,
          items: ctx.items.filter((it) => vd.material_ids.includes(it.material_id) && !(b.removed && b.removed[it.id]))
            .map((it) => ({ indent_item_id: it.id, ...(b.rows[it.id] || EMPTY), qty: qtyOf(it, b.rows[it.id] || EMPTY) }))
            .filter((x) => Number(x.unit_price) > 0 && x.qty > 0) };
      }),
    };
    setSaving(true);
    try {
      const r = editing ? await api.put(`/quotations/${editing.quotation.id}`, payload) : await api.post('/quotations', payload);
      toast(editing ? `${r.data.data.quotation.quotation_no} sent again for approval` : `${r.data.data.quotation.quotation_no} saved and sent for approval`);
      setIndentId(null); setFlags({}); setOther(''); onSaved();
    } catch (e) { setErr(errMsg(e)); }
    setSaving(false);
  };

  if (!indents) return <LoadingView />;
  const indentOptions = indents.map((i) => ({ value: i.id, label: `${i.indent_no} · ${i.item_count} material(s)${i.quotation_count ? ` · ${i.quotation_count} quotation(s)` : ''}` }));


 
  return (
    <ScrollView contentContainerStyle={{ padding: 12, paddingBottom: 60 }}>
      {!!editing && (
        <View style={s.editBanner}>
          <MCI name="file-edit-outline" size={22} color="#B91C1C" />
          <View style={{ flex: 1, marginLeft: 10 }}>
            <Text style={s.editTitle}>Editing {editing.quotation.quotation_no} (revision {editing.quotation.revision})</Text>
            {!!editing.quotation.decision_remark && <Text style={s.editSub}>Manager's reason: {editing.quotation.decision_remark}</Text>}
          </View>
          <Button compact mode="outlined" textColor={COLORS.text} onPress={onCancelEdit}>Cancel edit</Button>
        </View>
      )}
      {/* 1 - indent */}
      <View style={s.panel}>
        <StepHead n="1" title="Approved indent" sub="Pick the indent you want prices for" />
<View style={{
  width: 380,
  maxWidth: '100%',
  alignSelf: 'flex-start',
}}>
  <SelectField
    label="Indent *"
    value={indentId}
    options={indentOptions}
    onChange={setIndentId}
    disabled={!!editing}
  />
</View>
        {!indents.length && <Text style={s.muted}>No approved indent yet. Approve an indent first.</Text>}

{ctx && (
  <View style={lt.panel}>
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ flexGrow: 1, minWidth: '100%' }}
    >
      <View style={{ flex: 1, minWidth: 900 }}>

        {/* Header - same as Saved Quotations */}
        <LinearGradient
          colors={HEAD_LIGHT}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={lt.head}
        >
          {[
            ['S.NO', 0.5],
            ['MATERIAL', 2],
            ['AVAILABLE', 1],
            ['TO BUY', 1],
            ['NEED BY', 1.2],
          ].map(([h, flex]) => (
            <Text
              key={h}
              style={[lt.th, { flex, paddingHorizontal: 8 }]}
            >
              {h}
            </Text>
          ))}
        </LinearGradient>

        {/* Rows - same as Saved Quotations */}
        {ctx.items.map((it, i) => (
          <View
            key={it.id}
            style={[
              lt.row,
              i % 2 === 1 && { backgroundColor: '#FAFBFC' },
            ]}
          >
            <Text style={[lt.td, {
              flex: 0.5,
              paddingHorizontal: 8,
              color: '#94A3B8'
            }]}>
              {i + 1}
            </Text>

            <Text style={[lt.td, {
              flex: 2,
              paddingHorizontal: 8,
              fontWeight: '800',
              color: '#0F172A'
            }]}>
              {it.material_name}
            </Text>

            <Text style={[lt.td, { flex: 1, paddingHorizontal: 8 }]}>
              {fmt(it.available_qty)} {it.unit}
            </Text>

            <Text style={[lt.td, {
              flex: 1,
              paddingHorizontal: 8,
              fontWeight: '800'
            }]}>
              {fmt(it.required_qty)} {it.unit}
            </Text>

            <Text style={[lt.td, { flex: 1.2, paddingHorizontal: 8 }]}>
              {it.required_date}
            </Text>
          </View>
        ))}

      </View>
    </ScrollView>
  </View>
)}
      </View>

      {ctx && (<>
        {/* 2 - vendors */}
        <View style={s.panel}>
          <StepHead n="2" title="Vendor quotations" sub="Only active vendors who supply these materials are listed"
            right={<Button compact mode="contained" icon="plus" buttonColor="#6D28D9" onPress={() => setBlocks((a) => [...a, newBlock()])}>Add vendor</Button>} />
          {!ctx.vendors.length && <Text style={s.warn}>No active vendor supplies these materials. Link materials to vendors in Vendor Master first.</Text>}
          {blocks.map((b, bi) => {
            const vd = ctx.vendors.find((x) => x.id === b.vendor_id);
            const taken = blocks.filter((x) => x.key !== b.key).map((x) => x.vendor_id);
            const opts = ctx.vendors.filter((x) => !taken.includes(x.id)).map((x) => ({ value: x.id, label: `${x.vendor_name} (${x.vendor_code})` }));
            return (
              <View key={b.key} style={s.vBlock}>
                <View style={s.vHead}>
                  <View style={s.vNo}><Text style={s.stepNoText}>{bi + 1}</Text></View>
                  <View style={{ flex: 1, maxWidth: 420 }}><SelectField label="Vendor *" value={b.vendor_id} options={opts} onChange={(id) => setBlock(b.key, { vendor_id: id, rows: {}, removed: {} })} /></View>
                  <View style={{ flex: 1 }} />
                  {blocks.length > 1 && <Button compact textColor={COLORS.danger} icon="delete-outline" onPress={() => setBlocks((a) => a.filter((x) => x.key !== b.key))}>Remove</Button>}
                </View>
                <View style={s.vMeta}>
                  <View style={{ flex: 1, minWidth: 160 }}><SelectField label="GRN" value={b.grn_type} options={GRN} onChange={(x) => setBlock(b.key, { grn_type: x })} /></View>
                  <View style={s.mf}><Text style={s.mfLabel}>Delivery (days) *</Text><In numeric value={b.delivery_days} onChange={(t) => setBlock(b.key, { delivery_days: t.replace(/\./g, '') })} placeholder="e.g. 7" /></View>
                  <View style={s.mf}><Text style={s.mfLabel}>Freight</Text><In numeric value={b.freight} onChange={(t) => setBlock(b.key, { freight: t })} placeholder="0" /></View>
                </View>
                {!vd ? <Text style={s.muted}>Choose the vendor.</Text> : (<>
<ScrollView horizontal showsHorizontalScrollIndicator={false}>
  <View style={{ minWidth: 1000, flex: 1 }}>
<LinearGradient
  colors={HEAD_LIGHT}
  start={{ x: 0, y: 0 }}
  end={{ x: 1, y: 0 }}
  style={[s.tHead, {
    borderRadius: 12,
    paddingVertical: 13,
    paddingHorizontal: 10,
  }]}
>
  {COLS.map((c) => (
    <Text
      key={c.label}
      style={[
        s.th,
        cell(c),
        {
          color: '#475569',
          letterSpacing: 0.8,
          fontSize: 11.5,
          fontWeight: '800',
          textAlign: c.right ? 'right' : 'left',
        },
      ]}
    >
      {c.label}
    </Text>
  ))}
</LinearGradient>
    {ctx.items.map((it) => {
      const supplies = vd.material_ids.includes(it.material_id);
      const r = b.rows[it.id] || EMPTY;
      const need = Number(it.required_qty);
      const q = Number(r.qty) > 0 ? Number(r.qty) : need;       // blank = the full need
      const a = calc(q, r);
      return (
<View
  key={it.id}
  style={[
    s.tRow,
    {
      paddingVertical: 14,
      paddingHorizontal: 10,
      borderBottomColor: '#EEF2F7',
      backgroundColor: ctx.items.indexOf(it) % 2 === 1
        ? '#FAFBFC'
        : '#FFFFFF',
    },
    !supplies && { opacity: 0.45 },
  ]}
>
            <View style={cw('Material')}><Text style={[s.td, { fontWeight: '800', color: '#222' }]}>{it.material_name}</Text>{!supplies && <Text style={s.mfLabel}>not supplied by this vendor</Text>}</View>
          <Text style={[s.td, cw('Need'), { textAlign: 'right' }]}>{fmt(it.required_qty)} {it.unit}</Text>
          <View style={cw('Qty')}>{supplies && <In numeric value={r.qty === undefined ? String(need) : r.qty} placeholder={String(need)} onChange={(t) => setRow(b.key, it.id, { qty: t })} />}</View>
          <View style={cw('Unit price')}>{supplies && <In numeric value={r.unit_price} onChange={(t) => setRow(b.key, it.id, { unit_price: t })} />}</View>
          <View style={cw('Disc %')}>{supplies && <In numeric value={r.disc_pct} onChange={(t) => setRow(b.key, it.id, { disc_pct: t })} />}</View>
          <View style={cw('GST %')}>{supplies && <In numeric value={r.gst_pct} onChange={(t) => setRow(b.key, it.id, { gst_pct: t })} />}</View>
          <Text style={[s.td, cw('Total'), { textAlign: 'right' }]}>{supplies ? money(a.total) : '-'}</Text>
          <Text style={[s.td, cw('Net'), { textAlign: 'right', fontWeight: '800' }]}>{supplies ? money(a.net) : '-'}</Text>
          <View style={cw('Warranty')}>{supplies && <CellSelect title="Select warranty" value={r.warranty} options={WARRANTY} onChange={(t) => setRow(b.key, it.id, { warranty: t })} />}</View>
          <View style={cw('Remark')}>{supplies && <In value={r.remark} onChange={(t) => setRow(b.key, it.id, { remark: t })} />}</View>
        </View>
      );
    })}
  </View>
</ScrollView>

                  {Object.keys(b.removed || {}).some((k) => b.removed[k]) && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
                      <Text style={s.mfLabel}>Removed: {ctx.items.filter((it) => b.removed && b.removed[it.id]).map((it) => it.material_name).join(', ')}</Text>
                      <Button compact onPress={() => setBlock(b.key, { removed: {} })}>Restore all</Button>
                    </View>
                  )}
                </>)}
              </View>
            );
          })}
        </View>

        {/* 3 - terms */}
        <View style={s.panel}>
          <StepHead n="3" title="Terms & conditions" sub="Printed with the quotation" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {TERM_FLAGS.map((t) => (
              <Pressable key={t} onPress={() => setFlags((f) => ({ ...f, [t]: !f[t] }))} style={s.flag}>
                <MCI name={flags[t] ? 'checkbox-marked' : 'checkbox-blank-outline'} size={20} color={flags[t] ? COLORS.primary : COLORS.grey} />
                <Text style={s.flagText}>{t}</Text>
              </Pressable>
            ))}
          </View>
          <TextInput value={other} onChangeText={setOther} multiline placeholder="Other terms - one per line (optional)" placeholderTextColor={COLORS.grey} style={[s.input, { height: 80, paddingTop: 10, textAlignVertical: 'top' }]} />
        </View>

        {/* 4 - comparison */}
        <View style={s.panel}>
          <StepHead n="4" title="Comparison" sub="Cheapest vendor for each material (net amount). Recommended vendor = lowest total including freight" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {cmp.cards.length === 0 && <Text style={s.muted}>Enter prices to compare.</Text>}
            {cmp.cards.map((c) => (
              <View key={c.key} style={[s.cmpCard, c.rec && { borderColor: '#16A34A', backgroundColor: '#F0FDF4' }]}>
                <Text style={s.cmpName}>{c.name}</Text>
                <Text style={s.cmpNet}>{money(c.net)}</Text>
                <Text style={s.mfLabel}>Net incl. freight {money(c.freight)} · cheapest on {c.bestCount} material(s)</Text>
                {c.rec && <Pill text="Recommended" fg="#15803D" bg="#DCFCE7" />}
                {!c.complete && c.lines.length > 0 && <Pill text="Partial quote" fg="#92600A" bg="#FEF3C7" />}
              </View>
            ))}
          </View>

          {cmp.mats.length > 0 && (
            <View style={[s.vBlock, { marginTop: 4 }]}>
              <Text style={s.cmpName}>Cheapest vendor for each material</Text>
              {cmp.mats.map((m) => (
                <View key={m.id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F0ECF2' }}>
                  <Text style={[s.td, { fontWeight: '800', color: '#222' }]}>{m.name} · {fmt(m.qty)} {m.unit}</Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
                    {m.offers.map((o) => (
                      <View key={o.key} style={[s.cmpCard, { minWidth: 150, padding: 8 }, o.best && { borderColor: '#16A34A', backgroundColor: '#F0FDF4' }]}>
                        <Text style={s.mfLabel}>{o.name}</Text>
                        <Text style={{ fontSize: 16, fontWeight: '800', color: o.best ? '#15803D' : COLORS.text }}>{money(o.net)}</Text>
                        {o.best && <Pill text="Lowest" fg="#15803D" bg="#DCFCE7" />}
                      </View>
                    ))}
                  </View>
                  {m.saving > 0 && <Text style={[s.mfLabel, { color: '#15803D' }]}>Cheapest is {money(m.saving)} lower than the highest quote</Text>}
                </View>
              ))}
            </View>
          )}
          <Text style={s.bestSplit}>Buying each material from its cheapest vendor (net, excl. freight): <Text style={{ color: '#16A34A' }}>{money(cmp.bestSplit)}</Text></Text>
        </View>

        {!!err && <Text style={s.err}>{err}</Text>}
        <View style={{ alignItems: 'flex-end' }}>
          <Button mode="contained" icon="send" buttonColor="#6D28D9" loading={saving} disabled={saving} onPress={save} contentStyle={{ height: 46 }}>
            {editing ? 'Update & send again' : 'Save & send for approval'}
          </Button>
        </View>
      </>)}
      {!ctx && !!err && <Text style={s.err}>{err}</Text>}
    </ScrollView>
  );
}

/* ================================================================ saved quotations */
function DetailModal({ id, canApprove, canEdit, onDismiss, onChanged, onEdit }) {
  const { toast } = useUi();
  const [d, setD] = useState(null);
  const [picks, setPicks] = useState({});              // indent_item_id -> vendor_id chosen by the Manager
  const [askApprove, setAskApprove] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonErr, setReasonErr] = useState('');
  const [ask, setAsk] = useState(false);               // cancel
  const [busy, setBusy] = useState(false);
  const [openHist, setOpenHist] = useState(null); 
  const apply = (data) => {
    setD(data);
    const awards = data.quotation.awards || [];
    if (awards.length) { setPicks(Object.fromEntries(awards.map((a) => [a.indent_item_id, a.vendor_id]))); return; }
    const rec = data.comparison.vendors.find((c) => c.recommended);
    const init = {};
    (data.comparison.materials || []).forEach((m) => {
      const best = m.offers.filter((o) => o.best);
      // on a tie prefer the recommended vendor (saves a second freight)
      const pick = best.find((o) => rec && o.vendor_id === rec.vendor_id) || best[0] || m.offers[0];
      if (pick) init[m.indent_item_id] = pick.vendor_id;
    });
    setPicks(init);
  };
  useEffect(() => {
    setD(null); setReason(''); setReasonErr('');
    if (id) api.get(`/quotations/${id}`).then((r) => apply(r.data.data)).catch((e) => toast(errMsg(e)));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const done = (msg, data) => { apply(data); toast(msg); onChanged(); };
  const approve = async () => {
    setBusy(true);
    try {
      const awards = Object.entries(picks).map(([item, vendor]) => ({ indent_item_id: Number(item), vendor_id: vendor }));
      const r = await api.post(`/quotations/${id}/approve`, { awards });
      setAskApprove(false);
      const em = r.data.data.emails || [];
      const ok = em.filter((x) => x.sent).length;
      done(`Quotation approved. ${ok}/${em.length} vendor email(s) sent${ok < em.length ? ' - see Resend email' : ''}`, r.data.data);
    } catch (e) { setAskApprove(false); toast(errMsg(e)); }
    setBusy(false);
  };
  const reject = async () => {
    if (!reason.trim()) { setReasonErr('Enter the reason for rejecting'); return; }
    setBusy(true);
    try { const r = await api.post(`/quotations/${id}/reject`, { remark: reason.trim() }); setRejectOpen(false); setReason(''); done('Quotation rejected', r.data.data); }
    catch (e) { setReasonErr(errMsg(e)); }
    setBusy(false);
  };
  const cancel = async () => {
    setBusy(true);
    try { await api.post(`/quotations/${id}/cancel`); setAsk(false); toast('Quotation cancelled'); onChanged(); onDismiss(); }
    catch (e) { setAsk(false); toast(errMsg(e)); }
    setBusy(false);
  };
  const resend = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/quotations/${id}/resend-email`);
      const list = r.data.data || [];
const awardedNames = (d.comparison.vendors || []).filter((c) => (d.quotation.awards || []).some((a) => a.vendor_id === c.vendor_id)).map((c) => c.vendor_name).join(', ');
toast(list.length ? list.map((x) => `${x.vendor_name}: ${x.message}`).join(' | ') : `Email already sent to ${awardedNames || 'this vendor'}`);
    } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  };

  const q = d && d.quotation;
  const pending = !!q && q.status === 'SAVED';
  const approving = pending && canApprove;                  // the Manager is looking at it

  // the Manager's plan: one vendor per material, freight counted once per vendor
  const mats = d ? (d.comparison.materials || []) : [];
  const picked = mats.map((m) => ({ m, o: m.offers.find((o) => o.vendor_id === picks[m.indent_item_id]) })).filter((x) => x.o);
  const planVendors = [...new Set(picked.map((x) => x.o.vendor_id))];
  const freightOf = (vid) => (d && (d.vendors.find((x) => x.vendor_id === vid) || {}).freight) || 0;
  const planTotal = picked.reduce((t, x) => t + x.o.net_amount, 0) + planVendors.reduce((t, vid) => t + freightOf(vid), 0);
  const allPicked = mats.length > 0 && picked.length === mats.length;
  const nameOf = (vid) => (d && (d.comparison.vendors.find((x) => x.vendor_id === vid) || {}).vendor_name) || '';
  const useOneVendor = (vid) => setPicks((p) => Object.fromEntries(mats.map((m) => [m.indent_item_id, m.offers.some((o) => o.vendor_id === vid) ? vid : p[m.indent_item_id]])));

  return (
    <>
      <ModalShell visible={!!id} onDismiss={onDismiss} icon="file-document-edit-outline" maxWidth={900}
        title={q ? q.quotation_no : 'Quotation'} subtitle={q ? `Indent ${q.indent_no} · ${q.created_at} · ${q.created_by_name || ''}${q.revision > 1 ? ` · revision ${q.revision}` : ''}` : 'Loading...'}
        footer={(
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {approving && <Button mode="outlined" icon="close" textColor={COLORS.danger} style={s.fBtn} onPress={() => { setReasonErr(''); setRejectOpen(true); }} disabled={busy}>Reject</Button>}
            {approving && <Button mode="contained" icon="check" buttonColor="#16A34A" style={s.fBtn} onPress={() => setAskApprove(true)} disabled={busy || !allPicked}>Approve</Button>}
            {q && q.status === 'REJECTED' && canEdit && <Button mode="contained" icon="pencil" buttonColor="#6D28D9" style={s.fBtn} onPress={() => onEdit(d)}>Edit & send again</Button>}
{q && q.status === 'APPROVED' && canApprove && <Button mode="outlined" icon="email-send-outline" style={s.fBtn} disabled={busy} onPress={resend}>Resend email</Button>}
            {q && ['SAVED', 'REJECTED'].includes(q.status) && canEdit && <Button mode="outlined" textColor={COLORS.danger} style={s.fBtn} onPress={() => setAsk(true)}>Cancel quotation</Button>}
            <Button mode="outlined" onPress={onDismiss} textColor={COLORS.text} style={s.fBtn}>Close</Button>
          </View>
        )}>
        {!d ? <LoadingView /> : (
          <View>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
              <StatusPill status={q.status} />
              {q.status === 'APPROVED' && <Text style={[s.mfLabel, { marginLeft: 10, marginTop: 6 }]}>Approved by {q.decided_by_name || '-'} on {q.decided_at}</Text>}
              {q.status === 'REJECTED' && <Text style={[s.mfLabel, { marginLeft: 10, marginTop: 6 }]}>Rejected by {q.decided_by_name || '-'} on {q.decided_at}</Text>}
            </View>
{(q.history || []).length > 0 && (
  <View style={[s.vBlock, { marginTop: 0, marginBottom: 8, borderColor: '#FCA5A5', backgroundColor: '#FFF7F7' }]}>
    <Text style={[s.cmpName, { color: '#B91C1C' }]}>Rejection history ({q.history.length})</Text>
    {q.history.map((h) => (
      <View key={h.id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F5D0D0' }}>
        <Text style={[s.td, { fontWeight: '800', color: '#222' }]}>Revision {h.revision} · rejected by {h.decided_by_name || '-'} on {h.decided_at}</Text>
        <Text style={[s.reasonBox, { marginTop: 4 }]}>Reason: {h.remark || '-'}</Text>
        {!!h.snapshot && (
          <Pressable onPress={() => setOpenHist(openHist === h.id ? null : h.id)}>
            <Text style={s.hint}>{openHist === h.id ? 'Hide rejected prices' : 'View rejected prices'}</Text>
          </Pressable>
        )}
        {openHist === h.id && !!h.snapshot && h.snapshot.map((vd, i) => (
          <View key={i} style={[s.vBlock, { backgroundColor: '#fff' }]}>
            <Text style={s.cmpName}>{vd.vendor_name} <Text style={s.mfLabel}>· {vd.delivery_days} days · {vd.grn_type === 'WITH_GRN' ? 'With GRN' : 'Without GRN'} · freight {money(vd.freight)}</Text></Text>
            {vd.items.map((it, j) => (
              <View key={j} style={s.tRow}>
                <Text style={[s.td, { flex: 2, fontWeight: '800', color: '#222' }]}>{it.material_name}</Text>
                <Text style={[s.td, { flex: 1 }]}>{fmt(it.qty)} {it.unit}</Text>
                <Text style={[s.td, { flex: 1 }]}>@ {money(it.unit_price)}</Text>
                <Text style={[s.td, { flex: 1 }]}>{it.disc_pct}% / GST {it.gst_pct}%</Text>
                <Text style={[s.td, { flex: 1, textAlign: 'right', fontWeight: '800' }]}>{money(it.net_amount)}</Text>
              </View>
            ))}
          </View>
        ))}
      </View>
    ))}
  </View>
)}
            {q.status === 'APPROVED' && !!q.decision_remark && <Text style={s.noteBox}>Manager's note: {q.decision_remark}</Text>}
            {approving && <Text style={s.hint}>Choose a vendor for each material. The lowest price is pre-selected, and the total below includes each vendor's freight. Tap a vendor card at the top to buy everything from that vendor.</Text>}

            {d.comparison.vendors.length > 0 && (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 }}>
                {d.comparison.vendors.map((c) => {
                  const isWinner = q.status === 'APPROVED' ? (q.awards || []).some((a) => a.vendor_id === c.vendor_id) : approving && planVendors.includes(c.vendor_id);
                  const body = (
                    <View style={[s.cmpCard, c.recommended && { borderColor: '#16A34A' }, isWinner && { borderColor: '#16A34A', backgroundColor: '#F0FDF4', borderWidth: 2.5 }]}>
                      <Text style={s.cmpName}>{c.vendor_name}</Text>
                      <Text style={s.cmpNet}>{money(c.net_total)}</Text>
                      <Text style={s.mfLabel}>Freight {money(c.freight)} · best price on {c.best_count} material(s)</Text>
                      {c.recommended && <Pill text="Recommended" fg="#15803D" bg="#DCFCE7" />}
                      {!c.complete && <Pill text={`Quoted ${c.items_quoted} product only`} fg="#92600A" bg="#FEF3C7" />}
                      {q.status === 'APPROVED' && isWinner && <Pill text="Awarded" fg="#fff" bg="#16A34A" />}
                    </View>
                  );
                  return approving ? <Pressable key={c.vendor_id} onPress={() => useOneVendor(c.vendor_id)}>{body}</Pressable> : <View key={c.vendor_id}>{body}</View>;
                })}
              </View>
            )}

            {mats.length > 0 && (
              <View style={[s.vBlock, { marginTop: 4 }]}>
                <Text style={s.cmpName}>{approving ? 'Choose the vendor for each material' : 'Vendor for each material'}</Text>
                <Text style={s.mfLabel}>Compared on net amount (price, discount and GST included)</Text>
                {mats.map((m) => (
                  <View key={m.indent_item_id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: '#F0ECF2' }}>
                    <Text style={[s.td, { fontWeight: '800', color: '#222' }]}>{m.material_name} · {fmt(m.qty)} {m.unit}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
                      {m.offers.map((o) => {
                        const sel = picks[m.indent_item_id] === o.vendor_id;
                        const card = (
                          <View style={[s.cmpCard, { minWidth: 150, padding: 8 }, o.best && { borderColor: '#16A34A' }, sel && { borderWidth: 2.5, borderColor: '#6D28D9', backgroundColor: '#F5F3FF' }]}>
                            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                              {approving && <MCI name={sel ? 'radiobox-marked' : 'radiobox-blank'} size={18} color={sel ? '#6D28D9' : COLORS.grey} style={{ marginRight: 4 }} />}
                              <Text style={s.mfLabel}>{o.vendor_name}</Text>
                            </View>
                            <Text style={{ fontSize: 16, fontWeight: '800', color: o.best ? '#15803D' : COLORS.text }}>{money(o.net_amount)}</Text>
                            {o.best && <Pill text="Lowest" fg="#15803D" bg="#DCFCE7" />}
                            {q.status === 'APPROVED' && sel && <Pill text="Awarded" fg="#fff" bg="#16A34A" />}
                          </View>
                        );
                        return approving
                          ? <Pressable key={o.vendor_id} onPress={() => setPicks((p) => ({ ...p, [m.indent_item_id]: o.vendor_id }))}>{card}</Pressable>
                          : <View key={o.vendor_id}>{card}</View>;
                      })}
                    </View>
                    {m.offers.length < d.comparison.vendors.length && <Text style={s.mfLabel}>Not quoted by {d.comparison.vendors.length - m.offers.length} vendor(s)</Text>}
                    {m.saving_vs_highest > 0 && <Text style={[s.mfLabel, { color: '#15803D' }]}>Cheapest is {money(m.saving_vs_highest)} lower than the highest quote</Text>}
                  </View>
                ))}
              </View>
            )}

            <Text style={s.bestSplit}>
              {q.status === 'APPROVED' ? 'Awarded total' : 'Your selection'}: <Text style={{ color: '#16A34A' }}>{money(planTotal)}</Text>
              {`  ·  ${planVendors.length} vendor(s), freight counted for each`}
            </Text>

            {d.vendors.map((vd) => (
              <View key={vd.id} style={s.vBlock}>
                <Text style={s.cmpName}>{vd.vendor_name} <Text style={s.mfLabel}>· {vd.delivery_days} days · {vd.grn_type === 'WITH_GRN' ? 'With GRN' : 'Without GRN'} · freight {money(vd.freight)}</Text></Text>
                {vd.items.map((it) => (
                  <View key={it.indent_item_id} style={s.tRow}>
                    <Text style={[s.td, { flex: 2, fontWeight: '800', color: '#222' }]}>{it.material_name}</Text>
                    <Text style={[s.td, { flex: 1 }]}>{fmt(it.qty)} {it.unit}</Text>
                    <Text style={[s.td, { flex: 1 }]}>@ {money(it.unit_price)}</Text>
                    <Text style={[s.td, { flex: 1 }]}>{it.disc_pct}% / GST {it.gst_pct}%</Text>
                    <Text style={[s.td, { flex: 1, textAlign: 'right', fontWeight: '800' }]}>{money(it.net_amount)}</Text>
                  </View>
                ))}
              </View>
            ))}
            {!!q.terms && <Text style={[s.td, { marginTop: 10 }]}>{q.terms}</Text>}
          </View>
        )}
      </ModalShell>

      <ConfirmDialog visible={askApprove} busy={busy} title="Approve this quotation?" confirmText="Yes, approve"
        message={`${planVendors.map(nameOf).join(', ')} will receive the order. Total ${money(planTotal)} including freight. Each vendor is emailed only its own materials.`}
        onConfirm={approve} onCancel={() => setAskApprove(false)} />
      <ConfirmDialog visible={ask} busy={busy} title="Cancel this quotation?" confirmText="Yes, cancel" message="The saved prices stay in the history, but the quotation is marked cancelled."
        onConfirm={cancel} onCancel={() => setAsk(false)} />
      <ModalShell visible={rejectOpen} onDismiss={() => setRejectOpen(false)} busy={busy} icon="close-circle-outline" maxWidth={480} title="Reject quotation" subtitle={q ? q.quotation_no : ''}
        footer={(
          <View style={{ flexDirection: 'row' }}>
            <Button mode="outlined" textColor={COLORS.text} style={s.fBtn} onPress={() => setRejectOpen(false)} disabled={busy}>Back</Button>
            <Button mode="contained" buttonColor="#DC2626" icon="close" onPress={reject} loading={busy} disabled={busy}>Reject</Button>
          </View>
        )}>
        <Text style={s.mfLabel}>Reason (the Purchase team sees this and can correct the quotation) *</Text>
        <TextInput value={reason} onChangeText={(t) => { setReason(t); setReasonErr(''); }} multiline maxLength={500} placeholder="e.g. Price of Cumin is too high, ask for a better rate"
          placeholderTextColor={COLORS.grey} style={[s.input, { height: 100, paddingTop: 10, textAlignVertical: 'top' }, !!reasonErr && { borderColor: COLORS.danger }]} />
        {!!reasonErr && <Text style={s.err}>{reasonErr}</Text>}
      </ModalShell>
    </>
  );
}

const QCOLS = [['S.NO', 0.5], ['Quotation No', 1.3], ['Indent No', 1.2], ['Vendors', 1], ['Created', 1], ['Status', 1.7], ['Action', 1.2]];
const QST = { SAVED: ['PENDING APPROVAL', 'amber'], APPROVED: ['APPROVED', 'green'], REJECTED: ['REJECTED', 'red'], CANCELLED: ['CANCELLED', 'grey'] };


function SavedList({ search, tick, initialStatus, canApprove, canEdit, onChanged, onEdit }) {
  const [rows, setRows] = useState(null);
  const [summary, setSummary] = useState({});
  const [status, setStatus] = useState(initialStatus);
  const [openId, setOpenId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async (refresh) => {
    if (refresh) setRefreshing(true);
    try {
      const r = await api.get('/quotations', { params: { search: search || undefined, status: status || undefined } });
      setRows(r.data.data.items); setSummary(r.data.data.summary || {});
    } catch (e) { setRows([]); }
    setRefreshing(false);
  }, [search, status]);
  useFocusEffect(useCallback(() => { load(); }, [load, tick]));
  if (rows === null) return <LoadingView />;
  return (
    <ScrollView contentContainerStyle={{ padding: 12, paddingBottom: 40 }} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} colors={[COLORS.primary]} />}>
           <StatusTabs value={status} onChange={setStatus} tabs={[
        ['', 'All'], ['SAVED', 'Pending approval', summary.SAVED], ['APPROVED', 'Approved', summary.APPROVED],
        ['REJECTED', 'Rejected', summary.REJECTED], ['CANCELLED', 'Cancelled', summary.CANCELLED]]} />
      <View style={lt.panel}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1, minWidth: '100%' }}>
          <View style={{ flex: 1, minWidth: 900 }}>
            <LinearGradient colors={HEAD_LIGHT} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={lt.head}>
              {QCOLS.map(([label, f]) => <Text key={label} style={[lt.th, { flex: f, paddingHorizontal: 4 }]}>{label}</Text>)}
            </LinearGradient>
            {rows.length === 0 ? (
              <View style={lt.empty}><MCI name="clipboard-text-outline" size={30} color="#94A3B8" /><Text style={lt.emptyText}>No quotation here</Text></View>
            ) : rows.map((r, i) => {
              const [label, tone] = QST[r.status] || QST.CANCELLED;
              const review = canApprove && r.status === 'SAVED';
              return (
                <View key={r.id} style={[lt.row, i % 2 === 1 && { backgroundColor: '#FAFBFC' }]}>
                  <Text style={[lt.td, { flex: QCOLS[0][1], paddingHorizontal: 4, color: '#94A3B8' }]}>{i + 1}</Text>
                  <View style={{ flex: QCOLS[1][1], paddingHorizontal: 4 }}>
                    <Text style={[lt.td, { fontWeight: '800', color: '#0F172A' }]}>{r.quotation_no}</Text>
                    {r.revision > 1 && <Text style={s.mfLabel}>revision {r.revision}</Text>}
                  </View>
                  <Text style={[lt.td, { flex: QCOLS[2][1], paddingHorizontal: 4 }]}>{r.indent_no}</Text>
                  <Text style={[lt.td, { flex: QCOLS[3][1], paddingHorizontal: 4 }]}>{r.vendor_count}</Text>
                  <Text style={[lt.td, { flex: QCOLS[4][1], paddingHorizontal: 4 }]}>{r.created_on}</Text>
                  <View style={{ flex: QCOLS[5][1], paddingHorizontal: 4, alignItems: 'flex-start' }}>
                    <StatusBadge text={label} tone={tone} />
                    {r.status === 'APPROVED' && !!r.selected_vendor_name && <Text style={[s.mfLabel, { marginTop: 4 }]}>{r.selected_vendor_name}</Text>}
                  </View>
                  <View style={{ flex: QCOLS[6][1], paddingHorizontal: 4, flexDirection: 'row', flexWrap: 'wrap' }}>
                    <ActBtn icon={review ? 'check-decagram' : 'eye-outline'} label={review ? 'Review' : 'View'} color={review ? '#16A34A' : '#475569'} onPress={() => setOpenId(r.id)} />
                  </View>
                </View>
              );
            })}
          </View>
        </ScrollView>
      </View>
      <DetailModal id={openId} canApprove={canApprove} canEdit={canEdit} onDismiss={() => setOpenId(null)} onChanged={() => { load(); onChanged(); }}
        onEdit={(d) => { setOpenId(null); onEdit(d); }} />
    </ScrollView>
  );
}

/* ================================================================ screen */
export default function QuotationScreen() {
const { can, canApprove: canApproveStep } = useAuth();
const canCreate = can('quotation', 'create');
const canApprove = canApproveStep('quotation');
const canEdit = can('quotation', 'edit');
  const [tab, setTab] = useState(canCreate ? 'new' : 'saved');
  const [editing, setEditing] = useState(null);          // a rejected quotation being corrected
  const [search, setSearch] = useState('');
  const dSearch = useDebounce(search, 400);
  const [tick, setTick] = useState(0);
  const tabs = canCreate ? [{ value: 'new', label: editing ? 'Edit quotation' : 'New quotation' }, { value: 'saved', label: 'Saved quotations' }] : [{ value: 'saved', label: 'Quotations' }];
  return (
    <View style={s.wrap}>
      <PageToolbar icon="file-document-edit-outline" title="Vendor Quotation" subtitle={canApprove && !canCreate ? 'Review the vendor prices and approve the winner' : 'Compare vendor prices for an approved indent'}
        search={search} onSearch={setSearch} placeholder="Search quotation / indent no" />
      <Container>
        <View style={{ paddingHorizontal: 23 }}>
          <FilterChips options={tabs} value={tab} onChange={setTab} />
        </View>
      </Container>
      <Container fill>
        {tab === 'new' && canCreate
          ? <NewQuotation key={editing ? `edit${editing.quotation.id}` : 'new'} editing={editing}
              onCancelEdit={() => { setEditing(null); setTab('saved'); }} onSaved={() => { setEditing(null); setTick((n) => n + 1); setTab('saved'); }} />
          : <SavedList search={dSearch} tick={tick} initialStatus={canApprove && !canCreate ? 'SAVED' : ''} canApprove={canApprove} canEdit={canEdit}
              onChanged={() => setTick((n) => n + 1)} onEdit={(d) => { setEditing(d); setTab('new'); }} />}
      </Container>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: COLORS.bg },
  panel: { backgroundColor: '#fff', borderRadius: 16, borderWidth: 1, borderColor: COLORS.border, padding: 14, marginBottom: 12, overflow: 'hidden' },
  stepHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  stepNo: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#EDE9FE', alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  vNo: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#6D28D9', alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  stepNoText: { fontWeight: '900', color: '#6D28D9', fontSize: 14 },
  stepTitle: { fontSize: 16, fontWeight: '800', color: COLORS.text },
  stepSub: { fontSize: 12.5, fontWeight: '500', color: COLORS.grey },
  vBlock: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 14, padding: 12, marginTop: 10, backgroundColor: '#FDFBF8' },
  vHead: { flexDirection: 'row', alignItems: 'center' },
  vMeta: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 6 },
  mf: { flex: 1, minWidth: 160, marginLeft: 10, marginBottom: 12 },
  mfLabel: { fontSize: 11.5, fontWeight: '700', color: COLORS.grey, marginBottom: 4 },
  input: { height: 40, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, paddingHorizontal: 10, fontSize: 13.5, color: COLORS.text, backgroundColor: '#fff', outlineStyle: 'none' },
  tHead: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, paddingVertical: 13, paddingHorizontal: 10 },
  th: { fontSize: 11.5, fontWeight: '800', color: '#fff', letterSpacing: 0.8, textTransform: 'uppercase', paddingHorizontal: 4 },
  tRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: '#F0ECF2' },
  td: { fontSize: 13.5, fontWeight: '600', color: '#3A3A4A', paddingHorizontal: 4 },
  muted: { textAlign: 'center', color: COLORS.grey, fontWeight: '600', padding: 18 },
  warn: { color: '#92600A', backgroundColor: '#FEF3C7', borderRadius: 10, padding: 10, fontWeight: '700', fontSize: 12.5 },
  err: { color: COLORS.danger, fontWeight: '800', fontSize: 13, marginBottom: 10 },
  pill: { alignSelf: 'flex-start', paddingVertical: 3, paddingHorizontal: 10, borderRadius: 999, marginTop: 6 },
  pillText: { fontSize: 11.5, fontWeight: '800' },
  flag: { flexDirection: 'row', alignItems: 'center', marginRight: 18, marginBottom: 10 },
  flagText: { marginLeft: 6, fontSize: 13, fontWeight: '600', color: COLORS.text },
  cmpCard: { minWidth: 220, borderWidth: 1.5, borderColor: COLORS.border, borderRadius: 14, padding: 12, marginRight: 10, marginBottom: 10, backgroundColor: '#fff' },
  cmpName: { fontSize: 14.5, fontWeight: '800', color: COLORS.text },
  cmpNet: { fontSize: 22, fontWeight: '800', color: '#6D28D9', marginVertical: 2 },
  bestSplit: { fontSize: 13.5, fontWeight: '700', color: COLORS.text, marginTop: 4 },
  editBanner: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FEE2E2', borderRadius: 14, borderWidth: 1, borderColor: '#FCA5A5', padding: 12, marginBottom: 12 },
  editTitle: { fontSize: 14, fontWeight: '800', color: '#B91C1C' },
  editSub: { fontSize: 12.5, fontWeight: '600', color: '#7F1D1D', marginTop: 2 },
  reasonBox: { backgroundColor: '#FEE2E2', color: '#B91C1C', borderRadius: 10, padding: 10, fontWeight: '700', fontSize: 13, marginBottom: 8 },
  noteBox: { backgroundColor: '#F0FDF4', color: '#15803D', borderRadius: 10, padding: 10, fontWeight: '700', fontSize: 13, marginBottom: 8 },
  hint: { fontSize: 12.5, fontWeight: '700', color: '#6D28D9', marginBottom: 8 },
  removeLink: { fontSize: 11.5, fontWeight: '800', color: '#DC2626', marginTop: 2 },
  fBtn: { borderRadius: 10, marginLeft: 8, marginBottom: 4 },
    rowBtn: { borderRadius: 10 },
    cellSel: { height: 40, borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, paddingLeft: 10, paddingRight: 4, backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center' },
cellSelText: { flex: 1, fontSize: 13.5, color: COLORS.text },
cellOpt: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 13 },
cellOptText: { fontSize: 15, color: COLORS.text, fontWeight: '600' },
});