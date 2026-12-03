'use strict';

/* Página hecha por IA, tercera ronda de la revisión adversaria (N1–N8 y la
 * fuga por navegación del propio marco). Cada bloque dice qué hueco cierra. */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { base, sembrar, guardarBorrador, levantar, html, BORRADOR } = require('./_paginaRutas.js');
const agente = require('../lib/agente.js');
const servicio = require('../lib/paginaHtmlServicio.js');
const vista = require('../lib/vistaPreviaPagina.js');
const dp = require('../lib/datosPagina.js');
const { revisarHtml } = require('../lib/paginaHtml.js');
const { PLANTILLA, EJEMPLO_EVENTO } = require('../lib/contratoPagina.js');

let api;
before(async () => {
  api = await levantar((app) => {
    app.use('/eventos/publicos', require('../routes/eventos.publicos.js'));
    app.use('/eventos', require('../routes/eventos.js'));
  });
});
after(() => api.cerrar());

const DUEÑO = { authorization: 'Bearer tok-u1' };
const IFRAME = { 'sec-fetch-dest': 'iframe' };
const filas = (estado) => base._tablas.paginas_html.filter(f => !estado || f.estado === estado);
const tokenDe = (url) => url.split('/vista-previa/')[1];
const esperar = () => new Promise(r => setTimeout(r, 20));

/* B queda pendiente (lo pidió el agente) y después se guarda A como borrador. */
async function pendienteBYBorradorA() {
  const b = await guardarBorrador('HTML-B-PENDIENTE');
  const r = await agente.ejecutarTool('u1', 'publicar_pagina_html', { evento_id: 'e1', hash: b.borrador.hash }, [], 'claude-oauth');
  assert.equal(r.pendiente, true, JSON.stringify(r));
  const a = await guardarBorrador('HTML-A-INOCENTE');
  return { hashB: b.borrador.hash, hashA: a.borrador.hash, urlA: a.url_vista_previa };
}

/* ── N1: la pendiente lleva SU vista previa en estado() ─────────────────── */

test('N1: estado() trae pendiente.url_vista_previa firmada con el hash de la PENDIENTE y solicitada_en', async () => {
  sembrar();
  const { hashB, hashA } = await pendienteBYBorradorA();
  assert.notEqual(hashA, hashB);

  const est = await api.pedir('/eventos/e1/paginas/p_html/html', { cabeceras: DUEÑO });
  assert.equal(est.status, 200, est.texto.slice(0, 300));
  const p = est.json.pendiente;
  assert.deepEqual(Object.keys(p).sort(), ['caracteres', 'expira_en', 'hash', 'nota', 'solicitada_en', 'url_vista_previa', 'via']);
  assert.equal(p.hash, hashB);
  assert.equal(est.json.borrador.hash, hashA);
  assert.ok(!Number.isNaN(Date.parse(p.solicitada_en)), 'solicitada_en es una fecha');
  assert.ok(Date.parse(p.expira_en) > Date.now());
  assert.match(p.url_vista_previa, /^https:\/\/gestek\.co\/vista-previa\/[\w-]+\.[\w-]+$/);
  const d = vista.verificar(tokenDe(p.url_vista_previa));
  assert.equal(d.k, 'pendiente');
  assert.equal(d.h, hashB, 'firma el hash COMPLETO de la pendiente');

  /* Lo que enseña ese enlace es B (lo que se confirma), no el borrador A. */
  const pag = await api.pedir(`/eventos/publicos/pagina-html/borrador/${tokenDe(p.url_vista_previa)}`, { cabeceras: IFRAME });
  assert.equal(pag.status, 200);
  assert.ok(pag.texto.includes('HTML-B-PENDIENTE'));
  assert.ok(!pag.texto.includes('HTML-A-INOCENTE'));
  const datos = await api.pedir(`/eventos/publicos/pagina-html/borrador/${tokenDe(p.url_vista_previa)}/datos`);
  assert.equal(datos.json.tipo, 'pendiente');
  assert.equal(datos.json.hash, hashB);

  /* verPendiente devuelve la misma forma. */
  const ver = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente', { cabeceras: DUEÑO });
  assert.deepEqual(Object.keys(ver.json.pendiente).sort(), Object.keys(p).sort());
  assert.equal(ver.json.pendiente.hash, hashB);

  /* Y confirmar con ese hash publica B. */
  const ok = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente/confirmar', { metodo: 'POST', cabeceras: DUEÑO, cuerpo: { hash: p.hash } });
  assert.equal(ok.status, 200, ok.texto.slice(0, 300));
  assert.ok(filas('publicado')[0].html.includes('HTML-B-PENDIENTE'));
});

