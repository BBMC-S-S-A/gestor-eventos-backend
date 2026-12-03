'use strict';

/* Página IA, ronda 6 (revisión adversaria 5):
 *  - N1: el lienzo es laxo. No rechaza lo que el editor produce (data del tipo
 *    anterior en un elemento «bloque», URL sin esquema); sólo lo peligroso
 *    (código libre sin acotar, javascript:/data:/vbscript:, //otra.web).
 *    El lienzo inactivo sólo se mira por código libre y URL peligrosas.
 *  - N2: un tipo de bloque igual a una clave del prototipo no pasa.
 *  - registrar_stand con sus campos del editor, y el bloque «Lienzo libre».
 *  - N3: el tipo url del catálogo tampoco acepta // ni /\.
 *  - N4: valueOf y ownerDocument en «mirar dónde está».
 *  - Todos los BLOCKS.defaults del frontend hermano pasan fallaPaginas. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { fallaPaginas, fallaValor, fallaUrlLienzo, bloquesCodigoCambiados, bloqueDeSeccion, catalogoPublico } = require('../lib/bloquesLanding.js');
const { revisarHtml } = require('../lib/paginaHtml.js');
const { PLANTILLA, EJEMPLO_EVENTO } = require('../lib/contratoPagina.js');

const lienzo = (...elementos) => [{ nombre: 'Inicio', modo: 'lienzo', blocks: [], canvas: { alto: 900, elementos } }];
const inactivo = (...elementos) => [{ nombre: 'Inicio', blocks: [], canvas: { alto: 900, elementos } }];
const enBloques = (...blocks) => [{ nombre: 'Inicio', blocks }];

/* ── N1 ──────────────────────────────────────────────────────────────────── */

test('N1: un elemento «bloque» conserva el data del tipo anterior y se guarda', () => {
  /* hero→agenda, speakers→faq, faq→hero, mapa→speakers (CanvasEditor, updateEl). */
  for (const [bloque, data] of [
    ['agenda', { titulo: 'x', imagen: 'https://a.co/i.png', cta_texto: 'Ir', cta_url: '#boletas' }],
    ['faq', { titulo: 'x', items: [{ nombre: 'Ana', cargo: 'CEO', foto: '' }] }],
    ['hero', { titulo: 'x', items: [{ q: '¿?', a: 'sí' }] }],
    ['speakers', { titulo: 'x', direccion: 'Calle 1' }],
  ]) {
    assert.equal(fallaPaginas(lienzo({ id: 'e', type: 'bloque', x: 0, y: 0, w: 1, h: 1, z: 1, props: { bloque, data } })), null, bloque);
  }
});

test('N1: URL sin esquema que el editor deja escribir pasan; las peligrosas no', () => {
  for (const [type, props] of [
    ['video', { url: 'youtu.be/abc' }],
    ['video', { url: 'youtube.com/watch?v=abc' }],
    ['video', { url: 'www.youtube.com/watch?v=abc' }],
    ['boton', { texto: 'x', link: 'www.misitio.com' }],
    ['boton', { texto: 'x', link: 'wa.me/57300' }],
    ['boton', { texto: 'x', link: 'boletas' }],
    ['boton', { texto: 'x', link: 'www.misitio.com:8080/x' }],
    ['imagen', { url: 'img/a.png' }],
    ['boton', { texto: 'Info: aquí', link: '#x', linkTexto: 'Nota: algo' }],
  ]) assert.equal(fallaPaginas(lienzo({ id: 'e', type, props })), null, JSON.stringify(props));

  for (const malo of ['javascript:alert(1)', 'JAVASCRIPT:x', ' java\tscript:x', 'data:text/html,<script>', 'vbscript:x',
    'file:///etc/passwd', 'ftp://x', 'chrome:x', '//malo.co', '/\\malo.co', '\\\\malo.co', '\\/malo.co', ' //malo.co']) {
    assert.ok(fallaUrlLienzo('link', malo), malo);
    assert.match(fallaPaginas(lienzo({ id: 'e', type: 'boton', props: { link: malo } })) || '', /«link»/, malo);
  }
});

