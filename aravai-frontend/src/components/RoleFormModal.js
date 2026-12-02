import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { Text, Button } from 'react-native-paper';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import api, { errMsg } from '../api';
import ModalShell from './ModalShell';
import FormField from './FormField';
import PermissionEditor, { defaultsForRole } from './PermissionEditor';
import { COLORS } from '../theme';

// Add / Edit a role. Name + description + the menus and rights people of this role get by default.
// A role stores View / Create / Edit / Delete / Approve per menu, so the finer switches of the editor are folded into those:
//   Production Start / Stop = Create,  History = View,  Review / Remarks = Edit.
export const toRows = (v) => Object.entries(v || {}).map(([module, a]) => ({
  module,
  can_create: a.create || a.start || a.stop ? 1 : 0,
  can_edit: a.edit || a.review || a.remark ? 1 : 0,
  can_delete: a.delete ? 1 : 0,
  can_approve: a.approve ? 1 : 0,
}));

const HINT = 'Tick the menus this role can open (that is View), then switch on what it may do. People who "Follow role" get exactly this. Start / Stop count as Create, History as View, Review / Remarks as Edit.';

export default function RoleFormModal({ visible, role, onDismiss, onSaved }) {
  const isEdit = !!role;
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [perms, setPerms] = useState({});
  const [errors, setErrors] = useState({});
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setName(role ? role.role_name : ''); setDesc(role ? (role.description || '') : '');
    setPerms(role ? defaultsForRole({ role_name: role.role_name, permissions: role.permissions }) : {});
    setErrors({}); setErr(''); setSaving(false);
  }, [visible, role]); // eslint-disable-line

  const save = async () => {
    const e = {};
    if (name.trim().length < 2) e.name = 'Enter the role name (at least 2 characters)';
    if (Object.keys(perms).length === 0) e.menus = 'Select at least one menu';
    setErrors(e);
    if (Object.keys(e).length) return;
    setSaving(true); setErr('');
    const body = { role_name: name.trim(), description: desc.trim() || undefined, permissions: toRows(perms) };
    try {
      if (isEdit) await api.put(`/accounts/roles/${role.id}`, body);
      else await api.post('/accounts/roles', body);
      setSaving(false);
      onSaved && onSaved(isEdit);
    } catch (x) { setErr(errMsg(x)); setSaving(false); }
  };

  return (
    <ModalShell visible={visible} onDismiss={onDismiss} busy={saving} icon={isEdit ? 'pencil' : 'shield-plus-outline'} maxWidth={560}
      title={isEdit ? 'Edit Role' : 'Add Role'} subtitle={isEdit ? role.role_name : 'Name the role and choose its default access'}
      footer={(
        <View style={{ flexDirection: 'row' }}>
          <Button mode="outlined" onPress={onDismiss} disabled={saving} textColor={COLORS.text} style={{ borderRadius: 10, borderColor: COLORS.border, marginRight: 10 }}>Cancel</Button>
          <Button mode="contained" onPress={save} loading={saving} disabled={saving} buttonColor={COLORS.green} style={{ borderRadius: 10 }} icon="check">
            {isEdit ? 'Update Role' : 'Save Role'}
          </Button>
        </View>
      )}>
      <View>
        <FormField label="Role name *" value={name} onChangeText={setName} error={errors.name} maxLength={50} editable={!(role && role.system)} />
        {!!(role && role.system) && <Text style={{ color: COLORS.grey, fontSize: 12, fontWeight: '600', marginTop: -4, marginBottom: 8 }}>The system uses this role name, so it cannot be renamed.</Text>}
        <FormField label="Description" value={desc} onChangeText={setDesc} maxLength={255} />
        <PermissionEditor value={perms} onChange={setPerms} error={errors.menus} hint={HINT} />
        {!!err && (
          <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.dangerBg, borderRadius: 10, padding: 10, marginTop: 8 }}>
            <MCI name="alert-circle" size={16} color={COLORS.danger} />
            <Text style={{ color: COLORS.danger, marginLeft: 8, flex: 1, fontWeight: '600' }}>{err}</Text>
          </View>
        )}
      </View>
    </ModalShell>
  );
}