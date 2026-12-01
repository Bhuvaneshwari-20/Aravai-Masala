
import React, { createContext, useContext, useEffect, useState } from 'react';
import api, { setToken } from './api';
import { storage } from './storage';
import { unregisterPush } from './pushNotifications';

const Ctx = createContext(null);

export const useAuth = () => useContext(Ctx);

// Super Admin role
const SUPER_ROLE = 'Super Admin';

// Read-only screens that follow an existing permission
const FOLLOWS = {
  tracking: 'batching',
  production_prep: 'batching',
  material_overview: 'material',
  ingredient: 'material',

  // Mesh Size follows Grinding permission
  mesh: 'grinding',

  // Purchase-related screens follow Indent permission
  quotation: 'purchase',
  purchase_order: 'purchase',
  grn: 'purchase',

  // Sales pages share one Sales permission row
  sales_dashboard: 'sales',
  sales_entry: 'sales',
  sales_delivery: 'sales',
  sales_history: 'sales',
  sales_return: 'sales',
  sales_report: 'sales',
};

// Legacy permission mapping
const LEGACY = {
  start: 'create',
  stop: 'create',
  history: 'view',
  review: 'edit',
  remark: 'edit',
};

// Permission checking function
const canFor = (
  roleName,
  permissions,
  module,
  action = 'view',
  explicit = false
) => {
  // Explicit user permissions
  if (explicit) {
    const p = (permissions || []).find(
      (x) => x.module === module
    );

    return !!(p && p[`can_${action}`]);
  }

  // Full access
  if (permissions === 'ALL') {
    return true;
  }

  const a = LEGACY[action] || action;
  const list = permissions || [];

  // Check direct permission first, then inherited permission
  const p =
    list.find((x) => x.module === module) ||
    list.find((x) => x.module === FOLLOWS[module]);

  return !!(p && p[`can_${a}`]);
};

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  // Super Admin role preview
  const [roleList, setRoleList] = useState([]);
  const [viewAs, setViewAs] = useState(null);

  const isSuper = !!user && user.role_name === SUPER_ROLE;

  // Restore logged-in user
  useEffect(() => {
    let mounted = true;

    const initializeAuth = async () => {
      try {
        const token = await storage.get('token');

        if (token) {
          setToken(token);

          const response = await api.get('/auth/me');

          if (mounted) {
            setUser(response.data.data);
          }
        }
      } catch (e) {
        if (e.response?.status === 401) {
          await storage.del('token');
          setToken(null);
        }
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    };

    initializeAuth();

    return () => {
      mounted = false;
    };
  }, []);

  // Reload role permissions
  const reloadRoles = async () => {
    if (!isSuper) return;

    try {
      const response = await api.get(
        '/accounts/roles/permissions'
      );

      const list = response.data.data || [];

      setRoleList(list);

      // Refresh currently selected preview role
      setViewAs((current) =>
        current
          ? list.find((x) => x.id === current.id) || null
          : null
      );
    } catch (e) {
      // Keep existing roles if API fails
    }
  };

  // Load roles when Super Admin logs in
  useEffect(() => {
    if (!isSuper) {
      setRoleList([]);
      setViewAs(null);
      return;
    }

    reloadRoles();

    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user && user.id]);

  // Select role for sidebar preview
  const selectRole = (id) => {
    const selectedRole = roleList.find(
      (x) => x.id === id
    );

    if (
      !selectedRole ||
      selectedRole.role_name === user?.role_name
    ) {
      setViewAs(null);
      return;
    }

    setViewAs(selectedRole);
  };

  // Login
  const login = async (username, password) => {
    const response = await api.post('/auth/login', {
      username,
      password,
    });

    const data = response.data.data;

    await storage.set('token', data.token);

    setToken(data.token);
    setUser(data.user);
  };

  // Logout
  const logout = async () => {
    await unregisterPush();

    await storage.del('token');

    setToken(null);
    setViewAs(null);
    setRoleList([]);
    setUser(null);
  };

  // Permission checking
  const can = (module, action = 'view') => {
    if (!user) return false;

    // Role preview permissions
    if (viewAs) {
      return canFor(
        viewAs.role_name,
        viewAs.permissions,
        module,
        action
      );
    }

    // Logged-in user permissions
    return canFor(
      user.role_name,
      user.permissions,
      module,
      action,
      !!user.explicit
    );
  };

  // Approval permission
  const canApprove = (step) => {
    if (!user) return false;

    // Super Admin always has approval access
    if (isSuper) return true;

    const steps = user.approval_steps || [];

    return (
      steps.includes('*') ||
      steps.includes(step)
    );
  };

  return (
    <Ctx.Provider
      value={{
        user,
        loading,
        login,
        logout,
        can,
        canApprove,
        isSuper,
        roleList,
        viewAs,
        selectRole,
        reloadRoles,
      }}
    >
      {children}
    </Ctx.Provider>
  );
}
