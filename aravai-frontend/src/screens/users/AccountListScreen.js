import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Pressable, TextInput, ScrollView, StyleSheet, RefreshControl, Dimensions, useWindowDimensions } from 'react-native';
import { MaterialCommunityIcons as MCI } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import api, { errMsg } from '../../api';
import { useAuth } from '../../AuthContext';
import { useUi } from '../../ui';
import AccountFormModal from '../../components/AccountFormModal';
import ConfirmDialog from '../../components/ConfirmDialog';
import RoleFormModal from '../../components/RoleFormModal';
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

// Table layout (wide screens): the columns share the whole width of the card, the action column has a fixed width.
// Header and rows use the SAME column styles, so they always line up.
const COL = { user: 2.3, role: 1.5, access: 3, login: 1.5, status: 1.2 };
const ACT_W = 232;
const HEAD = [['user', 'USER'], ['role', 'ROLE'], ['access', 'ACCESS'], ['login', 'LAST LOGIN'], ['status', 'STATUS'], ['act', '']];
const colStyle = (k) => (k === 'act' ? { width: ACT_W } : { flex: COL[k], minWidth: 0 });
const TABLE_MIN_W = 900;   // below this much room the list becomes cards (phones, narrow windows)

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

const Avatar = ({ item }) => {
  const c = colorFor(item.full_name);
  return (
    <View style={[s.avatar, { backgroundColor: `${c}22` }]}>
      <Text style={[s.avatarTxt, { color: c }]}>{item.full_name.trim().charAt(0).toUpperCase()}</Text>
    </View>
  );
};

const StatusText = ({ on }) => (
  <View style={s.statusRow}>
    <View style={[s.dot, { backgroundColor: on ? COLORS.ok : COLORS.danger }]} />
    <Text style={[s.statusTxt, { color: on ? COLORS.ok : COLORS.danger }]}>{on ? 'Active' : 'Deactivated'}</Text>
  </View>
);

const AccessChips = ({ item }) => (
  <>
    {groupCounts(item.menus).map((g) => <Chip key={g.title} text={`${g.title} ${g.on}/${g.total}`} />)}
    {(item.approver_steps || []).map((t) => <Chip key={t} text={t} gold />)}
  </>
);

const EditBtn = ({ onEdit, style }) => (
  <Pressable onPress={onEdit} accessibilityRole="button" style={({ hovered }) => [s.editBtn, style, hovered && { backgroundColor: '#FBEAEA' }]}>
    <MCI name="shield-edit-outline" size={16} color={COLORS.primary} />
    <Text style={s.editTxt}>Edit & access</Text>
  </Pressable>
);

const IconBtns = ({ item, on, canDelete, onToggle, onDelete }) => (
  <>
    <Pressable onPress={onToggle} accessibilityLabel={on ? `Deactivate ${item.full_name}` : `Activate ${item.full_name}`} style={s.iconBtn}>
      <MCI name={on ? 'account-off-outline' : 'account-check-outline'} size={20} color={on ? COLORS.primary : COLORS.ok} />
    </Pressable>
    {canDelete && (
      <Pressable onPress={onDelete} accessibilityLabel={`Delete ${item.full_name}`} style={s.iconBtn}>
        <MCI name="trash-can-outline" size={20} color={COLORS.grey} />
      </Pressable>
    )}
  </>
);

