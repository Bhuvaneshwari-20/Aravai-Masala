// GRN (Goods Received Note) tables. Runs at start-up like the other ensure* files; safe to run again and again.
// The same SQL is in migrations/2026-12-01_grn.sql for anyone who prefers phpMyAdmin.
async function colInfo(pool, table, col) {
  const [r] = await pool.query(
    `SELECT COLUMN_TYPE, IS_NULLABLE, COLUMN_DEFAULT FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`, [table, col]);
  return r[0] || null;
}

module.exports = async (pool) => {
  await pool.query(`CREATE TABLE IF NOT EXISTS grn_master (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    grn_no VARCHAR(30) NULL,
    po_id INT UNSIGNED NOT NULL,
    vendor_id INT UNSIGNED NOT NULL,
    indent_id INT UNSIGNED NOT NULL,
    invoice_no VARCHAR(50) NOT NULL,
    delivery_date DATE NOT NULL,
    remarks VARCHAR(500) NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'POSTED',
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_grn_no (grn_no),
    UNIQUE KEY uq_grn_po_invoice (po_id, invoice_no),
    KEY idx_grn_vendor (vendor_id),
    KEY idx_grn_indent (indent_id)
  ) ENGINE=InnoDB`);

  await pool.query(`CREATE TABLE IF NOT EXISTS grn_items (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    grn_id INT UNSIGNED NOT NULL,
    po_item_id INT UNSIGNED NOT NULL,
    material_id INT UNSIGNED NOT NULL,
    po_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    received_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    accepted_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    rejected_qty DECIMAL(14,3) NOT NULL DEFAULT 0,
    unit VARCHAR(30) NULL,
    stock_txn_id INT UNSIGNED NULL,
    remarks VARCHAR(255) NULL,
    KEY idx_gi_grn (grn_id),
    KEY idx_gi_po_item (po_item_id),
    KEY idx_gi_material (material_id),
    CONSTRAINT fk_gi_grn FOREIGN KEY (grn_id) REFERENCES grn_master (id) ON DELETE CASCADE
  ) ENGINE=InnoDB`);

  // GRN number series: GRN-2026-0001 (same table the Sales numbers use)
  await pool.query(
    `INSERT INTO document_sequences (series_code, prefix, year_scope, last_number, pad_length)
     SELECT 'GRN', 'GRN-', ?, 0, 4 FROM DUAL
      WHERE NOT EXISTS (SELECT 1 FROM document_sequences WHERE series_code = 'GRN')`, [new Date().getFullYear()]);

  // stock ledger: the GRN number shown on the material card (Material Overview already reads this column)
  if (!(await colInfo(pool, 'material_stock_transactions', 'grn_no'))) {
    await pool.query('ALTER TABLE material_stock_transactions ADD COLUMN grn_no VARCHAR(30) NULL');
  }

  // if reference_type is an ENUM, add 'GRN' to it (keeps the existing values, NULL-ability and default)
  const ref = await colInfo(pool, 'material_stock_transactions', 'reference_type');
  if (ref && /^enum\(/i.test(ref.COLUMN_TYPE) && !/'GRN'/i.test(ref.COLUMN_TYPE)) {
    const type = ref.COLUMN_TYPE.replace(/\)\s*$/, ",'GRN')");
    const nullable = ref.IS_NULLABLE === 'YES';
    const def = ref.COLUMN_DEFAULT === null || ref.COLUMN_DEFAULT === undefined
      ? (nullable ? 'DEFAULT NULL' : '')
      : `DEFAULT '${String(ref.COLUMN_DEFAULT).replace(/^'|'$/g, '').replace(/[^A-Za-z0-9_ -]/g, '')}'`;
    await pool.query(`ALTER TABLE material_stock_transactions MODIFY COLUMN reference_type ${type} ${nullable ? 'NULL' : 'NOT NULL'} ${def}`);
  }
};
