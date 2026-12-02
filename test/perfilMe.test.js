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
const { prepararCambiosPerfil, validarBranding } = router._test;

const MARCA_DEL_PANEL = {
  primary: '#C9A227', accent: '#8B5CF6', bg: '#070C18', font: 'display', radius: 'lg',
  plataforma: 'Mi plataforma', tagline: 'Eventos que se recuerdan',
  web: 'https://mi-empresa.co', instagram: '@miempresa', whatsapp: '+57 300 000 0000',
  footer: 'Hecho en Bogotá',
};

test('la marca que envía el panel se acepta tal cual', () => {
  const r = validarBranding(MARCA_DEL_PANEL);
  assert.equal(r.error, undefined);
  assert.deepEqual(r.valor, MARCA_DEL_PANEL);
});

test('la marca: vacíos pasan a null y null la quita', () => {
  assert.deepEqual(validarBranding({ web: '', instagram: null, primary: '#fff' }).valor,
    { web: null, instagram: null, primary: '#fff' });
  assert.deepEqual(validarBranding(null), { valor: null });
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

function falsearProfiles({ error = null } = {}) {
  const escrito = [];
  const original = supabase.from;
  supabase.from = (tabla) => {
    let campos = null;
    const q = {
      update: c => { campos = c; escrito.push({ tabla, campos: c }); return q; },
      eq: () => q, select: () => q,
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
      assert.deepEqual(f.escrito[0].campos.branding, MARCA_DEL_PANEL);
      assert.equal(f.escrito[0].tabla, 'profiles');

      const malo = await fetch(base, {
        method: 'PATCH',
        headers: { Authorization: 'u1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ branding: { primary: 'red;}body{display:none' } }),
      });
      assert.equal(malo.status, 400);
      assert.equal(f.escrito.length, 1, 'una marca inválida no debe llegar a la base');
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
