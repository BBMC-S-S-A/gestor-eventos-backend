'use strict';
/* Una entrada que no sale en la página pública, pero se reparte por enlace
   (`?entrada=`): un formulario para un colegio, los ponentes, un patrocinador. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

process.env.INVITACION_SECRET = process.env.INVITACION_SECRET || 'secreto-de-prueba';
const { firmaEnlaceEntrada, resolverEnlaceEntrada, firmaInvitacion } = require('../lib/accesoEntrada.js');

const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

test('el enlace de una entrada abre esa entrada y ninguna otra', () => {
  const t = firmaEnlaceEntrada(A);
  assert.match(t, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(resolverEnlaceEntrada([A, B], t), A);
  assert.equal(resolverEnlaceEntrada([B], t), null);
  assert.equal(resolverEnlaceEntrada([A, B], firmaEnlaceEntrada(B)), B);
});

test('el enlace no se adivina con el id, ni vale una invitación personal', () => {
  assert.equal(resolverEnlaceEntrada([A], A), null);
  assert.equal(resolverEnlaceEntrada([A], 'x'.repeat(32)), null);
  assert.equal(resolverEnlaceEntrada([A], firmaInvitacion(A, 'ana@feria.co')), null);
  assert.equal(resolverEnlaceEntrada([A], undefined), null);
});

test('la landing abre la entrada del enlace, pero nunca una con lista de correos', () => {
  const rutas = fs.readFileSync(require.resolve('../routes/eventos.publicos.js'), 'utf8');
  const landing = rutas.slice(rutas.indexOf("router.get('/slug/:slug',"), rutas.indexOf('.sort((a, b) => (a.orden || 0) - (b.orden || 0));'));
  assert.match(landing, /resolverEnlaceEntrada\(\s*\(evento\.ticket_types \|\| \[\]\)\.filter\(t => t\.activo && listas\.get\(t\.id\) == null\)/);
  assert.match(landing, /invitacion\?\.tipoIds\.includes\(t\.id\) \|\| t\.id === porEnlace/);
  assert.match(landing, /evento\.enlace_entrada = \{ ticket_type_id: porEnlace \}/);
});

test('el panel recibe el enlace sólo de las entradas sin lista de correos', () => {
  const rutas = fs.readFileSync(require.resolve('../routes/tickets.js'), 'utf8');
  assert.match(rutas, /enlace_entrada: correos == null \? firmaEnlaceEntrada\(ticketId\) : null/);
});

test('la lista de boletas del panel dice cuáles son privadas y trae el enlace de las demás', () => {
  const rutas = fs.readFileSync(require.resolve('../routes/tickets.js'), 'utf8');
  const lista = rutas.slice(rutas.indexOf("router.get('/:eventoId/tickets',"), rutas.indexOf("router.post('/:eventoId/tickets',"));
  assert.match(lista, /listasDeEntrada\(\(data \|\| \[\]\)\.map\(t => t\.id\)\)/);
  assert.match(lista, /privada: correos !== null/);
  assert.match(lista, /invitados: correos \? correos\.length : 0/);
  assert.match(lista, /enlace_entrada: correos === null \? firmaEnlaceEntrada\(t\.id\) : null/);
});
