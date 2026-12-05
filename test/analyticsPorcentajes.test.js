'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/* La tasa de asistencia y la conversión no pueden pasar de 100 %. */
test('analytics: asistencia sobre boletas válidas y conversión acotada a 100', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'analytics.js'), 'utf8');
  assert.match(src, /const ticketsValidos = ticketsPagados \+ asistencias;/);
  assert.match(src, /asistencias \/ ticketsValidos/);
  assert.match(src, /Math\.min\(100, \(totalTickets \/ uniqueVisitors\) \* 100\)/);
  const ag = fs.readFileSync(path.join(__dirname, '..', 'lib', 'agente.js'), 'utf8');
  assert.match(ag, /asistencias \/ \(pagados \+ asistencias\)/);
});
