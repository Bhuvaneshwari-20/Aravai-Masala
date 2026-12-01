async function addCol(pool, table, col, ddl) {
  const [r] = await pool.query(
    'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?', [table, col]);
  if (!r.length) await pool.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
}

module.exports = async (pool) => {
  /*
  // one vendor per material, chosen by the Manager
  await pool.query(`CREATE TABLE IF NOT EXISTS quotation_awards (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    quotation_id INT UNSIGNED NOT NULL,
    indent_item_id INT UNSIGNED NOT NULL,
    vendor_id INT UNSIGNED NOT NULL,
    UNIQUE KEY uq_award (quotation_id, indent_item_id),
    KEY (vendor_id)
  )`);

  // every rejection is kept (reason, who, when, and a copy of the prices)
  await pool.query(`CREATE TABLE IF NOT EXISTS quotation_history (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    quotation_id INT UNSIGNED NOT NULL,
    revision INT NOT NULL DEFAULT 1,
    action VARCHAR(20) NOT NULL,
    remark VARCHAR(500) NULL,
    snapshot MEDIUMTEXT NULL,
    decided_by INT UNSIGNED NULL,
    decided_at DATETIME NOT NULL,
    KEY (quotation_id)
  )`);
  */
  // quotations that are rejected right now: keep their current reason in the history
  await pool.query(`INSERT INTO quotation_history (quotation_id, revision, action, remark, decided_by, decided_at)
    SELECT q.id, q.revision, 'REJECTED', q.decision_remark, q.decided_by, q.decided_at FROM quotations q
     WHERE q.status = 'REJECTED' AND q.decided_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM quotation_history h WHERE h.quotation_id = q.id)`);

  // email tracking per vendor
  await addCol(pool, 'quotation_vendors', 'emailed_at', 'DATETIME NULL');
  await addCol(pool, 'quotation_vendors', 'email_status', 'VARCHAR(255) NULL');

  // quotations approved before this change: one vendor got every line he quoted
  await pool.query(`INSERT INTO quotation_awards (quotation_id, indent_item_id, vendor_id)
    SELECT q.id, qi.indent_item_id, q.selected_vendor_id
      FROM quotations q
      JOIN quotation_vendors qv ON qv.quotation_id = q.id AND qv.vendor_id = q.selected_vendor_id
      JOIN quotation_items qi ON qi.quotation_vendor_id = qv.id
     WHERE q.status = 'APPROVED' AND NOT EXISTS (SELECT 1 FROM quotation_awards a WHERE a.quotation_id = q.id)`);

  // every active Manager may approve quotations (skipped quietly if the approvals table is not there)
  try {
    await pool.query(`INSERT INTO approval_assignments (step_key, user_id)
      SELECT 'quotation', u.id FROM users u JOIN roles r ON r.id = u.role_id
       WHERE r.role_name = 'Manager' AND u.is_active = 1
         AND NOT EXISTS (SELECT 1 FROM approval_assignments a WHERE a.step_key = 'quotation' AND a.user_id = u.id)`);
  } catch (e) { console.error(`WARNING: could not assign quotation approvers: ${e.message}`); }
};