/* «Lienzo total» de la página pública del evento: el esquema ampliado
 * (tipografía, disposición, tarjeta de boleta, formulario de compra, Espacio,
 * marca de agua), el catálogo autodocumentado del MCP, y «Ver mi entrada» sin
 * sesión (correo + código).
 *
 * Correr: npm test */
'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const tema = require('../lib/temaPagina.js');

/* ── Esquema ────────────────────────────────────────────────────────────── */

test('el ejemplo completo del catálogo pasa la validación (y tiene todas las áreas nuevas)', () => {
  const r = tema.validarTema(tema.EJEMPLO_COMPLETO);
  assert.equal(r.errores, undefined, JSON.stringify(r.errores));
  for (const k of ['tipografia', 'disposicion', 'compra', 'espacio', 'marca_agua']) assert.ok(r.tema[k], k);
  assert.ok(r.tema.boletas.tarjeta.colores.acento);
});

test('los valores por defecto de lo nuevo no cambian el aspecto de antes', () => {
  const d = tema.TEMA_DEFECTO;
  assert.equal(d.tipografia.titulos, 'marca');
  assert.equal(d.tipografia.escala, 1);
  assert.deepEqual(d.disposicion.orden_bloques, []);
  assert.equal(d.boletas.contenedor, false, 'la caja «Boletas disponibles» ya no es el defecto');
  assert.equal(d.compra.texto_codigo, '¿Tienes un código?', 'tuteo, no voseo');
  assert.equal(d.marca_agua.estilo, 'sello');
});

test('lo cerrado sigue cerrado: fuente fuera de lista, color libre, orden con repetidos o tipo desconocido', () => {
  const malos = [
    { tipografia: { titulos: 'Comic Sans; } body { display:none' } },
    { tipografia: { escala: 3 } },
    { boletas: { tarjeta: { colores: { fondo: 'url(javascript:1)' } } } },
    { compra: { colores: { acento: 'red; position:fixed' } } },
    { disposicion: { orden_bloques: ['tickets', 'tickets'] } },
    { disposicion: { orden_bloques: ['script'] } },
    { espacio: { vista: 'tabla' } },
    { marca_agua: { visible: false } },
    { marca_agua: { texto: 'Hecho por mí' } },
    { marca_agua: { url: 'https://otro.co' } },
  ];
  for (const m of malos) assert.ok(tema.validarTema(m).errores, JSON.stringify(m));
});

test('la marca de agua no tiene interruptor: sólo se elige su diseño', () => {
  const claves = Object.keys(tema.ESQUEMA.k.marca_agua.k);
  assert.deepEqual(claves.sort(), ['alineacion', 'estilo', 'tono']);
  /* `pie.mostrar_firma` se acepta por compatibilidad con temas ya guardados y se ignora. */
  assert.equal(tema.validarTema({ pie: { mostrar_firma: false } }).errores, undefined);
  assert.match(tema.ESQUEMA.k.pie.k.mostrar_firma.doc, /OBSOLETO/);
});

test('el catálogo describe cada área, los invariantes y trae un ejemplo válido', () => {
  const c = tema.catalogoDiseno();
  const dicen = c.capacidades.map(x => x.area).join(' | ');
  for (const t of ['Fondo', 'Tipografías', 'Icono', 'Barra', 'Animaciones', 'orden de secciones', 'Espacio del evento', 'Boletas', 'Formulario de compra', 'Ver mi entrada', 'marca de agua']) {
    assert.match(dicen.toLowerCase(), new RegExp(t.toLowerCase()), t);
  }
  const inv = c.invariantes.join(' ');
  assert.match(inv, /Integridad de los datos/);
  assert.match(inv, /Marca de agua/);
  assert.match(inv, /Explorar eventos/);
  /* Cada clave que el catálogo nombra existe de verdad en el esquema. */
  for (const cap of c.capacidades) for (const ruta of cap.claves) {
    assert.ok(Object.hasOwn(tema.ESQUEMA.k, ruta.replace(/^tema\./, '')), ruta);
  }
  assert.equal(tema.validarTema(c.ejemplo_completo).errores, undefined);
  assert.deepEqual(c.fuentes, tema.FUENTES);
});

