'use strict';

/* El precio y el cupo de una boleta no pueden ser negativos.
 *
 * ══ EL HALLAZGO ═══════════════════════════════════════════════════════════
 *
 * Medido el 30 de noviembre de 2026 contra producción, por el conector MCP:
 *
 *     crear_tipo_ticket  precio: -50000  →  ok, guardado
 *     editar_tipo_ticket precio: -99999  →  ok, guardado
 *     crear_tipo_ticket  cupo:   -10     →  ok, guardado
 *
 * No es que la plataforma no valide nada. En el mismo barrido:
 *
 *     código de descuento, 999%   →  «Un porcentaje no puede ser mayor a 100.»
 *     código de descuento, -50%   →  «valor debe ser mayor a 0.»
 *     recompensa, -500 puntos     →  «costo_puntos debe ser mayor a 0.»
 *
 * Y la tabla `ticket_types` tiene ocho restricciones, entre ellas
 * `vigencia_cantidad > 0`. El precio y el cupo eran los únicos campos de
 * dinero sin ninguna, por las dos puertas que escriben esa tabla.
 *
 * Que el equipo ya los considera inválidos está escrito: `routes/agente.js`
 * corrige con `Math.max(0, …)` lo que propone la IA. Pero sólo ahí.
 *
 * ══ POR QUÉ IMPORTA ═══════════════════════════════════════════════════════
 *
 * Una boleta a −50.000 no es un número feo en una pantalla: es una fila que
 * entra en las sumas de ingresos y, si se pone a la venta, en un cobro. Como
 * nada avisa, se descubre cuadrando caja.
 *
 * Correr: npm test */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');

const { validarPrecio, validarCupo, revisar, ES_PRECIO } =
  require('../lib/dineroDeBoleta.js');

