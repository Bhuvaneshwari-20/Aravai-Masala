module.exports = async (pool) => {
  await pool.query(`CREATE TABLE IF NOT EXISTS po_master (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    po_no VARCHAR(30) NULL UNIQUE,
    quotation_id INT UNSIGNED NOT NULL,
    indent_id INT UNSIGNED NOT NULL,
    vendor_id INT UNSIGNED NOT NULL,
    po_date DATE NOT NULL,
    delivery_date DATE NULL,
    grn_type VARCHAR(20) NULL,
    freight DECIMAL(12,2) NOT NULL DEFAULT 0,
    terms TEXT NULL,
    total_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
    net_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
    status ENUM('OPEN','CANCELLED') NOT NULL DEFAULT 'OPEN',
    created_by INT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY (quotation_id), KEY (vendor_id)
  )`);
  
  await pool.query(`CREATE TABLE IF NOT EXISTS po_items (
    id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    po_id INT UNSIGNED NOT NULL,
    indent_item_id INT UNSIGNED NULL,
    material_id INT UNSIGNED NOT NULL,
    qty DECIMAL(14,3) NOT NULL,
    unit VARCHAR(20) NULL,
    unit_price DECIMAL(14,2) NOT NULL,
    disc_pct DECIMAL(5,2) NOT NULL DEFAULT 0,
    gst_pct DECIMAL(5,2) NOT NULL DEFAULT 0,
    total_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
    disc_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
    gst_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
    net_amount DECIMAL(14,2) NOT NULL DEFAULT 0,
    subject VARCHAR(255) NULL,
    advance DECIMAL(14,2) NOT NULL DEFAULT 0,
    KEY (po_id)
  )`);
  await pool.query(`
  ALTER TABLE po_master
  MODIFY status ENUM(
    'PENDING',
    'APPROVED',
    'REJECTED',
    'OPEN',
    'CANCELLED'
  ) NOT NULL DEFAULT 'PENDING'
`);
};