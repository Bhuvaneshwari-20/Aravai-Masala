import React, { useState } from 'react';
import { View, Pressable, TextInput, StyleSheet } from 'react-native';
import { Text, ActivityIndicator } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import Badge from './Badge';
import { procStatus } from '../requirementMaterials';
import { COLORS, fmt } from '../theme';

const hhmm = (d) => (d ? `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '');

function Num({ label, value, color }) {
  return (
    <View style={s.num}>
      <Text style={s.nl}>{label}</Text>
      <Text style={[s.nv, color && { color }]}>{value}</Text>
    </View>
  );
}

// One recipe ingredient: required / available / shortage, Available | Insufficient, checkbox (shortage only), Indent + GRN status
const cleanNum = (t) => {
  let x = String(t).replace(/[^0-9.]/g, '');
  const i = x.indexOf('.');
  if (i !== -1) x = x.slice(0, i + 1) + x.slice(i + 1).replace(/\./g, '');
  return x;
};

function Ingredient({ row, proc, selectable, checked, onToggle, onEnter, onQuickIndent }) {
  const editable = !!row.qtyEditable && !!onEnter;   // recipe has no kg for this material: the user types the required qty here
  const short = row.shortage > 0;
  const unset = row.required === null || row.required === undefined;   // recipe material without a quantity (kg)
  const st = procStatus(row, proc);
  return (
    <View style={[s.row, short && s.rowShort]}>
      <View style={s.rowTop}>
        {short ? (
          <Pressable onPress={onToggle} disabled={!selectable} hitSlop={8} style={s.cb} accessibilityRole="checkbox"
            accessibilityState={{ checked, disabled: !selectable }} accessibilityLabel={`Send ${row.name} to Indent`}>
            <MCI name={checked ? 'checkbox-marked' : 'checkbox-blank-outline'} size={22} color={checked ? COLORS.primary : COLORS.grey} style={!selectable && { opacity: 0.35 }} />
          </Pressable>
        ) : <View style={s.cb}><MCI name={unset ? 'help-circle-outline' : 'check-circle'} size={20} color={unset ? COLORS.warn : COLORS.ok} /></View>}
        <Text style={s.name} numberOfLines={2}>{row.name}</Text>
        {short && selectable && !!onQuickIndent && (
          <Pressable onPress={onQuickIndent} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Create Indent for ${row.name}`} style={s.quick}>
            <MCI name="file-document-edit-outline" size={14} color="#fff" />
            <Text style={s.quickText}>Indent</Text>
          </Pressable>
        )}
        <Badge tone={unset ? 'warn' : short ? 'danger' : 'ok'} text={unset ? 'QTY NOT SET' : short ? 'INSUFFICIENT' : 'AVAILABLE'} />
      </View>
      <View style={s.nums}>
        {editable ? (
          <View style={s.num}>
            <Text style={s.nl}>REQUIRED QTY (KG) *</Text>
            <TextInput value={row.enteredText || ''} onChangeText={(t) => onEnter(cleanNum(t))} keyboardType="decimal-pad" placeholder="Enter kg"
              placeholderTextColor={COLORS.grey} style={s.in} accessibilityLabel={`Required quantity of ${row.name} in kg`} />
          </View>
        ) : <Num label="REQUIRED QTY" value={unset ? 'Not set' : `${fmt(row.required)} kg`} color={unset ? COLORS.warn : undefined} />}
        <Num label="AVAILABLE STOCK" value={`${fmt(row.available)} kg`} />
        <Num label="SHORTAGE QTY" value={unset ? '-' : short ? `${fmt(row.shortage)} kg` : '0'} color={unset ? COLORS.grey : short ? COLORS.danger : COLORS.ok} />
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
        <Text style={s.title}>Raw material check</Text>
        {pickable.length > 1 && (
          <Pressable onPress={toggleAll} hitSlop={6} accessibilityRole="button" style={s.linkBtn}>
            <Text style={s.link}>{allOn ? 'Clear selection' : 'Select all shortage'}</Text>
          </Pressable>
        )}
      </View>
      {rows.map((m) => (
        <Ingredient key={m.material_id} row={m} proc={r.procurement[m.material_id]} selectable={selectable(m)}
          checked={!!sel[m.material_id] && selectable(m)} onToggle={() => toggle(m.material_id)}
          onEnter={onEnter ? (t) => onEnter(m.material_id, t) : undefined} onQuickIndent={() => onIndent([m])} />
      ))}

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
            {rechecking ? <ActivityIndicator size={14} color={grnDone ? '#fff' : COLORS.primary} /> : <MCI name="refresh" size={16} color={grnDone ? '#fff' : COLORS.primary} />}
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
            <MCI name="refresh" size={16} color={COLORS.primary} />
            <Text style={s.btnOutlineText}>{rechecking ? 'Rechecking…' : 'Recheck Stock'}</Text>
          </Pressable>
        </View>
      )}

      {/* final verification result: decides whether production can start */}
      <View style={[s.result, { backgroundColor: result.bg }]} accessibilityRole="summary">
        <MCI name={result.icon} size={20} color={result.tone} />
        <View style={{ flex: 1, marginLeft: 8, minWidth: 0 }}>
          <Text style={[s.resultTitle, { color: result.tone }]}>{`Final verification: ${result.title}`}</Text>
          <Text style={[s.resultText, { color: result.tone }]}>{result.text}</Text>
          {!!r.checkedAt && <Text style={s.resultTime}>{`Stock checked at ${hhmm(r.checkedAt)}`}</Text>}
        </View>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { marginTop: 10, borderTopWidth: 1, borderTopColor: COLORS.line, paddingTop: 10 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 },
  title: { fontSize: 12.5, fontWeight: '900', letterSpacing: 0.4, color: COLORS.text },
  linkBtn: { paddingVertical: 2 },
  link: { fontSize: 12, fontWeight: '800', color: COLORS.primary },
  row: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 10, padding: 8, marginBottom: 6, backgroundColor: '#fff' },
  rowShort: { borderColor: COLORS.danger, backgroundColor: COLORS.dangerBg },
  rowTop: { flexDirection: 'row', alignItems: 'center' },
  cb: { width: 28, alignItems: 'center', justifyContent: 'center', marginRight: 4 },
  name: { flex: 1, fontSize: 14, fontWeight: '800', color: COLORS.text, marginRight: 8 },
  nums: { flexDirection: 'row', marginTop: 6 },
  in: { fontSize: 13.5, fontWeight: '900', color: COLORS.text, paddingVertical: 0, paddingHorizontal: 0, marginTop: 1, minHeight: 20, outlineStyle: 'none' },
  quick: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.primary, borderRadius: 8, paddingHorizontal: 10, height: 28, marginRight: 8 },
  quickText: { color: '#fff', fontWeight: '800', fontSize: 12, marginLeft: 4 },
  num: { flex: 1, backgroundColor: COLORS.greyBg, borderRadius: 8, paddingVertical: 4, paddingHorizontal: 8, marginRight: 6 },
  nl: { fontSize: 9, fontWeight: '800', letterSpacing: 0.4, color: COLORS.grey },
  nv: { fontSize: 13.5, fontWeight: '900', color: COLORS.text, marginTop: 1 },
  procRow: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 },
  procItem: { flexDirection: 'row', alignItems: 'center', marginRight: 14, marginTop: 2 },
  pl: { fontSize: 9.5, fontWeight: '800', letterSpacing: 0.5, color: COLORS.grey, marginRight: 6 },
  hint: { fontSize: 12, fontWeight: '600', color: COLORS.grey, marginTop: 2, marginBottom: 2 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 8 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 38, borderRadius: 10, paddingHorizontal: 14, marginRight: 8, marginBottom: 4 },
  btnPrimary: { backgroundColor: COLORS.primary },
  btnPrimaryText: { color: '#fff', fontWeight: '800', fontSize: 13, marginLeft: 6 },
  btnOutline: { borderWidth: 1.5, borderColor: COLORS.primary, backgroundColor: '#fff' },
  btnOutlineText: { color: COLORS.primary, fontWeight: '800', fontSize: 13, marginLeft: 6 },
  result: { flexDirection: 'row', alignItems: 'flex-start', borderRadius: 10, padding: 10, marginTop: 8 },
  resultTitle: { fontSize: 13, fontWeight: '900' },
  resultText: { fontSize: 12.5, fontWeight: '700', marginTop: 2, lineHeight: 18 },
  resultTime: { fontSize: 11, fontWeight: '600', color: COLORS.grey, marginTop: 4 },
});
