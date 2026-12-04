'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const temaPagina = require('../lib/temaPagina.js');
const { armarDatosPagina } = require('../lib/datosPagina.js');

const DISENOS = [
  { nombre: 'Oro', tipos: ['t-platea', 't-graderia'], etiqueta: 'Tributo', colores: { acento: '#FFD60A', boton: '#FFD60A', boton_texto: '#111111' } },
  { nombre: 'Noche VIP', tipos: ['t-vip', 't-platea'], estilo: 'cristal', radio: 'sm' },
];

test('disenos: valida varios diseños y rechaza ids con espacios, repetidos o estilos inventados', () => {
  const ok = temaPagina.validarTema({ version: 1, boletas: { disenos: DISENOS } });
  assert.equal(ok.errores, undefined);
  const mal = temaPagina.validarTema({ version: 1, boletas: { disenos: [{ tipos: ['a b', 'x', 'x'], estilo: 'neon' }] } });
  assert.equal(mal.errores.length, 2);
  const muchos = temaPagina.validarTema({ version: 1, boletas: { disenos: Array.from({ length: 7 }, () => ({ nombre: 'x' })) } });
  assert.ok(muchos.errores.some(e => /hasta 6/.test(e)));
});

test('disenos: cada boleta de GESTEK.evento lleva el primer diseño que la nombra, o null', () => {
  const tipo = (id, nombre) => ({ id, nombre, activo: true, precio: 1000, currency: 'COP' });
  const d = armarDatosPagina({
    evento: { id: 'e', slug: 'e', titulo: 'E', page_json: { tema: { version: 1, boletas: { disenos: DISENOS } } } },
    tipos: [tipo('t-platea', 'Platea'), tipo('t-graderia', 'Gradería'), tipo('t-vip', 'VIP'), tipo('t-otra', 'Otra')],
    sesiones: [], speakers: [], expositores: [], recompensas: [], torneos: [],
  });
  const por = Object.fromEntries(d.boletas.map(b => [b.id, b.diseno]));
  assert.equal(por['t-platea'].nombre, 'Oro', 'la platea está en los dos: manda el primero');
  assert.equal(por['t-graderia'].nombre, 'Oro');
  assert.equal(por['t-vip'].nombre, 'Noche VIP');
  assert.equal(por['t-vip'].estilo, 'cristal');
  assert.equal(por['t-otra'], null);
  assert.equal(por['t-platea'].colores.boton_texto, '#111111');
});

test('imagenes de la página: por nombre, sólo https y nombres válidos, sin repetir', () => {
  const { imagenesDePagina } = require('../lib/datosPagina.js');
  const r = imagenesDePagina({ imagenes_pagina: [
    { nombre: 'fondo', url: 'https://cdn.x/fondo.png' },
    { nombre: 'Juice', url: 'https://cdn.x/juice.png' },
    { nombre: 'fondo', url: 'https://cdn.x/otro.png' },
    { nombre: 'mal nombre', url: 'https://cdn.x/a.png' },
    { nombre: 'http', url: 'http://cdn.x/a.png' },
    { nombre: 'comillas', url: 'https://cdn.x/a".png' },
  ] });
  assert.deepEqual(r, { fondo: 'https://cdn.x/fondo.png', juice: 'https://cdn.x/juice.png' });
  assert.deepEqual(imagenesDePagina(null), {});
});

test('MCP: guardar y quitar imágenes de la página son del alcance «pagina», no de «montar» ni de lectura', () => {
  const { grupoDe } = require('../lib/alcanceMcp.js');
  assert.equal(grupoDe('guardar_imagen_pagina'), 'pagina');
  assert.equal(grupoDe('quitar_imagen_pagina'), 'pagina');
});

test('plano: GESTEK.evento.plano trae secciones con libres y cada silla con su boleta; sin plano, null', () => {
  const ev = { id: 'e', slug: 'e', titulo: 'E' };
  const base = { evento: ev, tipos: [], sesiones: [], speakers: [], expositores: [], recompensas: [], torneos: [] };
  assert.equal(armarDatosPagina(base).plano, null);
  const espacios = [
    { id: 'sec', nombre: 'Platea', tipo: 'seccion', modo: 'agrupador', parent_id: null },
    { id: 's1', nombre: 'A-1', tipo: 'silla', modo: 'vendible', parent_id: 'sec', atributos: { fila: 'A', numero: 1 } },
    { id: 's2', nombre: 'A-2', tipo: 'silla', modo: 'vendible', parent_id: 'sec', atributos: { fila: 'A', numero: 2 } },
  ];
  const unidades = [
    { id: 's1', nombre: 'A-1', tipo: 'silla', parent_id: 'sec', atributos: { fila: 'A', numero: 1 }, libre: true },
    { id: 's2', nombre: 'A-2', tipo: 'silla', parent_id: 'sec', atributos: { fila: 'A', numero: 2 }, libre: false },
  ];
  const d = armarDatosPagina({ ...base, plano: { espacios, unidades, loc: [{ espacio_id: 's1', ticket_type_id: 't1' }, { espacio_id: 's2', ticket_type_id: 't1' }] } });
  assert.equal(d.plano.total_sillas, 2);
  assert.deepEqual(d.plano.sillas[0], { id: 's1', nombre: 'A-1', tipo: 'silla', seccion: 'sec', libre: true, boleta: 't1', capacidad: null, fila: 'A', numero: '1' });
  assert.equal(d.plano.sillas[1].libre, false);
  assert.equal(d.plano.secciones[0].nombre, 'Platea');
});

test('puente: registrar manda la silla elegida (espacio)', () => {
  const { puente } = require('../lib/paginaHtml.js');
  assert.match(String(puente), /p\.espacio = String\(op\.espacio\)/);
  assert.match(String(puente), /espacio: el\.getAttribute\('data-espacio'\)/);
});