/* ---------- wide screens: one table row ---------- */
function Row({ item, canDelete, onEdit, onToggle, onDelete }) {
  const on = !!item.is_active;
  return (
    <View style={s.row}>
      <View style={[s.cell, colStyle('user')]}>
        <View style={s.userBox}>
          <Avatar item={item} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={s.name} numberOfLines={1}>{item.full_name}</Text>
            <Text style={s.sub} numberOfLines={1}>@{item.username}</Text>
          </View>
        </View>
      </View>

      <View style={[s.cell, colStyle('role')]}>
        <Text style={s.roleTxt} numberOfLines={1}>{item.role_name}</Text>
        <Tag text={item.has_explicit ? 'Own access' : 'Follows role'} tone={item.has_explicit ? 'red' : 'green'} />
      </View>

      <View style={[s.cell, s.wrapRow, colStyle('access')]}><AccessChips item={item} /></View>

      <View style={[s.cell, colStyle('login')]}>
        <Text style={s.loginTxt}>{dmyTime(item.last_login_at)}</Text>
      </View>

      <View style={[s.cell, colStyle('status')]}><StatusText on={on} /></View>

      <View style={[s.cell, s.actions, colStyle('act')]}>
        <EditBtn onEdit={onEdit} style={{ marginRight: 6 }} />
        <IconBtns item={item} on={on} canDelete={canDelete} onToggle={onToggle} onDelete={onDelete} />
      </View>
    </View>
  );
}

/* ---------- phones / narrow windows: one card per user ---------- */
function UserCard({ item, canDelete, onEdit, onToggle, onDelete }) {
  const on = !!item.is_active;
  const hasChips = groupCounts(item.menus).length > 0 || (item.approver_steps || []).length > 0;
  return (
    <View style={s.mcard}>
      <View style={s.mTop}>
        <Avatar item={item} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={s.name} numberOfLines={1}>{item.full_name}</Text>
          <Text style={s.sub} numberOfLines={1}>@{item.username}</Text>
        </View>
        <StatusText on={on} />
      </View>

      <View style={s.mRole}>
        <Text style={[s.roleTxt, { marginBottom: 0, marginRight: 8 }]}>{item.role_name}</Text>
        <Tag text={item.has_explicit ? 'Own access' : 'Follows role'} tone={item.has_explicit ? 'red' : 'green'} />
      </View>

      {hasChips && <View style={[s.wrapRow, { marginTop: 10 }]}><AccessChips item={item} /></View>}

      <Text style={s.mLogin}>Last login: {dmyTime(item.last_login_at)}</Text>

      <View style={s.mActions}>
        <EditBtn onEdit={onEdit} style={{ flex: 1, justifyContent: 'center', marginRight: 6 }} />
        <IconBtns item={item} on={on} canDelete={canDelete} onToggle={onToggle} onDelete={onDelete} />
      </View>
    </View>
  );
}