test('N1: las URL peligrosas se buscan también dentro de props.data, en listas y objetos', () => {
  const b = (data) => lienzo({ id: 'e', type: 'bloque', props: { bloque: 'hero', data } });
  assert.match(fallaPaginas(b({ imagen: 'javascript:x' })), /«imagen»/);
  assert.match(fallaPaginas(b({ urls: ['https://a.co', 'data:x'] })), /«urls»/);
  assert.match(fallaPaginas(b({ items: [{ tipo: 'ig', url: 'vbscript:x' }] })), /«url»/);
  assert.match(fallaPaginas(b({ a: { b: { href: '//malo.co' } } })), /«href»/);
  /* No-texto en una clave de enlace: no es un enlace, se ignora. */
  assert.equal(fallaPaginas(b({ imagen: { ancho: 3 }, url: 5, link: true })), null);
});

test('N1: el código libre del lienzo sigue acotado y cuenta como cambio', () => {
  const cod = (html) => ({ id: 'c1', type: 'bloque', props: { bloque: 'codigo', data: { html } } });
  assert.equal(fallaPaginas(lienzo(cod('<p>hola</p>'))), null);
  assert.match(fallaPaginas(lienzo(cod('x'.repeat(100001)))), /100000/);
  assert.match(fallaPaginas(lienzo(cod({ a: 1 }))), /texto/);
  /* Inactivo: también. */
  assert.match(fallaPaginas(inactivo(cod('x'.repeat(100001)))), /100000/);
});

test('N1: el lienzo inactivo no se valida por forma, sólo código libre y URL peligrosas', () => {
  assert.equal(fallaPaginas(inactivo(
    { id: 1, type: 'raro', x: 'a', props: { texto: 'x' } },
    { type: 'bloque', props: { bloque: 'inventado', data: { loQueSea: 1 } } },
    { type: 'bloque' },
    'no-objeto',
  )), null);
  assert.equal(fallaPaginas([{ nombre: 'I', blocks: [], canvas: { alto: 'x', elementos: {} } }]), null);
  assert.equal(fallaPaginas([{ nombre: 'I', blocks: [], canvas: 'x' }]), null);
  assert.match(fallaPaginas(inactivo({ type: 'raro', props: { src: 'javascript:x' } })), /«src»/);
  /* Al aire, la forma sí cuenta. */
  assert.match(fallaPaginas(lienzo({ type: 'raro', props: {} })), /no es un tipo de elemento/);
});

/* ── N2 ──────────────────────────────────────────────────────────────────── */

const PROTO = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf', 'isPrototypeOf'];

test('N2: un tipo de bloque igual a una clave del prototipo se rechaza (blocks y lienzo)', () => {
  for (const t of PROTO) {
    assert.match(fallaPaginas(enBloques({ id: 'b', type: t, data: {} })) || '', /no es un tipo de bloque/, `blocks ${t}`);
    assert.match(fallaPaginas(lienzo({ id: 'e', type: 'bloque', props: { bloque: t } })) || '', /no es un tipo de bloque/, `lienzo ${t}`);
    assert.match(fallaPaginas(lienzo({ id: 'e', type: t, props: {} })) || '', /no es un tipo de elemento/, `elemento ${t}`);
  }
  /* Un lienzo no se anida en un elemento «bloque». */
  assert.match(fallaPaginas(lienzo({ id: 'e', type: 'bloque', props: { bloque: 'lienzo' } })), /no es un tipo de bloque/);
});

