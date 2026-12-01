'use strict';

/* Una hora sin zona, entendida en la zona del evento.
 *
 * ══ EL FALLO ══════════════════════════════════════════════════════════════
 *
 * Medido el 30 de noviembre de 2026 contra producción, por el conector MCP,
 * mandando lo que la documentación de la propia herramienta pone de ejemplo:
 *
 *     inicio: "2027-06-15T09:00:00"        ← sin zona
 *     quedó : "2027-06-15T09:00:00+00:00"  ← las 4:00 a.m. en Colombia
 *
 * Cinco horas de desfase y ni un error por ningún lado.
 *
 * El prompt del agente ya decía lo correcto —«asume las 19:00 EN LA ZONA DEL
 * EVENTO»— pero el valor llegaba sin tocar hasta MySQL, cuya conexión está
 * fijada en UTC. El prompt decía una cosa y el código hacía otra.
 *
 * Esto es lo que usa Gestbot: «ponme la rueda de negocios de 9 a 12» daba
 * citas a las cuatro de la mañana. Nadie ve un error; ve horas raras y supone
 * que escribió mal.
 *
 * Correr: npm test */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');

const { conZona, traeZona, desfaseMin, ZONA_POR_DEFECTO } = require('../lib/horaDelEvento.js');

/* Qué hora se ve en esa zona para un instante dado. Es la pregunta que de
   verdad importa: no cómo se guardó, sino qué ve la persona. */
const horaEn = (iso, zona) =>
  new Date(iso).toLocaleString('en-US', { timeZone: zona, hour12: false, hour: '2-digit', minute: '2-digit' });

/* ── El arreglo ────────────────────────────────────────────────────────── */

test('las nueve sin zona son las nueve del evento, no las nueve UTC', () => {
  const r = conZona('2027-06-15T09:00:00', 'America/Bogota');
  assert.equal(r.valor, '2027-06-15T14:00:00.000Z');
  assert.equal(horaEn(r.valor, 'America/Bogota'), '09:00');
  assert.equal(r.supuesta, true, 'no avisa de que hubo que suponer la zona');
});

test('el caso exacto que se midió en producción', () => {
  /* Antes esto quedaba en 09:00+00:00, que son las 4 de la mañana allá. */
  const r = conZona('2027-06-15T09:00:00', 'America/Bogota');
  assert.notEqual(r.valor, '2027-06-15T09:00:00+00:00');
  assert.notEqual(horaEn(r.valor, 'America/Bogota'), '04:00');
});

/* ── Lo que NO puede tocar ─────────────────────────────────────────────── */

test('una fecha que ya trae zona no se toca', () => {
  /* El frontend manda siempre con «Z». Si esto la reinterpretara, rompería
     todo lo que hoy funciona para arreglar lo que no. */
  for (const v of ['2027-06-15T09:00:00.000Z', '2027-06-15T09:00:00Z',
                   '2027-06-15T09:00:00-05:00', '2027-06-15T09:00:00+0200']) {
    const r = conZona(v, 'America/Bogota');
    assert.equal(r.valor, v, `tocó ${v}, que ya traía zona`);
    assert.equal(r.supuesta, false);
  }
});

test('un día suelto sin hora no se inventa', () => {
  /* «2027-06-15» es un día entero, no un instante. Suponerle las 00:00 en una
     zona u otra cambia el DÍA — el mismo fallo que `fechaLocal.js` arregló en
     el frontend, donde un show de las 8 de la noche salía un día tarde. */
  const r = conZona('2027-06-15', 'America/Bogota');
  assert.equal(r.valor, '2027-06-15');
  assert.equal(r.supuesta, false);
});

test('lo que no se reconoce pasa de largo, sin lanzar', () => {
  /* Que una fecha rara tumbe la herramienta entera sería cambiar un problema
     por uno peor. La base ya rechaza lo que no sabe leer. */
  for (const v of ['mañana', '', null, undefined, 'el 15 a las 9']) {
    assert.doesNotThrow(() => conZona(v, 'America/Bogota'));
  }
  assert.equal(conZona('mañana', 'America/Bogota').valor, 'mañana');
});

/* ── Que sirva fuera de Colombia ───────────────────────────────────────── */

test('acierta en una zona con horario de verano', () => {
  /* Colombia no cambia la hora, así que un arreglo con el desfase escrito a
     mano —menos cinco— pasaría todas las pruebas de arriba y se rompería el
     día que la plataforma salga del país. */
  const invierno = conZona('2027-01-15T09:00:00', 'America/New_York');
  const verano   = conZona('2027-07-15T09:00:00', 'America/New_York');
  assert.equal(horaEn(invierno.valor, 'America/New_York'), '09:00');
  assert.equal(horaEn(verano.valor,   'America/New_York'), '09:00');
  /* Y de verdad son desfases distintos, si no la prueba no probaría nada. */
  assert.notEqual(invierno.valor.slice(11, 13), verano.valor.slice(11, 13));
});

