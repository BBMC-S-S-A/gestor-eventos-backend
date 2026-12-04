'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const temaPagina = require('../lib/temaPagina.js');

/* El formulario de reserva / compra se diseña desde el tema: `compra` para todo
   el evento y `boletas.disenos[].formulario` para las boletas de un diseño. */

test('formulario: el tema por defecto trae la cabecera de siempre, campos con relleno y «¿Ya te registraste?» visible', () => {
  const c = temaPagina.TEMA_DEFECTO.compra;
  assert.equal(c.cabecera, 'auto');
  assert.equal(c.campos, 'relleno');
  assert.equal(c.columnas, 'auto');
  assert.equal(c.mostrar_ya_registrado, true);
  for (const k of ['cabecera', 'cabecera_texto', 'campo_fondo', 'campo_texto', 'campo_borde', 'boton_texto']) {
    assert.equal(c.colores[k], null, `compra.colores.${k} empieza vacío`);
  }
});

test('formulario: compra acepta cabecera, campos, columnas, nota, textos y colores nuevos', () => {
  const r = temaPagina.validarTema({ version: 1, compra: {
    cabecera: 'degradado', campos: 'linea', columnas: '1', nota: 'Incluye el kit', texto_cancelar: 'Volver',
    mostrar_ya_registrado: false,
    colores: { cabecera: '#F47C22', cabecera_texto: '#2B1B0B', campo_fondo: '#FFFFFF', campo_texto: '#10392F', campo_borde: '#B3C1AC', boton_texto: '#FFFFFF' },
  } });
  assert.equal(r.errores, undefined);
});

test('formulario: rechaza valores inventados en compra', () => {
  const r = temaPagina.validarTema({ version: 1, compra: { cabecera: 'neon', campos: 'burbuja', columnas: '3', colores: { campo_fondo: 'url(x)' } } });
  assert.equal(r.errores.length, 4);
});

test('formulario: cada diseño de boleta puede traer su formulario y hereda lo que no diga', () => {
  const r = temaPagina.validarTema({ version: 1, boletas: { disenos: [
    { nombre: 'Muestra', tipos: ['t-muestra'], formulario: { titulo: 'Tu cupo en la feria', cabecera: 'solida', colores: { cabecera: '#02AB9F' } } },
    { nombre: 'Sin formulario', tipos: ['t-otra'] },
  ] } });
  assert.equal(r.errores, undefined);
  const f = r.tema.boletas.disenos[0].formulario;
  assert.equal(f.titulo, 'Tu cupo en la feria');
  assert.equal(f.cabecera, 'solida');
  assert.equal(f.colores.cabecera, '#02AB9F');
  const mal = temaPagina.validarTema({ version: 1, boletas: { disenos: [{ formulario: { cabecera: 'rara', campos: 'mal', cabecera_imagen: 'javascript:alert(1)' } }] } });
  assert.equal(mal.errores.length, 3);
});

test('formulario: el catálogo de diseño para la IA lo describe, con el invariante de los campos', () => {
  const cat = temaPagina.catalogoDiseno();
  const area = cat.capacidades.find(a => Array.isArray(a.claves) && a.claves.includes('tema.compra'));
  assert.ok(area, 'hay un área para el formulario');
  assert.match(area.puedes, /disenos\[\].formulario|propio .formulario./);
  assert.match(area.puedes, /CAMPOS/);
});
