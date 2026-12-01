'use strict';
/* MySQL devuelve TINYINT(1) como 0/1; el código está escrito contra Postgres,
   que da true/false. Una entrada «privada por enlace» (visible_publico = 0)
   seguía saliendo en la página pública porque `0 !== false`. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { booleanoDeTinyint } = require('../core/db/mysql.js');

const campo = (type, length, valor) => ({ type, length, string: () => valor });

test('TINYINT(1) se lee como booleano, y null sigue siendo null', () => {
  assert.equal(booleanoDeTinyint(campo('TINY', 1, '0'), () => 'x'), false);
  assert.equal(booleanoDeTinyint(campo('TINY', 1, '1'), () => 'x'), true);
  assert.equal(booleanoDeTinyint(campo('TINY', 1, null), () => 'x'), null);
});

test('los demás tipos siguen el camino normal del driver', () => {
  assert.equal(booleanoDeTinyint(campo('TINY', 4, '7'), () => 'normal'), 'normal');
  assert.equal(booleanoDeTinyint(campo('LONG', 11, '0'), () => 'normal'), 'normal');
});

test('el pool lo usa', () => {
  assert.match(fs.readFileSync(require.resolve('../core/db/mysql.js'), 'utf8'), /typeCast: booleanoDeTinyint,/);
});
