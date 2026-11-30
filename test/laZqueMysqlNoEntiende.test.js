'use strict';

/* La «Z» de las fechas, que MySQL rechaza y Postgres no.
 *
 * ══ EL FALLO ══════════════════════════════════════════════════════════════
 *
 * Medido el 30 de noviembre de 2026 con una sesión real de la agenda de un
 * cliente: «esta debería ser desde las 8:30 am pero al cambiarla no me queda
 * guardado».
 *
 * Contra MySQL 8.0.46 —la misma versión del servidor de producción—, la
 * sentencia que salía de la costura era:
 *
 *     UPDATE `agenda_sessions` SET `inicio` = '2026-12-06T13:30:00.000Z' ...
 *     ERROR 1292 (22007): Incorrect datetime value
 *
 * `new Date(...).toISOString()` termina en «Z». Postgres la entiende; MySQL
 * sólo acepta el desfase en la forma `+HH:MM`, así que rechaza el literal
 * entero. No era de la agenda: 46 archivos del backend escriben `toISOString`,
 * y revienta igual al INSERTAR que al actualizar. Un daño colateral de
 * encender `DATOS_PROPIOS`.
 *
 * ══ QUÉ SE PRUEBA ═════════════════════════════════════════════════════════
 *
 * Que se arregle es lo de menos: eso se ve al primer intento. Lo que puede
 * salir mal sin que nadie se entere es lo de al lado — reescribir el texto de
 * alguien que CONTIENE una fecha, o tocar una columna que no es de fecha.
 *
 * Correr: npm test */

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://ficticio.supabase.co';
process.env.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || 'falsa';

const test = require('node:test');
const assert = require('node:assert');

const pg = require('../core/db/postgrest.js');
const { _filasConInstantes: filasConInstantes } = require('../core/db/mysql.js');
const { Types } = require('mysql2/promise');
const { _sinLaZ: sinLaZ, _arreglarFechas: arreglarFechas, _olvidarFechas } = pg;

/* Una base que dice qué columnas son de fecha y cuenta cuántas veces se lo
   preguntaron. */
function baseFalsa(columnas = ['inicio', 'fin'], { falla = false } = {}) {
  const b = { veces: 0 };
  b.consultar = async () => {
    b.veces++;
    if (falla) throw new Error('information_schema no responde');
    return columnas.map(c => ({ col: c }));
  };
  return b;
}

test.beforeEach(() => _olvidarFechas());

