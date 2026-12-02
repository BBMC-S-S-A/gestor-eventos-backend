'use strict';

/* D-03: los torneos del panel sólo los lee el equipo del evento.
 *
 * ── Lo que estaba roto ───────────────────────────────────────────────────
 *
 * Las lecturas del panel de torneos iban con `sesion()` y nada más. Con una
 * cuenta gratis cualquiera, sacando el `evento.id` y el `torneoId` de la página
 * pública, `GET /eventos/:id/torneos/:torneoId` devolvía los equipos con
 * `contacto_email`, `contacto_user_id`, `ticket_id` y las `respuestas` del
 * formulario. Lo mismo la lista, las posiciones, los criterios, las rondas y la
 * tabla del jurado.
 *
 * ── Lo que se comprueba ──────────────────────────────────────────────────
 *
 * Por HTTP de verdad, con los dos routers montados como en `index.js` y la
 * base simulada en memoria:
 *   - una cuenta ajena recibe 403 en todas las lecturas;
 *   - el jurado (miembro activo sin permisos de catálogo) sigue viendo la llave
 *     y la tabla, pero sin los datos de contacto de los equipos;
 *   - quien gestiona el torneo (dueño o rol con `gestionar_torneo`) los ve.
 *
 * Correr: npm test
 */

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

/* ── Doble de Supabase ───────────────────────────────────────────────────
 *
 * Respeta la lista de columnas del `select`: es justo lo que se prueba. Los
 * `select` con relaciones incrustadas (`a:b!c(...)`) no se usan en los casos
 * de aquí y se tratan como `*`. */
const DATOS = {
  eventos: [{ id: 'ev-1', owner_id: 'dueno' }, { id: 'ev-2', owner_id: 'otro-dueno' }],
  event_members: [
    { id: 'm-1', evento_id: 'ev-1', user_id: 'jurado', status: 'active', custom_permissions: [], rol_detail: { nombre: 'Jurado', permissions: [] } },
    { id: 'm-2', evento_id: 'ev-1', user_id: 'programacion', status: 'active', custom_permissions: [], rol_detail: { nombre: 'Programación', permissions: ['gestionar_torneo'] } },
    { id: 'm-3', evento_id: 'ev-1', user_id: 'ex-miembro', status: 'removed', custom_permissions: [], rol_detail: { nombre: 'Staff', permissions: ['gestionar_torneo'] } },
  ],
  torneos: [
    { id: 't-1', evento_id: 'ev-1', nombre: 'Copa', formato: 'liga', estado: 'en_curso', fase_actual: 'unica', orden: 0, created_at: '1' },
    { id: 't-j', evento_id: 'ev-1', nombre: 'Talento', formato: 'puntaje_jurado', estado: 'en_curso', modo_calificacion: 'rubrica', modo_rondas: 'una_ronda', orden: 1, created_at: '2' },
    { id: 't-2', evento_id: 'ev-2', nombre: 'Otra', formato: 'liga', estado: 'en_curso', fase_actual: 'unica', orden: 0, created_at: '1' },
  ],
  torneo_equipos: [
    {
      id: 'eq-1', torneo_id: 't-1', nombre: 'Los Tigres', foto_url: null, posicion_bracket: 1, grupo: null, created_at: '1',
      contacto_email: 'capitana@correo.com', contacto_user_id: 'u-cap', ticket_id: 'tk-1', respuestas: { cedula: '1234567890' },
    },
  ],
  torneo_partidos: [],
  torneo_criterios: [{ id: 'cr-1', torneo_id: 't-j', nombre: 'Voz', puntaje_maximo: 10, orden: 0 }],
  torneo_rondas: [],
  torneo_jurados: [{ torneo_id: 't-j', user_id: 'jurado' }],
};

function proyectar(fila, columnas) {
  if (!columnas || columnas.trim() === '*' || columnas.includes('(')) return { ...fila };
  const out = {};
  for (const c of columnas.split(',').map(x => x.trim()).filter(Boolean)) {
    if (c in fila) out[c] = fila[c];
  }
  return out;
}

const pedidas = [];   // qué columnas se pidieron de cada tabla

function cliente() {
  return {
    from(tabla) {
      const filtros = [];
      let columnas = '*';
      let limite = null;
      const ejecutar = () => {
        let filas = (DATOS[tabla] || []).filter(f => filtros.every(([op, col, val]) =>
          op === 'eq' ? String(f[col]) === String(val) : val.includes(f[col])));
        if (limite != null) filas = filas.slice(0, limite);
        pedidas.push({ tabla, columnas });
        return { data: filas.map(f => proyectar(f, columnas)), error: null };
      };
      const api = {
        select(c) { columnas = c || '*'; return api; },
        eq(col, val) { filtros.push(['eq', col, val]); return api; },
        in(col, val) { filtros.push(['in', col, val]); return api; },
        order() { return api; },
        limit(n) { limite = n; return api; },
        maybeSingle() {
          const r = ejecutar();
          return Promise.resolve({ data: r.data[0] || null, error: null });
        },
        then(ok, ko) { return Promise.resolve(ejecutar()).then(ok, ko); },
      };
      return api;
    },
  };
}

/* El usuario sale de la cabecera: la prueba es de autorización, no de tokens. */
function authFalsa(req, res, next) {
  const id = req.headers['x-usuario'];
  if (!id) return res.status(401).json({ error: 'Token requerido.' });
  req.user = { id };
  next();
}

