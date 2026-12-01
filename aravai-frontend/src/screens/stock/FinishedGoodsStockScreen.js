import React from 'react';
import { View, StyleSheet } from 'react-native';
import Container from '../../components/Container';
import PageToolbar from '../../components/PageToolbar';
import EmptyView from '../../components/EmptyView';
import { COLORS } from '../../theme';

// Sidebar: Stock & Tracking > Finished Goods Stock.
// Placeholder only - no stock calculations, APIs or data yet (upcoming phase).
export default function FinishedGoodsStockScreen() {
  return (
    <View style={s.wrap}>
      <PageToolbar icon="warehouse" title="Finished Goods Stock" subtitle="Packed product stock" hideSearch />
      <Container fill>
        <EmptyView icon="✅" title="Coming soon" message="Finished Goods Stock will be available in an upcoming phase" />
      </Container>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: COLORS.bg },
});