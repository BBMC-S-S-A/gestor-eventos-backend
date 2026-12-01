'use strict';

/* Una cortesía no puede saltarse el cupo ni el interruptor de la boleta.
 *
 * ══ EL HALLAZGO ═══════════════════════════════════════════════════════════
 *
 * Medido el 30 de noviembre de 2026 contra producción, por el conector MCP.
 * Se emitió una cortesía sobre un tipo de boleta que estaba así:
 *
 *     cupo: 0     activo: 0
 *
 * Y quedó:
 *
 *     cupo: 0     vendidos: 1     activo: 0
 *
 * Una de cero, sobre una boleta apagada, sin una sola queja.
 *
 * ══ POR QUÉ ES GRAVE ══════════════════════════════════════════════════════
 *
 * De los cinco caminos que emiten boletas, CUATRO preguntan a `hayCupoLibre`
 * antes: `routes/pagos.js`, `routes/wompi.js` y los dos de
 * `routes/eventos.publicos.js`. La cortesía era el único que no.
 *
 * Y es el que más se usa el día del evento: con prisa, en la puerta, para
 * resolver a alguien. Justo cuando nadie va a abrir el panel a comprobar
 * cuántas quedan.
 *
 * Lo que sale de ahí no es un número mal contado: es una persona con un QR
 * válido que llega a una sala llena, y eso se resuelve en la puerta, delante
 * de todo el mundo.
 *
 * ══ POR QUÉ NO SE DEJA FORZAR ═════════════════════════════════════════════
 *
 * Se consideró permitir forzarla con un parámetro. No: un tope que se puede
 * saltar pidiéndolo no es un tope, y quien emite cortesías el día del evento
 * las emite deprisa. Quien de verdad necesita una más sube el cupo, y así
 * queda dicho en el evento en vez de escondido en una boleta suelta.
 *
 * Correr: npm test */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');

const FUENTE = fs.readFileSync('lib/agente.js', 'utf8');
const limpio = FUENTE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

/* El cuerpo del ejecutor de cortesías, sin comentarios. */
function laCortesia() {
  const i = limpio.indexOf('async emitir_cortesia(userId, input)');
  assert.ok(i > 0, 'ya no existe el ejecutor de cortesías');
  return limpio.slice(i, i + 2600);
}

test('la cortesía pregunta por el cupo antes de emitir', () => {
  assert.match(laCortesia(), /hayCupoLibre/,
    'la cortesía no comprueba el cupo: emite de más sin avisar');
});

test('usa el MISMO guardia que la compra, no uno propio', () => {
  /* Contar el aforo de dos maneras distintas es tener dos aforos. El guardia
     descuenta además las ofertas de lista de espera vivas, que una
     comprobación casera escrita a mano no tendría en cuenta: se emitiría
     sobre un sitio ya prometido a alguien por correo. */
  assert.match(FUENTE, /require\(['"]\.\/waitlistOferta\.js['"]\)/,
    'no se usa el guardia compartido `hayCupoLibre`');
  const cuerpo = laCortesia();
  assert.ok(!/vendidos\s*\)?\s*>=\s*/.test(cuerpo.replace(/agotadoPorTipo[\s\S]{0,120}/, '')),
    'se está contando el cupo a mano en vez de preguntar al guardia');
});

test('se le piden a la base las columnas que se van a mirar', () => {
  /* `cupo` y `activo` no estaban en el `select`. Sin ellas las dos
     comprobaciones existen pero leen `undefined`: `!tipo.activo` es cierto
     siempre y el guardia no ve ningún tope. El código se vería correcto y no
     guardaría nada. Lo cazó una mutación que quitaba las columnas y las siete
     pruebas pasaban igual. */
  const cuerpo = laCortesia();
  const sel = cuerpo.match(/ticket_types[\s\S]{0,80}?select\('([^']+)'\)/);
  assert.ok(sel, 'no se encuentra el select del tipo de boleta');
  for (const col of ['cupo', 'activo', 'vendidos']) {
    assert.ok(sel[1].split(',').map(c => c.trim()).includes(col),
      `el select no pide \`${col}\`, que después se mira`);
  }
});

test('una boleta desactivada no admite cortesías', () => {
  /* Desactivar un tipo es cómo se retira de la venta. Si las cortesías
     siguieran saliendo, el interruptor no apagaría nada. */
  assert.match(laCortesia(), /tipo\.activo/,
    'no se mira si la boleta está activa');
});

test('se comprueba ANTES de insertar la boleta', () => {
  /* Comprobarlo después deja la boleta emitida y el correo enviado: el QR ya
     está en el teléfono de alguien y retirarlo es otra conversación. */
  const cuerpo = laCortesia();
  const guardia = cuerpo.indexOf('hayCupoLibre');
  const inserta = cuerpo.indexOf('.insert(');
  assert.ok(guardia > 0, 'no hay guardia');
  assert.ok(inserta === -1 || guardia < inserta,
    'se comprueba el cupo después de emitir la boleta');
});

test('el error dice cuántas quedan y qué hacer', () => {
  /* «Agotado» a secas, el día del evento, acaba en que alguien busca otra
     forma de colarla. Decir el número y la salida —subir el cupo— convierte
     el bloqueo en una decisión en vez de en un obstáculo. */
  const cuerpo = laCortesia();
  assert.match(cuerpo, /agotada/i, 'el error no dice que está agotada');
  /* Dentro del MENSAJE, no en cualquier parte del ejecutor: la línea que
     calcula `agotadoPorTipo` también nombra las dos, así que una búsqueda
     ancha pasa aunque el mensaje se quede en «Agotada». Lo cazó una mutación
     que hacía justo eso. */
  const mensaje = cuerpo.slice(cuerpo.indexOf('agotadoPorTipo'), cuerpo.indexOf('};', cuerpo.indexOf('agotadoPorTipo')));
  const soloTexto = (mensaje.match(/`[^`]*`/g) || []).join(' ');
  assert.match(soloTexto, /\$\{tipo\.vendidos\}[\s\S]{0,20}\$\{tipo\.cupo\}/,
    'el mensaje no dice cuántas de cuántas van');
  assert.match(cuerpo, /[Ss]ub[ií] el cupo|[Ss]ub[ií] el aforo/,
    'el error no dice cómo desbloquearlo');
});

test('no hay una puerta de atrás para forzarla', () => {
  /* Un tope que se salta pidiéndolo no es un tope. Si mañana alguien añade
     un `forzar: true`, esta prueba lo pone sobre la mesa en la revisión en
     vez de dejarlo pasar entre cincuenta líneas. */
  const cuerpo = laCortesia();
  assert.ok(!/input\.(forzar|force|ignorar_cupo|saltar)/.test(cuerpo),
    'se añadió una forma de saltarse el cupo');
});

test('los cinco caminos que emiten boletas usan el mismo guardia', () => {
  /* El hallazgo fue que eran cuatro de cinco. Si mañana nace un sexto sin
     guardia, esto no lo caza — pero deja escrito cuáles había, que es lo que
     permitió verlo. */
  const caminos = [
    'routes/pagos.js',
    'routes/wompi.js',
    'routes/eventos.publicos.js',
    'lib/agente.js',
  ];
  for (const f of caminos) {
    assert.match(fs.readFileSync(f, 'utf8'), /hayCupoLibre/,
      `${f} emite boletas sin preguntar por el cupo`);
  }
});