test('N1: sin pendiente, estado().pendiente es null', async () => {
  sembrar();
  await guardarBorrador();
  const est = await servicio.estado('e1', 'p_html');
  assert.equal(est.pendiente, null);
});

/* ── N3: token con hash completo y tipo ─────────────────────────────────── */

test('N3: el token lleva k y el hash completo; firmar con medio hash o un tipo raro falla', () => {
  const h = 'ab'.repeat(32);
  const d = vista.verificar(vista.firmar({ e: 'e1', p: 'p1', h, k: 'pendiente' }).token);
  assert.equal(d.k, 'pendiente');
  assert.equal(d.h, h);
  assert.equal(vista.verificar(vista.firmar({ e: 'e1', p: 'p1', h }).token).k, 'borrador', 'por defecto, borrador');
  assert.throws(() => vista.firmar({ e: 'e1', p: 'p1', h: h.slice(0, 16) }));
  assert.throws(() => vista.firmar({ e: 'e1', p: 'p1', h, k: 'publicado' }));
});

/* Un token firmado con la clave de verdad pero con la forma de antes. */
function tokenAMano(carga) {
  const payload = Buffer.from(JSON.stringify(carga)).toString('base64url');
  const firma = crypto.createHmac('sha256', Buffer.from(process.env.PAGINA_VISTA_SECRET, 'utf8')).update(payload).digest('base64url');
  return `${payload}.${firma}`;
}

test('N3: los tokens viejos (16 hex, sin k) o incompletos se rechazan con 404', async () => {
  sembrar();
  const g = await guardarBorrador();
  const x = Date.now() + 10 * 60 * 1000;
  const viejo = tokenAMano({ e: 'e1', p: 'p_html', h: g.borrador.hash.slice(0, 16), x });
  const sinTipo = tokenAMano({ e: 'e1', p: 'p_html', h: g.borrador.hash, x });
  const tipoRaro = tokenAMano({ e: 'e1', p: 'p_html', k: 'publicado', h: g.borrador.hash, x });
  const bueno = tokenAMano({ e: 'e1', p: 'p_html', k: 'borrador', h: g.borrador.hash, x });
  for (const t of [viejo, sinTipo, tipoRaro]) {
    assert.equal(vista.verificar(t), null);
    const r = await api.pedir(`/eventos/publicos/pagina-html/borrador/${t}`, { cabeceras: IFRAME });
    assert.equal(r.status, 404);
    assert.ok(!r.texto.includes(BORRADOR));
  }
  const r = await api.pedir(`/eventos/publicos/pagina-html/borrador/${bueno}`, { cabeceras: IFRAME });
  assert.equal(r.status, 200, 'la clave es la misma: sólo cambia la forma');
});

