import React from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { COLORS } from '../theme';

// Small display pieces of the Sales -> Production workflow page. Display only, no actions.

// state -> colours / icon (same palette as the rest of the app)
export const STATE = {
  done: { fg: COLORS.ok, bg: COLORS.okBg, icon: 'check-circle' },
  active: { fg: COLORS.warn, bg: COLORS.warnBg, icon: 'progress-clock' },
  blocked: { fg: COLORS.danger, bg: COLORS.dangerBg, icon: 'alert-circle' },
  pending: { fg: COLORS.grey, bg: COLORS.greyBg, icon: 'circle-outline' },
  na: { fg: COLORS.greyLight, bg: COLORS.greyBg, icon: 'minus-circle-outline' },
};
export const TONE_COLOR = { ok: COLORS.ok, danger: COLORS.danger, warn: COLORS.warn, info: COLORS.info, primary: COLORS.primary, grey: COLORS.grey };

export const qty = (v) => String(Number(Number(v || 0).toFixed(3)));

// "Sales Entry > FG Stock > Raw Material > Purchase > Production > Packing > Delivery" with a status under every step
export function StepStrip({ steps }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ flexGrow: 1 }}>
      <View style={s.strip}>
        {steps.map((st, i) => {
          const c = STATE[st.state] || STATE.pending;
          return (
            <View key={st.key} style={s.step}>
              <View style={s.stepTop}>
                <View style={[s.dot, { backgroundColor: c.bg, borderColor: c.fg }]}>
                  <MCI name={c.icon} size={15} color={c.fg} />
                </View>
                {i < steps.length - 1 && <View style={[s.bar, { backgroundColor: st.state === 'done' || st.state === 'na' ? COLORS.ok : COLORS.border }]} />}
              </View>
              <Text style={s.stepLabel} numberOfLines={1}>{st.label}</Text>
              <Text style={[s.stepText, { color: c.fg }]} numberOfLines={2}>{st.text}</Text>
            </View>
          );
        })}
      </View>
    </ScrollView>
  );
}

// Batching > Filtering > Roasting > Grinding > Blending > Packing of one batch
export function StageStrip({ stages }) {
  return (
    <View style={s.stages}>
      {stages.map((g) => {
        const c = STATE[g.state] || STATE.pending;
        return (
          <View key={g.key} style={[s.stage, { backgroundColor: c.bg, borderColor: g.state === 'pending' ? COLORS.border : c.fg }]}>
            <MCI name={g.state === 'done' ? 'check' : g.state === 'active' ? 'progress-clock' : 'circle-small'} size={13} color={c.fg} />
            <Text style={[s.stageText, { color: c.fg }]}>{g.label}</Text>
          </View>
        );
      })}
    </View>
  );
}

// small pill: green / orange / red / grey
export function Pill({ tone = 'grey', text, style }) {
  const fg = TONE_COLOR[tone] || COLORS.grey;
  return (
    <View style={[s.pill, { backgroundColor: `${fg}1A` }, style]}>
      <Text style={[s.pillText, { color: fg }]} numberOfLines={1}>{text}</Text>
    </View>
  );
}

// Raw material check: material | required (from the recipe) | available (live stock) | shortage | status
export function MaterialCheckTable({ rows }) {
  return (
    <View style={s.table}>
      <View style={[s.tr, s.thead]}>
        <Text style={[s.th, { flex: 2 }]}>Material</Text>
        <Text style={[s.th, s.num]}>Required</Text>
        <Text style={[s.th, s.num]}>Available</Text>
        <Text style={[s.th, s.num]}>Shortage</Text>
        <Text style={[s.th, { flex: 1.1, textAlign: 'right' }]}>Status</Text>
      </View>
      {rows.map((r) => {
        const short = r.shortage > 0;
        return (
          <View key={r.material_id} style={[s.tr, s.line]}>
            <Text style={[s.td, { flex: 2, fontWeight: '800', color: COLORS.text }]} numberOfLines={2}>{r.name}</Text>
            <Text style={[s.td, s.num]}>{qty(r.required)} kg</Text>
            <Text style={[s.td, s.num]}>{qty(r.available)} kg</Text>
            <Text style={[s.td, s.num, { fontWeight: '900', color: short ? COLORS.danger : COLORS.ok }]}>{short ? `${qty(r.shortage)} kg` : '0'}</Text>
            <View style={{ flex: 1.1, alignItems: 'flex-end' }}>
              <Pill tone={short ? 'danger' : 'ok'} text={short ? 'SHORT' : 'OK'} />
            </View>
          </View>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  strip: { flexDirection: 'row', minWidth: '100%', paddingVertical: 2 },
  step: { flex: 1, minWidth: 104, paddingRight: 6 },
  stepTop: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  dot: { width: 26, height: 26, borderRadius: 13, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  bar: { flex: 1, height: 2, marginLeft: 4, borderRadius: 1 },
  stepLabel: { fontSize: 12, fontWeight: '800', color: COLORS.text },
  stepText: { fontSize: 11.5, fontWeight: '700', marginTop: 1 },

  stages: { flexDirection: 'row', flexWrap: 'wrap' },
  stage: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 14, paddingHorizontal: 8, paddingVertical: 3, marginRight: 6, marginTop: 6 },
  stageText: { fontSize: 11.5, fontWeight: '800', marginLeft: 2 },

  pill: { alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 9, paddingVertical: 3 },
  pillText: { fontSize: 11, fontWeight: '900', letterSpacing: 0.3 },

  table: { borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, overflow: 'hidden' },
  tr: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10 },
  thead: { height: 36, backgroundColor: COLORS.surface2, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  th: { fontSize: 11, fontWeight: '800', color: COLORS.grey, letterSpacing: 0.5, textTransform: 'uppercase' },
  line: { minHeight: 42, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  td: { fontSize: 13, fontWeight: '600', color: COLORS.textSoft },
  num: { flex: 1, textAlign: 'right', paddingRight: 8 },
});
