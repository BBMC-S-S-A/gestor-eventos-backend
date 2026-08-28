'use strict';

/**
 * modules/auth/repositorio.js — el ÚNICO sitio del módulo que escribe SQL.
 *
 * Regla de la arquitectura (INDEPENDENCIA.md §4.2): el servicio no sabe si
 * debajo hay MySQL, Postgres o un archivo. El día que cambie el motor se toca
 * este archivo y ninguno más del módulo.
 *
 * Todo va con parámetros (`?`), nunca concatenando: es lo que hace que un
 * correo con una comilla sea un correo y no una inyección.
 */

const db = require('../../core/db/mysql.js');

/* Lo que el resto del módulo entiende por "usuario". Traduce los nombres de la
   base a los que usa la aplicación y desenvuelve el JSON de metadata, que
   mysql2 devuelve ya parseado o como texto según la versión. */
function aUsuario(fila) {
  if (!fila) return null;
  let metadata = fila.metadata;
  if (typeof metadata === 'string') {
    try { metadata = JSON.parse(metadata); } catch { metadata = {}; }
  }
  return {
    id             : fila.id,
    email          : fila.email,
    passwordHash   : fila.password_hash || null,
    emailConfirmado: Boolean(fila.email_confirmado_en),
    metadata       : metadata || {},
    bloqueadoHasta : fila.bloqueado_hasta || null,
    creadoEn       : fila.creado_en,
  };
}

const CAMPOS = `id, email, password_hash, email_confirmado_en, metadata, bloqueado_hasta, creado_en`;
/* Los mismos, calificados, para las consultas con join. Escritos aparte y no
   derivados de la constante de arriba con un split: un `select` construido a
   base de manipular cadenas es exactamente lo que nadie quiere depurar. */
const CAMPOS_U = `u.id, u.email, u.password_hash, u.email_confirmado_en, u.metadata, u.bloqueado_hasta, u.creado_en`;

/* ── Usuarios ─────────────────────────────────────────────────────────── */

async function porEmail(email) {
  const fila = await db.unaFila(
    `select ${CAMPOS} from usuarios where email = ? limit 1`,
    [String(email).toLowerCase().trim()]
  );
  return aUsuario(fila);
}

async function porId(id) {
  const fila = await db.unaFila(`select ${CAMPOS} from usuarios where id = ? limit 1`, [id]);
  return aUsuario(fila);
}

/**
 * Crea el usuario. El `id` llega de fuera y no se genera aquí: en el registro
 * lo pone el servicio, y en la migración desde Supabase es el UUID que ya
 * existía — que hay que conservar porque lo referencian las claves ajenas de
 * todo el esquema viejo.
 */
async function crear({ id, email, passwordHash = null, metadata = {}, emailConfirmado = false }) {
  await db.ejecutar(
    `insert into usuarios (id, email, password_hash, metadata, email_confirmado_en)
     values (?, ?, ?, ?, ?)`,
    [
      id,
      String(email).toLowerCase().trim(),
      passwordHash,
      JSON.stringify(metadata || {}),
      emailConfirmado ? new Date() : null,
    ]
  );
  return porId(id);
}

async function actualizarPassword(usuarioId, passwordHash) {
  await db.ejecutar('update usuarios set password_hash = ? where id = ?', [passwordHash, usuarioId]);
}

/* Mezcla claves nuevas sobre las que ya hay, en vez de reemplazar el objeto.
   JSON_MERGE_PATCH además borra la clave si se le pasa null, que es justo lo
   que se quiere para "quitar la foto". */
async function actualizarMetadata(usuarioId, parcial) {
  await db.ejecutar(
    `update usuarios
        set metadata = json_merge_patch(coalesce(metadata, json_object()), cast(? as json))
      where id = ?`,
    [JSON.stringify(parcial || {}), usuarioId]
  );
  return porId(usuarioId);
}

async function confirmarEmail(usuarioId) {
  await db.ejecutar(
    'update usuarios set email_confirmado_en = coalesce(email_confirmado_en, now()) where id = ?',
    [usuarioId]
  );
}

async function marcarAcceso(usuarioId) {
  await db.ejecutar('update usuarios set ultimo_acceso_en = now() where id = ?', [usuarioId]);
}

