'use strict';
/* Enlace personal de invitación a una entrada privada.
 * Ver `firmaInvitacion` en lib/accesoEntrada.js. */
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { firmaInvitacion, resolverInvitacion } = require('../lib/accesoEntrada.js');

let antes;
beforeEach(() => { antes = { ...process.env }; process.env.INVITACION_SECRET = 'secreto-de-prueba'; });
afterEach(() => { process.env = antes; });

const TIPO_A = '11111111-1111-1111-1111-111111111111';
const TIPO_B = '22222222-2222-2222-2222-222222222222';
const listas = () => new Map([[TIPO_A, ['ana@feria.co', 'beto@feria.co']], [TIPO_B, ['ana@feria.co']], ['x', null]]);

test('cada correo de cada entrada tiene su propio enlace, y se resuelve', () => {
  const t = firmaInvitacion(TIPO_A, 'beto@feria.co');
  assert.match(t, /^[A-Za-z0-9_-]{32}$/);
  assert.deepEqual(resolverInvitacion(listas(), t), { tipoId: TIPO_A, email: 'beto@feria.co' });
  // El mismo correo en otra entrada es otro enlace: no abre la de al lado.
  assert.notEqual(firmaInvitacion(TIPO_B, 'ana@feria.co'), firmaInvitacion(TIPO_A, 'ana@feria.co'));
  assert.deepEqual(resolverInvitacion(listas(), firmaInvitacion(TIPO_B, 'ana@feria.co')), { tipoId: TIPO_B, email: 'ana@feria.co' });
});

test('el correo se normaliza: mayúsculas y espacios no cambian el enlace', () => {
  assert.equal(firmaInvitacion(TIPO_A, ' Beto@Feria.CO '), firmaInvitacion(TIPO_A, 'beto@feria.co'));
});

test('quitar el correo de la lista invalida su enlace', () => {
  const t = firmaInvitacion(TIPO_A, 'beto@feria.co');
  assert.equal(resolverInvitacion(new Map([[TIPO_A, ['ana@feria.co']]]), t), null);
});

test('un token inventado, de otro secreto o mal formado no vale', () => {
  const t = firmaInvitacion(TIPO_A, 'beto@feria.co');
  process.env.INVITACION_SECRET = 'otro';
  assert.equal(resolverInvitacion(listas(), t), null);
  for (const malo of ['', 'abc', null, 42, 'x'.repeat(32), `${t}x`]) {
    assert.equal(resolverInvitacion(listas(), malo), null);
  }
});

test('sin secreto estable no hay enlaces (ni se aceptan)', () => {
  const t = firmaInvitacion(TIPO_A, 'beto@feria.co');
  delete process.env.INVITACION_SECRET; delete process.env.JWT_SECRET;
  assert.equal(firmaInvitacion(TIPO_A, 'beto@feria.co'), null);
  assert.equal(resolverInvitacion(listas(), t), null);
});

test('el correo no viaja en el enlace', () => {
  const t = firmaInvitacion(TIPO_A, 'beto@feria.co');
  assert.ok(!Buffer.from(t, 'base64url').toString('latin1').includes('beto'));
});

test('la landing y el registro usan la invitación', () => {
  const rutas = fs.readFileSync(require.resolve('../routes/eventos.publicos.js'), 'utf8');
  assert.match(rutas, /resolverInvitacion\(listas, String\(req\.query\.inv\)\)/);
  assert.match(rutas, /invitado = resolverInvitacion\(listas, String\(req\.body\.invitacion\)\)/);
  assert.match(rutas, /Esta invitación es para otro correo/);
  assert.match(rutas, /Esta invitación ya se usó/);
  // Sin invitación, la regla de la cuenta verificada sigue igual.
  assert.match(rutas, /\} else if \(!await puedeRegistrarEntrada\(tipo\.id, req\.user, email\)\) \{/);
});

test('el registro con invitación no usa la forma de `not in` que MySQL no acepta', () => {
  /* La capa de MySQL (`enLista`) sólo acepta listas. Con la cadena '(a,b)'
     lanzaba y el registro daba 500 (1 de diciembre de 2026). */
  const rutas = fs.readFileSync(require.resolve('../routes/eventos.publicos.js'), 'utf8');
  assert.match(rutas, /\.not\('estado', 'in', \['invalido', 'cancelado', 'reembolsado'\]\)/);
  assert.doesNotMatch(rutas, /\.not\('estado', 'in', '\(/);
});

test('una entrada con lista no sale en la página para nadie, sólo con su enlace', () => {
  const rutas = fs.readFileSync(require.resolve('../routes/eventos.publicos.js'), 'utf8');
  const landing = rutas.slice(rutas.indexOf("const invitacion = req.query.inv"), rutas.indexOf('.sort((a, b) => (a.orden || 0) - (b.orden || 0));'));
  assert.match(landing, /invitacion\?\.tipoId === t\.id/);
  assert.match(landing, /t\.visible_publico !== false && listas\.get\(t\.id\) == null/);
  assert.doesNotMatch(landing.replace(/\/\*[\s\S]*?\*\//g, ''), /puedeObtenerEntrada/);
});