/* ---------- Roles tab: add / edit / delete a role and its default access ---------- */
function RolesTab({ toast }) {
  const [roles, setRoles] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState({ open: false, role: null });
  const [del, setDel] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api.get('/accounts/roles/manage')
    .then((r) => { setRoles(r.data.data); setError(''); })
    .catch((e) => { setError(errMsg(e)); setRoles((p) => p || []); }), []);
  useEffect(() => { load(); }, [load]);

  const doDelete = async () => {
    setBusy(true);
    try { await api.delete(`/accounts/roles/${del.id}`); toast(`Role "${del.role_name}" deleted`); setDel(null); load(); }
    catch (e) { toast(errMsg(e)); setDel(null); }
    setBusy(false);
  };
  const tryDelete = (r) => {
    if (r.user_count > 0) { toast(`${r.user_count} user${r.user_count === 1 ? ' has' : 's have'} this role. Move ${r.user_count === 1 ? 'that user' : 'them'} to another role first`); return; }
    setDel(r);
  };

  if (!roles) return <LoadingView />;
  return (
    <View style={{ paddingVertical: 4 }}>
      <View style={s.rolesHead}>
        <Text style={[s.h1Sub, { flex: 1, marginTop: 0, minWidth: 220 }]}>{roles.length} roles · the access set here is what a user gets while he follows his role.</Text>
        <Pressable onPress={() => setForm({ open: true, role: null })} accessibilityRole="button" style={({ hovered }) => [s.addBtn, { marginLeft: 0 }, hovered && { opacity: 0.9 }]}>
          <MCI name="plus" size={18} color="#fff" />
          <Text style={s.addTxt}>Add Role</Text>
        </Pressable>
      </View>
      {!!error && <Text style={s.errTxt}>{error}</Text>}

      {roles.map((r) => {
        const screens = r.permissions.filter((p) => p.can_view).length;
        const canDelete = !r.system;
        return (
          <View key={r.id} style={s.roleCard}>
            <View style={s.roleMain}>
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
                <Text style={s.name}>{r.role_name}</Text>
                {r.locked && <View style={[s.tag, s.tagLock]}><MCI name="lock-outline" size={11} color={COLORS.grey} /><Text style={[s.tagTxt, { color: COLORS.grey, marginLeft: 3 }]}>Fixed by system</Text></View>}
                {!r.locked && r.system && <View style={[s.tag, s.tagLock]}><Text style={[s.tagTxt, { color: COLORS.grey }]}>System role</Text></View>}
              </View>
              <Text style={s.sub}>{r.description || 'No description'}</Text>
              <View style={[s.wrapRow, { marginTop: 8 }]}>
                <Chip text={r.locked ? (r.role_name === 'Admin' ? 'Full admin access' : 'Rights set in the system') : `${screens} screen${screens === 1 ? '' : 's'}`} />
                <Chip text={`${r.user_count} user${r.user_count === 1 ? '' : 's'}`} />
              </View>
            </View>
            <View style={s.roleActs}>
              {!r.locked && (
                <Pressable onPress={() => setForm({ open: true, role: r })} accessibilityRole="button" style={({ hovered }) => [s.editBtn, hovered && { backgroundColor: '#FBEAEA' }]}>
                  <MCI name="shield-edit-outline" size={16} color={COLORS.primary} />
                  <Text style={s.editTxt}>Edit</Text>
                </Pressable>
              )}
              {canDelete && (
                <Pressable onPress={() => tryDelete(r)} accessibilityLabel={`Delete role ${r.role_name}`} style={[s.iconBtn, r.user_count > 0 && { opacity: 0.4 }]}>
                  <MCI name="trash-can-outline" size={20} color={COLORS.danger} />
                </Pressable>
              )}
            </View>
          </View>
        );
      })}

      <RoleFormModal visible={form.open} role={form.role} onDismiss={() => setForm({ open: false, role: null })}
        onSaved={(edited) => { setForm({ open: false, role: null }); load(); toast(edited ? 'Role updated' : 'Role added'); }} />
      <ConfirmDialog visible={!!del} busy={busy} onCancel={() => setDel(null)} onConfirm={doDelete} title="Delete role?" confirmText="Delete"
        message={del ? `The role "${del.role_name}" and its default access will be removed. This cannot be undone.` : ''} />
    </View>
  );
}