async function bloquearHasta(usuarioId, fecha) {
  await db.ejecutar('update usuarios set bloqueado_hasta = ? where id = ?', [fecha, usuarioId]);
}

/* ── Identidades externas ─────────────────────────────────────────────── */

async function porIdentidad(proveedor, proveedorUid) {
  const fila = await db.unaFila(
    `select ${CAMPOS_U}
       from usuario_identidades i
       join usuarios u on u.id = i.usuario_id
      where i.proveedor = ? and i.proveedor_uid = ?
      limit 1`,
    [proveedor, String(proveedorUid)]
  );
  return aUsuario(fila);
}

/* Idempotente: si la identidad ya está, actualiza el correo y los datos. Es lo
   que hace que entrar por Google dos veces no falle por clave duplicada. */
async function vincularIdentidad({ usuarioId, proveedor, proveedorUid, email = null, datos = null }) {
  await db.ejecutar(
    `insert into usuario_identidades (usuario_id, proveedor, proveedor_uid, email, datos)
     values (?, ?, ?, ?, ?)
     on duplicate key update
       usuario_id = values(usuario_id),
       email      = values(email),
       datos      = values(datos)`,
    [usuarioId, proveedor, String(proveedorUid), email, datos ? JSON.stringify(datos) : null]
  );
}

async function identidadesDe(usuarioId) {
  return db.consultar(
    'select proveedor, proveedor_uid, email, creado_en from usuario_identidades where usuario_id = ?',
    [usuarioId]
  );
}

/* ── Sesiones (refresh) ───────────────────────────────────────────────── */

async function crearSesion({ usuarioId, refreshHash, expiraEn, userAgent = null, ip = null }) {
  const r = await db.ejecutar(
    `insert into usuario_sesiones (usuario_id, refresh_hash, expira_en, user_agent, ip)
     values (?, ?, ?, ?, ?)`,
    [usuarioId, refreshHash, expiraEn, userAgent ? String(userAgent).slice(0, 255) : null, ip]
  );
  return r.insertId;
}

/* Sólo devuelve la sesión si está viva: ni revocada ni caducada. Que la
   condición viva en el SQL y no en JavaScript evita el olvido de comprobarla. */
async function sesionViva(refreshHash) {
  return db.unaFila(
    `select id, usuario_id, expira_en
       from usuario_sesiones
      where refresh_hash = ? and revocado = 0 and expira_en > now()
      limit 1`,
    [refreshHash]
  );
}

async function revocarSesion(refreshHash) {
  const r = await db.ejecutar(
    'update usuario_sesiones set revocado = 1 where refresh_hash = ? and revocado = 0',
    [refreshHash]
  );
  return r.affectedRows > 0;
}

async function revocarTodas(usuarioId) {
  const r = await db.ejecutar(
    'update usuario_sesiones set revocado = 1 where usuario_id = ? and revocado = 0',
    [usuarioId]
  );
  return r.affectedRows;
}

async function sesionesDe(usuarioId) {
  return db.consultar(
    `select id, user_agent, ip, creado_en, usado_en, expira_en
       from usuario_sesiones
      where usuario_id = ? and revocado = 0 and expira_en > now()
      order by creado_en desc`,
    [usuarioId]
  );
}

/**
 * Rota el refresh: revoca el viejo y crea el nuevo en la misma transacción.
 * Que sea atómico importa — si se cae entre medias, o el usuario se queda sin
 * sesión teniendo un token válido, o quedan dos vivos a la vez.
 */
async function rotarSesion({ refreshHashViejo, refreshHashNuevo, usuarioId, expiraEn, userAgent, ip }) {
  return db.enTransaccion(async (tx) => {
    const r = await tx.ejecutar(
      'update usuario_sesiones set revocado = 1, usado_en = now() where refresh_hash = ? and revocado = 0 and expira_en > now()',
      [refreshHashViejo]
    );
    /* Si no había nada vivo que revocar, alguien está reusando un refresh ya
       gastado. No se emite nada. */
    if (r.affectedRows === 0) return false;
    await tx.ejecutar(
      `insert into usuario_sesiones (usuario_id, refresh_hash, expira_en, user_agent, ip)
       values (?, ?, ?, ?, ?)`,
      [usuarioId, refreshHashNuevo, expiraEn, userAgent ? String(userAgent).slice(0, 255) : null, ip]
    );
    return true;
  });
}

