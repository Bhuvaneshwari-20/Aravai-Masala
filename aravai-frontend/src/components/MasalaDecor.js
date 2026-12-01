import React from 'react';
import { View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { SPICE_STRIP } from '../theme';

// Decorative bits that give the whole app its masala character.
// Both are purely visual (pointerEvents none) and only use plain Views / icons.

// Spices scattered over a dark panel (sidebar, hero, login art). Put it as the first child of a
// container that has overflow: 'hidden'.
const BITS = [
  { icon: 'chili-hot', size: 64, top: -14, right: 18, rotate: '24deg', opacity: 0.09 },
  { icon: 'seed', size: 30, top: 70, right: 96, rotate: '-20deg', opacity: 0.10 },
  { icon: 'star-four-points', size: 34, top: 130, right: 22, rotate: '12deg', opacity: 0.08 },
  { icon: 'leaf', size: 52, bottom: 64, left: -10, rotate: '-35deg', opacity: 0.08 },
  { icon: 'seed-outline', size: 24, bottom: 120, right: 70, rotate: '40deg', opacity: 0.10 },
  { icon: 'chili-mild', size: 44, bottom: -8, right: 26, rotate: '-18deg', opacity: 0.08 },
  { icon: 'flower-outline', size: 40, top: '46%', left: 8, rotate: '0deg', opacity: 0.06 },
];

export function MasalaPattern({ color = '#F2A20C', scale = 1 }) {
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflow: 'hidden' }}>
      {BITS.map((b, i) => {
        const { icon, size, rotate, opacity, ...pos } = b;
        return (
          <View key={i} style={{ position: 'absolute', ...pos, opacity, transform: [{ rotate }] }}>
            <MCI name={icon} size={size * scale} color={color} />
          </View>
        );
      })}
    </View>
  );
}

// Thin five-spice colour stripe: chilli | turmeric | cardamom | cinnamon | pepper
export function SpiceStrip({ height = 4, width, radius = 0, style }) {
  return (
    <View pointerEvents="none" style={[{ height, width, flexDirection: 'row', borderRadius: radius, overflow: 'hidden' }, style]}>
      {SPICE_STRIP.map((c) => <View key={c} style={{ flex: 1, backgroundColor: c }} />)}
    </View>
  );
}

// Short chilli -> turmeric underline used under page titles.
export function TitleBar({ width = 40, height = 4, style }) {
  return (
    <LinearGradient colors={['#C42B16', '#F2A20C']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
      style={[{ width, height, borderRadius: height / 2, marginTop: 4, marginBottom: 2 }, style]} />
  );
}
