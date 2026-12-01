'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const tipo = '11111111-1111-4111-8111-111111111111';
const cerrado = '22222222-2222-4222-8222-222222222222';
process.env.GESTEK_ENTRADAS_RESTRINGIDAS = JSON.stringify({ [tipo]: ['equipo@example.org'], [cerrado]: [] });
const { puedeObtenerEntrada, puedeRegistrarEntrada } = require('../lib/accesoEntrada.js');

test('una entrada restringida exige identidad verificada y el mismo correo al registrar', () => {
  const usuario = { email: ' Equipo@Example.org ', email_confirmed_at: '2026-11-30' };
  assert.equal(puedeObtenerEntrada(tipo, usuario), true);
  assert.equal(puedeObtenerEntrada(tipo, null), false);
  assert.equal(puedeObtenerEntrada(tipo, { email: usuario.email }), false);
  assert.equal(puedeObtenerEntrada(cerrado, usuario), false);
  assert.equal(puedeRegistrarEntrada(tipo, usuario, 'equipo@example.org'), true);
  assert.equal(puedeRegistrarEntrada(tipo, usuario, 'ajeno@example.org'), false);
  assert.equal(puedeRegistrarEntrada(tipo, null, 'equipo@example.org'), false);
  assert.equal(puedeRegistrarEntrada(tipo, usuario), false);
  assert.equal(puedeRegistrarEntrada('general', null), true);
});
