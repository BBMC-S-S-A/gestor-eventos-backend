'use strict';

/* Ni el borrador ni el historial salen por ninguna ruta pública. Sólo el
 * publicado, y el HTML sólo como iframe. */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { base, sembrar, guardarBorrador, levantar, BORRADOR, HISTORIAL, PUBLICADO } = require('./_paginaRutas.js');

let api;
before(async () => {
  api = await levantar((app) => app.use('/eventos/publicos', require('../routes/eventos.publicos.js')));
});
after(() => api.cerrar());

const IFRAME = { 'sec-fetch-dest': 'iframe' };
const limpio = (r, donde) => {
  assert.ok(!r.texto.includes(BORRADOR), `${donde} enseña el borrador`);
  assert.ok(!r.texto.includes(HISTORIAL), `${donde} enseña el historial`);
};

test('ninguna ruta pública contiene el texto del borrador ni del historial', async () => {
  sembrar();
  await guardarBorrador();
  assert.ok(base._tablas.paginas_html.some(f => f.estado === 'borrador' && f.html.includes(BORRADOR)));

  const landing = await api.pedir('/eventos/publicos/slug/feria');
  assert.equal(landing.status, 200, landing.texto.slice(0, 200));
  limpio(landing, 'GET /slug/:slug');
  const pag = landing.json.evento.paginas.find(p => p.id === 'p_html');
  assert.deepEqual({ ...pag }, { id: 'p_html', nombre: 'Mi página', modo: 'html', version: 2, tiene_html: true });

  const htmlPub = await api.pedir('/eventos/publicos/slug/feria/pagina-html/p_html', { cabeceras: IFRAME });
  assert.equal(htmlPub.status, 200);
  assert.ok(htmlPub.texto.includes(PUBLICADO));
  limpio(htmlPub, '/pagina-html/:p');
  assert.equal(htmlPub.headers['cache-control'], 'public, max-age=60');
  assert.match(htmlPub.headers['content-security-policy'], /form-action 'none'/);
  assert.match(htmlPub.texto, /window\.GESTEK=\{"version":2/);

  const sinCabecera = await api.pedir('/eventos/publicos/slug/feria/pagina-html/0');
  assert.equal(sinCabecera.status, 200, 'sin Sec-Fetch-Dest se sirve (y por índice también)');

  const boleta = await api.pedir('/eventos/publicos/ticket/ABCD1234');
  assert.equal(boleta.status, 200);
  limpio(boleta, 'la boleta por código');

  const datos = await api.pedir('/eventos/publicos/slug/feria/pagina-datos');
  assert.equal(datos.status, 200);
  limpio(datos, '/pagina-datos');
  assert.equal(datos.json.evento.slug, 'feria');
  assert.equal(datos.headers['cache-control'], 'public, max-age=30');
  const parcial = await api.pedir('/eventos/publicos/slug/feria/pagina-datos?secciones=boletas');
  assert.ok(parcial.json.evento.boletas && !parcial.json.evento.agenda);
});

test('/pagina-html/:p abierto como pestaña → 302 a /explorar/:slug', async () => {
  sembrar();
  const r = await api.pedir('/eventos/publicos/slug/feria/pagina-html/p_html', { cabeceras: { 'sec-fetch-dest': 'document' } });
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, 'https://gestek.co/explorar/feria');
  assert.ok(!r.texto.includes(PUBLICADO));
});

test('evento en borrador: /pagina-datos y /pagina-html dan 404', async () => {
  sembrar({ estado: 'borrador' });
  const d = await api.pedir('/eventos/publicos/slug/feria/pagina-datos');
  assert.equal(d.status, 404);
  const h = await api.pedir('/eventos/publicos/slug/feria/pagina-html/p_html', { cabeceras: IFRAME });
  assert.equal(h.status, 404);
});

test('una página sin publicar (version 0, sólo borrador) da 404 en la ruta pública', async () => {
  sembrar();
  base._tablas.paginas_html = [];
  base._tablas.eventos[0].paginas[0].version = 0;
  await guardarBorrador();
  const h = await api.pedir('/eventos/publicos/slug/feria/pagina-html/p_html', { cabeceras: IFRAME });
  assert.equal(h.status, 404);
  limpio(h, 'la ruta pública sin publicado');
});

test('el contrato publicado coincide con las constantes', async () => {
  const { VERSION_PUENTE, ACCIONES, DESTINOS, EVENTOS_HOST, SECCIONES } = require('../lib/paginaHtml.js');
  const r = await api.pedir('/eventos/publicos/pagina-html/contrato');
  assert.deepEqual(r.json, { version: VERSION_PUENTE, acciones: ACCIONES, destinos: DESTINOS, eventos_host: EVENTOS_HOST, secciones: SECCIONES });
  assert.equal(r.json.version, 2);
});
