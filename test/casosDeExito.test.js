/* Casos de éxito: las cifras son agregadas y anónimas, y sólo soporte publica.
 * Correr: npm test */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const c = require('../lib/casoExito.js');

const RAIZ = path.join(__dirname, '..');
const leer = (rel) => fs.readFileSync(path.join(RAIZ, rel), 'utf8');

const T = (estado, extra = {}) => ({ estado, precio_pagado: 0, ...extra });

test('cuenta boletas válidas, asistentes y tasa', () => {
  const tickets = [
    T('pagado', { precio_pagado: 100, checked_in_at: '2026-05-01T23:10:00Z' }),
    T('usado', { precio_pagado: 100 }),
    T('pagado', { precio_pagado: 100 }),
    T('pagado', { precio_pagado: 100 }),
    T('invalido', { precio_pagado: 999, checked_in_at: '2026-05-01T23:10:00Z' }),
    T('cancelado'), T('reembolsado'),
  ];
  const m = c.agregarMetricas({ tickets, conteos: { tipos_boleta: 2 } });
  assert.equal(m.boletas_emitidas, 4);
  assert.equal(m.asistentes, 2);
  assert.equal(m.tasa_asistencia, 50);
  assert.equal(m.tipos_boleta, 2);
});

test('sin boletas la tasa es 0 y no hay pico', () => {
  const m = c.agregarMetricas({ tickets: [] });
  assert.equal(m.tasa_asistencia, 0);
  assert.equal(m.pico, null);
});

test('el pico es la hora con más ingresos, en la zona del evento', () => {
  // 23:10Z y 23:50Z = 18:xx en Bogotá; 01:00Z = 20:00 en Bogotá
  const tickets = [
    T('usado', { checked_in_at: '2026-05-01T23:10:00Z' }),
    T('usado', { primer_ingreso_at: '2026-05-01T23:50:00Z' }),
    T('usado', { checked_in_at: '2026-05-02T01:00:00Z' }),
  ];
  assert.deepEqual(c.horaPico(tickets, 'America/Bogota'), { hora: '18:00', ingresos: 2 });
  assert.equal(c.horaPico(tickets, 'zona/inexistente').hora, '18:00');
  assert.equal(c.horaPico(tickets, 'UTC').hora, '23:00');
});

test('el ingreso total sólo sale si se pidió mostrarlo', () => {
  const tickets = [T('pagado', { precio_pagado: 50000 }), T('pagado', { precio_pagado: 30000 }), T('invalido', { precio_pagado: 9 })];
  assert.equal('ingreso_total' in c.agregarMetricas({ tickets }), false);
  assert.equal('ingreso_total' in c.agregarMetricas({ tickets, mostrarIngresos: 'si' }), false);
  assert.equal(c.agregarMetricas({ tickets, mostrarIngresos: true }).ingreso_total, 80000);
});

test('cifras de tarjeta: 2–3 números, porcentaje con formato', () => {
  const m = c.agregarMetricas({ tickets: [T('usado'), T('pagado')] });
  const cifras = c.cifrasDeTarjeta(m);
  assert.deepEqual(cifras.map(x => x.etiqueta), ['Asistentes', 'Boletas', 'Tasa de asistencia']);
  assert.equal(cifras[2].formato, 'porcentaje');
});

test('funciones usadas: sólo los módulos con datos', () => {
  const metricas = c.agregarMetricas({ tickets: [T('usado')], conteos: { actividades: 3, expositores: 2 } });
  const f = c.funcionesUsadas({
    metricas, conteos: { rueda: 1, invitaciones: 1, campos_formulario: 2 }, page_json: { wallet: { diseno: 1 } },
  });
  assert.deepEqual(f, ['Boletería', 'Check-in con QR', 'Agenda', 'Acreditación y escarapelas',
    'Rueda de negocios', 'Stands', 'Invitaciones privadas', 'Formulario de registro']);
  assert.deepEqual(c.funcionesUsadas({ metricas: c.agregarMetricas({ tickets: [] }) }), []);
});

