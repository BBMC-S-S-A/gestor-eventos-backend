'use strict';

/* El cableado de `sincronizar.js`: de dónde lee y dónde escribe.
 *
 * Separado de la lógica a propósito. `sincronizar.js` no importa nada —
 * recibe sus dependencias— y por eso se puede probar sin Supabase y sin
 * MySQL. Aquí es donde se le dice cuáles son de verdad, y este archivo no
 * tiene lógica que probar.
 *
 * ── Cuándo hace falta, y cuándo no ───────────────────────────────────────
 *
 * Sólo durante la convivencia: identidad en Supabase, datos en MySQL. Si las
 * dos banderas están del mismo lado no hay hueco que tapar:
 *
 *   · `DATOS_PROPIOS` apagada → todo sigue en Supabase, el perfil ya está.
 *   · `AUTH_PROPIA` encendida → no hay nada que copiar de Supabase: la
 *      cuenta nace en `usuarios` (base `auth`). OJO: eso NO crea su fila en
 *      `profiles` (base `datos`), que es a la que apunta la clave ajena de
 *      `eventos.owner_id`. Hasta el lote L0-D nadie la creaba, y el primer
 *      «Crear evento» de cada cuenta nueva moría contra esa clave (FL-05/L1).
 *      Esa fila la crean ahora `crearPerfilPropio` (al registrarse y al
 *      entrar por primera vez con Google) y `asegurarPerfilPropio` (red de
 *      seguridad antes de crear un evento, para las cuentas que ya existían
 *      sin perfil). Las dos están abajo.
 *
 * `asegurar` (la copia desde Supabase) se puede borrar cuando `AUTH_PROPIA`
 * lleve tiempo encendida; `crearPerfilPropio` y `asegurarPerfilPropio`, no.
 */

const config = require('../../core/config');

/* Los dos se cargan tarde. `core/db/mysql.js` exige las variables `MYSQL_*`
   en cuanto le piden una conexión, y `lib/supabaseCliente.js` las suyas:
   importarlos arriba haría que un backend sin MySQL —o sin Supabase, el día
   que se apague— fallara al arrancar por un módulo que ni siquiera va a
   usar. */
function base()   { return require('../../core/db/mysql.js').bd('datos'); }
function origen() { return require('../../lib/supabaseCliente.js'); }

const { sincronizar, COLUMNAS } = require('./sincronizar.js');

/* ¿Hay hueco que tapar ahora mismo? */
function haceFalta() {
  return Boolean(config.DATOS_PROPIOS) && !config.AUTH_PROPIA;
}

/* Lee el perfil de Supabase. Sólo las columnas que se van a copiar: pedir
   `*` traería también las que MySQL no tiene, y además los secretos de pagos
   de esa persona, que no hacen falta aquí. */
async function leerDeOrigen(id) {
  const { data, error } = await origen()
    .from('profiles').select(COLUMNAS.join(', ')).eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  return data || null;
}

/* Lo que llama `middleware/auth.js`. No se espera el resultado allí: esto no
   debe meterse en el tiempo de respuesta de la petición. */
async function asegurar(id) {
  if (!haceFalta()) return 'no-hace-falta';
  return sincronizar(id, {
    base: base(),
    leerDeOrigen,
    avisar: (m) => console.warn(m),
  });
}

/* ── El perfil de las cuentas propias ─────────────────────────────────────
 *
 * Con `AUTH_PROPIA` la cuenta vive en `usuarios` (base `auth`) y los datos en
 * `profiles` (base `datos`). Las dos tienen que existir: `eventos.owner_id`,
 * `api_tokens.owner_id`, `audit_log.actor_id` y otras veinte claves ajenas
 * apuntan a `profiles`, no a `usuarios`.
 *
 * Sólo se escribe con `DATOS_PROPIOS`: sin ella los datos siguen en Supabase,
 * donde la fila la crea el disparador de Postgres y aquí no hay nada que
 * hacer.
 *
 * `INSERT IGNORE` y no `ON DUPLICATE KEY UPDATE`, por la regla 2 de
 * `sincronizar.js`: si la fila ya existe es la buena y no se pisa. También
 * ignora el choque con `profiles_email_key` (un perfil viejo con el mismo
 * correo y otro id): ese caso no se arregla a ciegas, lo lista
 * `scripts/rellenarPerfiles.js`.
 */

/* `nombre` es NOT NULL en `profiles`. Si la persona no dio nombre, se usa la
   parte del correo antes de la arroba: es lo que verá hasta completar su
   perfil, y es mejor que una cadena vacía en la cabecera del panel. */
function nombreDe(email, metadata = {}) {
  const n = String(metadata.full_name || metadata.nombre || metadata.name || '').trim();
  if (n) return n.slice(0, 200);
  return String(email || '').split('@')[0] || 'Sin nombre';
}

function filaDePerfil({ id, email, metadata }) {
  const m = metadata || {};
  const avatar = String(m.avatar_url || m.picture || '').trim();
  return {
    id,
    email   : String(email || '').trim().toLowerCase(),
    nombre  : nombreDe(email, m),
    avatar_url: avatar || null,
  };
}

