/* El SQL de FESTECH para pegar en phpMyAdmin sale de la misma fuente que el
 * script de siembra y se puede correr varias veces. Correr: npm test */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { generar, sq } = require('../scripts/festech-sql.js');

test('sq escapa comillas y barras', () => {
  assert.equal(sq("O'Brien"), "'O''Brien'");
  assert.equal(sq(String.fromCharCode(97, 92, 98)), "'a" + String.fromCharCode(92, 92) + "b'");
  assert.equal(sq(null), 'NULL');
});

test('el SQL es idempotente, finalizado, sin dueño pedido y con fechas en UTC', () => {
  const s = generar();
  assert.match(s, /WHERE NOT EXISTS \(SELECT 1 FROM `eventos` WHERE `slug` = 'festech'/);
  assert.match(s, /\(SELECT `id` FROM `profiles` ORDER BY `created_at` LIMIT 1\)/);
  assert.match(s, /'finalizado'/);
  assert.match(s, /'2026-09-17 13:00:00\.000'/);
  assert.match(s, /JSON_SET\(COALESCE\(`page_json`, JSON_OBJECT\(\)\), '\$\.caso_exito'/);
  assert.doesNotMatch(s, /OWNER_ID|PEGA/);
});

test('el caso del SQL es JSON válido, publicado y sin cifras exactas', () => {
  const s = generar();
  const m = /SET @caso = '((?:[^']|'')*)';/.exec(s);
  assert.ok(m);
  const caso = JSON.parse(m[1].replace(/''/g, "'")); // los datos no llevan barras
  assert.equal(caso.publicado, true);
  assert.ok(caso.cifras.every(x => /^Más de /.test(x.valor)));
  for (const exacto of ['5.500', '177', '844', '4,5']) assert.ok(!s.includes(exacto), exacto);
});

test('db/datos/festech.sql está al día con la fuente', () => {
  const archivo = fs.readFileSync(path.join(__dirname, '..', 'db/datos/festech.sql'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(archivo, generar());
});
