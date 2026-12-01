import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { COLORS } from '../../theme';

// Simple read-only table used by the Business Report.
// columns: [{ key, label, flex, align: 'right'|'center', bold, render(row), color(row) }]
export default function LinesTable({ rows = [], columns = [], empty = 'Nothing to show' }) {
  return (
    <View style={s.wrap}>
      <View style={s.head}>
        {columns.map((c) => (
          <Text key={c.key} style={[s.th, { flex: c.flex || 1, textAlign: c.align || 'left' }]} numberOfLines={1}>{c.label}</Text>
        ))}
      </View>
      {rows.length === 0 ? (
        <Text style={s.empty}>{empty}</Text>
      ) : rows.map((r, i) => (
        <View key={r.id ?? r.key ?? i} style={[s.row, i === rows.length - 1 && { borderBottomWidth: 0 }]}>
          {columns.map((c) => {
            const content = c.render ? c.render(r) : r[c.key];
            const isNode = React.isValidElement(content);
            return (
              <View key={c.key} style={{ flex: c.flex || 1, alignItems: c.align === 'right' ? 'flex-end' : c.align === 'center' ? 'center' : 'flex-start', paddingRight: 6 }}>
                {isNode ? content : (
                  <Text style={[s.td, c.bold && { fontWeight: '700', color: COLORS.text }, c.color && { color: c.color(r) }]} numberOfLines={1}>{content ?? '—'}</Text>
                )}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { borderWidth: 1, borderColor: COLORS.line, borderRadius: 12, overflow: 'hidden', backgroundColor: '#fff' },
  head: { flexDirection: 'row', backgroundColor: COLORS.surface2, paddingVertical: 10, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  th: { fontSize: 11, fontWeight: '700', color: COLORS.grey, letterSpacing: 0.6, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 14, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  td: { fontSize: 13.5, color: COLORS.textSoft, fontWeight: '500', fontVariant: ['tabular-nums'] },
  empty: { textAlign: 'center', color: COLORS.grey, paddingVertical: 22, fontSize: 14 },
});