test('una sesión guardada a las 9:00 y 12:00 en Bogotá conserva sus horas al leerla', async () => {
  const campos = [
    { name: 'inicio', columnType: Types.DATETIME },
    { name: 'fin', columnType: Types.TIMESTAMP },
    { name: 'dia', columnType: Types.DATE },
    { name: 'descripcion', columnType: Types.VAR_STRING },
  ];
  const guardada = {
    inicio: '2026-12-04 14:00:00.123456',
    fin: '2026-12-04 17:00:00',
    dia: '2026-12-04',
    descripcion: '2026-12-04 14:00:00.123456',
  };
  const base = {
    consultar: async (_sql, _params, instantesUtc) => instantesUtc
      ? filasConInstantes([{ ...guardada }], campos) : [{ ...guardada }],
  };
  const { data, error } = await pg.crear({ base }).from('agenda_sessions').select('*').single();
  assert.equal(error, null);
  assert.deepEqual(data, {
    ...guardada, inicio: '2026-12-04T14:00:00.123456+00:00', fin: '2026-12-04T17:00:00+00:00',
  });
  const reloj = new Intl.DateTimeFormat('es-CO', {
    timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  assert.equal(reloj.format(new Date(data.inicio)), '09:00');
  assert.equal(reloj.format(new Date(data.fin)), '12:00');
});

/* ── El arreglo ────────────────────────────────────────────────────────── */

test('la Z se convierte en el desfase que MySQL sí entiende', () => {
  assert.equal(sinLaZ('2026-12-06T13:30:00.000Z'), '2026-12-06T13:30:00.000+00:00');
  assert.equal(sinLaZ('2026-12-06T13:30:00Z'),     '2026-12-06T13:30:00+00:00');
  assert.equal(sinLaZ('2026-12-06T13:30Z'),        '2026-12-06T13:30+00:00');
});

test('se dice el desfase, no se le quita el sufijo a secas', () => {
  /* Quitar la «Z» dejaría la hora a merced de la zona de la conexión. Es justo
     el desfase de cinco horas contra el que `core/db/mysql.js` fija `+00:00`
     en cada conexión: si alguien cambiara esa fijación, una fecha sin desfase
     se guardaría corrida y nada avisaría. */
  const r = sinLaZ('2026-12-06T13:30:00.000Z');
  assert.ok(r.endsWith('+00:00'), `quedó en ${r}: sin desfase la hora depende de la conexión`);
});

test('un UPDATE arregla la fecha y deja el resto igual', async () => {
  const plan = {
    tabla: 'agenda_sessions', accion: 'update',
    valores: { inicio: '2026-12-06T13:30:00.000Z', titulo: 'Conferencia Internacional' },
  };
  await arreglarFechas(plan, baseFalsa());
  assert.equal(plan.valores.inicio, '2026-12-06T13:30:00.000+00:00');
  assert.equal(plan.valores.titulo, 'Conferencia Internacional');
});

test('un INSERT también: reventaba igual que el UPDATE', async () => {
  /* Se probó contra MySQL de verdad: crear una sesión con una fecha en «Z»
     daba el mismo ERROR 1292. Si esto sólo cubriera el update, la agenda
     seguiría sin poder crear nada. */
  const plan = {
    tabla: 'agenda_sessions', accion: 'insert',
    filas: [{ inicio: '2026-12-07T09:00:00.000Z' }, { inicio: '2026-12-08T10:00:00.000Z' }],
  };
  await arreglarFechas(plan, baseFalsa());
  assert.deepEqual(plan.filas.map(f => f.inicio),
    ['2026-12-07T09:00:00.000+00:00', '2026-12-08T10:00:00.000+00:00']);
});

/* ── Lo que NO puede tocar ─────────────────────────────────────────────── */

test('una columna de TEXTO no se toca, aunque lleve una fecha dentro', async () => {
  /* Éste es el fallo que el arreglo podría causar. Alguien puede guardar ese
     mismo texto en una descripción o en la respuesta de un formulario;
     reescribírselo sería corromperle un dato para arreglar otro. */
  const plan = {
    tabla: 'agenda_sessions', accion: 'update',
    valores: { descripcion: '2026-12-06T13:30:00.000Z', inicio: '2026-12-06T13:30:00.000Z' },
  };
  await arreglarFechas(plan, baseFalsa(['inicio']));   // `descripcion` no es de fecha
  assert.equal(plan.valores.descripcion, '2026-12-06T13:30:00.000Z',
    'le reescribió a alguien el texto de una columna que no es de fecha');
  assert.equal(plan.valores.inicio, '2026-12-06T13:30:00.000+00:00');
});

test('un texto que CONTIENE una fecha se queda entero', () => {
  /* La expresión va anclada a los dos extremos a propósito. Sin anclar, esto
     se partiría por la mitad. */
  for (const t of [
    'La charla es el 2026-12-06T13:30:00.000Z en el auditorio',
    '2026-12-06T13:30:00.000Z y otra cosa',
    'Z',
    '2026-12-06',
    '2026-12-06T13:30:00.000+05:00',
  ]) {
    assert.equal(sinLaZ(t), t, `tocó un texto que no era un instante: ${t}`);
  }
});

test('lo que no es cadena pasa de largo', async () => {
  /* mysql2 sabe escribir un Date, y convertirlo a texto aquí sería deshacer
     eso. Null tampoco se toca: es una fecha que se borra. */
  const fecha = new Date('2026-12-06T13:30:00.000Z');
  const plan = { tabla: 't', accion: 'update', valores: { inicio: fecha, fin: null } };
  await arreglarFechas(plan, baseFalsa(['inicio', 'fin']));
  assert.equal(plan.valores.inicio, fecha, 'convirtió un Date en texto');
  assert.equal(plan.valores.fin, null);
});

/* ── Lo que no puede costar ────────────────────────────────────────────── */

test('al catálogo se le pregunta UNA vez por tabla', async () => {
  /* Esto corre en TODA escritura. Una consulta a `information_schema` por cada
     guardado sería pagar un viaje de más en cada clic, para siempre. */
  const base = baseFalsa();
  for (let i = 0; i < 25; i++) {
    await arreglarFechas({ tabla: 'agenda_sessions', accion: 'update', valores: {} }, base);
  }
  assert.equal(base.veces, 1, `preguntó ${base.veces} veces en vez de una`);
});

test('si el catálogo no responde, la escritura sigue', async () => {
  /* Sin esto, un fallo mirando `information_schema` tumbaría un guardado que
     antes funcionaba: cambiaríamos un problema por uno peor. */
  const plan = { tabla: 't', accion: 'update', valores: { inicio: '2026-12-06T13:30:00.000Z' } };
  await assert.doesNotReject(() => arreglarFechas(plan, baseFalsa([], { falla: true })));
  assert.equal(plan.valores.inicio, '2026-12-06T13:30:00.000Z', 'se quedó como estaba, que es lo correcto');
});

test('se arregla ANTES de armar la sentencia, no después', () => {
  /* Si la llamada se moviera debajo de `sentenciaEscritura`, las pruebas de
     arriba seguirían pasando y en producción no se arreglaría nada: la
     sentencia ya llevaría la «Z» dentro. */
  const fs = require('node:fs');
  const fuente = fs.readFileSync('core/db/postgrest.js', 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const cuerpo = fuente.slice(fuente.indexOf('async function escribir(plan, base)'));
  const arregla = cuerpo.indexOf('arreglarFechas');
  const arma    = cuerpo.indexOf('sentenciaEscritura');
  assert.ok(arregla > 0, 'escribir() ya no arregla las fechas');
  assert.ok(arregla < arma, 'se arreglan las fechas después de armar la sentencia: no sirve de nada');
});
