'use strict';

/* La lógica de la página hecha por IA: guardar no es publicar, versiones,
 * historial con tope, el hash que ata lo aprobado con lo publicado, y que el
 * editor visual no pueda pisar el HTML. Con una base en memoria. */

process.env.PAGINA_VISTA_SECRET = 'secreto-de-prueba';
process.env.FRONTEND_URL = 'https://gestek.co';

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { crearSupabaseFalso } = require('./_repoFalso.js');
const {
  crearServicio, fusionarPaginasHtml, AVISO_FUSION, sha256, SIGUIENTE,
} = require('../lib/paginaHtmlServicio.js');
const { migrar } = require('../scripts/migrarPaginasHtml.js');

const DATOS = { boletas: [{ id: 'b1', nombre: 'General', estado: 'disponible' }], agenda: [], fecha_inicio: '2027-01-01' };
const HTML = (n) => `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><h1>Versión ${n}</h1><button data-gestek="registrar" data-boleta="b1">Ir</button></body></html>`;

let db;
let s;
beforeEach(() => {
  db = crearSupabaseFalso({
    eventos: [{ id: 'e1', slug: 'feria', titulo: 'Feria', estado: 'publicado', deleted_at: null, owner_id: 'u1',
      paginas: [{ id: 'inicio', nombre: 'Inicio', blocks: [] }, { id: 'p_html', nombre: 'Mi página', modo: 'html', version: 0 }] }],
    paginas_html: [],
  });
  s = crearServicio({ db, datosPagina: async () => DATOS });
});

const filas = (estado) => db._tablas.paginas_html.filter(f => !estado || f.estado === estado);
const paginaDe = (id = 'p_html') => db._tablas.eventos[0].paginas.find(p => p.id === id);
/* Publicar como lo hace el editor: con el hash completo del borrador actual. */
const publicarYa = (pagina, op = {}) => s.publicar('e1', pagina, { hash: filas('borrador').find(f => !pagina || f.pagina_id === pagina)?.hash, ...op });

test('guardar crea el borrador, firma la vista previa y no toca el publicado', async () => {
  await s.guardarBorrador('e1', undefined, HTML(1));
  const r1 = await publicarYa();
  assert.equal(r1.version, 1);
  const r = await s.guardarBorrador('e1', 'p_html', HTML(2), { nota: 'otra', via: 'agente', userId: 'u1' });
  assert.equal(r.ok, true);
  assert.equal(r.borrador.hash, sha256(HTML(2)));
  assert.match(r.url_vista_previa, /^https:\/\/gestek\.co\/vista-previa\/[\w-]+\.[\w-]+$/);
  assert.equal(r.siguiente, SIGUIENTE);
  assert.equal(filas('publicado').length, 1);
  assert.match(filas('publicado')[0].html, /Versión 1/);
  assert.equal(filas('borrador').length, 1);
  assert.equal(paginaDe().version, 1);
  const otra = await s.guardarBorrador('e1', 'p_html', HTML(3));
  assert.equal(filas('borrador').length, 1, 'un solo borrador por página');
  assert.equal(otra.borrador.hash, sha256(HTML(3)));
});

test('un HTML con errores no se guarda (422 con el detalle)', async () => {
  await assert.rejects(s.guardarBorrador('e1', undefined, '<input type="password">'), (e) => {
    assert.equal(e.status, 422);
    assert.equal(e.detalle.ok, false);
    return true;
  });
  assert.equal(filas().length, 0);
  await assert.rejects(s.guardarBorrador('e1', undefined, 'x'.repeat(300001)), (e) => e.status === 422 && /300\.000/.test(e.message));
});

test('publicar sube la versión y manda la anterior al historial', async () => {
  await s.guardarBorrador('e1', undefined, HTML(1));
  await publicarYa();
  const g = await s.guardarBorrador('e1', undefined, HTML(2));
  const r = await s.publicar('e1', undefined, { hash: g.borrador.hash });
  assert.equal(r.version, 2);
  assert.equal(r.url_publica, 'https://gestek.co/explorar/feria');
  assert.equal(r.aviso, undefined);
  assert.equal(filas('publicado').length, 1);
  assert.equal(filas('publicado')[0].version, 2);
  assert.deepEqual(filas('historial').map(f => f.version), [1]);
  assert.equal(filas('borrador').length, 0);
  assert.equal(paginaDe().version, 2);
  const est = await s.estado('e1', undefined, 'publicado');
  assert.match(est.publicado.html, /Versión 2/);
  assert.equal(est.borrador, null);
});

