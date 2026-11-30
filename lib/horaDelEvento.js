'use strict';

/* Una hora sin zona, entendida en la zona del evento.
 *
 * ══ EL FALLO ══════════════════════════════════════════════════════════════
 *
 * Medido el 30 de noviembre de 2026 contra la plataforma de producción, por
 * el conector MCP. Se creó una sesión mandando lo que la documentación de la
 * propia herramienta pone de ejemplo:
 *
 *     inicio: "2027-06-15T09:00:00"        ← sin zona
 *     quedó : "2027-06-15T09:00:00+00:00"  ← las 4:00 de la mañana en Colombia
 *
 * Cinco horas de desfase, sin un solo error por ningún lado.
 *
 * ── Por qué pasa ─────────────────────────────────────────────────────────
 *
 * Una fecha ISO sin zona no dice qué instante es: «las nueve» no significa
 * nada hasta que se diga dónde. El valor llegaba sin tocar hasta MySQL, cuya
 * conexión está fijada en UTC (`core/db/mysql.js`), así que «las nueve» se
 * guardaba como las nueve UTC.
 *
 * Y el agente las manda sin zona porque su propio prompt se lo dice:
 *
 *     «Las fechas que te dé el usuario conviértelas a ISO 8601
 *      (ej. 2026-06-15T19:00:00). Si no da hora, asume las 19:00
 *      EN LA ZONA DEL EVENTO.»
 *
 * El prompt dice «en la zona del evento» y el código la guardaba en UTC. El
 * fallo no era del agente: era que las dos mitades no se habían puesto de
 * acuerdo.
 *
 * ── Por qué importa más de lo que parece ─────────────────────────────────
 *
 * Esto es lo que usa Gestbot. Alguien le dice «ponme la rueda de negocios de
 * 9 a 12» y le quedan citas a las 4 de la mañana. Nadie ve un error: ve unas
 * horas raras y supone que se equivocó al escribir.
 *
 * ══ QUÉ HACE ══════════════════════════════════════════════════════════════
 *
 *   · Si la fecha YA trae zona —«Z» o «+05:00»— no se toca. Quien se tomó el
 *     trabajo de decir el instante exacto sabe lo que quiere.
 *   · Si no la trae, se entiende en la zona del evento (`eventos.timezone`,
 *     un nombre IANA; todos los eventos de hoy tienen `America/Bogota`).
 *
 * Se devuelve además si hubo que suponer, para que la herramienta pueda
 * decirlo en su respuesta. Un desfase que se avisa se corrige en el momento;
 * uno callado se descubre el día del evento.
 */

/* «Z» o un desfase explícito al final. Anclada: una fecha con zona SIEMPRE la
   lleva al final, y buscarla suelta cazaría el guion de «2026-06-15». */
const TRAE_ZONA = /(?:Z|[+-]\d{2}:?\d{2})$/i;

/* Una fecha y hora sin zona. Se exige la hora: «2026-06-15» a secas es un día
   entero, no un instante, y suponerle las 00:00 en una zona u otra cambia el
   día — que es el fallo que `fechaLocal.js` arregló en el frontend. */
const SIN_ZONA = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,6})?)?$/;

const ZONA_POR_DEFECTO = 'America/Bogota';

function traeZona(v) {
  return typeof v === 'string' && TRAE_ZONA.test(v.trim());
}

/* Cuántos minutos va una zona por delante de UTC en un instante dado.
 *
 * Se pregunta a `Intl` en vez de llevar una tabla: los países cambian de
 * horario de verano por decreto y con poco aviso, y una tabla nuestra
 * envejecería sin que nadie se entere. */
function desfaseMin(zona, instante) {
  const partes = new Intl.DateTimeFormat('en-US', {
    timeZone: zona, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(instante);

  const p = {};
  for (const x of partes) if (x.type !== 'literal') p[x.type] = Number(x.value);
  /* `hour12: false` da 24 para la medianoche en algunos entornos. */
  const hora = p.hour === 24 ? 0 : p.hour;
  const comoSiFueraUtc = Date.UTC(p.year, p.month - 1, p.day, hora, p.minute, p.second);
  return Math.round((comoSiFueraUtc - instante.getTime()) / 60000);
}

/* Convierte «2027-06-15T09:00:00» + «America/Bogota» en el instante real.
 *
 * Dos pasadas: la primera supone que la hora escrita es UTC y pregunta el
 * desfase de ESE instante; la segunda lo recalcula con el instante ya
 * corregido. Hace falta porque el desfase depende del instante, y en un país
 * con horario de verano la primera respuesta puede ser la del otro lado del
 * cambio. En Colombia da igual —no cambia la hora—, pero la plataforma va a
 * salir del país y entonces no daría igual. */
function aInstante(texto, zona) {
  const base = Date.parse(`${texto.replace(' ', 'T')}Z`);
  if (!Number.isFinite(base)) return null;

  let instante = new Date(base - desfaseMin(zona, new Date(base)) * 60000);
  instante = new Date(base - desfaseMin(zona, instante) * 60000);
  return instante;
}

/* Lo que usan las herramientas.
 *
 * Devuelve `{ valor, supuesta, zona }`:
 *   · `valor`    — lo que se guarda, siempre con zona explícita.
 *   · `supuesta` — si hubo que suponerla (para avisarlo en la respuesta).
 *   · `zona`     — cuál se usó.
 *
 * Lo que no reconoce se devuelve igual que vino, sin lanzar: que una fecha
 * rara tumbe la herramienta entera sería cambiar un problema por uno peor, y
 * la base ya rechaza lo que no sabe leer. */
function conZona(valor, zonaEvento) {
  if (valor === null || valor === undefined || valor === '') return { valor, supuesta: false, zona: null };
  const texto = String(valor).trim();
  const zona = zonaEvento || ZONA_POR_DEFECTO;

  if (traeZona(texto)) return { valor: texto, supuesta: false, zona: null };
  if (!SIN_ZONA.test(texto)) return { valor, supuesta: false, zona: null };

  const instante = aInstante(texto, zona);
  if (!instante) return { valor, supuesta: false, zona: null };

  return { valor: instante.toISOString(), supuesta: true, zona };
}

module.exports = { conZona, traeZona, desfaseMin, ZONA_POR_DEFECTO, _SIN_ZONA: SIN_ZONA };