const limpio = (ruta) =>
  fs.readFileSync(ruta, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

/* ── Lo que se rechaza ─────────────────────────────────────────────────── */

test('un precio negativo se rechaza', () => {
  assert.throws(() => validarPrecio(-50000), /negativo/i);
  assert.throws(() => validarPrecio(-1), /negativo/i);
  assert.throws(() => validarPrecio(-0.01), /negativo/i);
});

test('un cupo negativo se rechaza', () => {
  assert.throws(() => validarCupo(-10), /negativo/i);
});

test('el error dice qué hacer, no sólo que está mal', () => {
  /* «Precio inválido» deja a la persona adivinando si el problema es el
     signo, los decimales o la moneda. Quien quiso poner una boleta gratis
     necesita que le digan que eso es un 0. */
  assert.throws(() => validarPrecio(-1), /gratis.*0|0.*gratis/i);
  assert.throws(() => validarCupo(-1), /ilimitado|vac/i);
});

/* ── Lo que NO se puede romper ─────────────────────────────────────────── */

test('el cero sigue valiendo: es una boleta gratis', () => {
  /* El fallo fácil al arreglar esto es exigir «mayor que cero», como hacen
     los códigos de descuento. Aquí sería distinto: las boletas gratis son
     normales y dejarían de poderse crear. */
  assert.equal(validarPrecio(0), 0);
  assert.equal(validarCupo(0), 0);
});

test('vacío sigue significando «sin tope»', () => {
  /* `cupo` vacío es cupo ilimitado y `precio` vacío lo normaliza la ruta a
     null. Convertirlos en 0 pondría tope cero —agotado desde el minuto uno— y
     el precio a gratis. */
  for (const v of ['', null, undefined]) {
    assert.equal(validarPrecio(v), null, `precio ${JSON.stringify(v)}`);
    assert.equal(validarCupo(v), null, `cupo ${JSON.stringify(v)}`);
  }
});

test('un precio normal pasa sin tocarse', () => {
  assert.equal(validarPrecio(80000), 80000);
  assert.equal(validarPrecio(1234.57), 1234.57);
});

test('lo que no es número se rechaza en vez de volverse NaN', () => {
  /* `Number('abc')` da NaN, y un NaN que llega a la base se guarda como
     null o como cero según la columna: un precio que nadie puso. */
  assert.throws(() => validarPrecio('abc'), /número/i);
  assert.throws(() => validarCupo('muchos'), /número/i);
});

test('medio cupo no existe', () => {
  assert.equal(validarCupo(3.7), 3);
  assert.equal(validarCupo(10), 10);
});

/* ── Que cubra `early_bird_precio` sin nombrarlo ───────────────────────── */

test('el precio de preventa también está cubierto', () => {
  /* `ticket_types` tiene dos columnas de precio. Nombrar sólo una deja la
     otra abierta, y la preventa es justo la que se edita con prisa. */
  assert.ok(ES_PRECIO('early_bird_precio'), 'early_bird_precio no cuenta como precio');
  assert.ok(ES_PRECIO('precio'));
  assert.ok(!ES_PRECIO('cupo'));
  assert.throws(() => revisar({ early_bird_precio: -1 }), /negativo/i);
});

test('`revisar` deja en paz lo que no es dinero', () => {
  const r = revisar({ nombre: 'General', descripcion: null, precio: 80000, cupo: 50 });
  assert.equal(r.nombre, 'General');
  assert.equal(r.descripcion, null);
  assert.equal(r.precio, 80000);
  assert.equal(r.cupo, 50);
});

/* ── Las DOS puertas ───────────────────────────────────────────────────── */

test('la puerta del panel comprueba el dinero', () => {
  /* `routes/tickets.js` → `sanitize()`, por donde pasan crear y editar desde
     el panel. Ya comprobaba `vigencia_cantidad > 0` y no el precio. */
  const codigo = limpio('routes/tickets.js');
  const i = codigo.indexOf('function sanitize');
  assert.ok(i > 0, 'ya no existe sanitize()');
  const cuerpo = codigo.slice(i, codigo.indexOf('\n}', i));
  assert.match(cuerpo, /validarPrecio/, 'el panel no comprueba el precio');
  assert.match(cuerpo, /validarCupo/, 'el panel no comprueba el cupo');
});

test('la puerta del agente comprueba el dinero, al crear y al editar', () => {
  /* Las dos se midieron rotas por separado: crear con −50.000 y editar con
     −99.999. Arreglar una sola dejaba la otra. */
  const codigo = limpio('lib/agente.js');
  for (const h of ['crear_tipo_ticket', 'editar_tipo_ticket']) {
    const i = codigo.indexOf(`async ${h}(userId, input)`);
    assert.ok(i > 0, `no existe el ejecutor de ${h}`);
    const cuerpo = codigo.slice(i, i + 1400);
    assert.match(cuerpo, /dineroDeBoleta\.validarPrecio/, `${h} no comprueba el precio`);
    assert.match(cuerpo, /dineroDeBoleta\.validarCupo/, `${h} no comprueba el cupo`);
  }
});

test('las dos puertas usan la MISMA comprobación', () => {
  /* Dos comprobaciones parecidas se separan: una se corrige y la otra no. Es
     el motivo por el que esto vive en un archivo propio y no copiado. */
  for (const f of ['routes/tickets.js', 'lib/agente.js']) {
    assert.match(fs.readFileSync(f, 'utf8'), /require\(['"][^'"]*dineroDeBoleta\.js['"]\)/,
      `${f} no usa el módulo compartido`);
  }
});

test('no se corrige a cero en silencio', () => {
  /* `Math.max(0, …)` es lo que hace el borrador de la IA en
     `routes/agente.js`, y ahí está bien: son sugerencias que alguien revisa.
     Aquí no: quien escribe −50.000 queriendo 50.000 se quedaría con la
     boleta gratis sin enterarse hasta que vendió. */
  assert.throws(() => validarPrecio(-50000), /negativo/i,
    'un precio negativo se está corrigiendo en vez de rechazarse');
  const codigo = limpio('lib/dineroDeBoleta.js');
  assert.ok(!/Math\.max\(0/.test(codigo),
    'se corrige el precio a cero en silencio en vez de decirlo');
});
