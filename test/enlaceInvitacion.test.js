'use strict';
/* Enlace personal de invitación a una entrada privada.
 * Ver `firmaInvitacion` en lib/accesoEntrada.js. */
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { firmaInvitacion, resolverInvitacion, firmaInvitacionOrg, resolverInvitaciones } = require('../lib/accesoEntrada.js');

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
  assert.match(rutas, /resolverInvitaciones\(listas, evento\.owner_id, String\(req\.query\.inv\)\)/);
  assert.match(rutas, /const r = resolverInvitaciones\(listas, evento\.owner_id, String\(req\.body\.invitacion\)\);/);
  assert.match(rutas, /invitado = r && r\.tipoIds\.includes\(tipo\.id\) \? r : null;/);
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
  assert.match(landing, /invitacion\?\.tipoIds\.includes\(t\.id\)/);
  assert.match(landing, /t\.visible_publico !== false && listas\.get\(t\.id\) == null/);
  assert.doesNotMatch(landing.replace(/\/\*[\s\S]*?\*\//g, ''), /puedeObtenerEntrada/);
});

/* ── Un enlace por invitado (organizador + correo) ────────────────────── */
const ORG = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const OTRA_ORG = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';

test('un solo enlace abre TODAS las entradas del correo', () => {
  const t = firmaInvitacionOrg(ORG, 'ana@feria.co');
  assert.match(t, /^[A-Za-z0-9_-]{32}$/);
  const r = resolverInvitaciones(listas(), ORG, t);
  assert.equal(r.email, 'ana@feria.co');
  assert.deepEqual(r.tipoIds.sort(), [TIPO_A, TIPO_B].sort());
  // Beto sólo está en A.
  assert.deepEqual(resolverInvitaciones(listas(), ORG, firmaInvitacionOrg(ORG, 'beto@feria.co')).tipoIds, [TIPO_A]);
});

test('el enlace es del organizador: no abre eventos de otro', () => {
  const t = firmaInvitacionOrg(OTRA_ORG, 'ana@feria.co');
  assert.equal(resolverInvitaciones(listas(), ORG, t), null);
});

test('los enlaces por entrada ya enviados siguen valiendo', () => {
  const vieja = firmaInvitacion(TIPO_B, 'ana@feria.co');
  assert.deepEqual(resolverInvitaciones(listas(), ORG, vieja), { email: 'ana@feria.co', tipoIds: [TIPO_B] });
});

test('quitar el correo de todas las listas invalida el enlace único', () => {
  const t = firmaInvitacionOrg(ORG, 'beto@feria.co');
  assert.equal(resolverInvitaciones(new Map([[TIPO_A, ['ana@feria.co']]]), ORG, t), null);
});

test('la página «Tus invitaciones» junta los eventos del organizador', () => {
  const rutas = fs.readFileSync(require.resolve('../routes/eventos.publicos.js'), 'utf8');
  assert.match(rutas, /router\.get\('\/slug\/:slug\/invitaciones', authLimiter,/);
  assert.match(rutas, /\.eq\('owner_id', base\.owner_id\)/);
  assert.match(rutas, /resolverInvitaciones\(listas, base\.owner_id, token\)/);
  const tickets = fs.readFileSync(require.resolve('../routes/tickets.js'), 'utf8');
  assert.match(tickets, /token: firmaInvitacionOrg\(ev\.owner_id, email\)/);
});
