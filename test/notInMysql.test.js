'use strict';
/* `.not(col, 'in', …)` con la capa de MySQL.
 *
 * La capa (`enLista` en core/db/postgrest.js) sólo acepta LISTAS. La cadena
 * '(a,b)' de PostgREST lanzaba: el registro con invitación y los derechos
 * daban 500, y las zonas y puertas quitadas del panel nunca se borraban de la
 * tabla (1 de diciembre de 2026). Aquí se compilan las consultas tal como las
 * arman esos archivos.
 *
 * Correr: npm test */
process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://ficticio.supabase.co';
process.env.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || 'falsa';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pg = require('../core/db/postgrest.js');

const RAIZ = path.join(__dirname, '..');
const leer = (p) => fs.readFileSync(path.join(RAIZ, p), 'utf8');

test('ningún archivo usa la forma de cadena de `not in`', () => {
  for (const f of ['routes/derechos.js', 'lib/zonasTabla.js', 'routes/eventos.publicos.js']) {
    assert.doesNotMatch(leer(f), /\.not\([^)]*'in',\s*[`'"]\(/, `${f} vuelve a usar '(a,b)'`);
  }
});

test('la cadena lanza y la lista compila', () => {
  assert.throws(() => pg.from('tickets').select('id').not('estado', 'in', '(invalido,reembolsado)')._compilar());
  const { sql, params } = pg.from('tickets').select('id').eq('evento_id', 'e1')
    .not('estado', 'in', ['invalido', 'reembolsado'])._compilar();
  assert.match(sql, /NOT \(`?(tickets`?\.`?)?estado`? IN \(\?, \?\)\)/);
  assert.deepEqual(params, ['e1', 'invalido', 'reembolsado']);
});

test('derechos cuenta con la lista', () => {
  const d = leer('routes/derechos.js');
  assert.equal((d.match(/\.not\('estado', 'in', NO_CUENTAN\)/g) || []).length, 2);
});

test('sincronizarZonas no borra las puertas', () => {
  const z = leer('lib/zonasTabla.js');
  const fn = z.slice(z.indexOf('async function sincronizarZonas'), z.indexOf('async function sincronizarPuertas'));
  assert.match(fn, /\.or\('tipo\.is\.null,tipo\.neq\.ingreso'\)/);
  assert.match(fn, /\.not\('id', 'in', vivos\)/);
  const sp = z.slice(z.indexOf('async function sincronizarPuertas'));
  assert.match(sp, /\.eq\('tipo', 'ingreso'\)/);
  /* El borrado de puertas ya no es «todas las de ingreso menos las vivas»
     —eso se llevaba las zonas «De ingreso» de la pantalla de Zonas— sino
     «las que estaban antes y ya no están». También va como LISTA. */
  assert.match(sp, /\.in\('id', quitadas\)/);
});

test('el borrado de zonas compila en MySQL con su filtro de tipo', () => {
  const b = pg.from('zonas').select('*').eq('evento_id', 'e1')
    .or('tipo.is.null,tipo.neq.ingreso').not('id', 'in', ['z1', 'z2']);
  const { sql, params } = b._compilar();
  assert.match(sql, /IS NULL/);
  assert.match(sql, /<> \?/);
  assert.match(sql, /NOT \(.*IN \(\?, \?\)\)/);
  assert.deepEqual(params.filter(p => p !== 'e1'), ['ingreso', 'z1', 'z2']);
});