test('N3: cada token sirve SÓLO su fila y compara el hash entero (sin caer a la otra)', async () => {
  sembrar();
  const { hashB, hashA, urlA } = await pendienteBYBorradorA();
  /* El enlace del borrador enseña A. */
  const a = await servicio.borradorPorToken(tokenDe(urlA));
  assert.ok(a.html.includes('HTML-A-INOCENTE'));
  assert.equal(a.tipo, 'borrador');
  /* Un enlace de BORRADOR firmado con el hash de la pendiente ya no cae a la
     pendiente: el borrador es A → 410. */
  const cruzado = vista.firmar({ e: 'e1', p: 'p_html', h: hashB, k: 'borrador' }).token;
  await assert.rejects(servicio.borradorPorToken(cruzado), (e) => e.status === 410);
  /* Y uno de PENDIENTE firmado con el hash del borrador tampoco enseña A. */
  const alReves = vista.firmar({ e: 'e1', p: 'p_html', h: hashA, k: 'pendiente' }).token;
  await assert.rejects(servicio.borradorPorToken(alReves), (e) => e.status === 410 && /pendiente/.test(e.message));
  /* Mismo prefijo de 16, hash distinto (lo que daba una colisión de
     prefijo): ya no vale. */
  const prefijo = `${hashB.slice(0, 16)}${'0'.repeat(48)}`;
  const casi = vista.firmar({ e: 'e1', p: 'p_html', h: prefijo === hashB ? 'f'.repeat(64) : prefijo, k: 'pendiente' }).token;
  await assert.rejects(servicio.borradorPorToken(casi), (e) => e.status === 410);
  /* Rechazada la pendiente, su enlace da 410. */
  const pend = (await servicio.verPendiente('e1', 'p_html')).pendiente;
  await servicio.rechazarPendiente('e1', 'p_html');
  await assert.rejects(servicio.borradorPorToken(tokenDe(pend.url_vista_previa)), (e) => e.status === 410);
});

/* ── N2: el borrado suave tiene límite ──────────────────────────────────── */

test('N2: quitar una página que NUNCA se publicó la borra de verdad', async () => {
  sembrar();
  const nueva = await servicio.guardarBorrador('e1', 'nueva', html('NUNCA-PUBLICADA'), { nombre: 'Nueva' });
  const pid = nueva.pagina.id;
  assert.equal(filas().filter(f => f.pagina_id === pid).length, 1);
  const r = await agente.ejecutarTool('u1', 'guardar_landing', {
    evento_id: 'e1', paginas: [{ id: 'p_html', nombre: 'Mi página', modo: 'html' }],
  }, [], 'prueba');
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(filas().filter(f => f.pagina_id === pid).length, 0, 'sin filas huérfanas');
  assert.deepEqual((await servicio.paginasEliminadas('e1')).paginas, []);
  assert.ok(filas('publicado').some(f => f.pagina_id === 'p_html'), 'la otra sigue');
});

test('N2: como mucho 3 páginas eliminadas por evento; se purga la más vieja, nunca la recién quitada', async () => {
  sembrar();
  const viejas = [['x', '2026-01-01'], ['y', '2026-02-01'], ['z', '2026-03-01']];
  base._tablas.paginas_html.push(...viejas.map(([pid, f], i) => ({
    id: `el${i}`, evento_id: 'e1', pagina_id: pid, estado: 'eliminada', version: 1, html: html(pid), hash: 'h', caracteres: 1, creado_en: f,
  })));
  /* p_html tiene filas de 2027: aun así, la recién quitada no se purga. */
  base._tablas.paginas_html.filter(f => f.pagina_id === 'p_html').forEach((f) => { f.creado_en = '2025-01-01'; });
  await servicio.retirarPaginas('e1', ['p_html']);
  const quedan = [...new Set(filas('eliminada').map(f => f.pagina_id))].sort();
  assert.deepEqual(quedan, ['p_html', 'y', 'z']);
  assert.equal(servicio.MAX_ELIMINADAS, 3);
});

