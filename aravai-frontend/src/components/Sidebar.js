import React, { useState } from 'react';
import { View, ScrollView, Pressable, StyleSheet, Image } from 'react-native';
import { Text } from 'react-native-paper';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { useAuth } from '../AuthContext';
import { useUi } from '../ui';
import { MENU, groupsForRole } from '../menu';
import { ICON } from '../icons';
import { SIDEBAR_W } from '../hooks/useLayout';
import { COLORS, FONT, GRADIENT_INK } from '../theme';

const LOGO = require('../../assets/chilli-logo.png');
const SAFFRON = COLORS.accent;

// Persistent left navigation (web / wide screens): warm-ink panel, saffron marker on the active page,
// collapsible section labels, user card at the bottom.
// Click a section label (MASTERS, PRODUCTION ...) to hide / open its menu items.
// Role levels: Super Admin = all sections, Admin = Masters + Stock & Reports, User = Production only.
export default function Sidebar({ navRef, current }) {
  const { user, can, logout } = useAuth();
  const { toast } = useUi();
  const groups = groupsForRole(user.role_name)
    .map((g) => ({ ...g, items: g.modules.map((m) => MENU.find((x) => x.module === m)).filter((m) => m && can(m.module, 'view')) }))
    .filter((g) => g.items.length);

  const go = (item) => {
    if (!item.screen) return toast(`${item.label} will be available in an upcoming phase`);
    if (navRef.isReady()) navRef.navigate(item.screen);
  };
  // Products & Recipes is one page now, so the old Recipe screens also light up this entry
  const isActive = (item) => !!item.screen && current.startsWith(item.screen.replace('List', ''));
  const homeOn = current === 'Home';

  // dropdown sections: until a label is clicked, only the section that holds the current page is open
// All sections are expanded by default
const [open, setOpen] = useState({});

const isOpen = (g) =>
  open[g.title] === undefined ? true : open[g.title];

const toggle = (g) =>
  setOpen((p) => ({
    ...p,
    [g.title]: !isOpen(g),
  }));

  // active row = soft saffron highlight with a saffron marker
  const Row = ({ on, icon, label, soon, onPress, chevron }) => (
    <Pressable onPress={onPress} accessibilityRole="button"
      style={({ hovered }) => [s.row, hovered && !on && s.rowHover, on && s.rowOn]}>
      {on && <View style={s.marker} />}
      <MCI name={icon} size={19} color={on ? SAFFRON : COLORS.inkMute} />
      <Text style={[s.rowText, on && s.rowTextOn]} numberOfLines={1}>{label}</Text>
      {soon && <View style={s.soon}><Text style={s.soonText}>SOON</Text></View>}
      {!soon && chevron && !on && <MCI name="chevron-right" size={16} color={COLORS.inkMute} />}
    </Pressable>
  );

  return (
    <LinearGradient colors={GRADIENT_INK} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={s.wrap}>
      {/* saffron glow behind the brand */}
      <View pointerEvents="none" style={s.glow} />

      <View style={s.brand}>
        <LinearGradient colors={['#F4B740', '#D8461B']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.logo}>
          <Image source={LOGO} style={{ width: 26, height: 26 }} resizeMode="contain" />
        </LinearGradient>
        <View style={{ flex: 1 }}>
          <Text style={s.brandName}>Aravai Masala</Text>
          <Text style={s.brandSub}>Manufacturing Suite</Text>
        </View>
      </View>

      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 16 }} showsVerticalScrollIndicator={false}>
        <Row on={homeOn} icon="view-dashboard-outline" label="Dashboard" onPress={() => navRef.isReady() && navRef.navigate('Home')} />
        {groups.map((g) => {
          const expanded = isOpen(g);
          return (
            <View key={g.title} style={{ marginTop: 14 }}>
              <Pressable onPress={() => toggle(g)} accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={g.title}
                style={({ hovered }) => [s.groupHead, hovered && { opacity: 1 }]}>
                <Text style={s.groupTitle}>{g.title}</Text>
                <View style={{ flex: 1 }} />
                <MCI name={expanded ? 'chevron-down' : 'chevron-right'} size={15} color={COLORS.inkMute} />
              </Pressable>
              {expanded && g.items.map((item) => (
                <Row key={item.module} on={isActive(item)} icon={ICON[item.module]} label={item.label} soon={!item.screen} onPress={() => go(item)} />
              ))}
            </View>
          );
        })}
      </ScrollView>

      <View style={s.footer}>
        <View style={s.avatar}><Text style={s.avatarText}>{(user.full_name || '?').trim().charAt(0).toUpperCase()}</Text></View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.name} numberOfLines={1}>{user.full_name}</Text>
          <Text style={s.role} numberOfLines={1}>{user.role_name}</Text>
        </View>
        <Pressable onPress={logout} accessibilityLabel="Logout" style={({ hovered }) => [s.logout, hovered && { backgroundColor: 'rgba(255,255,255,0.12)' }]}>
          <MCI name="logout" size={17} color={COLORS.inkText} />
        </Pressable>
      </View>
    </LinearGradient>
  );
}

const s = StyleSheet.create({
  wrap: { width: SIDEBAR_W, height: '100%', overflow: 'hidden', borderRightWidth: 1, borderRightColor: '#000' },
  glow: { position: 'absolute', top: -120, left: -60, width: 260, height: 260, borderRadius: 130, backgroundColor: 'rgba(233,162,31,0.10)' },
  brand: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingTop: 20, paddingBottom: 16 },
  logo: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  brandName: { fontFamily: FONT.display, color: '#fff', fontWeight: '800', fontSize: 16, letterSpacing: -0.2 },
  brandSub: { color: COLORS.inkMute, fontSize: 11.5, fontWeight: '600', marginTop: 1 },
  groupHead: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 6, opacity: 0.9 },
  groupTitle: { color: COLORS.inkMute, fontSize: 11, fontWeight: '700', letterSpacing: 1.1, textTransform: 'uppercase' },
  row: { flexDirection: 'row', alignItems: 'center', height: 38, paddingHorizontal: 12, borderRadius: 9, marginBottom: 1 },
  rowHover: { backgroundColor: 'rgba(255,255,255,0.05)' },
  rowOn: { backgroundColor: 'rgba(233,162,31,0.12)' },
  marker: { position: 'absolute', left: -12, top: 9, bottom: 9, width: 3, borderTopRightRadius: 3, borderBottomRightRadius: 3, backgroundColor: SAFFRON },
  rowText: { flex: 1, marginLeft: 12, color: COLORS.inkText, fontSize: 13.5, fontWeight: '500' },
  rowTextOn: { color: '#fff', fontWeight: '700' },
  soon: { backgroundColor: 'rgba(255,255,255,0.08)', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  soonText: { fontSize: 9, color: COLORS.inkMute, fontWeight: '800', letterSpacing: 0.7 },
  footer: { flexDirection: 'row', alignItems: 'center', margin: 12, padding: 10, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.05)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.08)' },
  avatar: { width: 36, height: 36, borderRadius: 10, backgroundColor: SAFFRON, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  avatarText: { color: COLORS.ink, fontWeight: '900', fontSize: 15 },
  name: { fontWeight: '700', color: '#fff', fontSize: 13.5 },
  role: { color: COLORS.inkMute, fontSize: 11.5, fontWeight: '500', marginTop: 1 },
  logout: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginLeft: 6 },
});