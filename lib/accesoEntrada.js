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

module.exports = {
  firmaInvitacion, identidadDeEntrada, listasDeEntrada, normalizarCorreos,
  puedeObtenerEntrada, puedeRegistrarEntrada, resolverInvitacion,
};
