// Role management (Super Admin only): add / edit / delete a role and its default rights (roles + role_permissions tables).
//   LOCKED  roles: their rights are decided in the code (utils/roles.js), so they cannot be edited here.
//   SYSTEM  roles: the code looks them up by name, so they cannot be renamed or deleted (User / Production Incharge can still get new default rights).
//   A role that still has users cannot be deleted: move those users to another role first.
// Rights are stored as View / Create / Edit / Delete / Approve (the role_permissions columns). Users with "Own access" are not affected by a role change.
const { pool, withTransaction } = require('../config/db');
const AppError = require('../utils/AppError');
const { audit } = require('../utils/audit');
const { SUPER, ADMIN, MANAGER } = require('../utils/roles');

const LOCKED = [SUPER, ADMIN, MANAGER];
const SYSTEM = [...LOCKED, 'User', 'Production Incharge'];
const NEVER = ['users'];   // account management is never given through a role

const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

function cleanName(raw) {
  const name = String(raw || '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 50) throw new AppError('Role name must be 2 to 50 characters');
  if (!/^[A-Za-z0-9][A-Za-z0-9 &().,'/-]*$/.test(name)) throw new AppError('Role name can have letters, numbers, spaces and & ( ) . , \' / -');
  return name;
}
const cleanDesc = (raw) => { const d = String(raw || '').trim().slice(0, 255); return d || null; };

// [{ module, can_create, can_edit, can_delete, can_approve }] -> rows [module, view, create, edit, delete, approve]. A listed menu always has View.
function cleanPerms(raw) {
  if (!Array.isArray(raw)) throw new AppError('Select at least one menu');
  const seen = new Map();
  for (const p of raw) {
    const m = String((p && p.module) || '');
    if (!/^[a-z_]{2,50}$/.test(m)) throw new AppError('Invalid menu in the permission list');
    if (NEVER.includes(m)) continue;
    seen.set(m, [1, p.can_create ? 1 : 0, p.can_edit ? 1 : 0, p.can_delete ? 1 : 0, p.can_approve ? 1 : 0]);
  }
  if (!seen.size) throw new AppError('Select at least one menu');
  return [...seen].map(([m, f]) => [m, ...f]);
}

async function list() {
  const [roles] = await pool.query('SELECT id, role_name, description FROM roles ORDER BY id');
  const [perms] = await pool.query('SELECT role_id, module, can_view, can_create, can_edit, can_delete, can_approve FROM role_permissions ORDER BY module');
  const [cnt] = await pool.query('SELECT role_id, COUNT(*) AS n FROM users GROUP BY role_id');
  const users = Object.fromEntries(cnt.map((x) => [x.role_id, Number(x.n)]));
  return roles.filter((r) => r.role_name !== SUPER).map((r) => {
    const locked = LOCKED.includes(r.role_name);
    return {
      id: r.id, role_name: r.role_name, description: r.description,
      user_count: users[r.id] || 0, locked, system: SYSTEM.includes(r.role_name),
      permissions: locked ? [] : perms.filter((p) => p.role_id === r.id).map(({ role_id, ...p }) => p),
    };
  });
}

async function nameFree(conn, name, exceptId) {
  const [d] = await conn.query('SELECT id FROM roles WHERE LOWER(role_name) = LOWER(?) AND id <> ?', [name, exceptId || 0]);
  if (d.length) throw new AppError(`A role named "${name}" already exists`, 409);
}
async function replacePerms(conn, roleId, rows) {
  await conn.query('DELETE FROM role_permissions WHERE role_id = ?', [roleId]);
  await conn.query('INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_delete, can_approve) VALUES ?', [rows.map((r) => [roleId, ...r])]);
}

async function create(body, actor, ip) {
  const name = cleanName(body.role_name);
  if (LOCKED.some((x) => same(x, name))) throw new AppError(`"${name}" is a system role name and cannot be used`);
  const rows = cleanPerms(body.permissions);
  return withTransaction(async (conn) => {
    await nameFree(conn, name, 0);
    const [r] = await conn.query('INSERT INTO roles (role_name, description) VALUES (?, ?)', [name, cleanDesc(body.description)]);
    await replacePerms(conn, r.insertId, rows);
    await audit({ userId: actor.id, action: 'CREATE', table: 'roles', recordId: r.insertId, newValues: { role_name: name, modules: rows.map((x) => x[0]) }, ip }, conn);
    return { id: r.insertId, role_name: name };
  });
}

async function getRole(conn, id) {
  const [[r]] = await conn.query('SELECT id, role_name, description FROM roles WHERE id = ?', [Number(id) || 0]);
  if (!r || r.role_name === SUPER) throw new AppError('Role not found', 404);
  return r;
}

async function update(idRaw, body, actor, ip) {
  const rows = cleanPerms(body.permissions);
  return withTransaction(async (conn) => {
    const r = await getRole(conn, idRaw);
    if (LOCKED.includes(r.role_name)) throw new AppError(`${r.role_name} has fixed rights and cannot be edited here`, 403);
    const name = body.role_name === undefined ? r.role_name : cleanName(body.role_name);
    if (name !== r.role_name) {
      if (SYSTEM.includes(r.role_name)) throw new AppError(`"${r.role_name}" is used by the system and cannot be renamed`, 403);
      if (LOCKED.some((x) => same(x, name))) throw new AppError(`"${name}" is a system role name and cannot be used`);
      await nameFree(conn, name, r.id);
    }
    await conn.query('UPDATE roles SET role_name = ?, description = ? WHERE id = ?', [name, cleanDesc(body.description), r.id]);
    await replacePerms(conn, r.id, rows);
    await audit({ userId: actor.id, action: 'UPDATE', table: 'roles', recordId: r.id, oldValues: { role_name: r.role_name }, newValues: { role_name: name, modules: rows.map((x) => x[0]) }, ip }, conn);
    return { id: r.id, role_name: name };
  });
}

async function remove(idRaw, actor, ip) {
  return withTransaction(async (conn) => {
    const r = await getRole(conn, idRaw);
    if (SYSTEM.includes(r.role_name)) throw new AppError(`"${r.role_name}" is used by the system and cannot be deleted`, 403);
    const [[c]] = await conn.query('SELECT COUNT(*) AS n FROM users WHERE role_id = ?', [r.id]);
    if (Number(c.n) > 0) throw new AppError(`${c.n} user${Number(c.n) === 1 ? ' has' : 's have'} the role "${r.role_name}". Move ${Number(c.n) === 1 ? 'that user' : 'them'} to another role first`, 409);
    try {
      await conn.query('DELETE FROM role_permissions WHERE role_id = ?', [r.id]);
      await conn.query('DELETE FROM roles WHERE id = ?', [r.id]);
    } catch (e) {
      if (e.errno === 1451 || e.code === 'ER_ROW_IS_REFERENCED_2') throw new AppError('This role is still used by other records, so it cannot be deleted', 409);
      throw e;
    }
    await audit({ userId: actor.id, action: 'DELETE', table: 'roles', recordId: r.id, oldValues: { role_name: r.role_name }, ip }, conn);
    return { message: 'Deleted' };
  });
}

module.exports = { list, create, update, remove, cleanName, cleanPerms, LOCKED, SYSTEM };