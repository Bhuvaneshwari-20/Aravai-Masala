import React, { useState } from 'react';
import { View, Pressable, TextInput, StyleSheet } from 'react-native';
import { Text, ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import Badge from './Badge';
import { procStatus } from '../requirementMaterials';
import { COLORS, fmt } from '../theme';

const hhmm = (d) => (d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '');

const cleanNum = (t) => {
  let x = String(t).replace(/[^0-9.]/g, '');
  const i = x.indexOf('.');
  if (i !== -1) x = x.slice(0, i + 1) + x.slice(i + 1).replace(/\./g, '');
  return x;
};

// table header: the quantity columns are always in kg
function HeaderRow() {
  return (
    <View style={s.thead}>
      <Text style={[s.th, s.cName]}>INGREDIENT</Text>
      <Text style={[s.th, s.cNum]}>REQUIRED (KG)</Text>
      <Text style={[s.th, s.cNum]}>AVAILABLE (KG)</Text>
      <Text style={[s.th, s.cNum]}>SHORTAGE (KG)</Text>
    </View>
  );
}

// One recipe ingredient = one table row: required / available / shortage, status pill, tick (shortage only), one-click Indent, Indent + GRN status
function Ingredient({ row, proc, selectable, checked, onToggle, onEnter, onQuickIndent, last }) {
  const editable = !!row.qtyEditable && !!onEnter;   // recipe has no kg for this material: the user types the required qty here
  const short = row.shortage > 0;
  const unset = row.required === null || row.required === undefined;
  const st = procStatus(row, proc);
  const tone = unset ? 'warn' : short ? 'danger' : 'ok';
  const accent = unset ? COLORS.accent : short ? COLORS.danger : COLORS.ok;
  return (
    <View style={[s.row, !last && s.rowLine]}>
      <View style={[s.bar, { backgroundColor: accent }]} />
      <View style={s.rowMain}>
        <View style={[s.cName, s.nameWrap]}>
          {short ? (
            <Pressable onPress={onToggle} disabled={!selectable} hitSlop={8} style={s.cb} accessibilityRole="checkbox"
              accessibilityState={{ checked, disabled: !selectable }} accessibilityLabel={`Send ${row.name} to Indent`}>
              <MCI name={checked ? 'checkbox-marked' : 'checkbox-blank-outline'} size={20} color={checked ? COLORS.primary : COLORS.greyLight} style={!selectable && { opacity: 0.35 }} />
            </Pressable>
          ) : null}
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.name} numberOfLines={2}>{row.name}</Text>
            <View style={s.pills}>
              <Badge tone={tone} text={unset ? 'ENTER QTY' : short ? 'INSUFFICIENT' : 'AVAILABLE'} />
              {short && selectable && !!onQuickIndent && (
                <Pressable onPress={onQuickIndent} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Create Indent for ${row.name}`} style={s.quick}>
                  <MCI name="file-document-edit-outline" size={13} color={COLORS.primary} />
                  <Text style={s.quickText}>Create Indent</Text>
                </Pressable>
              )}
            </View>
          </View>
        </View>
        <View style={s.cNum}>
          {editable ? (
            <TextInput value={row.enteredText || ''} onChangeText={(t) => onEnter(cleanNum(t))} keyboardType="decimal-pad" placeholder="0.000"
              placeholderTextColor={COLORS.greyLight} style={[s.in, unset && s.inEmpty]} accessibilityLabel={`Required quantity of ${row.name} in kg`} />
          ) : <Text style={[s.val, unset && { color: COLORS.warn }]}>{unset ? '-' : fmt(row.required)}</Text>}
        </View>
        <View style={s.cNum}><Text style={s.val}>{fmt(row.available)}</Text></View>
        <View style={s.cNum}><Text style={[s.val, short && { color: COLORS.danger }, !short && { color: COLORS.greyLight }]}>{unset ? '-' : short ? fmt(row.shortage) : '0'}</Text></View>
      </View>
      {!!proc && !!proc.indent && (
        <View style={s.procRow}>
          <View style={s.procItem}><Text style={s.pl}>INDENT</Text><Badge tone={st.indent.tone} text={st.indent.text} /></View>
          <View style={s.procItem}><Text style={s.pl}>GRN</Text><Badge tone={st.grn.tone} text={st.grn.text} /></View>
        </View>
      )}
    </View>
  );
}

// Raw material check of one sales requirement (Batching page).
//   - tick the shortage materials that should go to Indent (only those are indented)
//   - Recheck Stock after the GRN, final verification result
// The parent owns the data (r.check, r.procurement); this panel only shows it and reports the user's choices.
export default function RequirementMaterials({ r, canIndent, rechecking, onIndent, onRecheck, onEnter }) {
  const [sel, setSel] = useState({});
  const { state, rows } = r.check;

  if (state === 'NONE') return null;
  const total = rows.length;
  const shortRows = rows.filter((m) => m.shortage > 0);
  // a material that already has a live Indent is not offered again (no duplicate Indent)
  const selectable = (m) => m.shortage > 0 && canIndent && !(r.procurement[m.material_id] && r.procurement[m.material_id].indent);
  const pickable = rows.filter(selectable);
  const chosen = pickable.filter((m) => sel[m.material_id]);
  const toggle = (id) => setSel((p) => ({ ...p, [id]: !p[id] }));
  const allOn = pickable.length > 0 && chosen.length === pickable.length;
  const toggleAll = () => setSel(allOn ? {} : Object.fromEntries(pickable.map((m) => [m.material_id, true])));

  // GRN done for every material that has an Indent -> the Recheck button is the next step
  const indented = rows.filter((m) => r.procurement[m.material_id] && r.procurement[m.material_id].indent);
  const grnDone = indented.length > 0 && indented.every((m) => procStatus(m, r.procurement[m.material_id]).grn.tone === 'ok');
  const awaitingGrn = indented.some((m) => m.shortage > 0 && procStatus(m, r.procurement[m.material_id]).grn.text === 'AWAITING GRN');

  const verified = state === 'OK';
  const names = shortRows.map((m) => `${m.name} (short ${fmt(m.shortage)} kg)`).join(', ');
  const result = verified
    ? { tone: COLORS.ok, bg: COLORS.okBg, icon: 'check-decagram', title: 'Verified', text: `All ${total} ingredient${total > 1 ? 's are' : ' is'} available. Production can start.` }
    : state === 'SHORT'
      ? { tone: COLORS.warn, bg: COLORS.warnBg, icon: 'alert-outline', title: 'Not verified', text: `${shortRows.length} of ${total} ingredient${total > 1 ? 's are' : ' is'} insufficient: ${names}. This requirement stays pending.` }
      : state === 'NO_QUANTITY'
        ? { tone: COLORS.warn, bg: COLORS.warnBg, icon: 'alert-outline', title: 'Not verified', text: `Enter the required qty (kg) for: ${rows.filter((m) => m.qtyNotSet).map((m) => m.name).join(', ')}.${shortRows.length ? ` Already insufficient: ${names}.` : ''} This requirement stays pending until every material is entered and available.` }
      : state === 'NO_RECIPE'
        ? { tone: COLORS.danger, bg: COLORS.dangerBg, icon: 'alert-circle-outline', title: 'Not verified', text: 'No active recipe was found for this product. Add it in Recipe Management; production stays pending.' }
        : { tone: COLORS.danger, bg: COLORS.dangerBg, icon: 'alert-circle-outline', title: 'Not verified', text: 'Raw material stock could not be checked. Press Recheck Stock; production stays pending.' };

  return (
    <View style={s.wrap}>
      <View style={s.head}>
        <View style={s.headL}>
          <MCI name="clipboard-list-outline" size={16} color={COLORS.textSoft} />
          <Text style={s.title}>Raw material check</Text>
          <Text style={s.count}>{`${total} ingredient${total > 1 ? 's' : ''}${shortRows.length ? ` · ${shortRows.length} short` : ''}`}</Text>
        </View>
        {pickable.length > 1 && (
          <Pressable onPress={toggleAll} hitSlop={6} accessibilityRole="button" style={s.linkBtn}>
            <Text style={s.link}>{allOn ? 'Clear selection' : 'Select all shortage'}</Text>
          </Pressable>
        )}
      </View>
      <View style={s.table}>
        <HeaderRow />
        {rows.map((m, k) => (
          <Ingredient key={m.material_id} row={m} proc={r.procurement[m.material_id]} selectable={selectable(m)} last={k === rows.length - 1}
            checked={!!sel[m.material_id] && selectable(m)} onToggle={() => toggle(m.material_id)}
            onEnter={onEnter ? (t) => onEnter(m.material_id, t) : undefined} onQuickIndent={() => onIndent([m])} />
        ))}
      </View>

      {shortRows.length > 0 && (
        <Text style={s.hint}>
          {!canIndent ? 'You do not have permission to raise an Indent.'
            : pickable.length ? 'Tick only the materials you want to send to Indent. Unticked materials are not indented.'
              : 'Every short material already has an Indent.'}
        </Text>
      )}

      {shortRows.length > 0 && (
        <View style={s.actions}>
          {canIndent && (
            <Pressable onPress={() => onIndent(chosen)} disabled={!chosen.length} accessibilityRole="button" accessibilityState={{ disabled: !chosen.length }}
              style={[s.btn, s.btnPrimary, !chosen.length && { opacity: 0.4 }]}>
              <MCI name="file-document-edit-outline" size={16} color="#fff" />
              <Text style={s.btnPrimaryText}>{chosen.length ? `Create Indent (${chosen.length} selected)` : 'Create Indent'}</Text>
            </Pressable>
          )}
          <Pressable onPress={onRecheck} disabled={rechecking} accessibilityRole="button"
            style={[s.btn, grnDone ? s.btnPrimary : s.btnOutline, rechecking && { opacity: 0.5 }]}>
            {rechecking ? <ActivityIndicator size={14} color={grnDone ? '#fff' : COLORS.textSoft} /> : <MCI name="refresh" size={16} color={grnDone ? '#fff' : COLORS.textSoft} />}
            <Text style={grnDone ? s.btnPrimaryText : s.btnOutlineText}>{rechecking ? 'Rechecking…' : 'Recheck Stock'}</Text>
          </Pressable>
        </View>
      )}
      {shortRows.length > 0 && (grnDone || awaitingGrn) && (
        <Text style={[s.hint, grnDone && { color: COLORS.ok }]}>
          {grnDone ? 'GRN is completed. Press Recheck Stock to verify the ingredients.' : 'Waiting for the GRN. Press Recheck Stock once the material is received.'}
        </Text>
      )}
      {shortRows.length === 0 && !verified && (
        <View style={s.actions}>
          <Pressable onPress={onRecheck} disabled={rechecking} accessibilityRole="button" style={[s.btn, s.btnOutline, rechecking && { opacity: 0.5 }]}>
            <MCI name="refresh" size={16} color={COLORS.textSoft} />
            <Text style={s.btnOutlineText}>{rechecking ? 'Rechecking…' : 'Recheck Stock'}</Text>
          </Pressable>
        </View>
      )}

      {/* final verification result: decides whether production can start */}
      <View style={[s.result, { backgroundColor: result.bg, borderLeftColor: result.tone }]} accessibilityRole="summary">
        <MCI name={result.icon} size={18} color={result.tone} />
        <View style={{ flex: 1, marginLeft: 10, minWidth: 0 }}>
          <Text style={[s.resultTitle, { color: result.tone }]}>{`Final verification: ${result.title}`}</Text>
          <Text style={s.resultText}>{result.text}</Text>
          {!!r.checkedAt && <Text style={s.resultTime}>{`Stock checked at ${hhmm(r.checkedAt)}`}</Text>}
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { marginTop: 12, borderTopWidth: 1, borderTopColor: COLORS.line, paddingTop: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  headL: { flexDirection: 'row', alignItems: 'center', flexShrink: 1 },
  title: { fontSize: 13.5, fontWeight: '800', color: COLORS.text, marginLeft: 6 },
  count: { fontSize: 12, fontWeight: '600', color: COLORS.grey, marginLeft: 8 },
  linkBtn: { paddingVertical: 2 },
  link: { fontSize: 12, fontWeight: '700', color: COLORS.primary },
  // table
  table: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, backgroundColor: '#fff', overflow: 'hidden' },
  thead: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.surface2, borderBottomWidth: 1, borderBottomColor: COLORS.border, paddingVertical: 8, paddingLeft: 14, paddingRight: 10 },
  th: { fontSize: 10, fontWeight: '800', letterSpacing: 0.6, color: COLORS.grey },
  cName: { flex: 2.4, minWidth: 0 },
  cNum: { flex: 1, minWidth: 64, alignItems: 'flex-end', justifyContent: 'center', paddingLeft: 6 },
  row: { paddingVertical: 10, paddingLeft: 14, paddingRight: 10, position: 'relative' },
  rowLine: { borderBottomWidth: 1, borderBottomColor: COLORS.line },
  bar: { position: 'absolute', left: 0, top: 0, bottom: 0, width: 3 },
  rowMain: { flexDirection: 'row', alignItems: 'center' },
  nameWrap: { flexDirection: 'row', alignItems: 'center' },
  cb: { marginRight: 8 },
  name: { fontSize: 14, fontWeight: '700', color: COLORS.text },
  pills: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 4 },
  quick: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: COLORS.primary100, backgroundColor: COLORS.primarySoft, borderRadius: 20, paddingHorizontal: 9, height: 22, marginLeft: 6 },
  quickText: { color: COLORS.primary, fontWeight: '800', fontSize: 11, marginLeft: 4 },
  val: { fontSize: 14, fontWeight: '700', color: COLORS.text, fontVariant: ['tabular-nums'], textAlign: 'right' },
  in: { width: '100%', maxWidth: 110, height: 34, borderWidth: 1, borderColor: COLORS.border, borderRadius: 8, backgroundColor: COLORS.surface2, paddingHorizontal: 8, fontSize: 14, fontWeight: '700', color: COLORS.text, textAlign: 'right', outlineStyle: 'none' },
  inEmpty: { borderColor: COLORS.accent, backgroundColor: COLORS.accentSoft },
  procRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: COLORS.line, borderStyle: 'dashed' },
  procItem: { flexDirection: 'row', alignItems: 'center', marginRight: 16, marginTop: 2 },
  pl: { fontSize: 9.5, fontWeight: '800', letterSpacing: 0.6, color: COLORS.grey, marginRight: 6 },
  hint: { fontSize: 12, fontWeight: '500', color: COLORS.grey, marginTop: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 38, borderRadius: 10, paddingHorizontal: 14, marginRight: 8, marginBottom: 4 },
  btnPrimary: { backgroundColor: COLORS.primary },
  btnPrimaryText: { color: '#fff', fontWeight: '700', fontSize: 13, marginLeft: 6 },
  btnOutline: { borderWidth: 1, borderColor: COLORS.border, backgroundColor: '#fff' },
  btnOutlineText: { color: COLORS.textSoft, fontWeight: '700', fontSize: 13, marginLeft: 6 },
  result: { flexDirection: 'row', alignItems: 'flex-start', borderRadius: 10, borderLeftWidth: 4, paddingVertical: 10, paddingHorizontal: 12, marginTop: 10 },
  resultTitle: { fontSize: 13, fontWeight: '800' },
  resultText: { fontSize: 12.5, fontWeight: '500', color: COLORS.textSoft, marginTop: 2, lineHeight: 18 },
  resultTime: { fontSize: 11, fontWeight: '500', color: COLORS.grey, marginTop: 4 },
});
