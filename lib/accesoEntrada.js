'use strict';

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

module.exports = { identidadDeEntrada, listasDeEntrada, normalizarCorreos, puedeObtenerEntrada, puedeRegistrarEntrada };
