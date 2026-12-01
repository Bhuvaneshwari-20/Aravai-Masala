import React, { useState } from 'react';
import { View, TextInput, Pressable, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import Container from './Container';
import { NotificationBell } from './NotificationCenter';
import useLayout from '../hooks/useLayout';
import { COLORS, FONT, SHADOW } from '../theme';

// Top block of every list screen (clean style):
//   wide  :  [icon tile]  Title / description ............  [ search ] [ + Add ]
//   phone :  header row, then search + add row.   `children` (chips / KPI) sit between header and search on phone, below the header on wide.
// Props are unchanged, so every screen that already uses <PageToolbar> picks up the new look.
export default function PageToolbar({ icon, title, count, noun, subtitle, desc, search, onSearch, placeholder = 'Search', addLabel, onAdd, hideSearch, children }) {
  const { isWide, isPhone, pad } = useLayout();
  const [focus, setFocus] = useState(false);
  const sub = desc || subtitle || `${count} ${count === 1 ? noun : `${noun}s`}`;

  const searchBox = !hideSearch && (
    <View style={[s.search, focus && s.searchOn, isWide ? { width: 340, marginRight: onAdd ? 12 : 0 } : { flex: 1 }]}>
      <MCI name="magnify" size={19} color={focus ? COLORS.primary : COLORS.grey} />
      <TextInput value={search} onChangeText={onSearch} placeholder={placeholder} placeholderTextColor={COLORS.greyLight}
        autoCapitalize="none" autoCorrect={false} onFocus={() => setFocus(true)} onBlur={() => setFocus(false)} style={s.input} />
      {!!search && <Pressable onPress={() => onSearch('')} hitSlop={10}><MCI name="close-circle" size={17} color={COLORS.grey} /></Pressable>}
    </View>
  );

  const addBtn = !!onAdd && (
    <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel={addLabel}
      style={({ hovered, pressed }) => [s.add, SHADOW.sm, hovered && { backgroundColor: COLORS.primaryDark }, pressed && { opacity: 0.88 }, !isWide && !hideSearch && { marginLeft: 10 }]}>
      <MCI name="plus" size={19} color="#fff" />
      <Text style={s.addText}>{isPhone ? (addLabel || 'Add').split(' ')[0] : addLabel}</Text>
    </Pressable>
  );

  const actions = (searchBox || addBtn) ? (
    <View style={[s.actions, !isWide && { marginTop: 14 }]}>{searchBox}{addBtn}</View>
  ) : null;

  return (
    <Container>
      <View style={[s.bar, { paddingHorizontal: pad }]}>
        <View style={s.head}>
          <View style={[s.iconTile, isPhone && { width: 42, height: 42, borderRadius: 12, marginRight: 10 }]}>
            <MCI name={icon} size={isPhone ? 21 : 24} color={COLORS.primary} />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[s.title, isPhone && { fontSize: 21 }]} numberOfLines={1}>{title}</Text>
            <Text style={s.sub} numberOfLines={2}>{sub}</Text>
          </View>
          {isWide && actions}
          {!isWide && <NotificationBell />}
        </View>

        {children}

        {!isWide && actions}
      </View>
    </Container>
  );
}

const s = StyleSheet.create({
  bar: { paddingTop: 18, paddingBottom: 8 },
  head: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  iconTile: { width: 46, height: 46, borderRadius: 14, backgroundColor: COLORS.primarySoft, borderWidth: 1, borderColor: COLORS.primary100, alignItems: 'center', justifyContent: 'center', marginRight: 14 },
  title: { fontFamily: FONT.display, color: COLORS.text, fontSize: 26, fontWeight: '800', letterSpacing: -0.5 },
  sub: { color: COLORS.grey, fontSize: 13.5, fontWeight: '500', marginTop: 1 },
  actions: { flexDirection: 'row', alignItems: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', height: 42, backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: COLORS.border, paddingHorizontal: 13 },
  searchOn: { borderColor: COLORS.primary },
  input: { flex: 1, marginLeft: 9, fontSize: 14, color: COLORS.text, outlineStyle: 'none', minWidth: 0 },
  add: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 42, borderRadius: 12, paddingHorizontal: 16, minWidth: 42, backgroundColor: COLORS.primary },
  addText: { color: '#fff', fontWeight: '700', marginLeft: 6, fontSize: 14 },
});