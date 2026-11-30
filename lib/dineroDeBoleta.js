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
 * Y no es que la plataforma no valide nada: los códigos de descuento
 * rechazan un porcentaje mayor que 100 y un valor negativo, las recompensas
 * rechazan puntos que no sean mayores que cero, y la propia tabla
 * `ticket_types` tiene ocho restricciones —entre ellas `vigencia_cantidad > 0`.
 *
 * El precio y el cupo eran los únicos campos de dinero sin ninguna. Los dos
 * caminos que los escriben los dejaban pasar:
 *
 *     panel   →  `routes/tickets.js`, función `sanitize()`
 *     agente  →  `lib/agente.js`, `crear_tipo_ticket` y `editar_tipo_ticket`
 *
 * Que el equipo YA considera inválido un precio negativo está escrito en el
 * código: `routes/agente.js` corrige con `Math.max(0, …)` lo que propone la
 * IA al generar un borrador. Pero sólo ahí.
 *
 * ══ POR QUÉ IMPORTA ═══════════════════════════════════════════════════════
 *
 * Una boleta a −50.000 no es un número feo en una pantalla: es una fila que
 * entra en las sumas de ingresos, en los informes y, si alguien la pone a la
 * venta, en un cobro. Y como nada avisa, se descubre cuadrando caja.
 *
 * ══ POR QUÉ UN ARCHIVO Y NO DOS ARREGLOS ══════════════════════════════════
 *
 * Porque son dos puertas a la misma tabla. Arreglar una deja la otra abierta,
 * y la siguiente que se abra —una importación, una ruta nueva— nacería sin
 * la comprobación. Es el mismo motivo por el que `apiUrl.js` existe.
 *
 * ══ POR QUÉ NO SE CORRIGE A CERO EN SILENCIO ══════════════════════════════
 *
 * `Math.max(0, …)` es lo que hace el borrador de la IA, y ahí está bien: son
 * sugerencias que la persona revisa antes de aplicar. Aquí no. Si alguien
 * escribe −50.000 queriendo 50.000, guardarle 0 le pone la boleta gratis y
 * no se entera hasta que vendió. Un error que se dice se corrige en el acto.
 */

/* Qué es «un precio» se decide por el nombre del campo, igual que en
   `sanitize()`: así `early_bird_precio` queda cubierto sin nombrarlo. */
const ES_PRECIO = (campo) => String(campo).includes('precio');

function numeroONulo(v) {
  if (v === '' || v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

/* Devuelve el valor bueno o lanza con un mensaje para una persona.
   Lanzar y no devolver un error: las dos puertas ya tratan así sus otras
   comprobaciones (`sanitize()` lanza, y el agente envuelve en try/catch). */
function validarPrecio(valor, campo = 'precio') {
  const n = numeroONulo(valor);
  if (n === null) return null;
  if (Number.isNaN(n)) throw new Error(`El ${campo === 'precio' ? 'precio' : campo} tiene que ser un número.`);
  if (n < 0) throw new Error('El precio no puede ser negativo. Para una boleta gratis, poné 0.');
  return n;
}

function validarCupo(valor) {
  const n = numeroONulo(valor);
  if (n === null) return null;
  if (Number.isNaN(n)) throw new Error('El cupo tiene que ser un número.');
  if (n < 0) throw new Error('El cupo no puede ser negativo. Para cupo ilimitado, dejalo vacío.');
  /* Entero: media silla no existe. La base ya redondeaba, pero redondear en
     silencio y rechazar lo negativo son dos cosas distintas, y conviene que
     las dos vivan aquí. */
  return Math.floor(n);
}

/* Lo que usan las dos puertas: revisa el objeto entero y devuelve los valores
   ya buenos. Lo que no sea precio ni cupo se devuelve tal cual. */
function revisar(campos) {
  const salida = { ...campos };
  for (const k of Object.keys(salida)) {
    if (ES_PRECIO(k)) salida[k] = validarPrecio(salida[k], k);
    else if (k === 'cupo') salida[k] = validarCupo(salida[k]);
  }
  return salida;
}

module.exports = { validarPrecio, validarCupo, revisar, ES_PRECIO };
