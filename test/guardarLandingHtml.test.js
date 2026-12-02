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

test('guardar_landing sin la página html NO borra sus filas: pasan a `eliminada` y se recupera', async () => {
  sembrar();
  const servicio = require('../lib/paginaHtmlServicio.js');
  const antes = base._tablas.paginas_html.length;
  const r = await agente.ejecutarTool('u1', 'guardar_landing', { evento_id: 'e1', paginas: [{ nombre: 'Inicio', blocks: [] }] }, [], 'prueba');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(base._tablas.paginas_html.length, antes, 'borrado suave: no se borra ninguna fila');
  assert.ok(base._tablas.paginas_html.every(f => f.estado === 'eliminada'));
  assert.equal(await servicio.publicadoPorSlug('feria', 'p_html'), null, 'ya no se sirve');

  const { paginas } = await servicio.paginasEliminadas('e1');
  assert.deepEqual(paginas.map(p => [p.pagina_id, p.version, p.versiones]), [['p_html', 2, 2]]);
  const rec = await servicio.restaurarPaginaEliminada('e1', 'p_html', { nombre: 'De vuelta' });
  assert.equal(rec.version, 2);
  const filas = base._tablas.paginas_html;
  assert.deepEqual(filas.map(f => [f.version, f.estado]).sort(), [[1, 'historial'], [2, 'publicado']]);
  assert.deepEqual(base._tablas.eventos[0].paginas.at(-1), { id: 'p_html', nombre: 'De vuelta', modo: 'html', version: 2 });
  assert.ok((await servicio.publicadoPorSlug('feria', 'p_html')).html.includes(PUBLICADO));
  await assert.rejects(servicio.restaurarPaginaEliminada('e1', 'p_html'), (e) => e.status === 409);
});

test('el PATCH de un miembro sin «Publicar / cancelar» no puede quitar una página publicada', async () => {
  sembrar();
  base._poner({ event_members: [{ id: 'm1', evento_id: 'e1', user_id: 'u2', status: 'active', custom_permissions: ['editar_pagina_publica'] }] });
  const cuerpo = { paginas: [{ id: 'inicio', nombre: 'Inicio', blocks: [] }] };
  const r = await api.pedir('/eventos/e1', { metodo: 'PATCH', cabeceras: { authorization: 'Bearer tok-u2' }, cuerpo });
  assert.equal(r.status, 403, r.texto.slice(0, 300));
  assert.match(r.json.error, /Publicar \/ cancelar/);
  assert.equal(base._tablas.eventos[0].paginas[0].id, 'p_html');
  assert.ok(base._tablas.paginas_html.some(f => f.estado === 'publicado'));
  /* Con el permiso, sí (y las filas quedan recuperables). */
  base._tablas.event_members[0].custom_permissions.push('publicar_evento');
  const ok = await api.pedir('/eventos/e1', { metodo: 'PATCH', cabeceras: { authorization: 'Bearer tok-u2' }, cuerpo });
  assert.equal(ok.status, 200, ok.texto.slice(0, 300));
  assert.ok(base._tablas.paginas_html.every(f => f.estado === 'eliminada'));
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
