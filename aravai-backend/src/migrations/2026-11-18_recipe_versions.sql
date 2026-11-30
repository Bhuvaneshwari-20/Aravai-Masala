-- Recipe versions. NO new columns/tables are needed: recipe_master.version_no, created_by, created_at and remarks are reused.
-- Optional safeguard: one product can never have two rows with the same version number.
-- 1) Check first - this must return no rows:
--      SELECT product_id, version_no, COUNT(*) FROM recipe_master GROUP BY product_id, version_no HAVING COUNT(*) > 1;
-- 2) Then run:
ALTER TABLE recipe_master ADD UNIQUE KEY uq_recipe_product_version (product_id, version_no);

-- Material codes (MAT-0001 ...) come from document_sequences. The dump you sent has only the BATCH and RECIPE series.
-- If your live database also has no MATERIAL row, creating a material (Material Master or "Add Material" in New Batch)
-- fails with "Unknown number series: MATERIAL". This adds it only when it is missing, continuing after the highest MAT- code.
INSERT INTO document_sequences (series_code, prefix, year_scope, last_number, pad_length)
SELECT 'MATERIAL', 'MAT-', NULL,
       COALESCE((SELECT MAX(CAST(SUBSTRING(material_code, 5) AS UNSIGNED)) FROM materials WHERE material_code REGEXP '^MAT-[0-9]+$'), 0), 4
WHERE NOT EXISTS (SELECT 1 FROM document_sequences WHERE series_code = 'MATERIAL');