test('acierta justo en el salto del horario de verano', () => {
  /* Las pruebas de arriba no distinguían una pasada de dos: en un día
     cualquiera el desfase es el mismo antes y después de corregir, así que
     una sola pasada acierta igual. Lo cazó una mutación que quitaba la
     segunda y las quince pruebas pasaban.

     Esta hora sí las distingue. En Nueva York el reloj salta el 14 de marzo
     de 2027 a las 2 de la madrugada. Para «las 3 de la mañana» de ese día:

       una pasada : mira el desfase de las 03:00 UTC, que todavía es invierno
                    (-5), y devuelve 08:00Z = las 4 de la mañana allá. Mal.
       dos pasadas: recalcula ya con el instante corregido, ve que es verano
                    (-4) y devuelve 07:00Z = las 3. Bien. */
  const r = conZona('2027-03-14T03:00:00', 'America/New_York');
  assert.equal(horaEn(r.valor, 'America/New_York'), '03:00',
    `quedó en ${r.valor}, que allá son las ${horaEn(r.valor, 'America/New_York')}`);
});

test('acierta al otro lado de Greenwich', () => {
  const r = conZona('2027-07-15T09:00:00', 'Europe/Madrid');
  assert.equal(horaEn(r.valor, 'Europe/Madrid'), '09:00');
  assert.ok(r.valor < '2027-07-15T09:00:00.000Z', 'Madrid va por delante de UTC en julio');
});

test('sin zona de evento, la de la casa', () => {
  assert.equal(ZONA_POR_DEFECTO, 'America/Bogota');
  assert.equal(conZona('2027-06-15T09:00:00', null).valor,
               conZona('2027-06-15T09:00:00', 'America/Bogota').valor);
});

test('el desfase se le pregunta a Intl, no a una tabla nuestra', () => {
  /* Los países cambian de horario de verano por decreto y con poco aviso. Una
     tabla nuestra envejecería sin que nadie se entere. */
  assert.equal(desfaseMin('America/Bogota', new Date('2027-06-15T12:00:00Z')), -300);
  assert.equal(desfaseMin('America/New_York', new Date('2027-01-15T12:00:00Z')), -300);
  assert.equal(desfaseMin('America/New_York', new Date('2027-07-15T12:00:00Z')), -240);
});

/* ── El cableado ───────────────────────────────────────────────────────── */

const FUENTE = fs.readFileSync('lib/agente.js', 'utf8');
const limpio = FUENTE.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

test('se arregla en el despachador, no herramienta por herramienta', () => {
  /* Son 15 parámetros de fecha repartidos por 9 herramientas. Arreglarlos uno
     a uno son 15 sitios donde olvidarlo, y el dieciseisavo nacería roto. Es
     el mismo motivo por el que la auditoría vive aquí. */
  const i = limpio.indexOf('async function ejecutarTool');
  assert.ok(i > 0, 'ya no existe el despachador');
  const cuerpo = limpio.slice(i, limpio.indexOf('\n}', i));
  assert.match(cuerpo, /completarZonas/,
    'el despachador no completa las zonas: cada herramienta tendría que acordarse');
});

test('se completa ANTES de ejecutar la herramienta', () => {
  /* Si se hiciera después, la herramienta ya habría escrito la hora mala. */
  const i = limpio.indexOf('async function ejecutarTool');
  const cuerpo = limpio.slice(i, limpio.indexOf('\n}', i));
  assert.ok(cuerpo.indexOf('completarZonas') < cuerpo.indexOf('await exec('),
    'se completan las zonas después de ejecutar, cuando ya no sirve de nada');
});

test('los campos de fecha se leen del esquema, no de una lista a mano', () => {
  /* Una lista escrita a mano se queda corta en cuanto alguien añade una
     herramienta con fecha — y nadie se entera, porque no falla: guarda mal. */
  assert.match(limpio, /CAMPOS_FECHA[\s\S]{0,400}ISO 8601/,
    'los campos de fecha ya no salen del esquema de cada herramienta');
});

test('están cubiertas las nueve herramientas que reciben fechas', () => {
  /* Si una deja de estarlo, es que su descripción dejó de decir «ISO 8601» —
     y entonces vuelve el desfase, sólo que en esa. */
  const bloques = FUENTE.split(/\r?\n  \{\r?\n    name: '/).slice(1);
  const conFecha = bloques.filter(b => /description: '[^']*ISO 8601/.test(b)).length;
  assert.equal(conFecha, 9, `hay ${conFecha} herramientas con fechas; se esperaban 9`);
});

test('sólo se pregunta la zona cuando hay algo que arreglar', () => {
  /* Esto corre en TODA llamada del agente. Un viaje a la base por herramienta
     —también por las que no llevan fechas— sería pagar por nada en la
     mayoría de las llamadas. */
  const i = limpio.indexOf('async function completarZonas');
  const cuerpo = limpio.slice(i, limpio.indexOf('\n}', i));
  assert.ok(cuerpo.indexOf('porArreglar') < cuerpo.indexOf('zonaDelEvento'),
    'se pregunta la zona antes de saber si hace falta');
  assert.match(cuerpo, /if \(!porArreglar\.length\) return/,
    'no se sale temprano cuando no hay nada que arreglar');
});

test('se avisa en la respuesta de que se supuso la zona', () => {
  /* Un desfase que se avisa se corrige en el momento; uno callado se descubre
     el día del evento. */
  assert.match(limpio, /zona_horaria/,
    'la respuesta ya no dice en qué zona se entendieron las horas');
});
