'use strict';

/* Una zona «De ingreso» creada en la pantalla de Zonas tiene que quedarse.
 *
 * ══ EL HALLAZGO ═══════════════════════════════════════════════════════════
 *
 * Medido el 4 de diciembre de 2026 —el día de un evento— contra MySQL 8.0.46
 * con el esquema real del proyecto, corriendo el PATCH entero:
 *
 *     PATCH { page_json: { zonas: [ …, {tipo: 'ingreso'} ] } }
 *       → sincronizarZonas    la inserta        ✅
 *       → sincronizarPuertas  la borra          ❌   ← en la MISMA petición
 *
 * Desde el panel se veía como que no se guardaba nada. Sin un solo error: el
 * síntoma de siempre de este proyecto —cuando el dato no está donde alguien lo
 * busca, no falla nada; simplemente no hay nada—. Y detrás venía toda la
 * cadena, porque sin esa fila no hay zona a la que apuntar, ni reglas donde
 * meter los tipos de boleta, ni puerta que el control de ingreso encuentre.
 *
 * ══ LAS DOS CAUSAS, QUE SON DOS ═══════════════════════════════════════════
 *
 * 1. `routes/eventos.js` decidía a quién sincronizar mirando
 *    `updatesFinales.page_json`, que es la MEZCLA de lo que mandó la petición
 *    con todo lo que ya estaba guardado. Nunca medía lo que trajo la petición,
 *    así que las dos sincronizaciones corrían en CADA PATCH del evento.
 *
 * 2. `sincronizarPuertas` borraba por ausencia contra TODA fila de tipo
 *    `ingreso`. Pero desde la 0094 la pantalla de Zonas ofrece el tipo «De
 *    ingreso», y esas zonas no viven en `page_json.accesos`: nacen ausentes.
 *
 * Arreglar sólo la primera dejaba la segunda esperando al próximo guardado de
 * Accesos. Por eso van las dos, y por eso esta prueba las mide juntas.
 *
 * ══ POR QUÉ ESTA PRUEBA TOCA LA BASE ══════════════════════════════════════
 *
 * Porque la que había no lo hizo. `zonasTabla.test.js` tenía una prueba
 * llamada «sólo se sincroniza cuando la petición trae zonas» que pasaba en
 * verde mientras esto ocurría: comprobaba que la condición estuviera escrita,
 * no que hiciera lo que dice. El borrado por ausencia sólo se ve corriéndolo.
 *
 * Se salta sola si no hay MySQL a mano, para no romper el CI de quien no la
 * tenga. Levantarla:
 *
 *     MYSQL_PRUEBAS=1 MYSQL_HOST=127.0.0.1 MYSQL_USER=… MYSQL_PASSWORD=… \
 *     MYSQL_DATOS_DATABASE=gestek_datos npm test
 *
 * Correr: npm test */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');

/* ── La parte que no necesita base ─────────────────────────────────────── */

const leer = (r) => fs.readFileSync(r, 'utf8');

test('el PATCH decide por lo que mandó la petición, no por la mezcla', () => {
  /* `updatesFinales.page_json` lleva las claves guardadas de antes. Decidir
     con él es decidir con el pasado del evento. */
  const ev = leer('routes/eventos.js');
  assert.ok(!/in updatesFinales\.page_json/.test(ev),
    'la sincronización vuelve a decidirse con el page_json ya mezclado');
});

test('`sincronizarPuertas` recibe las puertas que HABÍA', () => {
  /* Sin la lista anterior no puede saber de dónde se ausentó una fila, y
     vuelve a borrar lo que no es suyo. */
  const ev = leer('routes/eventos.js');
  const i = ev.indexOf('await sincronizarPuertas(');
  assert.ok(i > 0, 'el PATCH ya no espeja las puertas');
  assert.match(ev.slice(i, i + 220), /actual\.page_json\?\.accesos/,
    'no se le pasan las puertas anteriores: el borrado vuelve a ser contra toda la tabla');
});

test('sin lista anterior, `sincronizarPuertas` no borra nada por ausencia', () => {
  /* Una llamada vieja (dos argumentos) no puede acabar borrando el recinto.
     Equivocarse por no limpiar deja una puerta de más en el mapa;
     equivocarse al revés deja un evento sin zonas el día que abre. */
  const z = leer('lib/zonasTabla.js');
  const fn = z.slice(z.indexOf('async function sincronizarPuertas'), z.indexOf('async function conZonas'));
  assert.match(fn, /Array\.isArray\(anteriores\)\s*\?\s*anteriores\s*:\s*\[\]/,
    'una llamada sin `anteriores` ya no cae en «no borres nada»');
  assert.match(fn, /if \(quitadas\.length\)/,
    'el borrado se lanza aunque no haya nada que quitar');
});