test('N2: guardar_landing gasta el cupo de escrituras MCP', async () => {
  sembrar();
  const { _test } = require('../routes/mcp.js');
  _test.reiniciarCupos();
  const pedir = (i) => _test.manejar({
    jsonrpc: '2.0', id: i, method: 'tools/call',
    params: { name: 'guardar_landing', arguments: { evento_id: 'e1', paginas: [{ id: 'p_html', nombre: `N${i}`, modo: 'html' }] } },
  }, 'u1', ['leer', 'montar'], 'claude-token');
  let ultima;
  for (let i = 1; i <= _test.LIMITE_ESCRITURAS + 1; i++) {
    ultima = await pedir(i);
    if (i <= _test.LIMITE_ESCRITURAS) assert.equal(ultima.error, undefined, `la ${i} no debía cortarse`);
  }
  assert.equal(ultima.error.code, -32000);
  assert.match(ultima.error.message, /Demasiadas escrituras/);
  _test.reiniciarCupos();
});

/* ── N4: secciones canónicas y límites separados ────────────────────────── */

test('N4: normalizarSecciones deduplica, ordena y descarta lo inválido', () => {
  assert.deepEqual(dp.normalizarSecciones('agenda,boletas,boletas,hackeo, evento'), ['evento', 'boletas', 'agenda']);
  assert.deepEqual(dp.normalizarSecciones(['torneos', 'agenda']), ['agenda', 'torneos']);
  assert.equal(dp.normalizarSecciones('nada,de,esto'), undefined);
  assert.equal(dp.normalizarSecciones(undefined), undefined);
  assert.equal(dp.normalizarSecciones([]), undefined);
});

test('N4: permutar o repetir secciones no crea entradas nuevas en la caché', async () => {
  sembrar();
  const a = dp.datosPaginaCacheada('feria', { secciones: ['agenda', 'boletas', 'boletas', 'xx'] });
  const b = dp.datosPaginaCacheada('feria', { secciones: ['boletas', 'agenda'] });
  const c = dp.datosPaginaCacheada('feria', { secciones: 'boletas,agenda,agenda' });
  assert.equal(a, b, 'la misma promesa');
  assert.equal(a, c);
  const todo1 = dp.datosPaginaCacheada('feria', { secciones: ['xx'] });
  const todo2 = dp.datosPaginaCacheada('feria');
  assert.equal(todo1, todo2, 'sin secciones válidas = todas');
  await Promise.all([a, todo1]);
});

test('N4: pagina-datos tiene su propio límite (600/min) y no gasta el de pagina-html (300/min)', async () => {
  sembrar();
  const d1 = await api.pedir('/eventos/publicos/slug/feria/pagina-datos?secciones=agenda,boletas,agenda');
  assert.equal(d1.status, 200);
  assert.match(String(d1.headers['ratelimit-policy']), /^600;w=60/);
  for (let i = 0; i < 5; i++) await api.pedir('/eventos/publicos/slug/feria/pagina-datos');
  const h = await api.pedir('/eventos/publicos/slug/feria/pagina-html/p_html', { cabeceras: IFRAME });
  assert.equal(h.status, 200);
  assert.match(String(h.headers['ratelimit-policy']), /^300;w=60/);
  assert.match(String(h.headers.ratelimit), /remaining=299/, 'las peticiones de datos no gastan el cupo del HTML');
});

/* ── N5: comillas ───────────────────────────────────────────────────────── */