test('el historial guarda como mucho 5', async () => {
  for (let i = 1; i <= 7; i++) {
    await s.guardarBorrador('e1', undefined, HTML(i));
    await publicarYa();
  }
  const { versiones } = await s.versiones('e1');
  assert.deepEqual(versiones.map(v => v.version), [7, 6, 5, 4, 3, 2]);
  assert.equal(versiones[0].estado, 'publicado');
  assert.equal(filas('historial').length, 5);
  assert.ok(versiones.every(v => !('html' in v)));
});

test('publicar sin borrador → 409; con un hash distinto → 409 y no publica', async () => {
  await assert.rejects(publicarYa(), (e) => e.status === 409);
  await s.guardarBorrador('e1', undefined, HTML(1));
  await assert.rejects(s.publicar('e1', undefined, { hash: sha256('otro') }), (e) => e.status === 409 && /cambió/.test(e.message));
  assert.equal(filas('publicado').length, 0);
  await assert.rejects(s.publicar('e1', undefined, { hash: sha256(HTML(1)).slice(0, 16) }), (e) => e.status === 400,
    'un prefijo (el del token de vista previa) ya no vale: hash completo');
  await assert.rejects(s.publicar('e1', undefined, {}), (e) => e.status === 400 && /hash/.test(e.message), 'sin hash, 400');
  assert.equal(filas('publicado').length, 0);
  const ok = await s.publicar('e1', undefined, { hash: sha256(HTML(1)) });
  assert.equal(ok.version, 1);
});

test('evento en borrador: publica la página y avisa', async () => {
  db._tablas.eventos[0].estado = 'borrador';
  await s.guardarBorrador('e1', undefined, HTML(1));
  const r = await publicarYa();
  assert.match(r.aviso, /evento está en borrador/);
});

test('restaurar deja la versión en el borrador y no publica', async () => {
  for (let i = 1; i <= 3; i++) { await s.guardarBorrador('e1', undefined, HTML(i)); await publicarYa(); }
  const r = await s.restaurar('e1', undefined, 1);
  assert.equal(r.borrador.hash, sha256(HTML(1)));
  assert.equal(filas('publicado')[0].version, 3);
  assert.match(filas('borrador')[0].html, /Versión 1/);
  await assert.rejects(s.restaurar('e1', undefined, 99), (e) => e.status === 404);
});

test('editar: cada `buscar` una sola vez; si no, error y nada cambia', async () => {
  await s.guardarBorrador('e1', undefined, HTML(1) + '<p>dos</p><p>dos</p>');
  const antes = filas('borrador')[0].html;
  await assert.rejects(s.editarBorrador('e1', undefined, [{ buscar: '<p>dos</p>', poner: 'x' }]),
    (e) => e.status === 422 && /reemplazos\[0\]: 'buscar' aparece 2 veces/.test(e.message));
  await assert.rejects(s.editarBorrador('e1', undefined, [{ buscar: 'Versión 1', poner: 'Versión X' }, { buscar: 'no-está', poner: 'y' }]),
    (e) => /reemplazos\[1\]: 'buscar' aparece 0 veces/.test(e.message));
  assert.equal(filas('borrador')[0].html, antes, 'no se aplicó nada');
  const r = await s.editarBorrador('e1', undefined, [{ buscar: 'Versión 1', poner: 'Versión editada' }]);
  assert.match(filas('borrador')[0].html, /Versión editada/);
  assert.equal(r.borrador.hash, filas('borrador')[0].hash);
  await assert.rejects(s.editarBorrador('e1', undefined, []), (e) => e.status === 400);
});

test('editar sin borrador parte del publicado', async () => {
  await s.guardarBorrador('e1', undefined, HTML(1));
  await publicarYa();
  await s.editarBorrador('e1', undefined, [{ buscar: 'Versión 1', poner: 'Versión 1b' }]);
  assert.match(filas('borrador')[0].html, /Versión 1b/);
  assert.match(filas('publicado')[0].html, /Versión 1</);
});

