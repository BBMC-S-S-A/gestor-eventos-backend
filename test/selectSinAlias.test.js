'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

/* El adaptador de MySQL (core/db/postgrest.js) LANZA con `alias:columna` en un
   select: la pantalla entera falla (pasó con Entradas y dinero → Dinero el
   4-dic). Los embebidos (`tipo:ticket_types!fk(...)`) sí se aceptan. */
function archivos(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? (e.name === 'node_modules' ? [] : archivos(p)) : (p.endsWith('.js') ? [p] : []);
  });
}

test('ningún select usa alias:columna (el adaptador de MySQL no lo soporta)', () => {
  const raiz = path.join(__dirname, '..');
  const malos = [];
  for (const dir of ['routes', 'lib', 'modules']) {
    if (!fs.existsSync(path.join(raiz, dir))) continue;
    for (const f of archivos(path.join(raiz, dir))) {
      const src = fs.readFileSync(f, 'utf8');
      for (const m of src.matchAll(/\.select\((['`])([^'`]*)\1/g)) {
        for (const parte of m[2].split(',')) {
          const t = parte.trim();
          if (/^[a-z_]+:[a-z_]+$/i.test(t)) malos.push(`${path.relative(raiz, f)}: ${t}`);
        }
      }
    }
  }
  assert.deepEqual(malos, []);
});

test('Dinero renombra las transacciones al responder', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes', 'clientes.js'), 'utf8');
  assert.match(src, /\.select\('id, provider, status, monto, currency, created_at'\)/);
  assert.match(src, /proveedor: t\.provider, estado: t\.status/);
});
