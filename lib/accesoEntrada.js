'use strict';

const normalizar = valor => typeof valor === 'string' ? valor.trim().toLowerCase() : '';
const configuracion = JSON.parse(process.env.GESTEK_ENTRADAS_RESTRINGIDAS || '{}');
if (!configuracion || typeof configuracion !== 'object' || Array.isArray(configuracion)) {
  throw new Error('GESTEK_ENTRADAS_RESTRINGIDAS debe ser un objeto de tipos de entrada.');
}
const listas = new Map(Object.entries(configuracion).map(([id, correos]) => {
  if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)
      || !Array.isArray(correos) || correos.some(c => !/^[^\s@]+@[^\s@]+$/.test(normalizar(c)))) {
    throw new Error('Configuración inválida de entradas restringidas.');
  }
  return [id.toLowerCase(), new Set(correos.map(normalizar))];
}));

function puedeObtenerEntrada(tipoId, usuario, correo) {
  const lista = listas.get(normalizar(tipoId));
  if (!lista) return true;
  const email = normalizar(usuario?.email);
  return Boolean(usuario?.email_confirmed_at && lista.has(email)
    && (correo === undefined || email === normalizar(correo)));
}

function puedeRegistrarEntrada(tipoId, usuario, correo) {
  return puedeObtenerEntrada(tipoId, usuario, correo ?? '');
}

module.exports = { puedeObtenerEntrada, puedeRegistrarEntrada };
