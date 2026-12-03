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

test('cifras de tarjeta: si hay curadas, son las curadas y no las de las boletas', () => {
  const m = c.agregarMetricas({ tickets: [T('usado'), T('pagado')] });
  const curadas = [
    { valor: 'Más de 5.000', etiqueta: 'asistentes' }, { valor: 'Más de 70', etiqueta: 'actividades' },
    { valor: 'Más de 30', etiqueta: 'ponentes' }, { valor: 'Más de 100', etiqueta: 'citas' },
  ];
  const cifras = c.cifrasDeTarjeta(m, curadas);
  assert.deepEqual(cifras, curadas.slice(0, 3));
  assert.ok(cifras.every(x => typeof x.valor === 'string' && !x.formato));
  /* Sin curadas (o inservibles) se queda como antes. */
  assert.deepEqual(c.cifrasDeTarjeta(m, []).map(x => x.etiqueta), ['Asistentes', 'Boletas', 'Tasa de asistencia']);
  assert.deepEqual(c.cifrasDeTarjeta(m, [{ valor: 5, etiqueta: 'x' }, { valor: '', etiqueta: 'y' }]).map(x => x.etiqueta), ['Asistentes', 'Boletas', 'Tasa de asistencia']);
  assert.match(leer('routes/eventos.publicos.js'), /cifrasDeTarjeta\(metricas, caso\.cifras\)/);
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

test('orden se sanea y ya no existe la marca «destacado»', () => {
  const r = c.sanearCaso({ destacado: true, orden: '3.7' });
  assert.equal(r.orden, 3);
  assert.equal('destacado' in r, false);
  assert.equal(c.sanearCaso({ orden: -5 }).orden, 0);
  assert.equal(c.sanearCaso({ orden: 99999 }).orden, 999);
  assert.equal(c.sanearCaso({ orden: 'abc' }).orden, 0);
});

test('ordenarCasos: por orden y, a igualdad, el más reciente primero; no recorta', () => {
  const caso = (id, orden, fecha) => ({ id, fecha_inicio: fecha, caso_exito: { orden } });
  const lista = [caso('a', 5, '2026-01-01'), caso('b', 0, '2026-02-01'), caso('c', 0, '2026-03-01'),
    caso('d', 1, '2026-01-01'), caso('e', 9, '2026-01-01'), caso('f', 2, '2026-01-01')];
  assert.deepEqual(c.ordenarCasos(lista).map(x => x.id), ['c', 'b', 'd', 'f', 'a', 'e']);
  assert.deepEqual(c.ordenarCasos(null), []);
});

test('sanearCaso conserva necesidad, ayuda, cifras y secciones, recortadas', () => {
  const r = c.sanearCaso({
    necesidad: ' hace falta ', ayuda: ['uno', 3, '', 'dos'],
    cifras: [{ valor: 'Más de 5.000', etiqueta: 'asistentes' }, { valor: '', etiqueta: 'x' }, 'no'],
    secciones: [{ titulo: 'Torneos', items: ['a', '', 'b'] }, { titulo: '', items: ['z'] }, { titulo: 'Vacía', items: [] }],
  });
  assert.equal(r.necesidad, 'hace falta');
  assert.deepEqual(r.ayuda, ['uno', 'dos']);
  assert.deepEqual(r.cifras, [{ valor: 'Más de 5.000', etiqueta: 'asistentes' }]);
  assert.deepEqual(r.secciones, [{ titulo: 'Torneos', items: ['a', 'b'] }]);
});

test('la lista de casos es una sola: sin ?destacados y sin exponer el id', () => {
  const src = leer('routes/eventos.publicos.js');
  assert.doesNotMatch(src, /destacados/);
  assert.match(src, /casoExito\.ordenarCasos/);
  assert.match(src, /casos: casos\.map\(\(\{ id, \.\.\.resto \}\) => resto\)/);
});

test('sinCasoExito quita sólo esa clave', () => {
  assert.deepEqual(c.sinCasoExito({ a: 1, caso_exito: { publicado: true } }), { a: 1 });
  assert.equal(c.sinCasoExito(null), null);
});

test('el organizador no puede curar: PATCH, crear y duplicar descartan caso_exito', () => {
  const src = leer('routes/eventos.js');
  assert.match(src, /updates\.page_json = sinCasoExito\(updates\.page_json\)/);
  assert.match(src, /insert\.page_json = sinCasoExito\(insert\.page_json\)/);
  assert.match(src, /delete page_json\.caso_exito/);
});

test('Explorar sólo lista eventos publicados y vigentes: un finalizado no sale', () => {
  const src = leer('routes/eventos.publicos.js');
  const i = src.indexOf("router.get('/', async");
  const bloque = src.slice(i, i + 1800);
  assert.match(bloque, /\.eq\('estado', 'publicado'\)/);
  assert.match(bloque, /fecha_fin\.gte\./);
});

test('FESTECH: finalizado, publicado como caso y con cifras redondeadas «Más de»', () => {
  const f = require('../lib/casos/festech.js');
  assert.equal(f.EVENTO.estado, 'finalizado');
  assert.equal(c.eventoTerminado(f.EVENTO), true);
  const caso = c.sanearCaso(f.CASO_EXITO);
  assert.equal(caso.publicado, true);
  assert.ok(caso.cifras.length >= 3);
  assert.ok(caso.cifras.every(x => /^Más de /.test(x.valor)));
  // nada exacto de la fuente (5.500, 177, 844.000, 4,5 millones…)
  const todo = JSON.stringify(caso);
  for (const exacto of ['5.500', '177', '844', '4,5', '44 compradores']) assert.ok(!todo.includes(exacto), exacto);
  assert.ok(caso.secciones.length === 3 && caso.ayuda.length >= 4 && caso.necesidad.length > 50);
});
