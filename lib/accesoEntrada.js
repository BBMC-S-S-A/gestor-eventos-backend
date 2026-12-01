'use strict';

const crypto = require('crypto');

const normalizar = valor => typeof valor === 'string' ? valor.trim().toLowerCase() : '';

function normalizarCorreos(correos) {
  if (correos === null) return null;
  if (!Array.isArray(correos) || correos.length > 1000) throw new Error('Ingresa hasta 1000 correos.');
  const lista = correos.map(normalizar);
  if (lista.some(c => c.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c))) {
    throw new Error('Revisa los correos de la lista.');
  }
  return [...new Set(lista)];
}

async function listasDeEntrada(ids) {
  if (!ids.length) return new Map();
  const { data, error } = await require('./supabase.js').from('acceso_tipos_boleta')
    .select('ticket_type_id, correos').in('ticket_type_id', ids);
  if (error) throw new Error('No se pudo comprobar el acceso a las entradas.');
  return new Map(data.map(fila => [fila.ticket_type_id, fila.correos]));
}

function puedeObtenerEntrada(lista, usuario, correo) {
  if (lista == null) return true;
  const email = normalizar(usuario?.email);
  return Boolean(usuario?.email_confirmed_at && lista.includes(email)
    && (correo === undefined || email === normalizar(correo)));
}

async function identidadDeEntrada(listas, usuario) {
  if (!usuario?._propio || ![...listas.values()].some(lista => lista !== null)) return usuario;
  const cuenta = await require('../modules/auth/repositorio.js').porId(usuario.id);
  return cuenta && normalizar(cuenta.email) === normalizar(usuario.email)
    ? { email: cuenta.email, email_confirmed_at: cuenta.emailConfirmadoAt }
    : null;
}

async function puedeRegistrarEntrada(tipoId, usuario, correo) {
  const listas = await listasDeEntrada([tipoId]);
  return puedeObtenerEntrada(listas.get(tipoId), await identidadDeEntrada(listas, usuario), correo ?? '');
}

/* ── Enlace personal de invitación ─────────────────────────────────────
 *
 * Pedido el 1 de diciembre de 2026: las entradas privadas de una feria se
 * registran SÓLO por un enlace que el organizador le manda a cada invitado,
 * sin obligarle a crear cuenta y verificar el correo.
 *
 * El enlace es una firma de (entrada, correo) con un secreto del servidor. No
 * hay tabla de invitaciones: la lista de correos de la entrada YA es la lista
 * de invitados, y quitar un correo de ahí invalida su enlace sin hacer nada
 * más. El correo NO viaja en el enlace —quedaría en los logs y en el
 * historial—: el servidor recalcula la firma de cada correo de la lista (como
 * mucho 1000) hasta dar con la que coincide.
 *
 * El secreto tiene que ser ESTABLE: si cambiara en cada arranque, los enlaces
 * ya enviados dejarían de valer. Por eso no se usa `config.JWT_SECRET`, que
 * sin variable puesta es aleatorio por proceso; sin INVITACION_SECRET ni
 * JWT_SECRET en el entorno, no hay enlaces y se dice. */
function secretoInvitacion() {
  const base = process.env.INVITACION_SECRET || process.env.JWT_SECRET;
  return base ? crypto.createHmac('sha256', base).update('invitacion-entrada:v1').digest() : null;
}

function firmaInvitacion(tipoId, correo) {
  const secreto = secretoInvitacion();
  if (!secreto) return null;
  return crypto.createHmac('sha256', secreto)
    .update(`${tipoId}|${normalizar(correo)}`).digest('base64url').slice(0, 32);
}

/* Devuelve { tipoId, email } si el token es de algún correo de alguna lista;
   null si no. Compara en tiempo constante. */
function resolverInvitacion(listas, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(token) || !secretoInvitacion()) return null;
  const dado = Buffer.from(token);
  for (const [tipoId, lista] of listas) {
    for (const email of lista || []) {
      const esperado = Buffer.from(firmaInvitacion(tipoId, email));
      if (crypto.timingSafeEqual(esperado, dado)) return { tipoId, email };
    }
  }
  return null;
}

