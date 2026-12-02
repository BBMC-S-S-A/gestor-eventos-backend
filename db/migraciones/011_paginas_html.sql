-- 011 · La página hecha por IA guarda su HTML aparte — en MySQL
--
--   0141  paginas_html: borrador, publicado e historial de la página propia
--   0142  paginas_html: estados `pendiente` y `eliminada` (en MySQL `estado` es
--         VARCHAR(16) sin CHECK: no hay nada que cambiar)
--
-- El HTML sale de `eventos.paginas` (ver db/migrations/0141_paginas_html.sql).
-- `id` es CHAR(36) generado en la aplicación; `html` es LONGTEXT porque una
-- página puede pasar de 64 KB. Las reglas «un borrador» y «el publicado es la
-- versión mayor» las mantiene lib/paginaHtmlServicio.js. `estado`: borrador,
-- pendiente (lo pidió un agente; lo confirma el dueño), publicado, historial
-- o eliminada (página quitada de la landing, recuperable).
--
-- Después de aplicarla: `npm run migrar:paginas-html` (idempotente).

CREATE TABLE IF NOT EXISTS `paginas_html` (
  `id` CHAR(36) NOT NULL,
  `evento_id` CHAR(36) NOT NULL,
  `pagina_id` VARCHAR(64) NOT NULL,
  `estado` VARCHAR(16) NOT NULL,
  `version` INT NULL,
  `html` LONGTEXT NOT NULL,
  `hash` CHAR(64) NOT NULL,
  `caracteres` INT NOT NULL DEFAULT 0,
  `nota` TEXT NULL,
  `via` VARCHAR(32) NULL,
  `creado_por` CHAR(36) NULL,
  `creado_en` DATETIME(6) NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
  PRIMARY KEY (`id`),
  KEY `paginas_html_evento_pagina_estado_idx` (`evento_id`, `pagina_id`, `estado`),
  CONSTRAINT `paginas_html_evento_id_fkey` FOREIGN KEY (`evento_id`) REFERENCES `eventos` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_as_ci;
