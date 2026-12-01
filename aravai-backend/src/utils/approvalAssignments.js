const { pool } = require('../config/db');
const { SUPER } = require('./roles');

// Who approves which step (Super Admin is always an approver and is not stored here)
async function overview() {
  const [steps] = await pool.query('SELECT step_key, title, description FROM approval_steps ORDER BY sort_order');
  const [rows] = await pool.query('SELECT step_key, user_id FROM approval_assignments');
  return steps.map((s) => ({
    ...s,
    approver_ids: rows.filter((r) => r.step_key === s.step_key).map((r) => r.user_id),
  }));
}

// replace the approvers of one step (empty array = only Super Admin)
async function save(stepKey, userIds) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM approval_assignments WHERE step_key = ?', [stepKey]);
    if (userIds.length) {
      await conn.query('INSERT INTO approval_assignments (step_key, user_id) VALUES ?', [userIds.map((id) => [stepKey, id])]);
    }
    await conn.commit();
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}

// used by the approve endpoints
async function canApprove(user, stepKey) {
  if (user.role_name === SUPER) return true;
  const [[r]] = await pool.query(
    'SELECT 1 AS ok FROM approval_assignments WHERE step_key = ? AND user_id = ? LIMIT 1',
    [stepKey, user.id]);
  return !!r;
}

async function stepsByUser(ids) {
  const out = {};
  if (!ids.length) return out;
  const [rows] = await pool.query(
    `SELECT a.user_id, s.title
       FROM approval_assignments a
       JOIN approval_steps s ON s.step_key = a.step_key
      WHERE a.user_id IN (?)
      ORDER BY s.sort_order`, [ids]);
  rows.forEach((r) => {
    if (!out[r.user_id]) out[r.user_id] = [];
    out[r.user_id].push(r.title);
  });
  return out;
}
async function stepKeysFor(user) {
  if (user.role_name === SUPER) return ['*'];
  const [rows] = await pool.query('SELECT step_key FROM approval_assignments WHERE user_id = ?', [user.id]);
  return rows.map((r) => r.step_key);
}

module.exports = { overview, save, canApprove, stepsByUser, stepKeysFor };