/* ── La parte que sí la necesita ───────────────────────────────────────── */

const hayMysql = process.env.MYSQL_PRUEBAS === '1' && process.env.MYSQL_DATOS_DATABASE;

test('el flujo entero contra MySQL: crear, guardar otra cosa, quitar', { skip: !hayMysql && 'sin MySQL (MYSQL_PRUEBAS=1 para correrla)' }, async () => {
  process.env.DATOS_PROPIOS = 'true';
  const supabase = require('../lib/supabase.js');
  const mysql = require('../core/db/mysql.js');
  const { partirSitio } = require('../lib/eventoSitio.js');
  const z = require('../lib/zonasTabla.js');
  const bd = mysql.bd('datos');

  const EV = '0d1e2f30-0000-4000-8000-000000000001';
  const OWNER = '0d1e2f30-0000-4000-8000-000000000002';
  const limpiar = async () => {
    await bd.consultar('DELETE FROM zonas WHERE evento_id=?', [EV]);
    await bd.consultar('DELETE FROM eventos WHERE id=?', [EV]);
  };

  try {
    await limpiar();
    await bd.consultar(
      'INSERT INTO eventos (id, owner_id, titulo, slug, page_json, estado, fecha_inicio) VALUES (?,?,?,?,?,?,?)',
      [EV, OWNER, 'Prueba ingreso', 'prueba-ingreso-' + Date.now(), '{}', 'borrador', '2027-01-01 10:00:00'],
    );

    /* El PATCH, tal cual lo hace la ruta. */
    const patch = async (page_json) => {
      const { data: actual } = await supabase.from('eventos').select('page_json').eq('id', EV).maybeSingle();
      const pedidas = new Set(Object.keys(page_json));
      const finales = partirSitio({ page_json }, actual.page_json);
      await supabase.from('eventos').update(finales).eq('id', EV).select('id').single();
      if (pedidas.has('zonas')) await z.sincronizarZonas(EV, finales.page_json.zonas);
      if (pedidas.has('accesos')) await z.sincronizarPuertas(EV, finales.page_json.accesos, actual.page_json?.accesos);
    };
    const enLaTabla = async (id) =>
      (await bd.consultar('SELECT id FROM zonas WHERE evento_id=? AND id=?', [EV, id])).length > 0;

    /* 1. La pantalla de Zonas crea una zona normal y una «De ingreso». */
    await patch({ zonas: [
      { id: 'zona_tarima', nombre: 'Tarima', aforo_max: 200, tipo: 'evento' },
      { id: 'zona_sur', nombre: 'Puerta Sur', aforo_max: null, tipo: 'ingreso' },
    ] });
    assert.ok(await enLaTabla('zona_sur'), 'el ingreso se borró en la misma petición que lo creó');

    /* 2. La pantalla de Accesos crea una puerta. No es asunto suyo. */
    await patch({ accesos: [
      { id: 'acc_uno', nombre: 'Entrada principal', tipos: ['t1'], staff: [], roles: [], zona_id: 'zona_tarima' },
    ] });
    assert.ok(await enLaTabla('zona_sur'), 'guardar Accesos borró el ingreso de la pantalla de Zonas');
    const puerta = await z.leerPuerta(EV, 'acc_uno');
    assert.deepEqual(puerta.tipos, ['t1'], 'la puerta no llega al control de ingreso con su boleta');
    assert.equal(puerta.zona_id, 'zona_tarima', 'la puerta no llega con su zona');

    /* 3. Guardar cualquier otra cosa no toca el plano. */
    await patch({ seo: { titulo: 'otra cosa' } });
    for (const id of ['zona_tarima', 'zona_sur', 'acc_uno']) {
      assert.ok(await enLaTabla(id), `guardar el SEO borró ${id}`);
    }

    /* 4. Y quitar una puerta SÍ la borra — lo que no puede es llevarse nada más. */
    await patch({ accesos: [] });
    assert.ok(!(await enLaTabla('acc_uno')), 'la puerta quitada no se borra: ahora sobra en el mapa');
    assert.ok(await enLaTabla('zona_sur'), 'quitar una puerta se llevó el ingreso de Zonas');
    assert.ok(await enLaTabla('zona_tarima'), 'quitar una puerta se llevó la Tarima');

    /* 5. Y quitar una zona también. */
    await patch({ zonas: [{ id: 'zona_sur', nombre: 'Puerta Sur', aforo_max: null, tipo: 'ingreso' }] });
    assert.ok(!(await enLaTabla('zona_tarima')), 'la zona quitada no se borra');
  } finally {
    await limpiar().catch(() => {});
    await mysql.cerrar().catch(() => {});
  }
});
