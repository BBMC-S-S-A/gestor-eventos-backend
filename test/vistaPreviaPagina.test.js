'use strict';

/* La vista previa firmada del BORRADOR: sólo con token, sólo como iframe,
 * 30 minutos, atada al hash del borrador. */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { base, sembrar, guardarBorrador, levantar, BORRADOR } = require('./_paginaRutas.js');
const vista = require('../lib/vistaPreviaPagina.js');

let api;
before(async () => {
  api = await levantar((app) => app.use('/eventos/publicos', require('../routes/eventos.publicos.js')));
});
after(() => api.cerrar());

const tokenDe = (url) => url.split('/vista-previa/')[1];
const IFRAME = { 'sec-fetch-dest': 'iframe' };

test('firmar/verificar: válido, alterado, caducado', () => {
  const { token } = vista.firmar({ e: 'e1', p: 'p1', h: 'a'.repeat(64) });
  const d = vista.verificar(token);
  assert.equal(d.e, 'e1'); assert.equal(d.h, 'a'.repeat(64), 'el hash completo'); assert.equal(d.k, 'borrador');
  const [carga, firma] = token.split('.');
  assert.equal(vista.verificar(`${carga}.${firma.slice(0, -2)}xx`), null);
  const otra = Buffer.from(JSON.stringify({ e: 'e2', p: 'p1', k: 'borrador', h: 'a'.repeat(64), x: Date.now() + 1e6 })).toString('base64url');
  assert.equal(vista.verificar(`${otra}.${firma}`), null, 'cambiar el evento invalida la firma');
  assert.equal(vista.verificar(token, { ahora: Date.now() + 31 * 60 * 1000 }), null, 'caduca a los 30 min');
});

test('token válido como iframe → 200 con el borrador, no-store y noindex', async () => {
  sembrar();
  const g = await guardarBorrador();
  const r = await api.pedir(`/eventos/publicos/pagina-html/borrador/${tokenDe(g.url_vista_previa)}`, { cabeceras: IFRAME });
  assert.equal(r.status, 200);
  assert.ok(r.texto.includes(BORRADOR));
  assert.doesNotMatch(r.texto, /vista_previa/, 'NR2: el contexto es el mismo que publicada');
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.equal(r.headers['x-robots-tag'], 'noindex, nofollow');
  assert.equal(r.headers['referrer-policy'], 'no-referrer');
  assert.match(r.headers['content-security-policy'], /^sandbox allow-scripts/);
});

test('token alterado → 404; caducado → 404', async () => {
  sembrar();
  const g = await guardarBorrador();
  const t = tokenDe(g.url_vista_previa);
  const r = await api.pedir(`/eventos/publicos/pagina-html/borrador/${t.slice(0, -3)}abc`, { cabeceras: IFRAME });
  assert.equal(r.status, 404);
  const viejo = vista.firmar({ e: 'e1', p: 'p_html', h: g.borrador.hash }, { ahora: Date.now() - 31 * 60 * 1000 }).token;
  const r2 = await api.pedir(`/eventos/publicos/pagina-html/borrador/${viejo}/datos`);
  assert.equal(r2.status, 404);
});

test('el borrador cambió → 410 con el mensaje del contrato', async () => {
  sembrar();
  const g = await guardarBorrador();
  await guardarBorrador('OTRO-BORRADOR');
  const r = await api.pedir(`/eventos/publicos/pagina-html/borrador/${tokenDe(g.url_vista_previa)}/datos`);
  assert.equal(r.status, 410);
  assert.deepEqual(r.json, { error: 'La vista previa ya no corresponde al borrador; pide otra.' });
  const r2 = await api.pedir(`/eventos/publicos/pagina-html/borrador/${tokenDe(g.url_vista_previa)}`, { cabeceras: IFRAME });
  assert.equal(r2.status, 410);
});

test('funciona aunque el evento esté en borrador', async () => {
  sembrar({ estado: 'borrador' });
  const g = await guardarBorrador();
  const r = await api.pedir(`/eventos/publicos/pagina-html/borrador/${tokenDe(g.url_vista_previa)}`, { cabeceras: IFRAME });
  assert.equal(r.status, 200);
  assert.ok(r.texto.includes(BORRADOR));
});

test('abierto como pestaña (Sec-Fetch-Dest: document) → 302 a la vista previa del frontend', async () => {
  sembrar();
  const g = await guardarBorrador();
  const t = tokenDe(g.url_vista_previa);
  const r = await api.pedir(`/eventos/publicos/pagina-html/borrador/${t}`, { cabeceras: { 'sec-fetch-dest': 'document' } });
  assert.equal(r.status, 302);
  assert.equal(r.headers.location, `https://gestek.co/vista-previa/${t}`);
  assert.ok(!r.texto.includes(BORRADOR));
});

test('/datos devuelve el evento y la página', async () => {
  sembrar({ estado: 'borrador' });
  const g = await guardarBorrador();
  const r = await api.pedir(`/eventos/publicos/pagina-html/borrador/${tokenDe(g.url_vista_previa)}/datos`);
  assert.equal(r.status, 200);
  assert.equal(r.json.evento_id, 'e1');
  assert.equal(r.json.slug, 'feria');
  assert.deepEqual(r.json.pagina, { id: 'p_html', nombre: 'Mi página' });
  assert.equal(r.json.evento.titulo, 'Feria');
  assert.equal(r.json.evento.boletas[0].id, 'b1');
  assert.ok(Date.parse(r.json.expira_en) > Date.now());
  assert.equal(r.headers['cache-control'], 'no-store');
  assert.ok(base._tablas.paginas_html.some(f => f.estado === 'borrador'));
});
