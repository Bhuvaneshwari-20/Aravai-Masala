// Creates quotations / quotation_vendors / quotation_items if missing. Safe to run any number of times.
module.exports = async function ensureQuotations(pool) {
  const T = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci';
  await pool.query(`CREATE TABLE IF NOT EXISTS quotations (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    quotation_no VARCHAR(30) NULL,
    indent_id INT UNSIGNED NOT NULL,
    terms TEXT NULL,
    status ENUM('SAVED','CANCELLED') NOT NULL DEFAULT 'SAVED',
    created_by INT UNSIGNED NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY uq_quotation_no (quotation_no),
    KEY idx_q_indent (indent_id),
    CONSTRAINT fk_q_indent FOREIGN KEY (indent_id) REFERENCES indents(id)
  ) ${T}`);
  await pool.query(`CREATE TABLE IF NOT EXISTS quotation_vendors (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    quotation_id INT UNSIGNED NOT NULL,
    vendor_id INT UNSIGNED NOT NULL,
    delivery_days INT NOT NULL DEFAULT 0,
    freight DECIMAL(14,2) NOT NULL DEFAULT 0,
    grn_type ENUM('WITH_GRN','WITHOUT_GRN') NOT NULL DEFAULT 'WITH_GRN',
    KEY idx_qv_q (quotation_id),
    CONSTRAINT fk_qv_q FOREIGN KEY (quotation_id) REFERENCES quotations(id) ON DELETE CASCADE
  ) ${T}`);
  await pool.query(`CREATE TABLE IF NOT EXISTS quotation_items (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
    quotation_vendor_id INT UNSIGNED NOT NULL,
    indent_item_id INT UNSIGNED NOT NULL,
    material_id INT UNSIGNED NOT NULL,
    qty DECIMAL(14,3) NOT NULL,
    unit VARCHAR(30) NOT NULL DEFAULT 'KG',
    unit_price DECIMAL(14,2) NOT NULL,
    make VARCHAR(100) NULL,
    mrp DECIMAL(14,2) NOT NULL DEFAULT 0,
    disc_pct DECIMAL(6,2) NOT NULL DEFAULT 0,
    gst_pct DECIMAL(6,2) NOT NULL DEFAULT 0,
    total_amount DECIMAL(16,2) NOT NULL DEFAULT 0,
    disc_amount DECIMAL(16,2) NOT NULL DEFAULT 0,
    gst_amount DECIMAL(16,2) NOT NULL DEFAULT 0,
    net_amount DECIMAL(16,2) NOT NULL DEFAULT 0,
    warranty VARCHAR(50) NULL,
    remark VARCHAR(255) NULL,
    KEY idx_qi_qv (quotation_vendor_id),
    CONSTRAINT fk_qi_qv FOREIGN KEY (quotation_vendor_id) REFERENCES quotation_vendors(id) ON DELETE CASCADE
  ) ${T}`);
};