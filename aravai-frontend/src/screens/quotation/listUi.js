import React from 'react';
import { View, ScrollView, Pressable, StyleSheet, Platform } from 'react-native';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { COLORS } from '../../theme';

const QF = Platform.OS === 'web' ? "Inter, 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif" : undefined;
export const HEAD_LIGHT = ['#F1F5F9', '#F1F5F9'];

const TONE = {
  green: { fg: '#15803D', bg: '#DCFCE7' }, red: { fg: '#B91C1C', bg: '#FEE2E2' },
  amber: { fg: '#92600A', bg: '#FEF3C7' }, grey: { fg: '#475569', bg: '#F1F5F9' },
};

// small dot + uppercase text, like the Indent status
export function StatusBadge({ text, tone = 'grey' }) {
  const c = TONE[tone] || TONE.grey;
  return (
    <View style={[lt.badge, { backgroundColor: c.bg }]}>
      <View style={[lt.dot, { backgroundColor: c.fg }]} />
      <Text style={[lt.badgeText, { color: c.fg }]}>{text}</Text>
    </View>
  );
}

// tabs = [[key, label, count?], ...]
export function StatusTabs({ tabs, value, onChange }) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={lt.tabs}>
      {tabs.map(([key, label, n]) => {
        const on = value === key;
        return (
          <Pressable key={key || 'all'} onPress={() => onChange(key)} style={[lt.tab, on && lt.tabOn]}>
            <Text style={[lt.tabText, on && { color: '#fff' }]}>{label}</Text>
            {!!n && <View style={[lt.count, on && { backgroundColor: 'rgba(255,255,255,0.25)' }]}><Text style={[lt.countText, on && { color: '#fff' }]}>{n}</Text></View>}
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// outlined pill button for the Action column
export function ActBtn({ icon, label, color = '#475569', onPress }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [lt.act, { borderColor: color }, pressed && { opacity: 0.6 }]}>
      <MCI name={icon} size={14} color={color} /><Text style={[lt.actText, { color }]}>{label}</Text>
    </Pressable>
  );
}

export const lt = StyleSheet.create({
  panel: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: '#E5E7EB', padding: 14, overflow: 'hidden', shadowColor: '#0F172A', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  head: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, paddingVertical: 13, paddingHorizontal: 10 },
  th: { fontFamily: QF, fontSize: 11.5, fontWeight: '800', color: '#475569', letterSpacing: 0.8, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: '#EEF2F7' },
  td: { fontFamily: QF, fontSize: 14.5, fontWeight: '500', color: '#1E293B' },
  empty: { alignItems: 'center', paddingVertical: 36 },
  emptyText: { fontFamily: QF, color: '#94A3B8', fontWeight: '600', marginTop: 8 },
  badge: { flexDirection: 'row', alignItems: 'center', borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  dot: { width: 6, height: 6, borderRadius: 3, marginRight: 5 },
  badgeText: { fontFamily: QF, fontSize: 11, fontWeight: '800', letterSpacing: 0.3 },
  tabs: { flexGrow: 0, paddingVertical: 12 },
  tab: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 9, borderRadius: 999, backgroundColor: '#fff', borderWidth: 1, borderColor: '#E5E7EB', marginRight: 8 },
  tabOn: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  tabText: { fontFamily: QF, fontWeight: '700', fontSize: 13, color: '#475569' },
  count: { marginLeft: 8, backgroundColor: '#F1F5F9', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 1 },
  countText: { fontFamily: QF, fontSize: 11.5, fontWeight: '800', color: '#475569' },
  act: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5, marginRight: 8, marginVertical: 2, backgroundColor: '#fff' },
  actText: { fontFamily: QF, fontSize: 12, fontWeight: '800', marginLeft: 4 },
});