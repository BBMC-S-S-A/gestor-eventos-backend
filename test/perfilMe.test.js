'use strict';

/* PATCH /me ampliado (FL-03).
 *
 * Completar perfil y la marca de la cuenta escribían en `profiles` con el
 * cliente de Supabase del navegador. Con la autenticación propia eso no llega
 * a MariaDB y, sin Supabase, bloquea el alta de cualquier usuario nuevo. Ahora
 * todo pasa por PATCH /me, que admite también `empresa_logo_url` y `branding`.
 *
 * Lo que se cubre: que los campos nuevos lleguen a la base, y que no se pueda
 * colar nada peligroso por ellos (un `javascript:` como logo, CSS dentro de un
 * color que acaba en una variable de estilo, claves que nadie pidió), y que un
 * error de la base no salga tal cual en la respuesta. */

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');

process.env.SUPABASE_URL ||= 'https://ficticio.supabase.co';
process.env.SUPABASE_SERVICE_KEY ||= 'falsa';

const supabase = require('../lib/supabase.js');
const auth = require('../middleware/auth.js');
const express = require('express');

mock.method(auth, 'verifySupabaseJWT', (req, res, next) => {
  const id = req.get('Authorization');
  if (!id) return res.sendStatus(401);
  req.user = { id, email: 'nuevo@example.com', user_metadata: {} };
  next();
});

const router = require('../routes/me.js');
const { prepararCambiosPerfil, validarBranding, mezclarBranding } = router._test;

const MARCA_DEL_PANEL = {
  primary: '#C9A227', accent: '#8B5CF6', bg: '#070C18', font: 'display', radius: 'lg',
  plataforma: 'Mi plataforma', tagline: 'Eventos que se recuerdan',
  web: 'https://mi-empresa.co', instagram: '@miempresa', whatsapp: '+57 300 000 0000',
  footer: 'Hecho en Bogotá',
};

/* Lo que se guarda: igual que el panel, salvo Instagram, que se normaliza a
   la URL del perfil. */
const MARCA_GUARDADA = { ...MARCA_DEL_PANEL, instagram: 'https://instagram.com/miempresa' };

test('la marca que envía el panel se acepta (Instagram normalizado)', () => {
  const r = validarBranding(MARCA_DEL_PANEL);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.valor, MARCA_GUARDADA);
});

test('la marca: vacíos pasan a null (borrar la clave) y null entero guarda {}', () => {
  assert.deepEqual(validarBranding({ web: '', instagram: null, primary: '#fff' }).valor,
    { web: null, instagram: null, primary: '#fff' });
  /* La columna es NOT NULL DEFAULT '{}': guardar NULL daba 500. */
  assert.deepEqual(validarBranding(null).valor, {});
  assert.equal(validarBranding(null).reemplazar, true);
  assert.deepEqual(prepararCambiosPerfil({ branding: null }), { updates: { branding: {} }, brandingParcial: false });
});

test('Instagram admite @usuario, usuario o la URL del perfil, y guarda la URL', () => {
  for (const [entrada, esperado] of [
    ['@miempresa', 'https://instagram.com/miempresa'],
    ['miempresa', 'https://instagram.com/miempresa'],
    ['  @mi.empresa_2  ', 'https://instagram.com/mi.empresa_2'],
    ['https://instagram.com/miempresa', 'https://instagram.com/miempresa'],
    ['https://www.instagram.com/miempresa/', 'https://instagram.com/miempresa'],
    ['http://instagram.com/miempresa?hl=es', 'https://instagram.com/miempresa'],
    ['instagram.com/miempresa', 'https://instagram.com/miempresa'],
  ]) {
    assert.deepEqual(validarBranding({ instagram: entrada }).valor, { instagram: esperado }, entrada);
  }
  for (const malo of [
    'https://evil.co/miempresa',
    'https://instagram.com.evil.co/x',
    'https://user:pw@instagram.com/x',
    'https://instagram.com/a/b',
    'https://instagram.com/',
    'ftp://instagram.com/x',
    '@con espacios',
    '<script>',
    'x'.repeat(31),
  ]) {
    assert.ok(validarBranding({ instagram: malo }).error, `debía rechazar ${malo}`);
  }
});

/* Ataque: cualquier clave que acabe en un href o un src de la página pública
   rechaza `javascript:` y compañía, con mayúsculas, espacios o tabuladores
   incluidos. Si mañana se añade una clave de enlace, entra en esta lista. */