/* Quién ya tiene perfil comprobado en ESTE proceso. Igual que `yaEstan` de
   `sincronizar.js`: una consulta por usuario y por proceso, no por petición. */
const conPerfil = new Set();
const MAX_RECORDADOS = 20000;
function recordar(id) {
  if (conPerfil.size >= MAX_RECORDADOS) {
    const primero = conPerfil.values().next().value;
    conPerfil.delete(primero);
  }
  conPerfil.add(id);
}

/* Crea la fila de `profiles` de una cuenta recién creada. Nunca lanza: un
   fallo aquí no puede dejar a alguien sin registrarse. Si falla, la red de
   seguridad de `POST /eventos` (`asegurarPerfilPropio`) lo vuelve a intentar.
   Devuelve qué hizo: 'no-hace-falta' | 'creado' | 'ignorado' | 'fallo'. */
async function crearPerfilPropio(usuario, { base: b = null, avisar = (m) => console.warn(m) } = {}) {
  if (!usuario?.id) return 'no-hace-falta';
  if (!b && !config.DATOS_PROPIOS) return 'no-hace-falta';
  try {
    const f = filaDePerfil(usuario);
    if (!f.email) return 'fallo';
    const r = await (b || base()).consultar(
      'INSERT IGNORE INTO `profiles` (`id`, `email`, `nombre`, `avatar_url`) VALUES (?, ?, ?, ?)',
      [f.id, f.email, f.nombre, f.avatar_url]);
    /* 0 filas afectadas: ya existía con ese id (bien) o el correo lo tiene
       otro perfil (mal, y no se arregla a ciegas). No se recuerda para que
       la red de seguridad lo vuelva a mirar. */
    if (r && r.affectedRows === 0) {
      avisar(`[perfiles] el perfil de ${f.id} no se insertó (ya existe ese id o ese correo lo usa otro perfil)`);
      return 'ignorado';
    }
    recordar(f.id);
    return 'creado';
  } catch (e) {
    avisar(`[perfiles] no pude crear el perfil de ${usuario.id}: ${e.message}`);
    return 'fallo';
  }
}

/* Los datos de la cuenta en `usuarios`, para el nombre y el avatar. El token
   propio sólo lleva id y correo (`user_metadata` va vacío a propósito). */
async function leerCuenta(id) {
  const fila = await require('../../core/db/mysql.js').bd('auth').unaFila(
    'SELECT `email`, `metadata` FROM `usuarios` WHERE `id` = ? LIMIT 1', [id]);
  if (!fila) return null;
  let metadata = fila.metadata;
  if (typeof metadata === 'string') { try { metadata = JSON.parse(metadata); } catch { metadata = {}; } }
  return { email: fila.email, metadata: metadata || {} };
}

/* La red de seguridad: se llama (y se espera) antes de crear un evento. Cubre
   a quien se registró antes de este arreglo y nunca tuvo perfil.
 *
 *   · Identidad en Supabase (`haceFalta()`): se delega en `asegurar`, que
 *     copia el perfil COMPLETO de Supabase. Insertar aquí uno mínimo le
 *     ganaría la carrera a esa copia y el `INSERT IGNORE` de ella ya no
 *     traería nombre, teléfono ni empresa.
 *   · Identidad propia: se mira `profiles` y, si falta, se crea con los datos
 *     de `usuarios`.
 *
 * Memorizado por proceso. Nunca lanza. */
async function asegurarPerfilPropio(user, deps = {}) {
  if (!user?.id) return 'no-hace-falta';
  if (conPerfil.has(user.id)) return 'ya-estaba';
  const b = deps.base || null;
  if (!b && !config.DATOS_PROPIOS) return 'no-hace-falta';
  if (!b && haceFalta()) return asegurar(user.id);

  const avisar = deps.avisar || ((m) => console.warn(m));
  try {
    const hay = await (b || base()).consultar(
      'SELECT 1 AS n FROM `profiles` WHERE `id` = ? LIMIT 1', [user.id]);
    if (hay.length) { recordar(user.id); return 'ya-estaba'; }

    const cuenta = await (deps.leerCuenta || leerCuenta)(user.id).catch(() => null);
    const r = await crearPerfilPropio({
      id: user.id,
      email: cuenta?.email || user.email,
      metadata: { ...(user.user_metadata || {}), ...(cuenta?.metadata || {}) },
    }, { base: b || base(), avisar });
    if (r === 'creado') avisar(`[perfiles] ${user.id} no tenía perfil; creado antes de crear un evento`);
    return r;
  } catch (e) {
    avisar(`[perfiles] no pude comprobar el perfil de ${user.id}: ${e.message}`);
    return 'fallo';
  }
}

module.exports = {
  asegurar, haceFalta,
  crearPerfilPropio, asegurarPerfilPropio, filaDePerfil,
  _conPerfil: conPerfil,
};