test('N2: un campo del prototipo no pasa por campo del bloque', () => {
  for (const k of ['constructor', 'toString', 'hasOwnProperty']) {
    assert.match(fallaPaginas(enBloques({ id: 'b', type: 'hero', data: { [k]: 'x' } })) || '', /no es un campo suyo/, k);
    assert.match(fallaPaginas(enBloques({ id: 'b', type: 'faq', data: { items: [{ q: 'a', [k]: 'x' }] } })) || '', /no es un campo suyo/, k);
  }
  /* __proto__ como clave propia (JSON.parse la crea así). */
  const conProto = JSON.parse('{"id":"b","type":"hero","data":{"__proto__":{"x":1}}}');
  assert.match(fallaPaginas(enBloques(conProto)), /no es un campo suyo/);
});

test('N2: el alias del embed no encuentra nada en el prototipo', () => {
  const pags = enBloques({ id: 'b', type: 'hero', data: {} });
  for (const t of PROTO) assert.equal(bloqueDeSeccion(pags, t), null, t);
});

/* ── Preexistentes: registrar_stand y el bloque «Lienzo libre» ──────────── */

test('registrar_stand acepta los campos de su editor', () => {
  assert.equal(fallaPaginas(enBloques({ id: 'b', type: 'registrar_stand', data: {
    titulo: '¿Quieres un stand?', subtitulo: 'Registra tu empresa.',
    beneficios: ['Apareces en el mapa', 'Das puntos'], texto_boton: 'Registrar mi stand', url: '',
  } })), null);
  assert.equal(fallaPaginas(enBloques({ id: 'b', type: 'registrar_stand', data: { url: '#boletas' } })), null);
  assert.match(fallaPaginas(enBloques({ id: 'b', type: 'registrar_stand', data: { url: 'javascript:x' } })), /no puede ser/);
  for (const u of ['boletas', 'www.miempresa.com/contacto', 'wa.me/57300']) assert.equal(fallaPaginas(enBloques({ id: 'b', type: 'registrar_stand', data: { url: u } })), null, u);
  assert.match(fallaPaginas(enBloques({ id: 'b', type: 'registrar_stand', data: { beneficios: [1] } })), /sólo admite texto/);
  assert.ok(catalogoPublico().find(b => b.type === 'registrar_stand').campos.some(c => c.nombre === 'beneficios'));
});

test('el bloque «Lienzo libre» de la paleta se acepta y su lienzo se valida', () => {
  assert.equal(fallaPaginas(enBloques({ id: 'l', type: 'lienzo', data: { canvas: { alto: 620, elementos: [] } } })), null);
  assert.equal(fallaPaginas(enBloques({ id: 'l', type: 'lienzo', data: { oculto: false, canvas: { alto: 620, elementos: [
    { id: 'a', type: 'boton', x: 1, y: 1, w: 1, h: 1, z: 1, props: { texto: 'x', link: 'wa.me/57' } },
    { id: 'b', type: 'bloque', props: { bloque: 'agenda', data: { imagen: '' } } },
  ] } } })), null);
  assert.equal(fallaPaginas(enBloques({ id: 'l', type: 'lienzo', data: {} })), null);
  assert.match(fallaPaginas(enBloques({ id: 'l', type: 'lienzo', data: { canvas: { elementos: [{ type: 'boton', props: { link: 'javascript:x' } }] } } })), /«link»/);
  assert.match(fallaPaginas(enBloques({ id: 'l', type: 'lienzo', data: { canvas: { elementos: [{ type: 'bloque', props: { bloque: 'constructor' } }] } } })), /no es un tipo de bloque/);
  assert.match(fallaPaginas(enBloques({ id: 'l', type: 'lienzo', data: [] })), /data tiene que ser un objeto/);
  assert.match(fallaPaginas(enBloques({ id: 'l', type: 'lienzo', extra: 1, data: {} })), /no va en un bloque/);
  /* No sale en el catálogo de campos: no tiene campos que rellenar. */
  assert.ok(!catalogoPublico().some(b => b.type === 'lienzo'));
});

