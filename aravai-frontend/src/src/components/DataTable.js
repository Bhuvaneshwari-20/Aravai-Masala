import React from 'react';
import { View, FlatList, Pressable, Text, StyleSheet } from 'react-native';
import { COLORS } from '../theme';

// ---------------------------------------------------------------------------------------------
// Reusable list table for wide (web / desktop) screens. Infinite-scroll friendly (FlatList).
//
//   columns: [{ key, label, flex = 1, align = 'left', render?: (row, index) => node }]
//            - no render()  -> shows row[key] as text
//            - render()     -> any element (Badge, avatar + name, etc.)
//   data / keyExtractor / onRowPress
//   style     -> wrapper style (e.g. marginHorizontal)
//   Any other FlatList prop (refreshControl, onEndReached, ListEmptyComponent,
//   ListFooterComponent ...) is passed straight through.
// ---------------------------------------------------------------------------------------------
export default function DataTable({ columns = [], data = [], keyExtractor, onRowPress, style, ...rest }) {
  const cell = (c) => ({ flex: c.flex || 1, paddingHorizontal: 8, alignItems: c.align === 'right' ? 'flex-end' : c.align === 'center' ? 'center' : 'flex-start' });

  const renderRow = ({ item, index }) => {
    const body = columns.map((c) => (
      <View key={c.key || c.label} style={[cell(c), { minWidth: 0 }]}>
        {c.render
          ? c.render(item, index)
          : <Text style={[s.td, { textAlign: c.align || 'left' }]} numberOfLines={1}>{item[c.key] == null || item[c.key] === '' ? '-' : String(item[c.key])}</Text>}
      </View>
    ));
    if (!onRowPress) return <View style={s.row}>{body}</View>;
    return (
      <Pressable onPress={() => onRowPress(item, index)} style={({ hovered, pressed }) => [s.row, (hovered || pressed) && s.rowHover]}>
        {body}
      </Pressable>
    );
  };

  return (
    <View style={[s.card, style]}>
      <View style={s.head}>
        {columns.map((c) => (
          <View key={c.key || c.label} style={cell(c)}>
            <Text style={[s.th, { textAlign: c.align || 'left' }]} numberOfLines={1}>{c.label}</Text>
          </View>
        ))}
      </View>
      <FlatList
        data={data}
        keyExtractor={keyExtractor}
        renderItem={renderRow}
        showsVerticalScrollIndicator={false}
        {...rest}
      />
    </View>
  );
}

const s = StyleSheet.create({
  card: { flex: 1, backgroundColor: COLORS.surface, borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, overflow: 'hidden', marginBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.surface2, paddingVertical: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  th: { fontSize: 11.5, fontWeight: '800', color: COLORS.grey, letterSpacing: 0.8, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: COLORS.line },
  rowHover: { backgroundColor: COLORS.surface2 },
  td: { fontSize: 13.5, fontWeight: '600', color: COLORS.text },
});