test('terminado: fecha_fin, si no fecha_inicio, o estado finalizado', () => {
  const ahora = new Date('2026-06-01T00:00:00Z');
  assert.equal(c.eventoTerminado({ fecha_fin: '2026-05-01T00:00:00Z' }, ahora), true);
  assert.equal(c.eventoTerminado({ fecha_inicio: '2026-05-01T00:00:00Z', fecha_fin: '2026-07-01T00:00:00Z' }, ahora), false);
  assert.equal(c.eventoTerminado({ fecha_inicio: '2026-05-01T00:00:00Z' }, ahora), true);
  assert.equal(c.eventoTerminado({ estado: 'finalizado', fecha_fin: '2026-07-01T00:00:00Z' }, ahora), true);
  assert.equal(c.estaPublicado({ fecha_fin: '2026-05-01T00:00:00Z', page_json: { caso_exito: { publicado: 'true' } } }, ahora), false);
  assert.equal(c.estaPublicado({ fecha_fin: '2026-05-01T00:00:00Z', page_json: { caso_exito: { publicado: true } } }, ahora), true);
});

test('redes: sólo http(s), sin ocultos', () => {
  const paginas = [{ blocks: [
    { type: 'redes', data: { items: [{ tipo: 'instagram', url: 'https://ig.com/x' }, { tipo: 'x', url: 'javascript:1' }] } },
    { type: 'redes', data: { oculto: true, items: [{ tipo: 'tiktok', url: 'https://tt.com/y' }] } },
  ] }];
  assert.deepEqual(c.redesDe(paginas), [{ tipo: 'instagram', url: 'https://ig.com/x' }]);
  assert.deepEqual(c.redesDe(null), []);
});

test('sanearCaso recorta y limita', () => {
  const r = c.sanearCaso({
    publicado: true, titulo: '  Hola  ', resumen: 'x'.repeat(5000), mostrar_ingresos: 'si',
    destacar: ['a', 5, '  ', ...Array.from({ length: 12 }, (_, i) => 'y'.repeat(200) + i)],
  });
  assert.equal(r.titulo, 'Hola');
  assert.equal(r.resumen.length, 2000);
  assert.equal(r.mostrar_ingresos, false);
  assert.equal(r.destacar.length, 8);
  assert.ok(r.destacar.every(x => x.length <= 120));
  assert.equal(c.sanearCaso(null).publicado, false);
});

test('el PUT del caso exige soporte', () => {
  const src = leer('routes/eventos.js');
  const i = src.indexOf("router.put('/:id/caso-exito'");
  assert.ok(i > 0);
  const cuerpo = src.slice(i, i + 700);
  assert.match(cuerpo, /esSoporteDeEventos\(req\.user\.id\)/);
  assert.match(cuerpo, /403/);
});

test('las rutas públicas de casos no piden datos de personas', () => {
  const src = leer('routes/eventos.publicos.js');
  const ini = src.indexOf('── Casos de éxito');
  const fin = src.indexOf('/* GET /eventos/publicos/ticket/:codigo');
  assert.ok(ini > 0 && fin > ini);
  const bloque = src.slice(ini, fin);
  for (const prohibido of [/guest_/, /\bemail\b/, /contacto_email/, /\btelefono\b/, /owner_id/, /\bcodigo\b/, /qr_token/]) {
    assert.doesNotMatch(bloque, prohibido);
  }
  assert.match(bloque, /public, max-age=300/);
});

test('destacado y orden se sanean', () => {
  const r = c.sanearCaso({ destacado: true, orden: '3.7' });
  assert.equal(r.destacado, true);
  assert.equal(r.orden, 3);
  assert.equal(c.sanearCaso({ destacado: 'si', orden: -5 }).destacado, false);
  assert.equal(c.sanearCaso({ orden: -5 }).orden, 0);
  assert.equal(c.sanearCaso({ orden: 99999 }).orden, 999);
  assert.equal(c.sanearCaso({ orden: 'abc' }).orden, 0);
  assert.equal(c.sanearCaso(null).destacado, false);
});

test('elegirDestacados: sólo destacados, por orden, máximo 4', () => {
  const caso = (id, destacado, orden) => ({ id, caso_exito: { destacado, orden } });
  const lista = [caso('a', true, 5), caso('b', false, 0), caso('c', true, 1), caso('d', true, 1),
    caso('e', true, 9), caso('f', true, 2), caso('g', true, 0)];
  assert.deepEqual(c.elegirDestacados(lista).map(x => x.id), ['g', 'c', 'd', 'f']);
  assert.deepEqual(c.elegirDestacados([caso('x', false, 0)]), []);
  assert.deepEqual(c.elegirDestacados(null), []);
});

test('la ruta del listado soporta ?destacados=1 sin exponer el id', () => {
  const src = leer('routes/eventos.publicos.js');
  assert.match(src, /req\.query\.destacados === '1'/);
  assert.match(src, /elegirDestacados/);
  assert.match(src, /casos: casos\.map\(\(\{ id, \.\.\.resto \}\) => resto\)/);
});