test('el código libre dentro de una sección «Lienzo libre» cuenta en bloquesCodigoCambiados', () => {
  const sec = (id, html, elId = 'c1') => enBloques({ id, type: 'lienzo', data: { canvas: { elementos: [
    { id: elId, type: 'bloque', props: { bloque: 'codigo', data: { html } } },
  ] } } });
  assert.deepEqual(bloquesCodigoCambiados([], sec('l1', '<p>a</p>')).map(c => c.motivo), ['nuevo']);
  assert.deepEqual(bloquesCodigoCambiados(sec('l1', '<p>a</p>'), sec('l1', '<p>a</p>')), []);
  assert.deepEqual(bloquesCodigoCambiados(sec('l1', '<p>a</p>'), sec('l1', '<p>b</p>')).map(c => c.motivo), ['modificado']);
  /* Otra sección lienzo con el mismo id de elemento es otro código. */
  assert.deepEqual(bloquesCodigoCambiados(sec('l1', '<p>a</p>'), sec('l2', '<p>a</p>')).map(c => c.motivo), ['nuevo']);
  /* El mismo id de elemento en el lienzo de la página tampoco es el mismo. */
  const dePagina = lienzo({ id: 'c1', type: 'bloque', props: { bloque: 'codigo', data: { html: '<p>a</p>' } } });
  assert.equal(bloquesCodigoCambiados(dePagina, sec('l1', '<p>a</p>')).length, 1);
  /* Sin id de sección: nuevo siempre. */
  const sinId = [{ nombre: 'I', blocks: [{ type: 'lienzo', data: { canvas: { elementos: [{ id: 'c1', type: 'bloque', props: { bloque: 'codigo', data: { html: 'a' } } }] } } }] }];
  assert.equal(bloquesCodigoCambiados(sinId, sinId).length, 1);
});

/* ── N3 ──────────────────────────────────────────────────────────────────── */

test('N3: el tipo url del catálogo rechaza // y /\\ al principio', () => {
  const def = { tipo: 'url' };
  for (const malo of ['//malo.co', '/\\malo.co', '//', 'javascript:x']) assert.ok(fallaValor('url', def, malo), malo);
  for (const bueno of ['/eventos/x', '/', '#boletas', 'https://a.co', 'http://a.co/x', '']) assert.equal(fallaValor('url', def, bueno), null, bueno);
  assert.match(fallaPaginas(enBloques({ id: 'b', type: 'cta', data: { url: '//malo.co' } })), /no puede ser/);
  // P1: el tipo url del catálogo acepta lo mismo que el lienzo y el render.
  for (const u of ['youtu.be/abc', 'www.x.com', 'mailto:a@b.co', 'tel:+57300', 'wa.me/57300']) assert.equal(fallaValor('url', def, u), null, u);
  for (const u of ['data:text/html,x', 'vbscript:x', ' JaVa\tscript:x']) assert.ok(fallaValor('url', def, u), u);
});

/* ── N4 ──────────────────────────────────────────────────────────────────── */

const doc = (js) => `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><button data-gestek="registrar">Ir</button><script>${js}</script></body></html>`;
const miraDonde = (js) => revisarHtml(doc(js), {}).errores.some(e => /mirar dónde está/.test(e));

test('N4: valueOf y ownerDocument cuentan como mirar dónde está', () => {
  for (const js of [
    'if(location.valueOf().pathname.length>40)x()',
    'var {pathname:p}=window.location.valueOf();',
    'if(document.currentScript.ownerDocument.URL)x()',
    'if(el.ownerDocument.location.pathname)x()',
    'enviar(document.currentScript.ownerDocument.location)',
    'var u = el.ownerDocument.documentURI;',
  ]) assert.ok(miraDonde(js), js);
  for (const js of [
    'if (el.ownerDocument.location.hash === "#a") x();',
    'var d = el.ownerDocument; d.body.appendChild(n);',
    'var n = precio.valueOf();',
    'location.hash = "#boletas";',
  ]) assert.ok(!miraDonde(js), js);
  const r = revisarHtml(PLANTILLA, EJEMPLO_EVENTO);
  assert.equal(r.ok, true, r.errores.join(' | '));
  assert.deepEqual(r.avisos, []);
});

