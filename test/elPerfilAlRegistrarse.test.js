'use strict';

/* Quien se registra con la identidad propia puede crear su primer evento.
 *
 * ── El fallo (FL-05 / L1) ────────────────────────────────────────────────
 *
 * Con `AUTH_PROPIA` y `DATOS_PROPIOS` encendidas, el registro (correo o
 * Google) sólo escribía `usuarios` en la base `auth`. Nadie creaba la fila de
 * `profiles` en la base `datos`, y `eventos.owner_id` tiene clave ajena hacia
 * ella: el primer «Crear evento» respondía 500 con
 *
 *     Cannot add or update a child row: a foreign key constraint fails
 *     (... CONSTRAINT `eventos_owner_id_fkey` ...)
 *
 * ── Qué se prueba ────────────────────────────────────────────────────────
 *
 *   1. registro → confirmar → login → POST /eventos responde 201, con la
 *      ruta de verdad montada en Express y el token de verdad.
 *   2. Una cuenta vieja, creada sin perfil, también: la red de seguridad de
 *      `POST /eventos` lo crea antes del INSERT.
 *   3. Google crea el perfil al crear la cuenta.
 *   4. Un fallo al crear el perfil no tumba el registro.
 *   5. La red de seguridad consulta la base una vez por usuario y proceso.
 *
 * Sin MySQL ni Supabase: las dos bases y el cliente de datos son falsos, y
 * el cliente de datos aplica la clave ajena como lo hace MySQL.
 *
 * Correr: npm test */

process.env.JWT_SECRET = 'secreto-de-prueba-que-no-es-el-de-produccion';
process.env.AUTH_PROPIA = 'true';
process.env.DATOS_PROPIOS = 'true';
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://ficticio.supabase.co';
process.env.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || 'falsa';

const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const express = require('express');

const { crearRepoFalso, crearCorreosFalsos, uuid } = require('./_repoFalso.js');

/* ── Las dos bases de mentira ─────────────────────────────────────────── */

const repo = crearRepoFalso();
const profiles = new Map();              // id → fila (base `datos`)
const consultasDatos = [];
let fallarDatos = null;

function bdFalsa(nombre) {
  async function consultar(sql, params = []) {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (nombre === 'datos') {
      consultasDatos.push(s);
      if (fallarDatos) throw fallarDatos;
      if (/^SELECT 1 AS n FROM `profiles` WHERE `id` = \?/.test(s)) {
        return profiles.has(params[0]) ? [{ n: 1 }] : [];
      }
      if (/^INSERT IGNORE INTO `profiles`/.test(s)) {
        const [id, email, nombreP, avatar_url] = params;
        const chocaCorreo = [...profiles.values()].some(p => p.email === email);
        if (profiles.has(id) || chocaCorreo) return { affectedRows: 0 };
        if (nombreP == null) throw new Error("Column 'nombre' cannot be null");
        profiles.set(id, { id, email, nombre: nombreP, avatar_url });
        return { affectedRows: 1 };
      }
    }
    if (nombre === 'auth' && /FROM `usuarios` WHERE `id` = \?/.test(s)) {
      const u = await repo.porId(params[0]);
      return u ? [{ email: u.email, metadata: JSON.stringify(u.metadata) }] : [];
    }
    throw new Error(`consulta no prevista en la base falsa (${nombre}): ${s}`);
  }
  return {
    consultar,
    unaFila: async (sql, params) => (await consultar(sql, params))[0] || null,
  };
}

const rutaMysql = require.resolve(path.join(__dirname, '..', 'core', 'db', 'mysql.js'));
require.cache[rutaMysql] = {
  id: rutaMysql, filename: rutaMysql, loaded: true,
  exports: { bd: bdFalsa, cerrar: async () => {}, separadas: () => true, NOMBRES: ['auth', 'datos'] },
};

/* ── El cliente de datos de mentira, con la clave ajena de MySQL ─────── */

const eventosCreados = [];
function resolver(st) {
  if (st.tabla === 'eventos' && st.op === 'insert') {
    const fila = st.payload;
    if (!profiles.has(fila.owner_id)) {
      return { data: null, error: { message: 'Cannot add or update a child row: a foreign key constraint fails (`gestek_datos`.`eventos`, CONSTRAINT `eventos_owner_id_fkey` FOREIGN KEY (`owner_id`) REFERENCES `profiles` (`id`))' } };
    }
    const creado = { id: uuid(), ...fila };
    eventosCreados.push(creado);
    return { data: creado, error: null };
  }
  return { data: st.uno ? null : [], error: null, count: 0 };
}
function desde(tabla) {
  const st = { tabla, op: 'select', payload: null, uno: false };
  const p = new Proxy({}, {
    get(_, k) {
      if (k === 'then') return (ok, mal) => Promise.resolve(resolver(st)).then(ok, mal);
      if (k === 'insert') return (x) => { st.op = 'insert'; st.payload = x; return p; };
      if (k === 'single' || k === 'maybeSingle') return () => { st.uno = true; return p; };
      return () => p;
    },
  });
  return p;
}
const rutaSupabase = require.resolve(path.join(__dirname, '..', 'lib', 'supabase.js'));
require.cache[rutaSupabase] = {
  id: rutaSupabase, filename: rutaSupabase, loaded: true,
  exports: { from: desde, rpc: async () => ({ data: null, error: null }) },
};

