'use strict';

/* `sanitizeBody` no puede cortar el HTML de la página ni el `poner` de un
 * reemplazo: lo que se pasa del tope tiene que LLEGAR entero a `revisarHtml`,
 * que lo rechaza con un error legible, en vez de guardar media página. */

process.env.PAGINA_VISTA_SECRET = 'secreto-de-prueba';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sanitizeObject, CLAVES_LARGAS } = require('../config/security.js');
const { crearServicio } = require('../lib/paginaHtmlServicio.js');
const { crearSupabaseFalso } = require('./_repoFalso.js');

test('un `html` de 300.001 caracteres llega entero y guardar lo rechaza (422)', async () => {
  const cabeza = '<meta name="viewport"><button data-gestek="registrar">x</button>';
  const html = cabeza + 'a'.repeat(300001 - cabeza.length);
  assert.equal(html.length, 300001);
  const limpio = sanitizeObject({ html, otra: 'b'.repeat(60000) });
  assert.equal(limpio.html.length, 300001, 'el html no se recorta');
  assert.equal(limpio.otra.length, 50000, 'el resto sigue en 50.000');

  const db = crearSupabaseFalso({
    eventos: [{ id: 'e1', slug: 's', estado: 'publicado', paginas: [{ id: 'p', modo: 'html', version: 0 }] }],
  });
  const s = crearServicio({ db, datosPagina: async () => ({ boletas: [] }) });
  await assert.rejects(s.guardarBorrador('e1', undefined, limpio.html), (e) => {
    assert.equal(e.status, 422);
    assert.match(e.message, /300\.001 caracteres/);
    return true;
  });
  assert.equal((db._tablas.paginas_html || []).length, 0);
});

test('un `poner` de 60.000 llega entero (también dentro de una lista)', () => {
  const poner = 'p'.repeat(60000);
  const limpio = sanitizeObject({ reemplazos: [{ buscar: 'x', poner }] });
  assert.equal(limpio.reemplazos[0].poner.length, 60000);
  assert.ok(CLAVES_LARGAS.has('html') && CLAVES_LARGAS.has('poner'));
  const enorme = sanitizeObject({ html: 'h'.repeat(700000) });
  assert.equal(enorme.html.length, 600000, 'el tope duro es 2 × MAX_HTML');
});
