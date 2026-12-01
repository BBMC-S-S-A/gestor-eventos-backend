'use strict';

/* La categoría del evento, alcanzable desde el agente.
 *
 * ══ EL HALLAZGO ═══════════════════════════════════════════════════════════
 *
 * Medido el 30 de noviembre de 2026 por el conector MCP. Se creó un evento y
 * se intentó agregarle un expositor de la Rueda de Negocios:
 *
 *     "La Rueda de Negocios solo está disponible para eventos de categoría
 *      negocios, marketing, tecnologia."
 *
 * Correcto. El problema es que los eventos creados desde el agente nacían con
 * `categoria_id` en null, y NI `crear_evento` NI `editar_evento` tenían un
 * parámetro para ponerla.
 *
 * O sea que dos módulos enteros estaban fuera de alcance para siempre:
 *
 *     Rueda de Negocios  →  Negocios, Marketing, Tecnología   (3 herramientas)
 *     Torneos            →  Deportes                          (6 herramientas)
 *
 * Nueve herramientas que existían, se le ofrecían al agente, y ninguna podía
 * funcionar nunca. La comprobación de categoría estaba bien; lo que faltaba
 * era la puerta para llegar a ella.
 *
 * Correr: npm test */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');

const FUENTE = fs.readFileSync('lib/agente.js', 'utf8');
const limpio = FUENTE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

/* El bloque de una herramienta, por su nombre. */
function herramienta(nombre) {
  const i = FUENTE.indexOf(`name: '${nombre}'`);
  assert.ok(i > 0, `no existe la herramienta ${nombre}`);
  return FUENTE.slice(i, FUENTE.indexOf("\n  {\n    name: '", i + 1));
}

test('`crear_evento` deja poner la categoría', () => {
  assert.match(herramienta('crear_evento'), /categoria: \{ type: 'string'/,
    'sin esto, todo evento creado por el agente nace sin categoría');
});

test('`editar_evento` deja corregirla después', () => {
  /* Hace falta aparte de crear: los eventos que ya existen sin categoría
     —y los que creó el agente antes de esto— no tendrían arreglo. */
  assert.match(herramienta('editar_evento'), /categoria: \{ type: 'string'/,
    'un evento sin categoría se quedaría sin ella para siempre');
});

test('se dice para qué sirve la categoría, no sólo que existe', () => {
  /* Un parámetro llamado «categoria» sin más no le dice al agente que de eso
     depende poder usar la Rueda de Negocios. Lo pondría al azar, o no lo
     pondría, y las nueve herramientas seguirían sin servir. */
  const d = herramienta('crear_evento');
  assert.match(d, /Rueda de Negocios/i, 'no se dice que la Rueda depende de esto');
  assert.match(d, /Torneo/i, 'no se dice que los Torneos dependen de esto');
});

test('los dos ejecutores la traducen a id', () => {
  /* Lo que escribe la persona es un nombre; lo que guarda la tabla es un id.
     Copiar el texto tal cual metería basura en la columna. */
  for (const h of ['crear_evento', 'editar_evento']) {
    const i = limpio.indexOf(`async ${h}(userId, input)`);
    assert.ok(i > 0, `no existe el ejecutor de ${h}`);
    const cuerpo = limpio.slice(i, i + 1600);
    assert.match(cuerpo, /resolverCategoria/, `${h} no resuelve la categoría`);
    assert.match(cuerpo, /categoria_id/, `${h} no guarda el id de la categoría`);
  }
});

test('una categoría que no existe se rechaza diciendo cuáles hay', () => {
  /* «Categoría inválida» obliga a adivinar. Si el error trae la lista, el
     agente se corrige solo en el siguiente intento en vez de rendirse. */
  const i = limpio.indexOf('async function resolverCategoria');
  assert.ok(i > 0, 'ya no existe el resolvedor de categorías');
  const cuerpo = limpio.slice(i, limpio.indexOf('\n}', i));
  assert.match(cuerpo, /No existe la categoría/, 'no se rechaza lo desconocido');
  assert.match(cuerpo, /cats\.map/, 'el error no dice cuáles categorías hay');
});

test('las tildes no deciden si funciona', () => {
  /* El error de categoría dice «tecnologia» y la persona ve «Tecnología».
     Las dos tienen que valer, o el agente va a fallar justo cuando copie lo
     que el propio sistema le dijo. */
  const i = limpio.indexOf('async function resolverCategoria');
  const cuerpo = limpio.slice(i, limpio.indexOf('\n}', i));
  assert.match(cuerpo, /normalize\('NFD'\)/, 'no se quitan las tildes al comparar');
  assert.match(cuerpo, /c\.slug[\s\S]{0,60}c\.nombre/,
    'no se busca por las dos: por slug y por nombre');
});

test('un evento sin categoría se sigue pudiendo crear', () => {
  /* La categoría es opcional a propósito: la mayoría de los eventos no
     necesitan ni Rueda ni Torneo, y volverla obligatoria sería cobrarle a
     todos por lo que usan unos pocos. */
  assert.ok(!/required: \[[^\]]*'categoria'/.test(herramienta('crear_evento')),
    'la categoría se volvió obligatoria');
  const i = limpio.indexOf('async crear_evento(userId, input)');
  assert.match(limpio.slice(i, i + 1600), /if \(input\.categoria\)/,
    'se resuelve la categoría aunque no la hayan mandado');
});
