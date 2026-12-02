'use strict';
/* Página propia en HTML: aislada, con puente a GESTEK, y con su prompt (v2). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {
  fallaPaginaHtml, inyectarPuente, documentoVistaPrevia, sinHtml, cabecerasPagina, MAX_HTML,
} = require('../lib/paginaHtml.js');
const { fallaPaginas } = require('../lib/bloquesLanding.js');
const { promptPagina } = require('../lib/promptPagina.js');

test('una página html dentro de `paginas` ya no lleva HTML: sólo id y nombre', () => {
  assert.equal(fallaPaginaHtml({ modo: 'html', id: 'p_1', nombre: 'Inicio', version: 0 }), null);
  assert.equal(fallaPaginaHtml({ modo: 'html', nombre: 'Inicio' }), null);
  assert.match(fallaPaginaHtml({ modo: 'html', id: 'x'.repeat(65) }), /id/);
  assert.match(fallaPaginaHtml({ modo: 'html', nombre: 5 }), /nombre/);
  assert.equal(fallaPaginaHtml({ blocks: [] }), null);
  assert.equal(fallaPaginas([{ id: 'p_1', nombre: 'Inicio', modo: 'html', version: 2 }]), null);
  assert.ok(MAX_HTML === 300000);
});

test('el puente y los datos van dentro del <head>, y un </script> en los datos no rompe nada', () => {
  const doc = inyectarPuente('<!doctype html><html><head><title>t</title></head><body>x</body></html>',
    { titulo: 'Feria </script><script>alert(1)</script>' });
  assert.match(doc, /<head><script>window\.GESTEK=\{"version":2,"evento":/);
  assert.doesNotMatch(doc, /<\/script><script>alert\(1\)/);
  assert.match(doc, /data-gestek/);
  assert.match(inyectarPuente('<p>sin head</p>', {}), /^<script>window\.GESTEK/);
});

test('la página se sirve aislada y sólo GESTEK la puede enmarcar', () => {
  const h = {}; const res = { removeHeader: (k) => { h[k] = undefined; }, setHeader: (k, v) => { h[k] = v; } };
  cabecerasPagina(res, ['https://gestek.co']);
  assert.match(h['Content-Security-Policy'], /^sandbox allow-scripts/);
  assert.doesNotMatch(h['Content-Security-Policy'], /allow-same-origin/);
  assert.match(h['Content-Security-Policy'], /frame-ancestors 'self' https:\/\/gestek\.co/);
});

test('la vista previa del editor sólo acepta el HTML de los orígenes de GESTEK', () => {
  const doc = documentoVistaPrevia(['https://gestek.co']);
  assert.match(doc, /permitidos\.indexOf\(e\.origin\) === -1/);
  assert.match(doc, /\["https:\/\/gestek\.co"\]/);
  assert.doesNotMatch(doc, /vista_previa/, 'NR2: la vista previa no se delata a la página');
});

test('la respuesta pública de la landing no lleva HTML (ni heredado, ni borrador, ni historial)', () => {
  const p = sinHtml([
    { id: 'a', modo: 'html', html: '<p>pesado</p>', html_borrador: '<p>secreto</p>', historial: ['x'] },
    { id: 'b', modo: 'html', version: 0 },
    { id: 'c', modo: 'html', version: 3 },
    { blocks: [] },
  ]);
  assert.equal(p[0].html, undefined);
  assert.equal(p[0].html_borrador, undefined);
  assert.equal(p[0].historial, undefined);
  assert.equal(p[0].tiene_html, true);
  assert.equal(p[1].tiene_html, false);
  assert.equal(p[2].tiene_html, true);
  const rutas = fs.readFileSync(require.resolve('../routes/eventos.publicos.js'), 'utf8');
  assert.match(rutas, /evento\.paginas = sinHtml\(evento\.paginas\);/);
  assert.match(rutas, /router\.get\('\/slug\/:slug\/pagina-html\/:pagina'/);
});

test('el prompt v2 lleva el contrato, el flujo MCP y el resumen del evento', () => {
  const { prompt, faltantes } = promptPagina({
    evento: {
      titulo: 'Feria Tolima', fecha_inicio: '2026-12-05T14:00:00Z', marca: { color_primario: '#0a7' },
      boletas: [{ id: 'abc-123', nombre: 'General', precio_formateado: 'Gratis', estado: 'disponible' }],
      agenda: [], speakers: [], expositores: [], url_publica: 'https://gestek.co/explorar/feria',
    },
  });
  assert.match(prompt, /Boleta `abc-123` · General · Gratis · disponible/);
  assert.match(prompt, /ver_contrato_pagina/);
  assert.match(prompt, /guardar_pagina_html/);
  assert.match(prompt, /publicar_pagina_html/);
  assert.match(prompt, /Nunca publiques sin la confirmación explícita/);
  assert.match(prompt, /GESTEK\.registrar/);
  assert.match(prompt, /data-gestek="registrar"/);
  assert.ok(faltantes.some(f => /portada/.test(f)));
});
