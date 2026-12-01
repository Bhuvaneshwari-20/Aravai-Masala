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

  log.log('Sales requirements: tables ready');
};