/* ── Tokens de un solo uso ────────────────────────────────────────────── */

async function crearToken({ usuarioId, tipo, tokenHash, expiraEn, datos = null }) {
  await db.ejecutar(
    `insert into usuario_tokens (usuario_id, tipo, token_hash, expira_en, datos)
     values (?, ?, ?, ?, ?)`,
    [usuarioId, tipo, tokenHash, expiraEn, datos ? JSON.stringify(datos) : null]
  );
}

async function tokenVivo(tokenHash, tipo) {
  return db.unaFila(
    `select id, usuario_id, datos
       from usuario_tokens
      where token_hash = ? and tipo = ? and usado_en is null and expira_en > now()
      limit 1`,
    [tokenHash, tipo]
  );
}

/* Marca el token como usado sólo si seguía sin usar. El `and usado_en is null`
   es lo que impide que dos peticiones simultáneas con el mismo enlace lo
   canjeen las dos: la segunda no afecta ninguna fila. */
async function gastarToken(id) {
  const r = await db.ejecutar(
    'update usuario_tokens set usado_en = now() where id = ? and usado_en is null',
    [id]
  );
  return r.affectedRows > 0;
}

/* Al pedir un enlace nuevo, los anteriores del mismo tipo dejan de servir.
   Si no, cada "reenviar correo" deja otro enlace válido suelto por ahí. */
async function invalidarTokens(usuarioId, tipo) {
  await db.ejecutar(
    'update usuario_tokens set usado_en = now() where usuario_id = ? and tipo = ? and usado_en is null',
    [usuarioId, tipo]
  );
}

/* ── Intentos de acceso ───────────────────────────────────────────────── */

async function registrarIntento({ email, ip, exito }) {
  await db.ejecutar(
    'insert into acceso_intentos (email, ip, exito) values (?, ?, ?)',
    [String(email || '').toLowerCase().slice(0, 255), ip || null, exito ? 1 : 0]
  );
}

/* Fallos recientes de ESTA cuenta, vengan de donde vengan. Es el freno que
   express-rate-limit no da: aquél cuenta por IP y en memoria, así que ni ve a
   quien reparte los intentos entre muchas IP ni sobrevive al reinicio que
   Passenger hace solo. */
async function fallosRecientes(email, minutos) {
  /* El corte se calcula aquí y se pasa como valor. `interval ? minute` con
     sentencias preparadas depende de la versión del driver, y esto no. */
  const desde = new Date(Date.now() - minutos * 60 * 1000);
  const fila = await db.unaFila(
    `select count(*) as n
       from acceso_intentos
      where email = ? and exito = 0 and creado_en > ?`,
    [String(email).toLowerCase().trim(), desde]
  );
  return fila ? Number(fila.n) : 0;
}

/* Limpieza. La llama el cron de mantenimiento: sin esto, acceso_intentos crece
   para siempre y las sesiones caducadas se acumulan. */
async function barrer() {
  const intentos = await db.ejecutar('delete from acceso_intentos where creado_en < (now() - interval 7 day)');
  const sesiones = await db.ejecutar('delete from usuario_sesiones where expira_en < (now() - interval 7 day)');
  const tokens   = await db.ejecutar('delete from usuario_tokens where expira_en < (now() - interval 7 day)');
  return {
    intentos: intentos.affectedRows,
    sesiones: sesiones.affectedRows,
    tokens  : tokens.affectedRows,
  };
}

module.exports = {
  porEmail, porId, crear, actualizarPassword, actualizarMetadata, confirmarEmail,
  marcarAcceso, bloquearHasta,
  porIdentidad, vincularIdentidad, identidadesDe,
  crearSesion, sesionViva, revocarSesion, revocarTodas, sesionesDe, rotarSesion,
  crearToken, tokenVivo, gastarToken, invalidarTokens,
  registrarIntento, fallosRecientes, barrer,
};
