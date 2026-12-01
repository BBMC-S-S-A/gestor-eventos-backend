'use strict';
/* Página propia en HTML: aislada, con puente a GESTEK, y con su prompt. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {
  fallaPaginaHtml, documentoPagina, documentoVistaPrevia, sinHtml, datosPublicos, cabecerasPagina, MAX_HTML,
} = require('../lib/paginaHtml.js');
const { fallaPaginas } = require('../lib/bloquesLanding.js');
const { promptPagina } = require('../lib/promptPagina.js');

test('una página de HTML propio se valida: con HTML y sin pasarse del tope', () => {
  assert.equal(fallaPaginaHtml({ modo: 'html', html: '<h1>Hola</h1>' }), null);
  assert.match(fallaPaginaHtml({ modo: 'html', html: '' }), /no trae HTML/);
  assert.match(fallaPaginaHtml({ modo: 'html', html: 'x'.repeat(MAX_HTML + 1) }), /máximo/);
  assert.equal(fallaPaginaHtml({ blocks: [] }), null);
  assert.equal(fallaPaginas([{ nombre: 'Inicio', modo: 'html', html: '<p>ok</p>', blocks: [] }]), null);
  assert.match(fallaPaginas([{ modo: 'html', html: 5 }]), /no trae HTML/);
});

test('el puente y los datos van dentro del <head>, y un </script> en los datos no rompe nada', () => {
  const doc = documentoPagina('<!doctype html><html><head><title>t</title></head><body>x</body></html>',
    { titulo: 'Feria </script><script>alert(1)</script>' });
  assert.match(doc, /<head><script>window\.GESTEK=\{evento:/);
  assert.doesNotMatch(doc, /<\/script><script>alert\(1\)/);
  assert.match(doc, /data-gestek/);
  assert.match(documentoPagina('<p>sin head</p>', {}), /^<script>window\.GESTEK/);
});

test('la página se sirve aislada y sólo GESTEK la puede enmarcar', () => {
  const h = {}; const res = { removeHeader: (k) => { h[k] = undefined; }, setHeader: (k, v) => { h[k] = v; } };
  cabecerasPagina(res, ['https://gestek.co']);
  assert.match(h['Content-Security-Policy'], /^sandbox allow-scripts/);
  assert.doesNotMatch(h['Content-Security-Policy'], /allow-same-origin/);
  assert.match(h['Content-Security-Policy'], /frame-ancestors 'self' https:\/\/gestek\.co/);
});

test('la vista previa sólo acepta el HTML de los orígenes de GESTEK', () => {
  const doc = documentoVistaPrevia(['https://gestek.co']);
  assert.match(doc, /permitidos\.indexOf\(e\.origin\) === -1/);
  assert.match(doc, /\["https:\/\/gestek\.co"\]/);
});

test('la respuesta pública de la landing no lleva el HTML', () => {
  const p = sinHtml([{ modo: 'html', html: '<p>pesado</p>' }, { blocks: [] }]);
  assert.equal(p[0].html, undefined);
  assert.equal(p[0].tiene_html, true);
  const rutas = fs.readFileSync(require.resolve('../routes/eventos.publicos.js'), 'utf8');
  assert.match(rutas, /evento\.paginas = sinHtml\(evento\.paginas\);/);
  assert.match(rutas, /router\.get\('\/slug\/:slug\/pagina-html\/:pagina'/);
});

test('el HTML largo no se corta al guardar', () => {
  const sec = fs.readFileSync(require.resolve('../config/security.js'), 'utf8');
  assert.match(sec, /sanitizeInput\(v, k === 'html' \? 300000 : 50000\)/);
});

test('la página sólo recibe boletas públicas y datos públicos', () => {
  const d = datosPublicos({ id: 'e', slug: 's', titulo: 'T', owner_id: 'secreto' },
    [{ id: 'b1', nombre: 'General', precio: 0, cupo: 1, vendidos: 1 }]);
  assert.equal(d.owner_id, undefined);
  assert.equal(d.boletas[0].agotada, true);
});

test('el prompt explica qué NO construir, el puente y los ids de las boletas', () => {
  const { prompt, faltantes } = promptPagina({
    evento: { titulo: 'Feria Tolima', fecha_inicio: '2026-12-05T14:00:00Z', branding: { primary: '#0a7' } },
    boletas: [{ id: 'abc-123', nombre: 'General', precio: 0 }],
    urlPublica: 'https://gestek.co/explorar/feria',
  });
  assert.match(prompt, /NO hagas/);
  assert.match(prompt, /data-gestek="registrar" data-boleta="ID_DE_LA_BOLETA"/);
  assert.match(prompt, /id `abc-123` · General · Gratis/);
  assert.match(prompt, /guardar_pagina_html/);
  assert.ok(faltantes.some(f => /portada/.test(f)));
});
