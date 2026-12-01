import { Platform } from 'react-native';
import { MD3LightTheme, configureFonts } from 'react-native-paper';

// ================================================================================================
//  ARAVAI design system  -  "Chilli & Saffron on warm ink"
//  ink sidebar + warm-white canvas + chilli-red actions + saffron highlights.
//  Every screen reads COLORS.*, so the keys below must stay; only the values changed.
// ================================================================================================
export const COLORS = {
  primary: '#B8261A',      // chilli red - main actions, links, active states
  primaryDark: '#8E1C13',
  primarySoft: '#FCEFED',
  primary100: '#F8DBD7',
  green: '#0F7B63',        // confirm / save
  greenBg: '#E7F4EF',
  border: '#E5E0D9',
  line: '#EFEBE5',
  accent: '#E9A21F',       // saffron
  accentSoft: '#FDF3DC',
  accentDeep: '#A8670A',
  bg: '#F5F3EF',           // canvas
  surface: '#FFFFFF',
  surface2: '#FAF8F5',     // table header / subtle panels
  text: '#1B1613',
  textSoft: '#4A433D',
  grey: '#6B635C',         // secondary text (AA contrast on canvas)
  greyLight: '#9C948C',
  greyBg: '#F0EDE8',
  danger: '#C8291D',
  dangerBg: '#FDEFED',
  ok: '#0B8A55',
  okBg: '#E6F6EE',
  warn: '#B85C00',
  warnBg: '#FFF3E1',
  info: '#2459C9',
  infoBg: '#ECF2FE',
  ink: '#17110E',          // sidebar
  ink2: '#231915',
  inkText: '#EDE6E0',
  inkMute: '#A79C93',
};

export const GRADIENT = ['#7A140D', COLORS.primary, '#D8461B'];
export const GRADIENT_DANGER = ['#7f1d1d', '#C62828', '#E55353'];
export const GRADIENT_INK = ['#1E1512', '#140E0C'];
export const GRADIENT_SAFFRON = ['#F4B740', '#E58A12'];

export const FONT = {
  body: Platform.OS === 'web' ? "Inter, 'Segoe UI', system-ui, -apple-system, Roboto, sans-serif" : undefined,
  display: Platform.OS === 'web' ? "'Plus Jakarta Sans', Inter, 'Segoe UI', system-ui, sans-serif" : undefined,
  mono: Platform.OS === 'web' ? "'JetBrains Mono', ui-monospace, Consolas, monospace" : undefined,
};

// type scale (use with Paper <Text>)
export const TYPE = {
  display: { fontFamily: FONT.display, fontSize: 30, fontWeight: '800', letterSpacing: -0.6, color: COLORS.text },
  h1: { fontFamily: FONT.display, fontSize: 24, fontWeight: '800', letterSpacing: -0.4, color: COLORS.text },
  h2: { fontFamily: FONT.display, fontSize: 18, fontWeight: '800', letterSpacing: -0.2, color: COLORS.text },
  h3: { fontSize: 15, fontWeight: '700', color: COLORS.text },
  body: { fontSize: 14, fontWeight: '500', color: COLORS.textSoft },
  small: { fontSize: 12.5, fontWeight: '500', color: COLORS.grey },
  label: { fontSize: 11, fontWeight: '700', letterSpacing: 0.8, textTransform: 'uppercase', color: COLORS.grey },
  num: { fontVariant: ['tabular-nums'] },
};

export const RADIUS = { xs: 6, sm: 8, md: 12, lg: 16, xl: 20, pill: 999 };
export const SHADOW = {
  sm: { elevation: 1, shadowColor: '#1B1613', shadowOpacity: 0.06, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } },
  md: { elevation: 4, shadowColor: '#1B1613', shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 6 } },
  lg: { elevation: 12, shadowColor: '#1B1613', shadowOpacity: 0.2, shadowRadius: 40, shadowOffset: { width: 0, height: 18 } },
};

export const paperTheme = {
  ...MD3LightTheme,
  roundness: 3,
  ...(FONT.body ? { fonts: configureFonts({ config: { fontFamily: FONT.body } }) } : null),
  colors: {
    ...MD3LightTheme.colors,
    primary: COLORS.primary,
    onPrimary: '#FFFFFF',
    primaryContainer: COLORS.primarySoft,
    onPrimaryContainer: COLORS.primaryDark,
    secondary: COLORS.accent,
    secondaryContainer: COLORS.accentSoft,
    onSecondaryContainer: COLORS.accentDeep,
    background: COLORS.bg,
    surface: '#FFFFFF',
    surfaceVariant: COLORS.surface2,
    onSurface: COLORS.text,
    onSurfaceVariant: COLORS.grey,
    outline: COLORS.border,
    outlineVariant: COLORS.line,
    error: COLORS.danger,
    inverseSurface: COLORS.ink2,
    inverseOnSurface: COLORS.inkText,
    inversePrimary: COLORS.accent,
    elevation: { ...MD3LightTheme.colors.elevation, level1: '#FFFFFF', level2: '#FFFFFF', level3: '#FFFFFF' },
  },
};

export const fmt = (n) => Number(n ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 3 });
export const money = (n) => `₹ ${Number(n ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// icon + colour per material category (matches seeded categories, falls back to spice jar)
export const categoryStyle = (name = '') => {
  const n = name.toLowerCase();
  if (n.includes('spice')) return { icon: '🌶️', color: '#B8261A' };
  if (n.includes('pack')) return { icon: '📦', color: '#A8670A' };
  if (n.includes('consum')) return { icon: '🧤', color: '#0F7B63' };
  return { icon: '🧂', color: '#6D4FA3' };
};

// pads the last grid row so a lone card does not stretch full width
export const padGrid = (items, cols) => {
  if (cols < 2 || items.length % cols === 0) return items;
  const extra = cols - (items.length % cols);
  return [...items, ...Array.from({ length: extra }, (_, i) => ({ id: `pad${i}`, pad: true }))];
};

// stable pretty colour for avatars (harmonised with the palette)
const PALETTE = ['#B8261A', '#A8670A', '#6D4FA3', '#2459C9', '#0F7B63', '#B83A6B', '#4C5BD4', '#0E7490'];
export const colorFor = (text = '') => {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) % 997;
  return PALETTE[h % PALETTE.length];
};