/* ── Todo lo que el editor del frontend hermano crea por defecto ────────── */

const FRONTEND = process.env.GESTEK_FRONTEND_DIR || path.resolve(__dirname, '../../gestor-eventos-frontend');
const ESBUILD = path.join(FRONTEND, 'node_modules', 'esbuild');
const EDITOR = path.join(FRONTEND, 'src', 'pages', 'events', 'editor');
const hayFrontend = fs.existsSync(path.join(EDITOR, 'blocks.jsx')) && fs.existsSync(ESBUILD);

function cargarFrontend() {
  const esbuild = require(ESBUILD);
  const exporta = [`export { BLOCKS } from './blocks.jsx';`];
  if (fs.existsSync(path.join(EDITOR, 'templates.jsx'))) exporta.push(`export { TEMPLATES } from './templates.jsx';`);
  if (fs.existsSync(path.join(EDITOR, 'canvas', 'elementos.jsx'))) exporta.push(`export { ELEMENTOS } from './canvas/elementos.jsx';`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gestek-bloques-'));
  const out = path.join(dir, 'frontend.cjs');
  esbuild.buildSync({
    stdin: { contents: exporta.join('\n'), resolveDir: EDITOR, loader: 'jsx' },
    bundle: true, platform: 'node', format: 'cjs', outfile: out, jsx: 'automatic', logLevel: 'error',
    loader: { '.js': 'jsx', '.css': 'empty', '.svg': 'empty', '.png': 'empty', '.jpg': 'empty', '.jpeg': 'empty', '.webp': 'empty', '.gif': 'empty' },
    define: { 'import.meta.env': '{}' },
  });
  /* El cliente de supabase avisa por consola al cargarse sin .env. */
  const warn = console.warn;
  console.warn = () => {};
  try { return require(out); } finally { console.warn = warn; fs.rmSync(dir, { recursive: true, force: true }); }
}

test('todos los BLOCKS.defaults del frontend (y sus plantillas y elementos) pasan fallaPaginas', { skip: hayFrontend ? false : `no está el frontend hermano en ${FRONTEND}` }, () => {
  const { BLOCKS, TEMPLATES, ELEMENTOS } = cargarFrontend();
  const tipos = Object.keys(BLOCKS);
  assert.ok(tipos.length > 10, 'el frontend no exporta BLOCKS');
  const fallos = [];
  for (const type of tipos) {
    const data = structuredClone(BLOCKS[type].defaults || {});
    const f1 = fallaPaginas(enBloques({ id: 'b', type, data }));
    const f2 = fallaPaginas(lienzo({ id: 'e', type: 'bloque', x: 0, y: 0, w: 1, h: 1, z: 1, props: { bloque: type, data } }));
    if (f1) fallos.push(`${type} (bloques): ${f1}`);
    if (f2) fallos.push(`${type} (lienzo): ${f2}`);
  }
  /* El «Lienzo libre» de la paleta (ExperienceBuilder, addBlock). */
  const fl = fallaPaginas(enBloques({ id: 'l', type: 'lienzo', data: { canvas: { alto: 620, elementos: [] } } }));
  if (fl) fallos.push(`lienzo: ${fl}`);
  for (const t of TEMPLATES || []) {
    const f = fallaPaginas(t.pages);
    if (f) fallos.push(`plantilla ${t.key}: ${f}`);
  }
  if (ELEMENTOS) {
    const els = Object.entries(ELEMENTOS).map(([type, d], i) => ({ id: `e${i}`, type, x: 0, y: 0, w: d.defaults?.w, h: d.defaults?.h, z: i, props: structuredClone(d.defaults?.props || {}) }));
    const f = fallaPaginas(lienzo(...els));
    if (f) fallos.push(`elementos: ${f}`);
  }
  assert.deepEqual(fallos, []);
});
