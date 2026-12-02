'use strict';

/* El contrato que lee el agente y las constantes del puente no pueden
 * separarse: cada acción y cada destino tienen que estar explicados, y lo
 * explicado tiene que existir. */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { CONTRATO_V2, PLANTILLA } = require('../lib/contratoPagina.js');
const { ACCIONES, DESTINOS, MAX_HTML } = require('../lib/paginaHtml.js');

const listaDe = (prefijo) => {
  const linea = CONTRATO_V2.split('\n').find(l => l.startsWith(prefijo));
  assert.ok(linea, `el contrato no tiene la línea «${prefijo}»`);
  return [...linea.slice(linea.indexOf(':') + 1).matchAll(/`([^`]+)`/g)].map(m => m[1]);
};

test('cada ACCIÓN y cada DESTINO están en el contrato, y al revés', () => {
  assert.deepEqual([...listaDe('ACCIONES')].sort(), [...ACCIONES].sort());
  assert.deepEqual([...listaDe('DESTINOS')].sort(), [...DESTINOS].sort());
  for (const d of DESTINOS) assert.ok(CONTRATO_V2.includes(`\`${d}\``), `destino ${d} sin explicar`);
  for (const a of ACCIONES) assert.ok(CONTRATO_V2.includes(`\`${a}\``), `acción ${a} sin explicar`);
});

test('el contrato trae lo que el agente necesita', () => {
  for (const x of ['GESTEK.registrar', 'GESTEK.inscribir', 'GESTEK.abrir', 'GESTEK.irA', 'GESTEK.datos', 'GESTEK.on',
    'data-gestek', 'data-boleta', 'data-sesion', 'data-cantidad', '--gestek-vh', 'GESTEK.contexto', 'ver_imagenes_evento',
    'form-action', 'lista_espera', 'precio_formateado', '100vh', 'top.location', 'localStorage']) {
    assert.ok(CONTRATO_V2.includes(x), `falta «${x}» en el contrato`);
  }
  assert.ok(CONTRATO_V2.includes(MAX_HTML.toLocaleString('es-CO')));
  assert.match(CONTRATO_V2, /El HTML puede enviar a terceros lo que el visitante escriba en él/);
});

test('la plantilla pinta desde GESTEK.evento, repinta con datos y usa lista de espera', () => {
  assert.match(PLANTILLA, /GESTEK\.on\('datos', pintar\)/);
  assert.match(PLANTILLA, /ev\.boletas/);
  assert.match(PLANTILLA, /Lista de espera/);
  assert.match(PLANTILLA, /id="boletas"/);
  assert.doesNotMatch(PLANTILLA, /100vh|position:\s*fixed/);
});