test("'nueva' crea una página html y respeta los topes de 3 y de 20", async () => {
  const r = await s.guardarBorrador('e1', 'nueva', HTML(1), { nombre: 'Segunda' });
  assert.match(r.pagina.id, /^p_/);
  assert.equal(r.pagina.nombre, 'Segunda');
  assert.equal(paginaDe(r.pagina.id).version, 0);
  await s.guardarBorrador('e1', 'nueva', HTML(1));
  await assert.rejects(s.guardarBorrador('e1', 'nueva', HTML(1)), (e) => e.status === 422 && /3 páginas/.test(e.message));
  db._tablas.eventos[0].paginas = Array.from({ length: 20 }, (_, i) => ({ id: `b${i}`, blocks: [] }));
  await assert.rejects(s.guardarBorrador('e1', 'nueva', HTML(1)), (e) => e.status === 422 && /20 páginas/.test(e.message));
  await assert.rejects(s.guardarBorrador('e1', undefined, HTML(1)), (e) => e.status === 404 && /nueva/.test(e.message));
});

test('estado: recorte de HTML con truncado y búsqueda con contexto', async () => {
  const largo = HTML(1).replace('</body>', `${'<p>relleno</p>'.repeat(3000)}<p id="fin">AQUI</p></body>`);
  await s.guardarBorrador('e1', undefined, largo);
  const e = await s.estado('e1', undefined, 'borrador', { maxHtml: 20000 });
  assert.equal(e.borrador.html.length, 20000);
  assert.equal(e.truncado, true);
  assert.equal(e.rango.total, largo.length);
  assert.deepEqual(e.paginas, [{ id: 'p_html', nombre: 'Mi página', modo: 'html', version: 0, tiene_borrador: true }]);
  const b = await s.estado('e1', undefined, 'nada', { buscar: 'AQUI' });
  assert.equal(b.coincidencias.length, 1);
  assert.match(b.coincidencias[0].fragmento, /id="fin">AQUI/);
  assert.equal(b.buscado_en, 'borrador');
  const muchas = await s.estado('e1', undefined, 'nada', { buscar: 'relleno' });
  assert.equal(muchas.coincidencias.length, 20);
});

test('fusionarPaginasHtml: conserva la versión, descarta el HTML con aviso y borra las que faltan', () => {
  const antes = [
    { id: 'p1', nombre: 'Uno', modo: 'html', version: 4 },
    { id: 'p2', nombre: 'Dos', modo: 'html', version: 1 },
    { id: 'blq', blocks: [] },
  ];
  const r = fusionarPaginasHtml(antes, [
    { id: 'p1', nombre: 'Uno nuevo', modo: 'html', version: 99, html: '<script>malo</script>', html_borrador: 'x' },
    { id: 'p3', nombre: 'Nueva', modo: 'html', html: '<p>hola</p>' },
    { id: 'blq', blocks: [{ type: 'hero', data: {} }] },
  ]);
  assert.deepEqual(r.paginas[0], { id: 'p1', nombre: 'Uno nuevo', modo: 'html', version: 4 });
  assert.deepEqual(r.paginas[1], { id: 'p3', nombre: 'Nueva', modo: 'html', version: 0 });
  assert.deepEqual(r.paginas[2], { id: 'blq', blocks: [{ type: 'hero', data: {} }] });
  assert.deepEqual(r.avisos, [AVISO_FUSION]);
  assert.deepEqual(r.borradas, ['p2']);
  const tranquilo = fusionarPaginasHtml(antes, antes);
  assert.deepEqual(tranquilo.avisos, [], 'devolver lo mismo que se leyó no avisa');
  const demasiadas = fusionarPaginasHtml([], [1, 2, 3, 4].map(i => ({ id: `h${i}`, modo: 'html' })));
  assert.match(demasiadas.error, /Máximo 3/);
});

test('lectura de respaldo: una página con html heredado cuenta como publicada v1', async () => {
  db._tablas.eventos[0].paginas[1] = { id: 'p_html', nombre: 'Vieja', modo: 'html', html: HTML('vieja') };
  const p = await s.publicadoPorSlug('feria', 'p_html');
  assert.match(p.html, /Versión vieja/);
  assert.equal(p.version, 1);
  const v = await s.versiones('e1');
  assert.deepEqual(v.versiones.map(x => x.version), [1]);
  await s.guardarBorrador('e1', undefined, HTML(2));
  const r = await publicarYa();
  assert.equal(r.version, 2);
  assert.deepEqual(filas('historial').map(f => f.version), [1], 'el heredado pasa al historial');
  assert.equal(paginaDe().html, undefined, 'y sale de `paginas`');
});

