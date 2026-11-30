'use strict';

// Autoriza por el identificador de la sesión verificada por la API.
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const usuarios = new Set((process.env.GESTEK_SOPORTE_USUARIOS || '')
  .split(',').map(id => id.trim().toLowerCase()).filter(id => UUID.test(id)));

function esSoporteDeEventos(userId) {
  return typeof userId === 'string' && usuarios.has(userId.toLowerCase());
}

module.exports = { esSoporteDeEventos };