export default function AccountListScreen() {
  const { user } = useAuth();
  const { toast } = useUi();
  const isSuper = user.role_name === 'Super Admin';
  const { width: winW } = useWindowDimensions();
  const narrow = winW < 640;
  const pad = narrow ? 12 : 20;
  // width really available to the list (the sidebar is already taken off), so the table never needs a sideways scroll
  const [boxW, setBoxW] = useState(Dimensions.get('window').width - pad * 2);
  const useTable = boxW >= TABLE_MIN_W;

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
      contentContainerStyle={{ padding: pad, paddingBottom: 60 }}
      refreshControl={tab === 'users' ? <RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} colors={[COLORS.primary]} /> : undefined}
    >
      <View onLayout={(e) => { const w = Math.round(e.nativeEvent.layout.width); if (w && w !== boxW) setBoxW(w); }}>
        {/* header */}
        <View style={s.headerRow}>
          <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 0 }}>
            <View style={s.titleLine}>
              <View style={s.titleIcon}><MCI name="shield-account-outline" size={22} color={COLORS.primary} /></View>
              <Text style={s.h1}>Users & Access</Text>
            </View>
            <Text style={s.h1Sub}>
              {counts.active} active users · {counts.own} with own access · Decide who sees what and who approves.
            </Text>
          </View>
            {tab === 'users' && (
            <View style={[s.headerRight, narrow && { width: '100%' }]}>
              <View style={[s.search, narrow && { flex: 1, width: undefined }]}>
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
          )}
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

            {loading ? <LoadingView /> : error && !rows.length ? (
              <Text style={s.errTxt}>{error}</Text>
            ) : shown.length === 0 ? (
              <View style={[s.card, s.empty]}>
                <Text style={s.emptyTxt}>{rows.length ? 'No accounts match' : 'No users yet. Tap "Add User" to create one.'}</Text>
              </View>
            ) : useTable ? (
              <View style={s.card}>
                <View style={s.thead}>
                  {HEAD.map(([k, label]) => <Text key={k} style={[s.th, colStyle(k)]} numberOfLines={1}>{label}</Text>)}
                </View>
                {shown.map((item) => (
                  <Row key={item.id} item={item} canDelete={isSuper}
                    onEdit={() => setForm({ open: true, account: item })} onToggle={() => setConfirm(item)} onDelete={() => setDelConfirm(item)} />
                ))}
              </View>
            ) : (
              <View style={{ marginTop: 6 }}>
                {shown.map((item) => (
                  <UserCard key={item.id} item={item} canDelete={isSuper}
                    onEdit={() => setForm({ open: true, account: item })} onToggle={() => setConfirm(item)} onDelete={() => setDelConfirm(item)} />
                ))}
              </View>
            )}
          </>
        )}

        {tab === 'roles' && isSuper && <RolesTab toast={toast} />}
        {tab === 'approvals' && isSuper && <ApprovalsTab />}
      </View>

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
  searchInput: { flex: 1, minWidth: 0, marginLeft: 8, fontSize: 14, color: COLORS.text, outlineStyle: 'none' },
  addBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.primary, borderRadius: 12, height: 42, paddingHorizontal: 16, marginLeft: 10 },
  addTxt: { color: '#fff', fontWeight: '800', marginLeft: 6, fontSize: 14 },

  tabs: { flexDirection: 'row', flexWrap: 'wrap', borderBottomWidth: 1, borderBottomColor: COLORS.border, marginBottom: 16 },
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

  // table
  card: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, overflow: 'hidden', marginTop: 6 },
  thead: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FAF9F7', borderBottomWidth: 1, borderBottomColor: COLORS.border, paddingVertical: 12, paddingHorizontal: 16 },
  th: { fontSize: 11.5, fontWeight: '800', color: COLORS.grey, letterSpacing: 0.5, paddingRight: 12 },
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

  editBtn: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: COLORS.primary, borderRadius: 10, paddingHorizontal: 10, height: 36 },
  editTxt: { marginLeft: 6, fontSize: 13, fontWeight: '800', color: COLORS.primary },
  iconBtn: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginLeft: 2 },

  // cards (phones / narrow)
  mcard: { backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, padding: 14, marginBottom: 10 },
  mTop: { flexDirection: 'row', alignItems: 'center' },
  mRole: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginTop: 10 },
  mLogin: { fontSize: 12.5, color: COLORS.grey, fontWeight: '600', marginTop: 4 },
  mActions: { flexDirection: 'row', alignItems: 'center', marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: COLORS.line },

  empty: { padding: 40, alignItems: 'center' },
  emptyTxt: { fontSize: 14, color: COLORS.grey, fontWeight: '600', textAlign: 'center' },
  errTxt: { color: COLORS.danger, fontWeight: '700', padding: 12 },

  rolesHead: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 },
  roleCard: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: COLORS.border, padding: 16, marginBottom: 10 },
  roleMain: { flex: 1, minWidth: 200 },
  roleActs: { flexDirection: 'row', alignItems: 'center', marginLeft: 12 },
  tagLock: { backgroundColor: COLORS.greyBg, flexDirection: 'row', alignItems: 'center', marginLeft: 8 },
});