test('publicadoPorSlug aplica la barrera: borrador → null', async () => {
  await s.guardarBorrador('e1', undefined, HTML(1));
  await publicarYa();
  assert.ok(await s.publicadoPorSlug('feria', 'p_html'));
  assert.ok(await s.publicadoPorSlug('feria', '1'), 'también por índice');
  db._tablas.eventos[0].estado = 'borrador';
  assert.equal(await s.publicadoPorSlug('feria', 'p_html'), null);
});

test('descartar borra el borrador y deja lo publicado', async () => {
  await s.guardarBorrador('e1', undefined, HTML(1));
  await publicarYa();
  await s.guardarBorrador('e1', undefined, HTML(2));
  assert.deepEqual(await s.descartarBorrador('e1'), { ok: true });
  assert.equal(filas('borrador').length, 0);
  assert.equal(filas('publicado').length, 1);
  await assert.rejects(s.vistaPrevia('e1'), (e) => e.status === 404);
});

test('el script de migración es idempotente', async () => {
  const base = crearSupabaseFalso({
    eventos: [
      { id: 'e1', paginas: [{ id: 'p1', nombre: 'Vieja', modo: 'html', html: '<p>hola</p>', html_borrador: '<p>b</p>', historial: [] }, { id: 'x', blocks: [] }] },
      { id: 'e2', paginas: [{ id: 'p2', modo: 'html', html: '<p>v3</p>', version: 3 }] },
      { id: 'e3', paginas: null },
    ],
    paginas_html: [],
  });
  const r1 = await migrar(base);
  assert.deepEqual(r1, { eventos: 2, paginas: 2, insertadas: 2 });
  const pub = base._tablas.paginas_html;
  assert.deepEqual(pub.map(f => [f.pagina_id, f.estado, f.version]), [['p1', 'publicado', 1], ['p2', 'publicado', 3]]);
  assert.deepEqual(base._tablas.eventos[0].paginas[0], { id: 'p1', nombre: 'Vieja', modo: 'html', version: 1 });
  assert.deepEqual(base._tablas.eventos[1].paginas[0], { id: 'p2', nombre: 'Página', modo: 'html', version: 3 });
  const r2 = await migrar(base);
  assert.deepEqual(r2, { eventos: 0, paginas: 0, insertadas: 0 });
  assert.equal(base._tablas.paginas_html.length, 2);
  /* A medias (fila ya insertada pero `paginas` sin limpiar): no duplica. */
  base._tablas.eventos[0].paginas[0].html = '<p>hola</p>';
  const r3 = await migrar(base);
  assert.equal(r3.insertadas, 0);
  assert.equal(base._tablas.paginas_html.length, 2);
});

test('pantalla_completa: el editor la conserva o la cambia, y una página nueva sólo la lleva si es true', () => {
  const { fusionarPaginasHtml } = require('../lib/paginaHtmlServicio.js');
  const antes = [{ id: 'p1', nombre: 'Landing', modo: 'html', version: 2, pantalla_completa: true }];
  /* El editor manda la página sin la bandera: se conserva. */
  let r = fusionarPaginasHtml(antes, [{ id: 'p1', nombre: 'Landing', modo: 'html' }]);
  assert.equal(r.paginas[0].pantalla_completa, true);
  /* La apaga explícitamente. */
  r = fusionarPaginasHtml(antes, [{ id: 'p1', nombre: 'Landing', modo: 'html', pantalla_completa: false }]);
  assert.equal('pantalla_completa' in r.paginas[0], false);
  /* Nueva: sólo con true; cualquier otro valor no se guarda. */
  r = fusionarPaginasHtml([], [{ id: 'n1', modo: 'html', pantalla_completa: 'si' }, { id: 'n2', modo: 'html', pantalla_completa: true }]);
  assert.equal('pantalla_completa' in r.paginas[0], false);
  assert.equal(r.paginas[1].pantalla_completa, true);
});