test('el MCP expone ver_catalogo_diseno (alcance leer, sin evento)', () => {
  const agente = require('../lib/agente.js');
  const alcance = require('../lib/alcanceMcp.js');
  assert.ok(agente.TOOLS.some(t => t.name === 'ver_catalogo_diseno'));
  assert.equal(alcance.grupoDe('ver_catalogo_diseno'), 'leer');
  assert.equal(typeof agente.ejecutarTool, 'function');
});

/* ── «Ver mi entrada»: correo + código ─────────────────────────────────── */

let TABLAS = {};
function consulta(tabla) {
  const responder = () => {
    const f = TABLAS[tabla];
    return Promise.resolve((typeof f === 'function' ? f() : f) || { data: null, error: null });
  };
  const cadena = new Proxy({}, {
    get(_, k) {
      if (k === 'then') return (ok, ko) => responder().then(ok, ko);
      if (k === 'maybeSingle' || k === 'single') return () => responder();
      return () => cadena;
    },
  });
  return cadena;
}
function inyectar(rel, exports) {
  const ruta = require.resolve(path.join('..', rel));
  require.cache[ruta] = { id: ruta, filename: ruta, loaded: true, exports };
}
let servidor; let base;
before(async () => {
  inyectar('lib/supabase.js', { from: (t) => consulta(t), rpc: async () => ({ data: null, error: null }) });
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/eventos/publicos', require('../routes/eventos.publicos.js'));
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});
after(() => new Promise((ok) => servidor.close(ok)));
beforeEach(() => {
  TABLAS = {
    eventos: { data: { id: 'ev1', owner_id: 'o1' }, error: null },
    tickets: { data: { codigo: 'ABCD1234', estado: 'emitido', guest_nombre: 'Camila Ríos', guest_email: 'Camila@Example.com', evento_id: 'ev1' }, error: null },
  };
});

/* Un slug por prueba: el limitador cuenta por IP y evento. */
let n = 0;
const pedir = (body, slug = `mi-evento-${++n}`) => fetch(`${base}/eventos/publicos/slug/${slug}/mi-entrada`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
}).then(async r => ({ status: r.status, json: await r.json() }));

test('mi-entrada: el correo (sin importar mayúsculas) Y el código abren la boleta, y sólo dan lo mínimo', async () => {
  const r = await pedir({ email: ' camila@example.COM ', codigo: 'abcd 1234' });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { encontrada: true, codigo: 'ABCD1234', nombre: 'Camila' });
});

test('mi-entrada: correo ajeno, código inexistente, boleta anulada o de otro evento → la MISMA respuesta', async () => {
  const slug = 'mismo-evento-4-intentos';
  const igual = (r) => { assert.equal(r.status, 404); assert.equal(r.json.encontrada, false); return r.json.error; };
  const e1 = igual(await pedir({ email: 'otra@example.com', codigo: 'ABCD1234' }, slug));
  TABLAS.tickets = { data: null, error: null };
  const e2 = igual(await pedir({ email: 'camila@example.com', codigo: 'NOEXISTE1' }, slug));
  TABLAS.tickets = { data: { codigo: 'ABCD1234', estado: 'anulado', guest_email: 'camila@example.com', evento_id: 'ev1' }, error: null };
  const e3 = igual(await pedir({ email: 'camila@example.com', codigo: 'ABCD1234' }, slug));
  TABLAS.tickets = { data: { codigo: 'ABCD1234', estado: 'emitido', guest_email: 'camila@example.com', evento_id: 'OTRO' }, error: null };
  const e4 = igual(await pedir({ email: 'camila@example.com', codigo: 'ABCD1234' }, slug));
  assert.equal(new Set([e1, e2, e3, e4]).size, 1, 'si el texto cambiara, se podría distinguir un código real de uno inventado');
});

test('mi-entrada: sin correo, con el correo mal escrito o con el código solo no abre nada', async () => {
  for (const b of [{ codigo: 'ABCD1234' }, { email: 'camila', codigo: 'ABCD1234' }, { email: 'camila@example.com' }, { email: 'camila@example.com', codigo: 'AB' }, {}]) {
    assert.equal((await pedir(b)).status, 404, JSON.stringify(b));
  }
});
