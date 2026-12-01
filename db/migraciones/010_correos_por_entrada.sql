-- 0140 correos por entrada (Postgres)

CREATE TABLE IF NOT EXISTS acceso_tipos_boleta (
  ticket_type_id CHAR(36) NOT NULL PRIMARY KEY,
  correos JSON NULL,
  CONSTRAINT fk_acceso_tipo_boleta FOREIGN KEY (ticket_type_id) REFERENCES ticket_types(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;
