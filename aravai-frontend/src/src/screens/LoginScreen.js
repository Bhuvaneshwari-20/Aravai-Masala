import React, { useState } from 'react';
import { View, Image, StyleSheet, KeyboardAvoidingView, Platform, ScrollView, Pressable, ActivityIndicator, useWindowDimensions } from 'react-native';
import { TextInput, Text } from 'react-native-paper';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { StatusBar } from 'expo-status-bar';
import { useAuth } from '../AuthContext';
import { errMsg } from '../api';
import FadeIn from '../components/FadeIn';
import { FIELD } from '../components/FormField';
import { COLORS, FONT, SHADOW } from '../theme';

const BG = require('../../assets/login-bg.jpg');
const LOGO = require('../../assets/chilli-logo.png');

const POINTS = [
  ['cart-outline', 'Purchase to payment', 'Indent, quotation, PO, GRN and vendor payments in one flow'],
  ['factory', 'Every batch, tracked', 'Batching to packing with weights, losses and machine checks'],
  ['chart-areaspline', 'Sales & profit', 'GST invoices, receivables and a monthly profit / loss report'],
];

// Desktop: split screen (brand story on the spice photo | sign-in panel). Phone: photo header + sign-in sheet.
export default function LoginScreen() {
  const { login } = useAuth();
  const { width, height } = useWindowDimensions();
  const wide = width >= 960;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async () => {
    setError('');
    if (!username.trim() || !password) return setError('Please enter your username and password');
    setBusy(true);
    try { await login(username.trim(), password); } catch (e) { setError(errMsg(e)); }
    setBusy(false);
  };

  const form = (
    <View style={{ width: '100%', maxWidth: 400, alignSelf: 'center' }}>
      {wide && (
        <View style={s.brandRow}>
          <LinearGradient colors={['#F4B740', '#D8461B']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.logo}>
            <Image source={LOGO} style={{ width: 28, height: 28 }} resizeMode="contain" />
          </LinearGradient>
          <View>
            <Text style={s.brandName}>Aravai Masala</Text>
            <Text style={s.brandSub}>Manufacturing Suite</Text>
          </View>
        </View>
      )}
      <Text style={s.h1}>Welcome back</Text>
      <Text style={s.lead}>Sign in to continue to your workspace.</Text>

      <Text style={s.label}>Username</Text>
      <TextInput mode="outlined" value={username} onChangeText={setUsername} placeholder="Enter your username" autoCapitalize="none" autoCorrect={false}
        left={<TextInput.Icon icon="account-outline" color={COLORS.greyLight} />} {...FIELD} style={s.input} onSubmitEditing={submit} />
      <Text style={[s.label, { marginTop: 14 }]}>Password</Text>
      <TextInput mode="outlined" value={password} onChangeText={setPassword} placeholder="Enter your password" secureTextEntry={!show}
        left={<TextInput.Icon icon="lock-outline" color={COLORS.greyLight} />}
        right={<TextInput.Icon icon={show ? 'eye-off-outline' : 'eye-outline'} color={COLORS.grey} onPress={() => setShow(!show)} />}
        {...FIELD} style={s.input} onSubmitEditing={submit} />

      {!!error && (
        <View style={s.error}>
          <MCI name="alert-circle-outline" size={17} color={COLORS.danger} />
          <Text style={s.errorText}>{error}</Text>
        </View>
      )}

      <Pressable onPress={submit} disabled={busy} accessibilityRole="button"
        style={({ hovered, pressed }) => [s.btn, SHADOW.md, hovered && { backgroundColor: COLORS.primaryDark }, pressed && { transform: [{ scale: 0.99 }] }, busy && { opacity: 0.85 }]}>
        {busy ? <ActivityIndicator color="#fff" /> : (<><Text style={s.btnText}>Sign in</Text><MCI name="arrow-right" size={20} color="#fff" style={{ marginLeft: 8 }} /></>)}
      </Pressable>

      <View style={s.secure}>
        <MCI name="shield-check-outline" size={15} color={COLORS.greyLight} />
        <Text style={s.secureText}>Access is set by your administrator</Text>
      </View>
    </View>
  );

  if (wide) {
    return (
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: '#fff' }}>
        <StatusBar style="light" />
        <View style={s.art}>
          {/* anchored left: spice bowls + leaves stay in view, the old maroon panel of the photo is cropped away */}
          <Image source={BG} resizeMode="cover" style={{ position: 'absolute', left: 0, top: 0, height: '100%', aspectRatio: 16 / 9, minWidth: '100%' }} />
          <LinearGradient colors={['rgba(23,17,14,0.35)', 'rgba(23,17,14,0.72)', 'rgba(23,17,14,0.94)']} locations={[0, 0.55, 1]} style={StyleSheet.absoluteFill} />
          <View style={s.artBody}>
            <FadeIn from={16}>
              <View style={s.kicker}><View style={s.kickerDot} /><Text style={s.kickerText}>Spice manufacturing, end to end</Text></View>
              <Text style={s.hero}>From raw spice{'\n'}to packed product.</Text>
              <Text style={s.heroSub}>Plan, buy, make and sell on one screen — with live stock and costing at every step.</Text>
              <View style={{ marginTop: 34 }}>
                {POINTS.map(([icon, t, d]) => (
                  <View key={t} style={s.point}>
                    <View style={s.pointIcon}><MCI name={icon} size={20} color={COLORS.accent} /></View>
                    <View style={{ flex: 1 }}>
                      <Text style={s.pointTitle}>{t}</Text>
                      <Text style={s.pointText}>{d}</Text>
                    </View>
                  </View>
                ))}
              </View>
            </FadeIn>
          </View>
        </View>
        <KeyboardAvoidingView style={s.panel} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', padding: 48 }} keyboardShouldPersistTaps="handled">
            <FadeIn delay={120} from={20}>{form}</FadeIn>
          </ScrollView>
          <Text style={s.copy}>© {new Date().getFullYear()} Aravai Masala</Text>
        </KeyboardAvoidingView>
      </View>
    );
  }

  const headerH = Math.min(Math.max(height * 0.36, 230), 320);
  return (
    <View style={{ flex: 1, backgroundColor: COLORS.bg }}>
      <StatusBar style="light" />
      <View style={{ height: headerH + 40 }}>
        <Image source={BG} resizeMode="cover" style={StyleSheet.absoluteFill} />
        <LinearGradient colors={['rgba(23,17,14,0.2)', 'rgba(23,17,14,0.85)']} style={StyleSheet.absoluteFill} />
        <View style={s.mBrand}>
          <LinearGradient colors={['#F4B740', '#D8461B']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[s.logo, { width: 52, height: 52, borderRadius: 16 }]}>
            <Image source={LOGO} style={{ width: 34, height: 34 }} resizeMode="contain" />
          </LinearGradient>
          <Text style={[s.brandName, { color: '#fff', fontSize: 24, marginTop: 12 }]}>Aravai Masala</Text>
          <Text style={[s.brandSub, { color: 'rgba(255,255,255,0.8)', fontSize: 13 }]}>Manufacturing Suite</Text>
        </View>
      </View>
      <KeyboardAvoidingView style={{ flex: 1, marginTop: -40 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView style={s.sheet} contentContainerStyle={{ padding: 24, paddingTop: 28, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          <FadeIn from={20}>{form}</FadeIn>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

const s = StyleSheet.create({
  art: { flex: 1.15, overflow: 'hidden', backgroundColor: COLORS.ink },
  artBody: { flex: 1, justifyContent: 'flex-end', padding: 56, paddingBottom: 64, maxWidth: 680 },
  kicker: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', backgroundColor: 'rgba(255,255,255,0.1)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)', borderRadius: 20, paddingHorizontal: 12, paddingVertical: 6 },
  kickerDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.accent, marginRight: 8 },
  kickerText: { color: '#fff', fontSize: 12.5, fontWeight: '600', letterSpacing: 0.3 },
  hero: { fontFamily: FONT.display, color: '#fff', fontSize: 46, lineHeight: 54, fontWeight: '800', letterSpacing: -1.2, marginTop: 20 },
  heroSub: { color: 'rgba(255,255,255,0.78)', fontSize: 16.5, lineHeight: 25, marginTop: 14, maxWidth: 520 },
  point: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 18 },
  pointIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(233,162,31,0.14)', borderWidth: 1, borderColor: 'rgba(233,162,31,0.3)', alignItems: 'center', justifyContent: 'center', marginRight: 14 },
  pointTitle: { color: '#fff', fontSize: 15, fontWeight: '700' },
  pointText: { color: 'rgba(255,255,255,0.68)', fontSize: 13.5, marginTop: 2, lineHeight: 19 },
  panel: { flex: 1, backgroundColor: '#fff', maxWidth: 620 },
  copy: { textAlign: 'center', color: COLORS.greyLight, fontSize: 12, paddingBottom: 20 },
  brandRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 40 },
  logo: { width: 44, height: 44, borderRadius: 13, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  brandName: { fontFamily: FONT.display, fontSize: 18, fontWeight: '800', color: COLORS.text, letterSpacing: -0.3 },
  brandSub: { fontSize: 12.5, color: COLORS.grey, fontWeight: '500' },
  h1: { fontFamily: FONT.display, fontSize: 30, fontWeight: '800', color: COLORS.text, letterSpacing: -0.8 },
  lead: { fontSize: 15, color: COLORS.grey, marginTop: 6, marginBottom: 28 },
  label: { fontSize: 13, fontWeight: '600', color: COLORS.textSoft, marginBottom: 6 },
  input: { backgroundColor: '#fff', height: 50, fontSize: 15 },
  error: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.dangerBg, borderRadius: 10, padding: 11, marginTop: 16, borderWidth: 1, borderColor: '#F5C9C3' },
  errorText: { color: COLORS.danger, marginLeft: 8, flex: 1, fontWeight: '600', fontSize: 13.5 },
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', height: 52, borderRadius: 12, backgroundColor: COLORS.primary, marginTop: 24 },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  secure: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 22 },
  secureText: { color: COLORS.greyLight, fontSize: 12.5, marginLeft: 6 },
  mBrand: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 30 },
  sheet: { flex: 1, backgroundColor: '#fff', borderTopLeftRadius: 28, borderTopRightRadius: 28 },
});
