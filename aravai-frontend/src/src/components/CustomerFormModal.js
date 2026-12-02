import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import api, { errMsg } from '../api';
import ModalShell from './ModalShell';
import FormField from './FormField';
import FormRow from './FormRow';
import SelectField from './SelectField';
import { ErrorBox, ModalFooter } from './FormBits';
import { CUSTOMER_TYPES } from '../screens/sales/salesUtils';

const GST_RE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// GST state code (first 2 digits of GSTIN) -> state name
const GST_STATES = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh', '05': 'Uttarakhand',
  '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram', '16': 'Tripura', '17': 'Meghalaya',
  '18': 'Assam', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra', '29': 'Karnataka', '30': 'Goa',
  '31': 'Lakshadweep', '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh',
};

const blank = {
  name: '', customer_type: 'CUSTOMER', contact_person: '', mobile: '', email: '', city: '', state: '', pincode: '',
  gst: '', address: '', credit_days: '', credit_limit: '', opening_balance: '', notes: '', active: 'ACTIVE',
};

const str = (v) => (v === null || v === undefined ? '' : String(v));

// Add (customer = null) or edit (customer = row of GET /sales/customers) a Customer / Agency.
export default function CustomerFormModal({ visible, customer, onDismiss, onSaved }) {
  const edit = !!customer;
  const [f, setF] = useState(blank);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF((p) => ({ ...p, [k]: v }));

  useEffect(() => {
    if (!visible) return;
    setF(customer ? {
      name: customer.customer_name || '', customer_type: customer.customer_type || 'CUSTOMER', contact_person: customer.contact_person || '',
      mobile: customer.mobile || '', email: customer.email || '', city: customer.city || '', state: customer.state || '',
      pincode: customer.pincode || '', gst: customer.gst_number || '', address: customer.address || '',
      credit_days: str(customer.credit_days), credit_limit: str(customer.credit_limit),
      opening_balance: str(customer.opening_balance), notes: customer.notes || '',
      active: customer.is_active ? 'ACTIVE' : 'INACTIVE',
    } : blank);
    setErrors({}); setErr(''); setSaving(false);
  }, [visible, customer]);

  // GSTIN typed -> uppercase; State auto-fills from the first 2 digits
  // (only when State is empty or still holds the previously auto-filled value, so a manual choice is never overwritten)
  const onGst = (t) => {
    const v = t.toUpperCase();
    setF((p) => {
      const prevAuto = GST_STATES[p.gst.slice(0, 2)];
      const nextAuto = GST_STATES[v.slice(0, 2)];
      const canAuto = !p.state || p.state === prevAuto;
      return { ...p, gst: v, state: v.length >= 2 && nextAuto && canAuto ? nextAuto : p.state };
    });
  };

  // PAN = characters 3..12 of a GSTIN
  const pan = f.gst.length >= 12 ? f.gst.slice(2, 12) : '';

  const save = async () => {
    const e = {};
    if (!f.name.trim()) e.name = 'Enter the name';
    if (f.mobile && !/^[0-9]{10}$/.test(f.mobile.trim())) e.mobile = 'Mobile must be 10 digits';
    if (f.email && !EMAIL_RE.test(f.email.trim())) e.email = 'Email is not valid';
    if (f.pincode && !/^[0-9]{6}$/.test(f.pincode.trim())) e.pincode = 'Pincode must be 6 digits';
    if (f.gst && !GST_RE.test(f.gst.trim().toUpperCase())) e.gst = 'GST number is not valid';
    if (f.credit_days && !/^[0-9]{1,3}$/.test(f.credit_days.trim())) e.credit_days = 'Enter valid days';
    if (f.credit_limit && !/^[0-9]+(\.[0-9]{1,2})?$/.test(f.credit_limit.trim())) e.credit_limit = 'Enter valid amount';
    if (f.opening_balance && !/^-?[0-9]+(\.[0-9]{1,2})?$/.test(f.opening_balance.trim())) e.opening_balance = 'Enter valid amount';
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true); setErr('');
    const gst = f.gst.trim().toUpperCase();
    const body = {
      customer_name: f.name.trim(), customer_type: f.customer_type, contact_person: f.contact_person.trim(),
      mobile: f.mobile.trim(), email: f.email.trim(), city: f.city.trim(), state: f.state.trim(), pincode: f.pincode.trim(),
      gst_number: gst, pan_number: gst.length >= 12 ? gst.slice(2, 12) : '', address: f.address.trim(),
      credit_days: f.credit_days ? parseInt(f.credit_days, 10) : 0,
      credit_limit: f.credit_limit ? parseFloat(f.credit_limit) : 0,
      opening_balance: f.opening_balance ? parseFloat(f.opening_balance) : 0,
      notes: f.notes.trim(),
    };
    try {
      let r;
      if (edit) r = await api.put(`/sales/customers/${customer.id}`, { ...body, is_active: f.active === 'ACTIVE' });
      else r = await api.post('/sales/customers', body);
      setSaving(false); onSaved && onSaved(r.data.data);
    } catch (x) { setErr(errMsg(x)); setSaving(false); }
  };

  return (
    <ModalShell visible={visible} onDismiss={onDismiss} busy={saving} icon={edit ? 'account-edit-outline' : 'account-plus'} maxWidth={560}
      title={edit ? 'Edit Customer / Agency' : 'Add Customer / Agency'} subtitle={edit ? customer.customer_code : 'Used on sales invoices'}
      footer={<ModalFooter onCancel={onDismiss} onSave={save} saving={saving} label={edit ? 'Save changes' : 'Add'} />}>
      <View>
        <FormField label="Name *" value={f.name} onChangeText={set('name')} error={errors.name} maxLength={150} />
        <FormRow>
          <SelectField label="Type *" value={f.customer_type} options={CUSTOMER_TYPES} onChange={set('customer_type')} />
          <FormField label="Contact person" value={f.contact_person} onChangeText={set('contact_person')} maxLength={100} />
        </FormRow>
        <FormRow>
          <FormField label="Mobile" value={f.mobile} onChangeText={set('mobile')} error={errors.mobile} digits maxLength={10} />
          <FormField label="Email" value={f.email} onChangeText={set('email')} error={errors.email} maxLength={100} autoCapitalize="none" keyboardType="email-address" />
        </FormRow>
        <FormField label="GSTIN" value={f.gst} onChangeText={onGst} error={errors.gst} maxLength={15} autoCapitalize="characters" />
        <FormRow>
          <FormField label="PAN (from GSTIN)" value={pan} onChangeText={() => {}} editable={false} />
          <FormField label="State" value={f.state} onChangeText={set('state')} maxLength={60} />
        </FormRow>
        <FormRow>
          <FormField label="City" value={f.city} onChangeText={set('city')} maxLength={80} />
          <FormField label="Pincode" value={f.pincode} onChangeText={set('pincode')} error={errors.pincode} digits maxLength={6} />
        </FormRow>
        <FormField label="Address" value={f.address} onChangeText={set('address')} multiline maxLength={500} />
        <FormRow>
          <FormField label="Credit days" value={f.credit_days} onChangeText={set('credit_days')} error={errors.credit_days} digits maxLength={3} />
          <FormField label="Credit limit (₹)" value={f.credit_limit} onChangeText={set('credit_limit')} error={errors.credit_limit} keyboardType="decimal-pad" maxLength={12} />
        </FormRow>
        <FormField label="Opening balance (₹)" value={f.opening_balance} onChangeText={set('opening_balance')} error={errors.opening_balance} keyboardType="decimal-pad" maxLength={13} />
        <FormField label="Notes / Remarks" value={f.notes} onChangeText={set('notes')} multiline maxLength={500} />
        {edit && <SelectField label="Status" value={f.active} options={[{ value: 'ACTIVE', label: 'Active' }, { value: 'INACTIVE', label: 'Inactive' }]} onChange={set('active')} />}
        <ErrorBox text={err} />
      </View>
    </ModalShell>
  );
}