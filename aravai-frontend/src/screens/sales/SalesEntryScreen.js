import React, { useState } from 'react';
import { View, ScrollView, StyleSheet } from 'react-native';
import { useRoute } from '@react-navigation/native';
import Container from '../../components/Container';
import PageToolbar from '../../components/PageToolbar';
import FilterChips from '../../components/FilterChips';
import { useAuth } from '../../AuthContext';
import useLayout from '../../hooks/useLayout';
import SalesCustomersTab from './SalesCustomersTab';
import SalesInvoiceForm from './SalesInvoiceForm';
import SalesInvoiceList from './SalesInvoiceList';
import { COLORS } from '../../theme';

// New Sales Entry = page header (icon, title, search, Add Invoice) + two chips:  Customers (master list)  |  Sales Entry (Invoice list).
// Same layout as the other list pages. "Add Invoice" opens the invoice form in a popup (ModalShell, like New Batch).
// Open straight on a tab with navigation.navigate('SalesEntry', { tab: 'invoice' }).
const TABS = [
  { value: 'customers', label: 'Customers' },
  { value: 'invoice', label: 'Sales Entry (Invoice)' },
];

export default function SalesEntryScreen() {
  const { pad } = useLayout();
  const { can } = useAuth();
  const route = useRoute();
  const [tab, setTab] = useState(route.params?.tab === 'invoice' ? 'invoice' : 'customers');
  const [search, setSearch] = useState('');            // invoice search (lives in the page header)
  const [custVersion, setCustVersion] = useState(0);   // bumps when a customer is added / edited, so the invoice form reloads its list
  const [listVersion, setListVersion] = useState(0);   // bumps when the Add Invoice modal closes, so the invoice list reloads
  const [invOpen, setInvOpen] = useState(false);       // "Add Invoice" modal

  React.useEffect(() => { if (route.params?.tab) setTab(route.params.tab === 'invoice' ? 'invoice' : 'customers'); }, [route.params?.tab]);

  const closeInvoice = () => { setInvOpen(false); setListVersion((v) => v + 1); };
  const onInvoice = tab === 'invoice';

  return (
    <View style={s.wrap}>
      <PageToolbar icon="cart-outline" title="New Sales Entry" subtitle={onInvoice ? 'Create invoices for customer orders' : 'Customers and agencies'}
        hideSearch={!onInvoice} search={search} onSearch={setSearch} placeholder="Search invoice no / customer"
        addLabel="Add Invoice" onAdd={onInvoice && can('sales_entry', 'create') ? () => setInvOpen(true) : undefined} />
      <FilterChips options={TABS} value={tab} onChange={setTab} />

      <Container fill>
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: pad, paddingTop: 8, paddingBottom: 60 }}>
          <View style={{ display: tab === 'customers' ? 'flex' : 'none' }}>
            <SalesCustomersTab active={tab === 'customers'} onChanged={() => setCustVersion((v) => v + 1)} />
          </View>

          <View style={{ display: onInvoice ? 'flex' : 'none' }}>
            <SalesInvoiceList active={onInvoice} refreshKey={listVersion} search={search} hideBar onAdd={() => setInvOpen(true)} />
          </View>
        </ScrollView>
      </Container>

      {/* Add Invoice popup (the form renders its own ModalShell, like New Batch) */}
      <SalesInvoiceForm visible={invOpen} refreshKey={custVersion} onClose={closeInvoice} />
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: COLORS.bg },
});