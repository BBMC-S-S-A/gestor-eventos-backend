'use strict';

/* Un agente no publica la página: la deja PENDIENTE y la confirma (o la
 * rechaza) el dueño desde GESTEK. El editor del panel sigue publicando
 * directo, con el hash completo. Los dos caminos quedan en la auditoría. */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { base, sembrar, guardarBorrador, levantar, BORRADOR, PUBLICADO } = require('./_paginaRutas.js');
const agente = require('../lib/agente.js');
const servicio = require('../lib/paginaHtmlServicio.js');
const vista = require('../lib/vistaPreviaPagina.js');

let api;
before(async () => {
  api = await levantar((app) => app.use('/eventos', require('../routes/eventos.js')));
});
after(() => api.cerrar());

const DUEÑO = { authorization: 'Bearer tok-u1' };
const filas = (estado) => base._tablas.paginas_html.filter(f => f.estado === estado);
const auditoria = () => (base._tablas.audit_log || []).map(a => ({ accion: a.accion, via: a.detalle?.via, version: a.detalle?.resultado?.version }));
const esperar = () => new Promise(r => setTimeout(r, 20));

async function pedirPorMcp() {
  const g = await guardarBorrador();
  const r = await agente.ejecutarTool('u1', 'publicar_pagina_html', { evento_id: 'e1', hash: g.borrador.hash }, [], 'claude-oauth');
  return { g, r };
}

test('publicar por MCP deja una pendiente; el dueño la ve y la confirma con el hash', async () => {
  sembrar();
  const { g, r } = await pedirPorMcp();
  assert.equal(r.pendiente, true, JSON.stringify(r));
  assert.match(r.mensaje, /Pide al dueño que confirme en GESTEK/);
  assert.equal(filas('publicado')[0].version, 2, 'nada publicado todavía');
  assert.ok(filas('publicado')[0].html.includes(PUBLICADO));

  const ver = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente', { cabeceras: DUEÑO });
  assert.equal(ver.status, 200, ver.texto.slice(0, 300));
  assert.equal(ver.json.pendiente.hash, g.borrador.hash);
  assert.equal(ver.json.pendiente.via, 'claude-oauth');
  assert.match(ver.json.pendiente.url_vista_previa, /\/vista-previa\//);

  /* Aunque el agente siga editando el borrador, la vista previa de la
     pendiente enseña lo que se va a publicar. */
  await guardarBorrador('OTRA-COSA');
  const token = ver.json.pendiente.url_vista_previa.split('/vista-previa/')[1];
  assert.ok(vista.verificar(token));
  const b = await servicio.borradorPorToken(token);
  assert.ok(b.html.includes(BORRADOR));

  const mal = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente/confirmar', { metodo: 'POST', cabeceras: DUEÑO, cuerpo: { hash: 'f'.repeat(64) } });
  assert.equal(mal.status, 409);
  const sin = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente/confirmar', { metodo: 'POST', cabeceras: DUEÑO, cuerpo: {} });
  assert.equal(sin.status, 400);
  const ok = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente/confirmar', { metodo: 'POST', cabeceras: DUEÑO, cuerpo: { hash: g.borrador.hash } });
  assert.equal(ok.status, 200, ok.texto.slice(0, 300));
  assert.equal(ok.json.version, 3);
  assert.equal(ok.json.confirmada, true);
  assert.equal(filas('publicado').length, 1);
  assert.ok(filas('publicado')[0].html.includes(BORRADOR), 'sale lo que pidió el agente, no lo que editó después');
  assert.equal(filas('pendiente').length, 0);
  assert.equal(filas('borrador').length, 1, 'el borrador posterior sigue ahí');
  await esperar();
  const aud = auditoria();
  assert.ok(aud.some(a => a.accion === 'agente.publicar_pagina_html' && a.via === 'claude-oauth' && a.version === 'pendiente'), JSON.stringify(aud));
  assert.ok(aud.some(a => a.accion === 'agente.confirmar_publicacion_pagina' && a.via === 'panel-editor' && a.version === 3), JSON.stringify(aud));
});

test('el dueño rechaza la pendiente: no se publica nada', async () => {
  sembrar();
  await pedirPorMcp();
  const r = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente/rechazar', { metodo: 'POST', cabeceras: DUEÑO });
  assert.equal(r.status, 200, r.texto.slice(0, 300));
  assert.equal(r.json.rechazada, true);
  assert.equal(filas('pendiente').length, 0);
  assert.equal(filas('publicado')[0].version, 2);
  const otra = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente/rechazar', { metodo: 'POST', cabeceras: DUEÑO });
  assert.equal(otra.status, 404);
  const ver = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente', { cabeceras: DUEÑO });
  assert.equal(ver.json.pendiente, null);
  await esperar();
  assert.ok(auditoria().some(a => a.accion === 'agente.rechazar_publicacion_pagina' && a.version === 'rechazada'));
});

test('quien no puede editar la página no ve ni confirma la pendiente', async () => {
  sembrar();
  const { g } = await pedirPorMcp();
  const ver = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente', { cabeceras: { authorization: 'Bearer tok-intruso' } });
  assert.equal(ver.status, 403);
  const conf = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente/confirmar', {
    metodo: 'POST', cabeceras: { authorization: 'Bearer tok-intruso' }, cuerpo: { hash: g.borrador.hash },
  });
  assert.equal(conf.status, 403);
  assert.equal(filas('pendiente').length, 1);
});

test('el editor REST publica directo con el hash completo; un prefijo da 400', async () => {
  sembrar();
  const g = await guardarBorrador();
  const corto = await api.pedir('/eventos/e1/paginas/p_html/html/publicar', { metodo: 'POST', cabeceras: DUEÑO, cuerpo: { hash: g.borrador.hash.slice(0, 16) } });
  assert.equal(corto.status, 400);
  const ok = await api.pedir('/eventos/e1/paginas/p_html/html/publicar', { metodo: 'POST', cabeceras: DUEÑO, cuerpo: { hash: g.borrador.hash } });
  assert.equal(ok.status, 200, ok.texto.slice(0, 300));
  assert.equal(ok.json.version, 3);
  await esperar();
  assert.ok(auditoria().some(a => a.accion === 'agente.publicar_pagina_html' && a.via === 'panel-editor' && a.version === 3));
});

test('páginas eliminadas: se listan y se recuperan por REST', async () => {
  sembrar();
  const patch = await api.pedir('/eventos/e1', { metodo: 'PATCH', cabeceras: DUEÑO, cuerpo: { paginas: [{ id: 'inicio', nombre: 'Inicio', blocks: [] }] } });
  assert.equal(patch.status, 200, patch.texto.slice(0, 300));
  const lista = await api.pedir('/eventos/e1/paginas-html/eliminadas', { cabeceras: DUEÑO });
  assert.deepEqual(lista.json.paginas.map(p => p.pagina_id), ['p_html']);
  const rec = await api.pedir('/eventos/e1/paginas-html/eliminadas/p_html/restaurar', { metodo: 'POST', cabeceras: DUEÑO, cuerpo: { nombre: 'Otra vez' } });
  assert.equal(rec.status, 200, rec.texto.slice(0, 300));
  assert.equal(rec.json.version, 2);
  assert.equal(filas('publicado').length, 1);
  const vacia = await api.pedir('/eventos/e1/paginas-html/eliminadas', { cabeceras: DUEÑO });
  assert.deepEqual(vacia.json.paginas, []);
});