/* ── Ahora sí, el código de verdad ─────────────────────────────────────── */

const { crearServicio } = require('../modules/auth/servicio.js');
const google = require('../modules/auth/google.js');
const perfiles = require('../modules/perfiles');
const servicio = crearServicio({ repo, correos: crearCorreosFalsos(repo._estado) });

let servidor, base;
test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/eventos', require('../routes/eventos.js'));
  await new Promise(r => { servidor = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});
test.after(() => new Promise(r => servidor.close(r)));

const CLAVE = 'contraseña-larga-de-prueba';

async function crearEvento(token, titulo = 'Mi primer evento') {
  const r = await fetch(`${base}/eventos`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ titulo, fecha_inicio: '2027-03-01T18:00:00' }),
  });
  return { status: r.status, cuerpo: await r.json() };
}

async function registrarYEntrar(email, nombre) {
  const r = await servicio.registro({ email, password: CLAVE, metadata: { full_name: nombre } });
  assert.equal(r.ok, true);
  const correo = repo._estado.correosEnviados.filter(c => c.tipo === 'confirmacion' && c.para === email).at(-1);
  assert.equal((await servicio.confirmar({ token: correo.token })).ok, true);
  const l = await servicio.login({ email, password: CLAVE });
  assert.equal(l.ok, true, JSON.stringify(l));
  return l.sesion;
}

test('registro → login → POST /eventos responde 201', async () => {
  const sesion = await registrarYEntrar('nueva@ejemplo.com', 'Nueva Organizadora');
  const id = sesion.usuario.id;

  /* El perfil ya está desde el registro, con el nombre que dio. */
  assert.deepEqual(profiles.get(id),
    { id, email: 'nueva@ejemplo.com', nombre: 'Nueva Organizadora', avatar_url: null });

  const { status, cuerpo } = await crearEvento(sesion.access_token);
  assert.equal(status, 201, JSON.stringify(cuerpo));
  assert.equal(cuerpo.evento.owner_id, id);
});

test('una cuenta que ya existía sin perfil también crea su evento', async () => {
  /* Así quedaron las cuentas creadas antes del arreglo: `usuarios` sí,
     `profiles` no. */
  const sesion = await registrarYEntrar('vieja@ejemplo.com', 'Cuenta Vieja');
  const id = sesion.usuario.id;
  profiles.delete(id);
  perfiles._conPerfil.delete(id);

  const { status, cuerpo } = await crearEvento(sesion.access_token);
  assert.equal(status, 201, JSON.stringify(cuerpo));
  /* El nombre sale de `usuarios.metadata`, no del token (que no lo lleva). */
  assert.equal(profiles.get(id).nombre, 'Cuenta Vieja');
  assert.equal(profiles.get(id).email, 'vieja@ejemplo.com');
});

test('sin la red de seguridad, la misma cuenta choca con la clave ajena', async () => {
  /* Comprueba que la prueba de arriba mide algo: el cliente falso sí aplica
     la clave ajena. Si se quitara `asegurarPerfilPropio` de POST /eventos, la
     prueba anterior daría este mismo 500. */
  const r = await require('../lib/supabase.js').from('eventos')
    .insert({ owner_id: 'nadie', titulo: 'x' }).select('*').single();
  assert.match(r.error.message, /eventos_owner_id_fkey/);
});

test('la red de seguridad mira la base una sola vez por usuario', async () => {
  const sesion = await registrarYEntrar('repetida@ejemplo.com', 'Repetida');
  consultasDatos.length = 0;
  await crearEvento(sesion.access_token, 'Uno');
  await crearEvento(sesion.access_token, 'Dos');
  await crearEvento(sesion.access_token, 'Tres');
  const miradas = consultasDatos.filter(s => /FROM `profiles`/.test(s));
  assert.equal(miradas.length, 0, 'ya se creó al registrarse: no hace falta mirar');
});

test('Google crea el perfil al crear la cuenta', async () => {
  const { usuario, nuevo } = await google.resolverUsuario(
    { sub: 'g-123', email: 'Gente@Gmail.com', email_verified: true, name: 'Gente Google', picture: 'https://lh3.googleusercontent.com/a/x' },
    { repo });
  assert.equal(nuevo, true);
  assert.deepEqual(profiles.get(usuario.id), {
    id: usuario.id, email: 'gente@gmail.com', nombre: 'Gente Google',
    avatar_url: 'https://lh3.googleusercontent.com/a/x',
  });
});