test('N5: textoPlano cambia las comillas rectas por tipográficas', () => {
  assert.equal(dp.textoPlano('Dijo "hola" y l\'otro'), 'Dijo “hola” y l’otro');
  const malo = dp.textoPlano('x" onmouseover="alert(1)');
  assert.ok(!/["']/.test(malo), malo);
  assert.equal(dp.textoPlano("a' onfocus='b"), 'a’ onfocus=’b');
});

test('N5: urlAbs devuelve la URL normalizada, con las comillas codificadas', () => {
  assert.equal(dp.urlAbs('https://a.co/x" onfocus="y'), 'https://a.co/x%22%20onfocus=%22y');
  assert.equal(dp.urlAbs("https://a.co/x'y?q='"), 'https://a.co/x%27y?q=%27');
  assert.equal(dp.urlAbs('https://a" onfocus="x'), null, 'host ilegible: fuera');
  assert.equal(dp.urlAbs('javascript:alert(1)'), null);
  assert.equal(dp.urlAbs(' https://gestek.co/feria '), 'https://gestek.co/feria');
  for (const u of ['https://a.co/x"y', "https://a.co/'", 'https://a.co/<b>']) assert.ok(!/["'<>]/.test(dp.urlAbs(u)), u);
});

/* ── N6 y la fuga por navegación ────────────────────────────────────────── */

test('N6: el contrato y el prompt dicen que no hay ventanas ni submit', () => {
  const { CONTRATO_V2 } = require('../lib/contratoPagina.js');
  const { promptPagina } = require('../lib/promptPagina.js');
  assert.match(CONTRATO_V2, /no hay `allow-popups`/);
  assert.match(CONTRATO_V2, /no el evento `submit`/);
  assert.match(CONTRATO_V2, /navegar el propio marco/);
  const { prompt } = promptPagina({ evento: EJEMPLO_EVENTO });
  assert.match(prompt, /no hay ventanas emergentes/);
  assert.match(prompt, /no el evento `submit`/);
});

const navega = (js) => revisarHtml(`<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><script>${js}</script></body></html>`, {})
  .errores.some(e => /navegar su marco/.test(e));

test('revisarHtml: navegar el marco o abrir ventanas con URL externa o construida es ERROR', () => {
  for (const js of [
    'location.href = "https://malo.co/?d=" + nombre;',
    "location = 'https://malo.co';",
    'window.location = url;',
    'document.location.href = u',
    'location.search = "?d=" + x;',
    'location["href"] = u;',
    'location.assign(u);',
    'window.location.replace("https://malo.co");',
    "window.open('https://malo.co/?d=' + d);",
    'self.open(u)',
    'location.href = "#a" + x;',
  ]) assert.ok(navega(js), js);
});

test('revisarHtml: sin falsos positivos (anclas, lecturas, campos con «location») y la PLANTILLA pasa', () => {
  for (const js of [
    'location.hash = "#agenda";',
    'location.href = "#boletas";',
    "location.assign('#mapa');",
    'const u = location.href;',
    'if (location.href === x || location.search != y) {}',
    'evento.location = "Bogotá";',
    'pintar(x.location.ciudad);',
    'location.reload();',
    'var mylocation = 3; reopen(1); dialog.open = true;',
  ]) assert.ok(!navega(js), js);
  const r = revisarHtml(PLANTILLA, EJEMPLO_EVENTO);
  assert.equal(r.ok, true, r.errores.join(' | '));
  assert.ok(!r.errores.some(e => /navegar/.test(e)));
});

test('revisarHtml: la detección de navegación es lineal', () => {
  for (const trozo of ['location ', 'window.location.', 'location.href = ', 'window.open(']) {
    const t0 = Date.now();
    revisarHtml(trozo.repeat(Math.floor(290000 / trozo.length)), {});
    assert.ok(Date.now() - t0 < 1000, `${JSON.stringify(trozo)} tardó ${Date.now() - t0} ms`);
  }
});

/* ── N7: Vary: Sec-Fetch-Dest ───────────────────────────────────────────── */

test('N7: pagina-html, pagina-html/vista y el borrador llevan Vary: Sec-Fetch-Dest (HTML y redirección)', async () => {
  sembrar();
  const g = await guardarBorrador();
  const rutas = [
    '/eventos/publicos/slug/feria/pagina-html/p_html',
    '/eventos/publicos/pagina-html/vista',
    `/eventos/publicos/pagina-html/borrador/${tokenDe(g.url_vista_previa)}`,
  ];
  for (const ruta of rutas) {
    for (const dest of ['iframe', 'document']) {
      const r = await api.pedir(ruta, { cabeceras: { 'sec-fetch-dest': dest } });
      assert.equal(r.status, dest === 'iframe' ? 200 : 302, `${ruta} ${dest}`);
      assert.match(String(r.headers.vary || ''), /sec-fetch-dest/i, `${ruta} ${dest} sin Vary`);
    }
  }
});

/* ── N8: un solo permiso para lo que cambia lo que está en el aire ──────── */

test('N8: con «editar página» se guarda y se rechaza; publicar, confirmar y recuperar piden publicar_evento', async () => {
  sembrar();
  base._poner({ event_members: [{ id: 'm1', evento_id: 'e1', user_id: 'u2', status: 'active', custom_permissions: ['editar_pagina_publica'] }] });
  const MIEMBRO = { authorization: 'Bearer tok-u2' };

  const g = await api.pedir('/eventos/e1/paginas/p_html/html/borrador', { metodo: 'PUT', cabeceras: MIEMBRO, cuerpo: { html: html('DEL-MIEMBRO') } });
  assert.equal(g.status, 200, g.texto.slice(0, 300));
  const pub = await api.pedir('/eventos/e1/paginas/p_html/html/publicar', { metodo: 'POST', cabeceras: MIEMBRO, cuerpo: { hash: g.json.borrador.hash } });
  assert.equal(pub.status, 403, 'publicar directo pide publicar_evento');

  await agente.ejecutarTool('u1', 'publicar_pagina_html', { evento_id: 'e1', hash: g.json.borrador.hash }, [], 'claude-oauth');
  const ver = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente', { cabeceras: MIEMBRO });
  assert.equal(ver.status, 200, 'ver la pendiente, sí');
  const conf = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente/confirmar', { metodo: 'POST', cabeceras: MIEMBRO, cuerpo: { hash: g.json.borrador.hash } });
  assert.equal(conf.status, 403, 'confirmar la pendiente pide publicar_evento');
  const rech = await api.pedir('/eventos/e1/paginas/p_html/html/pendiente/rechazar', { metodo: 'POST', cabeceras: MIEMBRO });
  assert.equal(rech.status, 200, 'rechazar no cambia lo publicado');
  assert.equal(filas('publicado')[0].version, 2, 'nada salió al aire');

  /* Quitar la publicada (PATCH) y recuperarla: también publicar_evento. */
  const quitar = await api.pedir('/eventos/e1', { metodo: 'PATCH', cabeceras: MIEMBRO, cuerpo: { paginas: [{ id: 'inicio', nombre: 'Inicio', blocks: [] }] } });
  assert.equal(quitar.status, 403);

  base._tablas.event_members[0].custom_permissions.push('publicar_evento');
  const pub2 = await api.pedir('/eventos/e1/paginas/p_html/html/publicar', { metodo: 'POST', cabeceras: MIEMBRO, cuerpo: { hash: g.json.borrador.hash } });
  assert.equal(pub2.status, 200, pub2.texto.slice(0, 300));
  const quitar2 = await api.pedir('/eventos/e1', { metodo: 'PATCH', cabeceras: MIEMBRO, cuerpo: { paginas: [{ id: 'inicio', nombre: 'Inicio', blocks: [] }] } });
  assert.equal(quitar2.status, 200, quitar2.texto.slice(0, 300));

  const perms = base._tablas.event_members[0].custom_permissions;
  perms.splice(perms.indexOf('publicar_evento'), 1);
  const rec = await api.pedir('/eventos/e1/paginas-html/eliminadas/p_html/restaurar', { metodo: 'POST', cabeceras: MIEMBRO, cuerpo: {} });
  assert.equal(rec.status, 403, 'recuperar pide publicar_evento');
  const recDueño = await api.pedir('/eventos/e1/paginas-html/eliminadas/p_html/restaurar', { metodo: 'POST', cabeceras: DUEÑO, cuerpo: {} });
  assert.equal(recDueño.status, 200, 'el dueño pasa siempre');
  await esperar();
});
