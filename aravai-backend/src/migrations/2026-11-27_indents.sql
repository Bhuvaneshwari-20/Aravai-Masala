-- Indent (purchase indent): one header row + many material lines.
-- Run once in phpMyAdmin (database aravai_schema).

CREATE TABLE IF NOT EXISTS indents (
  id               INT UNSIGNED NOT NULL AUTO_INCREMENT,
  indent_no        VARCHAR(30)  NULL,                       -- auto generated: IND-2026-0001
  indent_date      DATE         NOT NULL,
  remarks          VARCHAR(500) NULL,
  status           ENUM('PENDING','APPROVED','REJECTED','CANCELLED') NOT NULL DEFAULT 'PENDING',
  requested_by     INT UNSIGNED NOT NULL,                   -- users.id (Admin who raised it)
  decided_by       INT UNSIGNED NULL,                       -- users.id (Manager who approved / rejected)
  decided_at       DATETIME     NULL,
  decision_remark  VARCHAR(500) NULL,
  created_at       TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_indent_no (indent_no),
  KEY idx_indent_status (status),
  KEY idx_indent_by (requested_by)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS indent_items (
  id              INT UNSIGNED NOT NULL AUTO_INCREMENT,
  indent_id       INT UNSIGNED NOT NULL,
  material_id     INT UNSIGNED NOT NULL,                    -- materials.id
  specification   VARCHAR(255) NULL,
  available_qty   DECIMAL(14,3) NOT NULL DEFAULT 0.000,     -- stock of the material when the indent was saved
  required_qty    DECIMAL(14,3) NOT NULL,
  unit            VARCHAR(30)  NOT NULL DEFAULT 'KG',
  required_date   DATE         NOT NULL,
  PRIMARY KEY (id),
  KEY idx_ii_indent (indent_id),
  KEY idx_ii_material (material_id),
  CONSTRAINT fk_ii_indent   FOREIGN KEY (indent_id)   REFERENCES indents (id)   ON DELETE CASCADE,
  CONSTRAINT fk_ii_material FOREIGN KEY (material_id) REFERENCES materials (id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