test('sin nombre, el perfil se llama como el correo (nombre es NOT NULL)', () => {
  const f = perfiles.filaDePerfil({ id: 'x', email: 'sin.nombre@ejemplo.com', metadata: {} });
  assert.equal(f.nombre, 'sin.nombre');
  assert.equal(f.avatar_url, null);
});

test('si la base de datos falla, el registro sigue y el evento se crea después', async () => {
  fallarDatos = new Error('ECONNREFUSED');
  const avisos = [];
  const original = console.warn;
  console.warn = (m) => avisos.push(String(m));
  let r;
  try {
    r = await servicio.registro({ email: 'caida@ejemplo.com', password: CLAVE, metadata: { full_name: 'Caída' } });
  } finally {
    console.warn = original;
    fallarDatos = null;
  }
  assert.equal(r.ok, true);
  assert.ok(avisos.some(a => a.includes('no pude crear el perfil')));
  /* El mensaje de la base va al registro del servidor, no a la respuesta. */
  assert.ok(!JSON.stringify(r).includes('ECONNREFUSED'));

  const correo = repo._estado.correosEnviados.filter(c => c.para === 'caida@ejemplo.com').at(-1);
  await servicio.confirmar({ token: correo.token });
  const l = await servicio.login({ email: 'caida@ejemplo.com', password: CLAVE });
  const { status } = await crearEvento(l.sesion.access_token);
  assert.equal(status, 201);
  assert.equal(profiles.get(l.sesion.usuario.id).nombre, 'Caída');
});

test('un perfil viejo con el mismo correo no se pisa ni se da por bueno', async () => {
  profiles.set('otro-id', { id: 'otro-id', email: 'choque@ejemplo.com', nombre: 'Viejo', avatar_url: null });
  const r = await perfiles.crearPerfilPropio(
    { id: 'id-nuevo', email: 'choque@ejemplo.com', metadata: {} }, { avisar: () => {} });
  assert.equal(r, 'ignorado');
  assert.equal(profiles.get('otro-id').nombre, 'Viejo');
  assert.equal(perfiles._conPerfil.has('id-nuevo'), false);
});

/* ── scripts/rellenarPerfiles.js ──────────────────────────────────────── */

function basesDelScript() {
  const usuarios = [
    { id: 'a', email: 'a@ejemplo.com', metadata: '{"full_name":"Ana"}' },
    { id: 'b', email: 'b@ejemplo.com', metadata: { avatar_url: 'https://x/y.png' } },
    { id: 'c', email: 'c@ejemplo.com', metadata: null },
    { id: 'd', email: 'choca@ejemplo.com', metadata: '{}' },
  ];
  const filas = new Map([
    ['a', { id: 'a', email: 'a@ejemplo.com' }],
    ['viejo', { id: 'viejo', email: 'choca@ejemplo.com' }],
  ]);
  const escrituras = [];
  const auth = { consultar: async () => usuarios };
  const datos = {
    consultar: async (sql, params) => {
      if (/^SELECT/.test(sql)) return [...filas.values()];
      escrituras.push(params);
      const [id, email, nombre, avatar_url] = params;
      if (filas.has(id)) return { affectedRows: 0 };
      filas.set(id, { id, email, nombre, avatar_url });
      return { affectedRows: 1 };
    },
  };
  return { auth, datos, filas, escrituras };
}

test('rellenarPerfiles --simular no escribe nada', async () => {
  const { rellenar } = require('../scripts/rellenarPerfiles.js');
  const b = basesDelScript();
  const r = await rellenar({ ...b, simular: true });
  assert.equal(b.escrituras.length, 0);
  assert.equal(r.faltaban, 3);
  assert.equal(r.conflictos.length, 1);
});

test('rellenarPerfiles crea lo que falta, respeta los conflictos y es idempotente', async () => {
  const { rellenar } = require('../scripts/rellenarPerfiles.js');
  const b = basesDelScript();
  const r1 = await rellenar(b);
  assert.equal(r1.creados, 2);
  assert.deepEqual(r1.conflictos, [{ id: 'd', email: 'choca@ejemplo.com', perfilConEseCorreo: 'viejo' }]);
  assert.equal(b.filas.get('b').avatar_url, 'https://x/y.png');
  assert.equal(b.filas.get('b').nombre, 'b');
  assert.equal(b.filas.get('c').nombre, 'c');
  assert.equal(b.filas.has('d'), false);

  const r2 = await rellenar(b);
  assert.equal(r2.creados, 0);
  assert.equal(r2.faltaban, 1, 'sólo queda el conflicto');
  assert.equal(b.escrituras.length, 2);
});
