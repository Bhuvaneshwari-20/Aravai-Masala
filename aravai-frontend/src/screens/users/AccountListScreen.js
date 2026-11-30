import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, TextInput, ScrollView, StyleSheet, RefreshControl } from 'react-native';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import api, { errMsg } from '../../api';
import { useAuth } from '../../AuthContext';
import { useUi } from '../../ui';
import AccountFormModal from '../../components/AccountFormModal';
import ConfirmDialog from '../../components/ConfirmDialog';
import ApprovalsTab from '../../components/ApprovalsTab';
import LoadingView from '../../components/LoadingView';
import { GROUPS } from '../../menu';
import { COLORS, colorFor } from '../../theme';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// '2026-11-30 11:52:00' -> '30 Nov 2026 11:52'  (read from the text, so the time zone never moves it)
const dmyTime = (v) => {
  const m = /(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(String(v || ''));
  if (!m) return '–';
  return `${m[3]} ${MONTHS[Number(m[2]) - 1]} ${m[1]}${m[4] ? ` ${m[4]}:${m[5]}` : ''}`;
};

const SHORT = { 'Sales Management': 'Sales', 'Stock & Tracking': 'Stock & Reports', 'Purchase Management': 'Purchase' };
const COL = { user: 2.4, role: 1.6, access: 3.2, login: 1.6, status: 1.2, act: 2.1 };
const HEAD = ['USER', 'ROLE', 'ACCESS', 'LAST LOGIN', 'STATUS', ''];
const TABLE_MIN = 1120;

// "Masters 6/7" style counts from the user's effective menus
const groupCounts = (menus = []) => GROUPS
  .filter((g) => g.title !== 'Admin')
  .map((g) => {
    const mods = g.modules.filter((m) => m !== 'users');
    return { title: SHORT[g.title] || g.title, on: mods.filter((m) => menus.includes(m)).length, total: mods.length };
  })
  .filter((g) => g.on > 0);

const Tag = ({ text, tone }) => {
  const t = tone === 'red' ? { bg: '#FDECEC', fg: COLORS.danger } : { bg: '#E8F7EE', fg: COLORS.ok };
  return (
    <View style={[s.tag, { backgroundColor: t.bg }]}>
      <Text style={[s.tagTxt, { color: t.fg }]}>{text}</Text>
    </View>
  );
};

const Chip = ({ text, gold }) => (
  <View style={[s.chip, gold && s.chipGold]}>
    {gold && <MCI name="check-decagram" size={12} color="#B45309" />}
    <Text style={[s.chipTxt, gold && { color: '#B45309' }]}>{text}</Text>
  </View>
);

const Pill = ({ label, count, on, onPress }) => (
  <Pressable onPress={onPress} accessibilityRole="button" style={[s.pill, on && s.pillOn]}>
    <Text style={[s.pillTxt, on && { color: '#fff' }]}>{label}</Text>
    <View style={[s.pillCount, on && { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
      <Text style={[s.pillCountTxt, on && { color: '#fff' }]}>{count}</Text>
    </View>
  </Pressable>
);

function Row({ item, canDelete, onEdit, onToggle, onDelete }) {
  const on = !!item.is_active;
  const c = colorFor(item.full_name);
  const groups = groupCounts(item.menus);
  return (
    <View style={s.row}>
      <View style={[s.cell, { flex: COL.user }]}>
        <View style={s.userBox}>
          <View style={[s.avatar, { backgroundColor: `${c}22` }]}>
            <Text style={[s.avatarTxt, { color: c }]}>{item.full_name.trim().charAt(0).toUpperCase()}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.name} numberOfLines={1}>{item.full_name}</Text>
            <Text style={s.sub} numberOfLines={1}>@{item.username}</Text>
          </View>
        </View>
      </View>

      <View style={[s.cell, { flex: COL.role }]}>
        <Text style={s.roleTxt}>{item.role_name}</Text>
        <Tag text={item.has_explicit ? 'Own access' : 'Follows role'} tone={item.has_explicit ? 'red' : 'green'} />
      </View>

      <View style={[s.cell, s.wrapRow, { flex: COL.access }]}>
        {groups.map((g) => <Chip key={g.title} text={`${g.title} ${g.on}/${g.total}`} />)}
        {(item.approver_steps || []).map((t) => <Chip key={t} text={t} gold />)}
      </View>

      <View style={[s.cell, { flex: COL.login }]}>
        <Text style={s.loginTxt}>{dmyTime(item.last_login_at)}</Text>
      </View>

      <View style={[s.cell, { flex: COL.status }]}>
        <View style={s.statusRow}>
          <View style={[s.dot, { backgroundColor: on ? COLORS.ok : COLORS.danger }]} />
          <Text style={[s.statusTxt, { color: on ? COLORS.ok : COLORS.danger }]}>{on ? 'Active' : 'Deactivated'}</Text>
        </View>
      </View>

      <View style={[s.cell, s.actions, { flex: COL.act }]}>
        <Pressable onPress={onEdit} accessibilityRole="button" style={({ hovered }) => [s.editBtn, hovered && { backgroundColor: '#FBEAEA' }]}>
          <MCI name="shield-edit-outline" size={16} color={COLORS.primary} />
          <Text style={s.editTxt}>Edit & access</Text>
        </Pressable>
        <Pressable onPress={onToggle} accessibilityLabel={on ? `Deactivate ${item.full_name}` : `Activate ${item.full_name}`} style={s.iconBtn}>
          <MCI name={on ? 'account-off-outline' : 'account-check-outline'} size={18} color={on ? COLORS.primary : COLORS.ok} />
        </Pressable>
        {canDelete && (
          <Pressable onPress={onDelete} accessibilityLabel={`Delete ${item.full_name}`} style={s.iconBtn}>
            <MCI name="trash-can-outline" size={18} color={COLORS.grey} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

function RolesTab() {
  const [roles, setRoles] = useState(null);
  useEffect(() => {
    api.get('/accounts/roles/permissions')
      .then((r) => setRoles(r.data.data))
      .catch(() => setRoles([]));
  }, []);
  if (!roles) return <LoadingView />;
  return (
    <View style={{ padding: 16 }}>
      {roles.map((r) => (
        <View key={r.id} style={s.roleCard}>
          <Text style={s.name}>{r.role_name}</Text>
          <Text style={s.sub}>{r.description || 'No description'}</Text>
          <Text style={s.roleMeta}>{r.full_access ? 'Full access' : `${r.permissions.filter((p) => p.can_view).length} screens`}</Text>
        </View>
      ))}
    </View>
  );
}

export default function AccountListScreen() {
  const { user } = useAuth();
  const { toast } = useUi();
  const isSuper = user.role_name === 'Super Admin';

  const [tab, setTab] = useState('users');
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');
  const [role, setRole] = useState('ALL');
  const [form, setForm] = useState({ open: false, account: null });
  const [confirm, setConfirm] = useState(null);
  const [delConfirm, setDelConfirm] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async (mode) => {
    if (mode === 'refresh') setRefreshing(true);
    try { setRows((await api.get('/accounts')).data.data); setError(''); }
    catch (e) { setError(errMsg(e)); }
    setLoading(false); setRefreshing(false);
  }, []);
  const first = useRef(true);
  useFocusEffect(useCallback(() => { load(first.current ? 'initial' : 'silent'); first.current = false; }, [load]));

  const counts = useMemo(() => {
    const active = rows.filter((r) => r.is_active).length;
    return { all: rows.length, active, off: rows.length - active, own: rows.filter((r) => r.has_explicit).length };
  }, [rows]);

  const roleChips = useMemo(() => {
    const m = new Map();
    rows.forEach((r) => m.set(r.role_name, (m.get(r.role_name) || 0) + 1));
    return [...m.entries()].map(([name, n]) => ({ name, n }));
  }, [rows]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (status === 'ALL' || (status === 'ACTIVE' ? r.is_active : !r.is_active))
      && (role === 'ALL' || r.role_name === role)
      && (!q || `${r.full_name} ${r.username} ${r.role_name}`.toLowerCase().includes(q)));
  }, [rows, search, status, role]);

  const doToggle = async () => {
    setBusy(true);
    try {
      await api.patch(`/accounts/${confirm.id}/active`, { is_active: !confirm.is_active });
      toast(confirm.is_active ? 'Account deactivated' : 'Account activated');
      setConfirm(null); load('silent');
    } catch (e) { toast(errMsg(e)); }
    setBusy(false);
  };

  const doDelete = async () => {
    setBusy(true);
    try { await api.delete(`/accounts/${delConfirm.id}`); toast('User deleted'); setDelConfirm(null); load('silent'); }
    catch (e) { toast(errMsg(e)); setDelConfirm(null); }
    setBusy(false);
  };

  const tabs = [
    { key: 'users', label: 'Users', count: rows.length },
    ...(isSuper ? [{ key: 'roles', label: 'Roles' }, { key: 'approvals', label: 'Approvals' }] : []),
  ];

  return (
    <ScrollView
      style={s.wrap}
      contentContainerStyle={{ padding: 20, paddingBottom: 60 }}
      refreshControl={tab === 'users' ? <RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} colors={[COLORS.primary]} /> : undefined}
    >
      {/* header */}
      <View style={s.headerRow}>
        <View style={{ flex: 1, minWidth: 260 }}>
          <View style={s.titleLine}>
            <View style={s.titleIcon}><MCI name="shield-account-outline" size={22} color={COLORS.primary} /></View>
            <Text style={s.h1}>Users & Access</Text>
          </View>
          <Text style={s.h1Sub}>
            {counts.active} active users · {counts.own} with own access · Decide who sees what and who approves.
          </Text>
        </View>
        <View style={s.headerRight}>
          <View style={s.search}>
            <MCI name="magnify" size={18} color={COLORS.grey} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search name / username / role"
              placeholderTextColor={COLORS.grey}
              style={s.searchInput}
            />
          </View>
          <Pressable onPress={() => setForm({ open: true, account: null })} accessibilityRole="button" style={({ hovered }) => [s.addBtn, hovered && { opacity: 0.9 }]}>
            <MCI name="plus" size={18} color="#fff" />
            <Text style={s.addTxt}>Add User</Text>
          </Pressable>
        </View>
      </View>

      {/* tabs */}
      <View style={s.tabs}>
        {tabs.map((t) => (
          <Pressable key={t.key} onPress={() => setTab(t.key)} style={[s.tab, tab === t.key && s.tabOn]}>
            <Text style={[s.tabTxt, tab === t.key && s.tabTxtOn]}>{t.label}</Text>
            {t.count !== undefined && <Text style={[s.tabCount, tab === t.key && { color: COLORS.primary }]}>{t.count}</Text>}
          </Pressable>
        ))}
      </View>

      {tab === 'users' && (
        <>
          {/* filters */}
          <View style={s.filters}>
            <Pill label="Active" count={counts.active} on={status === 'ACTIVE'} onPress={() => setStatus(status === 'ACTIVE' ? 'ALL' : 'ACTIVE')} />
            <Pill label="Deactivated" count={counts.off} on={status === 'OFF'} onPress={() => setStatus(status === 'OFF' ? 'ALL' : 'OFF')} />
            <Pill label="All" count={counts.all} on={status === 'ALL'} onPress={() => setStatus('ALL')} />
          </View>
          <View style={s.filters}>
            <Pill label="All roles" count={rows.length} on={role === 'ALL'} onPress={() => setRole('ALL')} />
            {roleChips.map((r) => (
              <Pill key={r.name} label={r.name} count={r.n} on={role === r.name} onPress={() => setRole(role === r.name ? 'ALL' : r.name)} />
            ))}
          </View>

          {/* table */}
          {loading ? <LoadingView /> : error && !rows.length ? (
            <Text style={s.errTxt}>{error}</Text>
          ) : (
            <View style={s.card}>
              <ScrollView horizontal showsHorizontalScrollIndicator>
                <View style={{ minWidth: TABLE_MIN }}>
                  <View style={s.thead}>
                    {HEAD.map((h, i) => {
                      const key = Object.keys(COL)[i];
                      return <Text key={h || 'act'} style={[s.th, { flex: COL[key] || COL.act }]}>{h}</Text>;
                    })}
                  </View>
                  {shown.length === 0 ? (
                    <View style={s.empty}>
                      <Text style={s.emptyTxt}>{rows.length ? 'No accounts match' : 'No users yet. Tap "Add User" to create one.'}</Text>
                    </View>
                  ) : shown.map((item) => (
                    <Row
                      key={item.id}
                      item={item}
                      canDelete={isSuper}
                      onEdit={() => setForm({ open: true, account: item })}
                      onToggle={() => setConfirm(item)}
                      onDelete={() => setDelConfirm(item)}
                    />
                  ))}
                </View>
              </ScrollView>
            </View>
          )}
        </>
      )}

      {tab === 'roles' && isSuper && <RolesTab />}
      {tab === 'approvals' && isSuper && <ApprovalsTab />}

      <AccountFormModal
        visible={form.open}
        account={form.account}
        onDismiss={() => setForm({ open: false, account: null })}
        onSaved={(edited) => { setForm({ open: false, account: null }); load('silent'); toast(edited ? 'Account updated' : 'User created'); }}
      />

      <ConfirmDialog
        visible={!!confirm}
        busy={busy}
        onCancel={() => setConfirm(null)}
        onConfirm={doToggle}
        title={confirm?.is_active ? 'Deactivate account?' : 'Activate account?'}
        confirmText={confirm?.is_active ? 'Deactivate' : 'Activate'}
        message={confirm ? (confirm.is_active
          ? `${confirm.full_name} will no longer be able to log in.`
          : `${confirm.full_name} will be able to log in again.`) : ''}
      />

      <ConfirmDialog
        visible={!!delConfirm}
        busy={busy}
        onCancel={() => setDelConfirm(null)}
        onConfirm={doDelete}
        title="Delete user?"
        confirmText="Delete"
        message={delConfirm ? `${delConfirm.full_name} (@${delConfirm.username}) will be removed permanently. If this user already has records, the system will refuse and you should deactivate the account instead.` : ''}
      />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#F5F3F0' },

  headerRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginBottom: 18 },
  titleLine: { flexDirection: 'row', alignItems: 'center' },
  titleIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: COLORS.primarySoft, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  h1: { fontSize: 22, fontWeight: '800', color: COLORS.text },
  h1Sub: { fontSize: 13, color: COLORS.grey, marginTop: 4 },
  headerRight: { flexDirection: 'row', alignItems: 'center', marginTop: 10 },
  search: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderWidth: 1, borderColor: COLORS.border, borderRadius: 12, paddingHorizontal: 12, height: 42, width: 300 },
  searchInput: { flex: 1, marginLeft: 8, fontSize: 14, color: COLORS.text, outlineStyle: 'none' },
  addBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.primary, borderRadius: 12, height: 42, paddingHorizontal: 16, marginLeft: 10 },
  addTxt: { color: '#fff', fontWeight: '800', marginLeft: 6, fontSize: 14 },

  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: COLORS.border, marginBottom: 16 },
  tab: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: 'transparent', marginBottom: -1 },
  tabOn: { borderBottomColor: COLORS.primary },
  tabTxt: { fontSize: 14, fontWeight: '700', color: COLORS.grey },
  tabTxtOn: { color: COLORS.primary },
  tabCount: { marginLeft: 6, fontSize: 12, fontWeight: '800', color: COLORS.grey },

  filters: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 10 },
  pill: { flexDirection: 'row', alignItems: 'center', borderRadius: 20, borderWidth: 1, borderColor: COLORS.border, backgroundColor: '#fff', paddingHorizontal: 14, height: 36, marginRight: 8, marginBottom: 8 },
  pillOn: { backgroundColor: '#1F1F1F', borderColor: '#1F1F1F' },
  pillTxt: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  pillCount: { marginLeft: 8, backgroundColor: COLORS.bg, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 1 },
  pillCountTxt: { fontSize: 11.5, fontWeight: '800', color: COLORS.grey },

  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, overflow: 'hidden', marginTop: 6 },
  thead: { flexDirection: 'row', backgroundColor: '#FAF9F7', borderBottomWidth: 1, borderBottomColor: COLORS.border, paddingVertical: 12, paddingHorizontal: 16 },
  th: { fontSize: 11.5, fontWeight: '800', color: COLORS.grey, letterSpacing: 0.5 },
  row: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: COLORS.line, paddingVertical: 14, paddingHorizontal: 16 },
  cell: { paddingRight: 12 },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', alignItems: 'center', paddingRight: 0 },

  userBox: { flexDirection: 'row', alignItems: 'center' },
  avatar: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  avatarTxt: { fontSize: 16, fontWeight: '800' },
  name: { fontSize: 14.5, fontWeight: '800', color: COLORS.text },
  sub: { fontSize: 12.5, color: COLORS.grey, marginTop: 1 },

  roleTxt: { fontSize: 14, fontWeight: '700', color: COLORS.text, marginBottom: 4 },
  tag: { alignSelf: 'flex-start', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2 },
  tagTxt: { fontSize: 11, fontWeight: '800' },

  chip: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F1EFEC', borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4, marginRight: 6, marginBottom: 6 },
  chipGold: { backgroundColor: '#FEF3C7' },
  chipTxt: { fontSize: 12, fontWeight: '700', color: COLORS.textSoft },

  loginTxt: { fontSize: 13, color: COLORS.textSoft, fontWeight: '600' },
  statusRow: { flexDirection: 'row', alignItems: 'center' },
  dot: { width: 7, height: 7, borderRadius: 4, marginRight: 6 },
  statusTxt: { fontSize: 13, fontWeight: '800' },

  editBtn: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: COLORS.primary, borderRadius: 10, paddingHorizontal: 10, height: 34, marginRight: 6 },
  editTxt: { marginLeft: 6, fontSize: 13, fontWeight: '800', color: COLORS.primary },
  iconBtn: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginLeft: 2 },

  empty: { padding: 40, alignItems: 'center' },
  emptyTxt: { fontSize: 14, color: COLORS.grey, fontWeight: '600' },
  errTxt: { color: COLORS.danger, fontWeight: '700', padding: 12 },

  roleCard: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, padding: 16, marginBottom: 10 },
  roleMeta: { marginTop: 8, fontSize: 12, fontWeight: '800', color: COLORS.primary },
});