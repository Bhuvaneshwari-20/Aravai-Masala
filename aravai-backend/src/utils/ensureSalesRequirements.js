// Sales -> Batching -> Packing integration: makes sure its two tables exist. Runs at server start-up, safe to run any number of times.
//   sales_production_requirements  one row per invoice + pack size (SKU): what the customer asked for, and how much must be produced.
//                                  UNIQUE (invoice_id, packing_rate_id) = a requirement can never be saved twice for the same invoice line.
//   sales_requirement_batches      which batch produces how many packs of a requirement (partial production = several rows).
//                                  UNIQUE (batch_id) = one batch serves one requirement; a batch can never be linked twice.
// Production progress (batched / packed) is NOT stored: it is computed live from batch_master and packing_details,
// so deleting a batch or cancelling a packing entry automatically gives the quantity back.
// Finished Goods Stock is deliberately NOT touched here (upcoming phase) - see salesRequirementService.productionRequired().
module.exports = async function ensureSalesRequirements(pool, log = console) {
  const T = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

  await pool.query(`
    CREATE TABLE IF NOT EXISTS sales_production_requirements (
      id                  INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      invoice_id          INT UNSIGNED NOT NULL,
      product_id          INT UNSIGNED NOT NULL,
      packing_rate_id     INT UNSIGNED NOT NULL,
      required_qty        INT UNSIGNED NOT NULL,
      production_required INT UNSIGNED NOT NULL,
      status              ENUM('OPEN','CANCELLED') NOT NULL DEFAULT 'OPEN',
      created_by          INT UNSIGNED NOT NULL,
      created_at          TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at          TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_spr_invoice_rate (invoice_id, packing_rate_id),
      KEY idx_spr_status (status, product_id, packing_rate_id),
      CONSTRAINT fk_spr_invoice FOREIGN KEY (invoice_id) REFERENCES sales_invoices (id),
      CONSTRAINT fk_spr_product FOREIGN KEY (product_id) REFERENCES product_master (id),
      CONSTRAINT fk_spr_rate FOREIGN KEY (packing_rate_id) REFERENCES product_packing_rates (id)
    ) ${T}`);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS sales_requirement_batches (
      id             INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      requirement_id INT UNSIGNED NOT NULL,
      batch_id       INT UNSIGNED NOT NULL,
      planned_packs  INT UNSIGNED NOT NULL,
      created_by     INT UNSIGNED NOT NULL,
      created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_srb_batch (batch_id),
      KEY idx_srb_requirement (requirement_id),
      CONSTRAINT fk_srb_requirement FOREIGN KEY (requirement_id) REFERENCES sales_production_requirements (id)
    ) ${T}`);

  // Direct Batching (no Sales Invoice): an optional production plan = product + quantity (kg). It is the anchor that Indents and the batch hang on,
  // exactly like an invoice is for Sales Invoice Production. A batch can also be started with no plan at all.
  // UNIQUE (batch_id) = one batch serves one plan. A plan whose batch was deleted (batch_master.status = CANCELLED) can be used again.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS direct_production_requests (
      id             INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      product_id     INT UNSIGNED NOT NULL,
      recipe_id      INT UNSIGNED NOT NULL,
      planned_qty_kg DECIMAL(14,3) NOT NULL,
      status         ENUM('OPEN','CANCELLED') NOT NULL DEFAULT 'OPEN',
      batch_id       INT UNSIGNED NULL,
      remarks        VARCHAR(500) NULL,
      created_by     INT UNSIGNED NOT NULL,
      created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      UNIQUE KEY uq_dpr_batch (batch_id),
      KEY idx_dpr_status (status, product_id),
      CONSTRAINT fk_dpr_product FOREIGN KEY (product_id) REFERENCES product_master (id),
      CONSTRAINT fk_dpr_recipe FOREIGN KEY (recipe_id) REFERENCES recipe_master (id),
      CONSTRAINT fk_dpr_batch FOREIGN KEY (batch_id) REFERENCES batch_master (id)
    ) ${T}`);

  // Which materials of a sales invoice (or of a direct production plan) were sent to which Indent (only the materials the user selected, with their exact shortage).
  // Links invoice -> indent -> indent item -> material; the PO / GRN of the indent are read from po_master / material_stock_transactions.
  // UNIQUE (indent_item_id) = one indent line is linked once. The "no second open indent for the same invoice + material" rule is checked
  // in salesRequirementService.createIndent while the invoice row is locked.
  await pool.query(`
    CREATE TABLE IF NOT EXISTS sales_requirement_indents (
      id             INT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
      invoice_id     INT UNSIGNED NOT NULL,
      indent_id      INT UNSIGNED NOT NULL,
      indent_item_id INT UNSIGNED NOT NULL,
      material_id    INT UNSIGNED NOT NULL,
      indented_qty   DECIMAL(14,3) NOT NULL,
      unit           VARCHAR(30)   NOT NULL,
      created_by     INT UNSIGNED NOT NULL,
      created_at     TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_sri_item (indent_item_id),
      KEY idx_sri_invoice_material (invoice_id, material_id),
      KEY idx_sri_indent (indent_id),
      CONSTRAINT fk_sri_invoice FOREIGN KEY (invoice_id) REFERENCES sales_invoices (id),
      CONSTRAINT fk_sri_indent FOREIGN KEY (indent_id) REFERENCES indents (id) ON DELETE CASCADE,
      CONSTRAINT fk_sri_item FOREIGN KEY (indent_item_id) REFERENCES indent_items (id) ON DELETE CASCADE
    ) ${T}`);

  // The same link table serves both entry types: a row belongs to an invoice OR to a direct production plan (existing installs are upgraded in place).
  const [[inv]] = await pool.query("SELECT IS_NULLABLE AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sales_requirement_indents' AND COLUMN_NAME = 'invoice_id'");
  if (inv && inv.n === 'NO') await pool.query('ALTER TABLE sales_requirement_indents MODIFY invoice_id INT UNSIGNED NULL');
  const [[dc]] = await pool.query("SELECT COUNT(*) AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sales_requirement_indents' AND COLUMN_NAME = 'direct_request_id'");
  if (!Number(dc.n)) {
    await pool.query(`ALTER TABLE sales_requirement_indents
      ADD COLUMN direct_request_id INT UNSIGNED NULL AFTER invoice_id,
      ADD KEY idx_sri_direct (direct_request_id, material_id),
      ADD CONSTRAINT fk_sri_direct FOREIGN KEY (direct_request_id) REFERENCES direct_production_requests (id)`);
  }

  log.log('Sales requirements: tables ready');
};
