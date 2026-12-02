'use strict';
/* `select('…, page_json->caso_exito')` en la capa de MySQL. Antes lanzaba
   «no soportado» y /eventos/publicos/casos daba 500 (2 de diciembre de 2026). */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const pg = require('../core/db/postgrest.js');

test('`columna->clave` se traduce a JSON_EXTRACT con el nombre de la clave', () => {
  assert.equal(pg._columnas('id, page_json->caso_exito'),
    "`id`, JSON_EXTRACT(`page_json`, '$.caso_exito') AS `caso_exito`");
});

test('sólo nombres simples: nada de inyectar en la ruta JSON', () => {
  assert.throws(() => pg._columnas("page_json->a'b"));
  assert.throws(() => pg._columnas('page_json->a.b'));
});

test('las tres rutas que lo usan siguen pidiéndolo así', () => {
  const fs = require('node:fs');
  const pub = fs.readFileSync(require.resolve('../routes/eventos.publicos.js'), 'utf8');
  assert.match(pub, /page_json->caso_exito/);
  assert.match(pub, /page_json->padron/);
});

test('con MariaDB (JSON como texto) la clave llega como objeto', async () => {
  const base = { consultar: async () => [{ id: 'e1', caso_exito: '{"publicado":true}' }] };
  const cliente = pg.crear({ base });
  const r = await cliente.from('eventos').select('id, page_json->caso_exito');
  if (r.error) throw new Error(r.error.message);
  assert.deepEqual(r.data[0].caso_exito, { publicado: true });
});
