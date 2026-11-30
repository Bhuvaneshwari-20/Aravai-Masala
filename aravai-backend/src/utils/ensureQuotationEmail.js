async function addCol(pool, table, col, ddl) {
  const [r] = await pool.query(
    'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?', [table, col]);
  if (!r.length) await pool.query(`ALTER TABLE ${table} ADD COLUMN ${col} ${ddl}`);
}
module.exports = async (pool) => {
  await addCol(pool, 'quotations', 'vendor_emailed_at', 'DATETIME NULL');
  await addCol(pool, 'quotations', 'vendor_email_status', 'VARCHAR(255) NULL');
};