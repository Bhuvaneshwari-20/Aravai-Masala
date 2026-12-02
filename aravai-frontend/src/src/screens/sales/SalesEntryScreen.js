import React, { useState } from 'react';
import { View, ScrollView, Pressable, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { useRoute } from '@react-navigation/native';
import Container from '../../components/Container';
import PageToolbar from '../../components/PageToolbar';
import { useAuth } from '../../AuthContext';
import useLayout from '../../hooks/useLayout';
import SalesCustomersTab from './SalesCustomersTab';
import SalesInvoiceForm from './SalesInvoiceForm';
import SalesInvoiceList from './SalesInvoiceList';
import { COLORS } from '../../theme';

// New Sales Entry = page header (icon, title, search, Add Invoice) + two underline tabs:  Customers (master list)  |  Sales Entry (Invoice list).
// Same tab style as Machine List | Machine Type Management. The header search + Add button follow the open tab (Add Invoice / Add Customer). "Add Invoice" opens the invoice form in a popup (ModalShell, like New Batch).
// Open straight on a tab with navigation.navigate('SalesEntry', { tab: 'invoice' }).
const TABS = [
  { value: 'customers', label: 'Customers', icon: 'account-group-outline' },
  { value: 'invoice', label: 'Sales Entry (Invoice)', icon: 'file-document-outline' },
];

// underline-style tabs, shown under the page header (copied from the Machine List screen)
function Tabs({ value, onChange }) {
  const { pad } = useLayout();   // same side gap as the page header and cards
  return (
    <Container>
      <View style={[s.tabs, { marginHorizontal: pad }]}>
        {TABS.map((x) => {
          const on = x.value === value;
          return (
            <Pressable key={x.value} onPress={() => onChange(x.value)} accessibilityRole="tab" accessibilityState={{ selected: on }}
              style={({ hovered }) => [s.tab, on && s.tabOn, hovered && !on && s.tabHover]}>
              <MCI name={x.icon} size={18} color={on ? COLORS.primary : COLORS.grey} />
              <Text style={[s.tabText, on && { color: COLORS.primary }]} numberOfLines={1}>{x.label}</Text>
            </Pressable>
          );
        })}
      </View>
    </Container>
  );
}

export default function SalesEntryScreen() {
  const { pad } = useLayout();
  const { can } = useAuth();
  const route = useRoute();
  const [tab, setTab] = useState(route.params?.tab === 'invoice' ? 'invoice' : 'customers');
  const [search, setSearch] = useState('');            // invoice search (lives in the page header)
  const [custSearch, setCustSearch] = useState('');    // customer search (lives in the page header too)
  const [custAdd, setCustAdd] = useState(0);            // bumps when the header "Add Customer" button is tapped
  const [custVersion, setCustVersion] = useState(0);   // bumps when a customer is added / edited, so the invoice form reloads its list
  const [listVersion, setListVersion] = useState(0);   // bumps when the Add Invoice modal closes, so the invoice list reloads
  const [invOpen, setInvOpen] = useState(false);       // "Add Invoice" modal

  React.useEffect(() => { if (route.params?.tab) setTab(route.params.tab === 'invoice' ? 'invoice' : 'customers'); }, [route.params?.tab]);

  const closeInvoice = () => { setInvOpen(false); setListVersion((v) => v + 1); };
  const onInvoice = tab === 'invoice';

  return (
    <View style={s.wrap}>
      <PageToolbar icon="cart-outline" title="New Sales Entry" subtitle={onInvoice ? 'Create invoices for customer orders' : 'Customers and agencies'}
        search={onInvoice ? search : custSearch} onSearch={onInvoice ? setSearch : setCustSearch}
        placeholder={onInvoice ? 'Search invoice no / customer' : 'Search customer name, phone or city'}
        addLabel={onInvoice ? 'Add Invoice' : 'Add Customer'}
        onAdd={can('sales_entry', 'create') ? (onInvoice ? () => setInvOpen(true) : () => setCustAdd((v) => v + 1)) : undefined} />
      <Tabs value={tab} onChange={setTab} />

      <Container fill>
        <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingHorizontal: pad, paddingTop: 8, paddingBottom: 60 }}>
          <View style={{ display: tab === 'customers' ? 'flex' : 'none' }}>
            <SalesCustomersTab active={tab === 'customers'} search={custSearch} addKey={custAdd} onChanged={() => setCustVersion((v) => v + 1)} />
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
  tabs: { flexDirection: 'row', marginTop: 4, marginBottom: 6, borderBottomWidth: 1, borderBottomColor: COLORS.border },
  tab: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, paddingHorizontal: 14, marginRight: 8, borderBottomWidth: 2, borderBottomColor: 'transparent', marginBottom: -1 },
  tabOn: { borderBottomColor: COLORS.primary },
  tabHover: { backgroundColor: 'rgba(0,0,0,0.03)' },
  tabText: { marginLeft: 8, fontSize: 14, fontWeight: '800', color: COLORS.grey, flexShrink: 1 },
});