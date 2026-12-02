import React, { createContext, useContext, useEffect, useState } from 'react';
import api, { setToken } from './api';
import { storage } from './storage';
import { roleCanSee } from './menu';
import { unregisterPush } from './pushNotifications';

const Ctx = createContext(null);
export const useAuth = () => useContext(Ctx);

// The one role that may use the sidebar "view as role" switch (same name the server uses for Super Admin).
const SUPER_ROLE = 'Super Admin';

// Read-only screens that follow an existing permission (no extra permission row needed)
const FOLLOWS = { tracking: 'batching', production_prep: 'batching', material_overview: 'material', ingredient: 'material',
  // Mesh Size is managed from inside Grinding, so it follows the Grinding permission row
  mesh: 'grinding',
  // Quotation / Purchase Order / GRN follow the Indent ('purchase') permission row
  quotation: 'purchase', purchase_order: 'purchase', grn: 'purchase',
  // the Sales pages share ONE permission row: module 'sales' in role_permissions (view / create / edit / delete)
  sales_dashboard: 'sales', sales_entry: 'sales', sales_delivery: 'sales', sales_history: 'sales', sales_return: 'sales', sales_report: 'sales' };

// Accounts that were made before "User Access & Permission Management": the old three switches decide these actions
const LEGACY = { start: 'create', stop: 'create', history: 'view', review: 'edit', remark: 'edit' };

// THE permission rule, used for the logged-in user AND for the role a Super Admin is previewing.
//   explicit user (permissions set one by one by the Super Admin): ONLY his own switches count, nothing is added by his role name
//   other users: 1. role level first (menu.js)  2. then role_permissions: can_view / can_create / can_edit / can_delete / can_approve
const canFor = (roleName, permissions, module, action = 'view', explicit = false) => {
  if (explicit) {
    const p = (permissions || []).find((x) => x.module === module);
    return !!(p && p[`can_${action}`]);
  }

  // Manager: only Purchase / Quotation, and only view + approve (as in your original rule).
  // NOTE: this returns false for every other module. If a Manager should keep access to other
  // screens, replace this block with:
  //   if (roleName === 'Manager' && (module === 'purchase' || module === 'quotation') && (action === 'view' || action === 'approve')) return true;
  // and let it fall through to the normal lookup below.
  if (roleName === 'Manager') {
    return (module === 'purchase' || module === 'quotation') && (action === 'view' || action === 'approve');
  }

  if (permissions === 'ALL') return true;
  const a = LEGACY[action] || action;

  const list = permissions || [];
  const p = list.find((x) => x.module === module) || list.find((x) => x.module === FOLLOWS[module]);
  return !!(p && p[`can_${a}`]);
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  // ---- Super Admin "view as role" (sidebar dropdown). Pure UI preview: the login and the server-side permissions are NOT changed. ----
  const [roleList, setRoleList] = useState([]);   // every role with its role_permissions rows (from GET /accounts/roles/permissions)
  const [viewAs, setViewAs] = useState(null);     // null = my own role, otherwise one item of roleList

  useEffect(() => {
    (async () => {
      try {
        const t = await storage.get('token');
        if (t) {
          setToken(t);
          const r = await api.get('/auth/me');
          setUser(r.data.data);
        }
      } catch (e) {
        if (e.response?.status === 401) { await storage.del('token'); setToken(null); }
      }
      setLoading(false);
    })();
  }, []);

  const isSuper = !!user && user.role_name === SUPER_ROLE;

  const reloadRoles = async () => {
    if (!isSuper) return;
    try {
      const list = (await api.get('/accounts/roles/permissions')).data.data;
      setRoleList(list);
      // a role that was edited while being previewed: keep the preview, with its fresh permissions
      setViewAs((cur) => (cur ? list.find((x) => x.id === cur.id) || null : null));
    } catch (e) { /* keep the roles we already have */ }
  };
  useEffect(() => {
    if (!isSuper) { setRoleList([]); setViewAs(null); return; }
    reloadRoles();
  }, [user && user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // pick a role (by id). My own role = back to normal.
  const selectRole = (id) => {
    const r = roleList.find((x) => x.id === id);
    setViewAs(!r || r.role_name === user.role_name ? null : r);
  };

  const login = async (username, password) => {
    const r = await api.post('/auth/login', { username, password });
    await storage.set('token', r.data.data.token);
    setToken(r.data.data.token);
    setUser(r.data.data.user);
  };

  const logout = async () => {
    await unregisterPush();
    await storage.del('token');
    setToken(null);
    setViewAs(null); setRoleList([]);
    setUser(null);
  };

  // every screen asks can(module, action): while a role is being previewed the answer is that role's
  const can = (module, action = 'view') => {
    if (!user) return false;
    return viewAs ? canFor(viewAs.role_name, viewAs.permissions, module, action) : canFor(user.role_name, user.permissions, module, action, !!user.explicit);
  };

  // can this user approve in this module? (also follows the "view as role" preview)
  const canApprove = (module) => can(module, 'approve');

  return (
    <Ctx.Provider value={{ user, loading, login, logout, can, canApprove, isSuper, roleList, viewAs, selectRole, reloadRoles }}>
      {children}
    </Ctx.Provider>
  );
}