const CLAVES_ENLACE = ['web', 'instagram', 'whatsapp'];
const ESQUEMAS_PELIGROSOS = [
  'javascript:alert(1)',
  'JaVaScRiPt:alert(document.cookie)',
  ' javascript:alert(1)',
  'java\tscript:alert(1)',
  'vbscript:msgbox(1)',
  'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
  'file:///etc/passwd',
  'blob:https://x.co/1',
];

test('ataque: ninguna clave de enlace de la marca acepta un esquema que no sea http(s)', () => {
  for (const k of CLAVES_ENLACE) {
    for (const v of ESQUEMAS_PELIGROSOS) {
      assert.ok(validarBranding({ [k]: v }).error, `${k} debía rechazar ${JSON.stringify(v)}`);
    }
  }
  assert.ok(prepararCambiosPerfil({ empresa_logo_url: 'JavaScript:alert(1)' }).error);
  assert.ok(prepararCambiosPerfil({ avatar_url: 'javascript:alert(1)' }).error);
});

test('ataque: valores que no son texto en la marca', () => {
  for (const k of ['web', 'instagram', 'whatsapp', 'tagline', 'footer', 'plataforma', 'primary', 'font']) {
    for (const v of [{ a: 1 }, ['x'], 42, true]) {
      assert.ok(validarBranding({ [k]: v }).error, `${k} debía rechazar ${JSON.stringify(v)}`);
    }
  }
});

test('la marca se mezcla con la guardada; null en una clave la borra', () => {
  const guardada = { primary: '#000', web: 'https://a.co', ocultar_marca: true };
  assert.deepEqual(mezclarBranding(guardada, { primary: '#fff', web: null }),
    { primary: '#fff', ocultar_marca: true });
  assert.deepEqual(mezclarBranding(JSON.stringify(guardada), { accent: '#111' }),
    { ...guardada, accent: '#111' });
  assert.deepEqual(mezclarBranding(null, { accent: '#111' }), { accent: '#111' });
  assert.deepEqual(mezclarBranding('no es json', { accent: '#111' }), { accent: '#111' });
  assert.deepEqual(mezclarBranding(['x'], { accent: null }), {});
});

test('PATCH /me valida tipo y longitud de los campos de texto', () => {
  for (const malo of [
    { nombre: { a: 1 } },
    { nombre: ['Ana'] },
    { nombre: 123 },
    { nombre: null },
    { nombre: '   ' },
    { nombre: 'x'.repeat(121) },
    { handle: '<x>' },
    { handle: 'con espacio' },
    { handle: 'x'.repeat(41) },
    { handle: { $ne: 1 } },
    { empresa: { a: 1 } },
    { empresa: 'x'.repeat(161) },
    { ciudad: 7 },
    { telefono: 'x'.repeat(41) },
    { ocupacion: [] },
    { bio: 'x'.repeat(1001) },
  ]) {
    assert.ok(prepararCambiosPerfil(malo).error, `debía rechazar ${JSON.stringify(malo).slice(0, 60)}`);
  }
  assert.deepEqual(prepararCambiosPerfil({ handle: ' Ana.B-2_ ' }).updates, { handle: 'ana.b-2_' });
  assert.deepEqual(prepararCambiosPerfil({ handle: '', empresa: null, bio: '  ' }).updates,
    { handle: null, empresa: null, bio: null });
  assert.deepEqual(prepararCambiosPerfil({ nombre: '  Ana  ' }).updates, { nombre: 'Ana' });
  assert.ok(prepararCambiosPerfil(null).error);
  assert.ok(prepararCambiosPerfil(JSON.parse('{"__proto__":{"nombre":"x"}}')).error);
});

test('la marca rechaza CSS colado en un color, claves desconocidas y enlaces peligrosos', () => {
  for (const malo of [
    { primary: 'red;background:url(https://x.io/a)' },
    { bg: 'url(javascript:alert(1))' },
    { accent: 123 },
    { font: 'Comic Sans' },
    { radius: '999px' },
    { web: 'javascript:alert(1)' },
    { logo_html: '<script>' },
    JSON.parse('{"__proto__":{"admin":true},"primary":"#fff"}'),
    { constructor: 'x' },
    { footer: 'x'.repeat(501) },
  ]) {
    assert.ok(validarBranding(malo).error, `debía rechazar ${JSON.stringify(malo)}`);
  }
  assert.ok(validarBranding('{"primary":"#fff"}').error);
  assert.ok(validarBranding([]).error);
});