/* ── Un enlace por invitado ────────────────────────────────────────────
 *
 * 1 de diciembre de 2026: «si un mismo correo es invitado a varias entradas o
 * eventos, debe aparecer dentro de un mismo enlace». El enlace de arriba es
 * por ENTRADA; éste es por (ORGANIZADOR, correo): el mismo token abre todas
 * las entradas privadas de ese correo en todos los eventos de ese
 * organizador.
 *
 * Por organizador y no global a propósito: un enlace que juntara eventos de
 * organizadores distintos le enseñaría a uno a qué eventos de OTRO invitaron a
 * alguien.
 *
 * El de por entrada se sigue aceptando: los enlaces ya enviados no se rompen. */
function firmaInvitacionOrg(ownerId, correo) {
  const secreto = secretoInvitacion();
  if (!secreto || !ownerId) return null;
  return crypto.createHmac('sha256', secreto)
    .update(`org:${ownerId}|${normalizar(correo)}`).digest('base64url').slice(0, 32);
}

/* Devuelve { email, tipoIds } —todas las entradas de `listas` cuyo correo
   coincide— o null. Acepta el token por organizador y, por compatibilidad,
   el de una sola entrada. */
function resolverInvitaciones(listas, ownerId, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(token) || !secretoInvitacion()) return null;
  const dado = Buffer.from(token);
  const correos = new Set();
  for (const lista of listas.values()) for (const e of lista || []) correos.add(e);
  let email = null;
  for (const c of correos) {
    const firma = firmaInvitacionOrg(ownerId, c);
    if (firma && crypto.timingSafeEqual(Buffer.from(firma), dado)) { email = c; break; }
  }
  if (!email) {
    const vieja = resolverInvitacion(listas, token);
    if (!vieja) return null;
    return { email: vieja.email, tipoIds: [vieja.tipoId] };
  }
  const tipoIds = [...listas].filter(([, lista]) => (lista || []).includes(email)).map(([id]) => id);
  return tipoIds.length ? { email, tipoIds } : null;
}

/* ── Enlace de una entrada, sin lista de correos ───────────────────────────
 *
 * Una entrada puede no salir en la página pública (`visible_publico=false`)
 * y aun así repartirse: un formulario para un colegio, para los ponentes, para
 * un patrocinador. Hasta ahora eso no tenía salida: escondida y sin lista de
 * correos, no había manera de que nadie la viera.
 *
 * El enlace lleva `?entrada=<firma>`: una firma del id de la entrada con el
 * mismo secreto de las invitaciones. Sirve para cualquiera que lo tenga —no
 * pide un correo concreto—, así que NO abre las entradas con lista de correos:
 * ésas siguen siendo sólo por invitación personal.
 *
 * El id solo no vale como enlace: con él se adivinaría desde la API una
 * credencial interna (montaje, prensa) que el organizador nunca compartió. */
function firmaEnlaceEntrada(tipoId) {
  const secreto = secretoInvitacion();
  if (!secreto || !tipoId) return null;
  return crypto.createHmac('sha256', secreto)
    .update(`enlace:${tipoId}`).digest('base64url').slice(0, 32);
}

/* El id de la entrada que abre `token` entre `ids`, o null. */
function resolverEnlaceEntrada(ids, token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(token) || !secretoInvitacion()) return null;
  const dado = Buffer.from(token);
  for (const id of ids) {
    if (crypto.timingSafeEqual(Buffer.from(firmaEnlaceEntrada(id)), dado)) return id;
  }
  return null;
}

module.exports = {
  firmaEnlaceEntrada, firmaInvitacion, firmaInvitacionOrg, identidadDeEntrada, listasDeEntrada,
  normalizarCorreos, puedeObtenerEntrada, puedeRegistrarEntrada, resolverEnlaceEntrada,
  resolverInvitacion, resolverInvitaciones,
};
