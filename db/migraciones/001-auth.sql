-- 001-auth.sql — identidad propia. Reemplaza a Supabase Auth (GoTrue).
--
-- Decisiones que no son evidentes y conviene no revertir sin leer esto:
--
-- · Los `id` son CHAR(36) CHARACTER SET ascii y NO se generan aquí: se copian
--   tal cual los UUID que ya tiene auth.users. Están referenciados por claves
--   ajenas en las 71 tablas del esquema viejo y por profiles.id; cambiar uno
--   rompe el evento entero. En ascii ocupan 36 bytes en índice en vez de los
--   144 que costarían en utf8mb4, y son la clave primaria de casi todo.
--
-- · Nada de contraseñas ni de tokens se guarda en claro. La contraseña es el
--   hash bcrypt que ya venía de GoTrue ($2a$, verificable tal cual con
--   bcryptjs). Los refresh y los enlaces de un solo uso se guardan como
--   SHA-256, igual que hace lib/oauth.js con los tokens del MCP: quien lea la
--   base no puede usar lo que encuentre.
--
-- · utf8mb4 explícito en cada tabla. El servidor de cPanel viene en utf8mb3 y
--   heredarlo significa perder emojis. Ver INDEPENDENCIA.md §2.0.b.

-- ── Usuarios ───────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS usuarios (
  id                  CHAR(36) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  email               VARCHAR(255) NOT NULL,
  -- CHAR(60) ascii: un hash bcrypt mide exactamente 60 caracteres.
  -- NULL a propósito: 19 de los 29 usuarios entran por Google y no tienen.
  password_hash       CHAR(60) CHARACTER SET ascii COLLATE ascii_bin NULL,
  email_confirmado_en DATETIME NULL,
  -- Lo que GoTrue llamaba raw_user_meta_data: nombre, rol, foto, modo_activo…
  -- Se migra tal cual para que mapUser() del frontend siga encontrando lo suyo.
  metadata            JSON NULL,
  bloqueado_hasta     DATETIME NULL,
  ultimo_acceso_en    DATETIME NULL,
  creado_en           DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  actualizado_en      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  -- La collation de la base es *_ai_ci, así que este UNIQUE ya distingue mal
  -- mayúsculas de minúsculas — que es lo que se quiere en un correo. Aun así
  -- el servicio guarda siempre en minúsculas: no depender de la collation.
  UNIQUE KEY uk_usuarios_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── Identidades externas (Google) ──────────────────────────────────────────
-- 22 de las 29 cuentas entran por aquí. El `proveedor_uid` es el `sub` que
-- devuelve Google, y es lo que hay que preservar: si cambia el client_id, los
-- sub no coinciden y esos usuarios se quedan fuera con sus filas intactas.
CREATE TABLE IF NOT EXISTS usuario_identidades (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id     CHAR(36) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  proveedor      VARCHAR(32) NOT NULL,
  proveedor_uid  VARCHAR(255) NOT NULL,
  email          VARCHAR(255) NULL,
  datos          JSON NULL,
  creado_en      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_identidad (proveedor, proveedor_uid),
  KEY ix_identidad_usuario (usuario_id),
  CONSTRAINT fk_identidad_usuario FOREIGN KEY (usuario_id)
    REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── Sesiones (refresh tokens) ──────────────────────────────────────────────
-- El access token es un JWT que se verifica con la firma, sin tocar la base.
-- Lo que vive aquí es el refresh, que sí se puede revocar: es lo que permite
-- cerrar sesión de verdad y echar a un dispositivo perdido.
CREATE TABLE IF NOT EXISTS usuario_sesiones (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id     CHAR(36) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  -- SHA-256 en hexadecimal: 64 caracteres. El refresh en claro no se guarda.
  refresh_hash   CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  expira_en      DATETIME NOT NULL,
  revocado       TINYINT(1) NOT NULL DEFAULT 0,
  -- Para que el usuario pueda ver "dónde tengo la sesión abierta" y cerrarla.
  user_agent     VARCHAR(255) NULL,
  ip             VARCHAR(45) NULL,
  creado_en      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  usado_en       DATETIME NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uk_sesion_refresh (refresh_hash),
  KEY ix_sesion_usuario (usuario_id, revocado),
  KEY ix_sesion_expira (expira_en),
  CONSTRAINT fk_sesion_usuario FOREIGN KEY (usuario_id)
    REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── Enlaces de un solo uso ─────────────────────────────────────────────────
-- Confirmar el correo y restablecer la contraseña. Se guardan hasheados y con
-- caducidad; `usado_en` es lo que impide reutilizar el enlace de un correo
-- reenviado. El tipo va en la clave para que un token de confirmación no pueda
-- presentarse como uno de recuperación.
CREATE TABLE IF NOT EXISTS usuario_tokens (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  usuario_id   CHAR(36) CHARACTER SET ascii COLLATE ascii_general_ci NOT NULL,
  tipo         ENUM('confirmacion','recuperacion','cambio_email') NOT NULL,
  token_hash   CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  datos        JSON NULL,
  expira_en    DATETIME NOT NULL,
  usado_en     DATETIME NULL,
  creado_en    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uk_token_hash (token_hash),
  KEY ix_token_usuario (usuario_id, tipo),
  KEY ix_token_expira (expira_en),
  CONSTRAINT fk_token_usuario FOREIGN KEY (usuario_id)
    REFERENCES usuarios (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- ── Intentos de acceso ─────────────────────────────────────────────────────
-- express-rate-limit cuenta por IP y en memoria: se reinicia con el proceso, y
-- bajo Passenger el proceso se reinicia solo. Esto cuenta por CUENTA y
-- persiste, que es lo que frena a quien prueba una lista de contraseñas
-- repartida entre muchas IP. Se barre con el cron de mantenimiento.
CREATE TABLE IF NOT EXISTS acceso_intentos (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  email      VARCHAR(255) NOT NULL,
  ip         VARCHAR(45) NULL,
  exito      TINYINT(1) NOT NULL DEFAULT 0,
  creado_en  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  KEY ix_intento_email (email, creado_en),
  KEY ix_intento_creado (creado_en)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;
