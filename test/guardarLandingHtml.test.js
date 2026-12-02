'use strict';

/* El editor visual y `guardar_landing` NO pueden cambiar el HTML de una página
 * hecha por IA: lo publicado se queda como está y se avisa. */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { base, sembrar, levantar, html, PUBLICADO } = require('./_paginaRutas.js');
const agente = require('../lib/agente.js');
const { AVISO_FUSION } = require('../lib/paginaHtmlServicio.js');

let api;
before(async () => {
  api = await levantar((app) => app.use('/eventos', require('../routes/eventos.js')));
});
after(() => api.cerrar());

const publicado = () => base._tablas.paginas_html.filter(f => f.estado === 'publicado');
const INTENTO = [{ id: 'p_html', nombre: 'Renombrada', modo: 'html', version: 7, html: html('PISADO') }];

test('guardar_landing con `html` no cambia lo publicado y devuelve el aviso', async () => {
  sembrar();
  const r = await agente.ejecutarTool('u1', 'guardar_landing', { evento_id: 'e1', paginas: INTENTO }, [], 'prueba');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.deepEqual(r.avisos, [AVISO_FUSION]);
  assert.deepEqual(base._tablas.eventos[0].paginas, [{ id: 'p_html', nombre: 'Renombrada', modo: 'html', version: 2 }]);
  assert.equal(publicado().length, 1);
  assert.ok(publicado()[0].html.includes(PUBLICADO));
});

test('guardar_landing sin la página html borra sus filas', async () => {
  sembrar();
  const r = await agente.ejecutarTool('u1', 'guardar_landing', { evento_id: 'e1', paginas: [{ nombre: 'Inicio', blocks: [] }] }, [], 'prueba');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(base._tablas.paginas_html.length, 0);
});

test('el PATCH del editor con `html` en una página html no cambia lo publicado y avisa', async () => {
  sembrar();
  const r = await api.pedir('/eventos/e1', {
    metodo: 'PATCH', cabeceras: { authorization: 'Bearer tok-u1' }, cuerpo: { paginas: INTENTO },
  });
  assert.equal(r.status, 200, r.texto.slice(0, 300));
  assert.deepEqual(r.json.avisos, [AVISO_FUSION]);
  const pag = base._tablas.eventos[0].paginas[0];
  assert.equal(pag.version, 2);
  assert.equal(pag.html, undefined);
  assert.equal(pag.nombre, 'Renombrada');
  assert.ok(publicado()[0].html.includes(PUBLICADO));
  assert.ok(!JSON.stringify(base._tablas.eventos[0]).includes('PISADO'));
});