function inyectar(relativa, exportsFalsos) {
  const ruta = path.resolve(__dirname, '..', relativa);
  require.cache[ruta] = { id: ruta, filename: ruta, loaded: true, exports: exportsFalsos };
}

let servidor;
let base;

before(async () => {
  /* Cada archivo de `node --test` corre en su propio proceso: lo que se
     inyecta aquí no se filtra a las demás pruebas. */
  inyectar('lib/supabase.js', cliente());
  inyectar('middleware/auth.js', { verifySupabaseJWT: authFalsa, verifySupabaseJWTOptional: authFalsa });

  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/eventos', require('../routes/torneos.js'));
  app.use('/eventos', require('../routes/torneoJurado.js'));
  await new Promise(r => { servidor = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(() => new Promise(r => servidor.close(r)));

async function pedir(usuario, ruta) {
  const r = await fetch(base + ruta, { headers: usuario ? { 'x-usuario': usuario } : {} });
  return { status: r.status, body: await r.json().catch(() => null) };
}

const LECTURAS = [
  '/eventos/ev-1/torneos',
  '/eventos/ev-1/torneos/t-1',
  '/eventos/ev-1/torneo/t-1/posiciones',
  '/eventos/ev-1/torneo/t-j/criterios',
  '/eventos/ev-1/torneo/t-j/rondas',
  '/eventos/ev-1/torneo/t-j/tabla-jurado',
];

/* ── El ataque ───────────────────────────────────────────────────────── */

test('una cuenta ajena al evento no lee ninguna lectura del panel de torneos', async () => {
  for (const ruta of LECTURAS) {
    const r = await pedir('extrano', ruta);
    assert.ok([403, 404].includes(r.status), `${ruta} respondió ${r.status} a una cuenta ajena`);
    assert.doesNotMatch(JSON.stringify(r.body), /capitana@correo\.com|1234567890/);
  }
});

test('el reproductor del informe: GET /eventos/:id/torneos/:torneoId con cuenta ajena da 403', async () => {
  const r = await pedir('extrano', '/eventos/ev-1/torneos/t-1');
  assert.equal(r.status, 403);
  assert.equal(r.body.equipos, undefined);
});

test('un miembro dado de baja tampoco entra', async () => {
  const r = await pedir('ex-miembro', '/eventos/ev-1/torneos/t-1');
  assert.equal(r.status, 403);
});

test('el dueño de OTRO evento no lee los torneos de éste', async () => {
  const r = await pedir('otro-dueno', '/eventos/ev-1/torneos/t-1');
  assert.equal(r.status, 403);
});

test('sin sesión, 401', async () => {
  const r = await pedir(null, '/eventos/ev-1/torneos/t-1');
  assert.equal(r.status, 401);
});

test('un torneo de otro evento no se lee por el evento propio', async () => {
  const r1 = await pedir('dueno', '/eventos/ev-1/torneos/t-2');
  assert.equal(r1.status, 404);
  const r2 = await pedir('dueno', '/eventos/ev-1/torneo/t-2/posiciones');
  assert.equal(r2.status, 404);
});

/* ── Lo que no se puede romper ──────────────────────────────────────── */

test('el jurado sigue viendo la llave, la tabla y los criterios', async () => {
  for (const ruta of LECTURAS) {
    const r = await pedir('jurado', ruta);
    assert.equal(r.status, 200, `${ruta} respondió ${r.status} al jurado`);
  }
});

test('el jurado ve los equipos, pero sin datos de contacto ni respuestas', async () => {
  const r = await pedir('jurado', '/eventos/ev-1/torneos/t-1');
  assert.equal(r.status, 200);
  assert.equal(r.body.equipos.length, 1);
  const eq = r.body.equipos[0];
  assert.equal(eq.nombre, 'Los Tigres');
  for (const c of ['contacto_email', 'contacto_user_id', 'ticket_id', 'respuestas']) {
    assert.equal(eq[c], undefined, `el jurado recibió ${c}`);
  }
  /* Y no es que se borren después: ni se piden a la base. */
  const sel = pedidas.filter(p => p.tabla === 'torneo_equipos').map(p => p.columnas);
  assert.ok(sel.every(c => c !== '*'), 'torneo_equipos se sigue leyendo con select(*)');
});

test('quien gestiona el torneo ve los datos de contacto', async () => {
  for (const quien of ['dueno', 'programacion']) {
    const r = await pedir(quien, '/eventos/ev-1/torneos/t-1');
    assert.equal(r.status, 200, `${quien}: ${r.status}`);
    const eq = r.body.equipos[0];
    assert.equal(eq.contacto_email, 'capitana@correo.com', `${quien} no recibió el contacto`);
    assert.deepEqual(eq.respuestas, { cedula: '1234567890' });
    assert.equal(eq.ticket_id, 'tk-1');
  }
});

test('la lista de torneos sigue trayendo el conteo de equipos para el equipo', async () => {
  const r = await pedir('jurado', '/eventos/ev-1/torneos');
  assert.equal(r.status, 200);
  const copa = r.body.torneos.find(t => t.id === 't-1');
  assert.equal(copa.equipos_count, 1);
  assert.equal(r.body.torneos.some(t => t.evento_id !== 'ev-1'), false);
});