test('PATCH /me valida el logo como imagen segura', () => {
  assert.ok(prepararCambiosPerfil({ empresa_logo_url: 'javascript:alert(1)' }).error);
  assert.ok(prepararCambiosPerfil({ empresa_logo_url: 'data:text/html;base64,AAAA' }).error);
  assert.deepEqual(prepararCambiosPerfil({ empresa_logo_url: '' }).updates, { empresa_logo_url: null });
  assert.deepEqual(prepararCambiosPerfil({ empresa_logo_url: ' https://cdn.co/l.png ' }).updates,
    { empresa_logo_url: 'https://cdn.co/l.png' });
});

test('PATCH /me ignora campos que no son editables', () => {
  assert.ok(prepararCambiosPerfil({ id: 'otro', rol: 'admin' }).error);
  assert.deepEqual(prepararCambiosPerfil({ nombre: 'Ana', id: 'otro', plan: 'pro' }).updates, { nombre: 'Ana' });
});

async function conServidor(fn) {
  const app = express();
  app.use(express.json());
  app.use('/me', router);
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/me`;
  try { await fn(base); } finally { server.close(); }
}

function falsearProfiles({ error = null, branding = {} } = {}) {
  const escrito = [];
  const original = supabase.from;
  supabase.from = (tabla) => {
    let campos = null;
    const q = {
      update: c => { campos = c; escrito.push({ tabla, campos: c }); return q; },
      eq: () => q, select: () => q,
      maybeSingle: async () => ({ data: { id: 'u1', branding }, error: null }),
      single: async () => (error ? { data: null, error } : { data: { id: 'u1', ...campos }, error: null }),
    };
    return q;
  };
  return { escrito, restaurar: () => { supabase.from = original; } };
}

test('PATCH /me guarda en profiles lo que manda Completar perfil y la marca', async () => {
  const f = falsearProfiles();
  try {
    await conServidor(async (base) => {
      const r = await fetch(base, {
        method: 'PATCH',
        headers: { Authorization: 'u1', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nombre: 'Ana', telefono: '+57 3000000000', empresa: 'ACME', ocupacion: 'Productora',
          ciudad: 'Colombia', avatar_url: null,
          empresa_logo_url: 'https://cdn.co/logo.png', branding: MARCA_DEL_PANEL,
        }),
      });
      assert.equal(r.status, 200);
      const { profile } = await r.json();
      assert.equal(profile.empresa, 'ACME');
      assert.deepEqual(f.escrito[0].campos.branding, MARCA_GUARDADA);
      assert.equal(f.escrito[0].tabla, 'profiles');

      const malo = await fetch(base, {
        method: 'PATCH',
        headers: { Authorization: 'u1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ branding: { primary: 'red;}body{display:none' } }),
      });
      assert.equal(malo.status, 400);
      assert.equal(f.escrito.length, 1, 'una marca inválida no debe llegar a la base');

      const ig = await fetch(base, {
        method: 'PATCH',
        headers: { Authorization: 'u1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ branding: { instagram: 'javascript:alert(document.cookie)' } }),
      });
      assert.equal(ig.status, 400);
      const nombre = await fetch(base, {
        method: 'PATCH',
        headers: { Authorization: 'u1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre: { $gt: '' } }),
      });
      assert.equal(nombre.status, 400);
      assert.equal(f.escrito.length, 1, 'nada inválido debe llegar a la base');
    });
  } finally { f.restaurar(); }
});

test('PATCH /me mezcla la marca con la guardada y branding:null guarda {}', async () => {
  const f = falsearProfiles({ branding: JSON.stringify({ primary: '#000', web: 'https://a.co', footer: 'pie' }) });
  try {
    await conServidor(async (base) => {
      const patch = body => fetch(base, {
        method: 'PATCH',
        headers: { Authorization: 'u1', 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal((await patch({ branding: { primary: '#fff', web: null } })).status, 200);
      assert.deepEqual(f.escrito[0].campos.branding, { primary: '#fff', footer: 'pie' });
      assert.equal((await patch({ branding: null })).status, 200);
      assert.deepEqual(f.escrito[1].campos.branding, {});
    });
  } finally { f.restaurar(); }
});

test('PATCH /me no devuelve el error crudo de la base', async () => {
  const f = falsearProfiles({ error: { message: 'ER_NO_SUCH_TABLE: profiles_secreta' } });
  const consola = mock.method(console, 'error', () => {});
  try {
    await conServidor(async (base) => {
      const r = await fetch(base, {
        method: 'PATCH',
        headers: { Authorization: 'u1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ nombre: 'Ana' }),
      });
      assert.equal(r.status, 500);
      const cuerpo = await r.text();
      assert.ok(!cuerpo.includes('profiles_secreta'), cuerpo);
    });
  } finally { f.restaurar(); consola.mock.restore(); }
});
