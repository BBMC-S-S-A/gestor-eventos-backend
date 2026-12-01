'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { puedeObtenerEntrada, normalizarCorreos } = require('../lib/accesoEntrada.js');

test('la lista por entrada se valida y se compara con un correo verificado', () => {
  const lista = normalizarCorreos([' Equipo@Example.org ', 'equipo@example.org']);
  const usuario = { email: 'equipo@example.org', email_confirmed_at: '2026-11-30' };
  assert.deepEqual(lista, ['equipo@example.org']);
  assert.equal(puedeObtenerEntrada(lista, usuario), true);
  assert.equal(puedeObtenerEntrada(lista, null), false);
  assert.equal(puedeObtenerEntrada(lista, { email: usuario.email }), false);
  assert.equal(puedeObtenerEntrada(lista, usuario, 'otro@example.org'), false);
  assert.equal(puedeObtenerEntrada(lista, usuario, ''), false);
  assert.equal(puedeObtenerEntrada([], usuario), false);
  assert.equal(puedeObtenerEntrada(null, null), true);
  assert.throws(() => normalizarCorreos(['inválido']));
});
