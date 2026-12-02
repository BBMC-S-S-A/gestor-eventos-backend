'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { validarSolicitud, armarCorreo, TOPES } = require('../lib/cotizacion.js');

const leer = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const base = { nombre: 'Ana', correo: 'Ana@Correo.com', respuestas: { tipo: 'Feria', preocupaciones: ['Filas'] } };

test('valida nombre y correo', () => {
  assert.strictEqual(validarSolicitud({}).ok, false);
  assert.strictEqual(validarSolicitud({ ...base, correo: 'x' }).ok, false);
  assert.strictEqual(validarSolicitud({ ...base, nombre: 'A' }).ok, false);
  const v = validarSolicitud(base);
  assert.ok(v.ok);
  assert.strictEqual(v.datos.correo, 'ana@correo.com');
});

test('topes de largo', () => {
  const v = validarSolicitud({ ...base, mensaje: 'x'.repeat(9999), empresa: 'y'.repeat(999),
    respuestas: { preocupaciones: Array(50).fill('z') } });
  assert.strictEqual(v.datos.mensaje.length, TOPES.mensaje);
  assert.strictEqual(v.datos.empresa.length, TOPES.empresa);
  assert.ok(v.datos.respuestas.preocupaciones.length <= 12);
});

test('el correo escapa HTML', () => {
  const v = validarSolicitud({ ...base, mensaje: '<script>alert(1)</script>' });
  assert.ok(!armarCorreo(v.datos).html.includes('<script>'));
});

test('la ruta limita por IP, tiene honeypot y 503 sin correo', () => {
  const s = leer('routes/cotizacion.js');
  assert.match(s, /rateLimit\(/);
  assert.match(s, /max: 5/);
  assert.match(s, /body\.web/);
  assert.match(s, /status\(503\)/);
  assert.match(s, /replyTo: v\.datos\.correo/);
  assert.match(s, /COTIZACIONES_EMAIL/);
  assert.match(leer('index.js'), /routes\/cotizacion\.js/);
  assert.match(leer('.env.example'), /COTIZACIONES_EMAIL/);
});
