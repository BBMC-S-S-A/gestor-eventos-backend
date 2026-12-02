/* Las fugas de las rutas públicas (D-01, D-02, D-04, D-08 y D-12).
 *
 * Estas pruebas montan el router DE VERDAD (`routes/eventos.publicos.js`) sobre
 * un Express en un puerto libre y una base de mentira en memoria. No miran el
 * texto del archivo: hacen las peticiones que haría quien ataca y comprueban
 * lo que vuelve.
 *
 *   D-01  11 POST /prellenar con cédulas que no existen → el 11.º es 429.
 *   D-02  GET /slug/:slug no trae ninguna clave de `page_json` fuera de la
 *         lista blanca (ni documentos, ni padrón, ni correos, ni staff).
 *   D-04  repetir /reservar con el nombre y el correo de otra persona no
 *         devuelve su código: se le reenvía la boleta a su correo.
 *   D-08  /ticket/:codigo tapa el documento y los archivos privados, y no
 *         devuelve el mensaje de la base.
 *
 * Correr: npm test */
'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

/* ── La base de mentira ─────────────────────────────────────────────────
 *
 * Cada tabla contesta con lo que diga `TABLAS[tabla](consulta)`. La consulta
 * lleva los filtros (`eq`), la operación (`select`, `insert`…) y si se pidió
 * una sola fila. Lo que no esté configurado contesta vacío, que es lo que
 * hace la base con una tabla sin filas. */
let TABLAS = {};
const PEDIDOS = [];

function consulta(tabla) {
  const q = { tabla, filtros: {}, op: 'select', cols: '', una: false };
  const responder = () => {
    PEDIDOS.push(q);
    const f = TABLAS[tabla];
    const r = typeof f === 'function' ? f(q) : f;
    return Promise.resolve(r || { data: q.una ? null : [], error: null, count: 0 });
  };
  const cadena = new Proxy({}, {
    get(_, k) {
      if (k === 'then') return (ok, ko) => responder().then(ok, ko);
      if (k === 'maybeSingle' || k === 'single') return () => { q.una = true; return responder(); };
      return (...args) => {
        if (k === 'eq') q.filtros[args[0]] = args[1];
        if (k === 'select' && q.op === 'select') q.cols = String(args[0] || '');
        if (['insert', 'update', 'delete', 'upsert'].includes(k)) q.op = k;
        return cadena;
      };
    },
  });
  return cadena;
}

const supabaseFalso = {
  from: (t) => consulta(t),
  rpc: () => Promise.resolve({ data: null, error: null }),
};

/* Los correos que se mandarían, en vez de mandarlos. */
const CORREOS = [];
const emailFalso = {
  enviarEmailEvento: async (args) => { CORREOS.push(args); return { ok: true }; },
};

function inyectar(rel, exports) {
  const ruta = require.resolve(path.join('..', rel));
  require.cache[ruta] = { id: ruta, filename: ruta, loaded: true, exports };
}

let servidor;
let base;

before(async () => {
  delete process.env.TURNSTILE_SECRET_KEY;
  inyectar('lib/supabase.js', supabaseFalso);
  inyectar('lib/emailPlantillas.js', emailFalso);
  const express = require('express');
  const router = require('../routes/eventos.publicos.js');
  const app = express();
  app.use(express.json());
  app.use('/eventos/publicos', router);
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${servidor.address().port}/eventos/publicos`;
});

after(() => new Promise((ok) => servidor.close(ok)));

const pedir = (ruta, opciones = {}) => fetch(base + ruta, {
  ...opciones,
  headers: { 'Content-Type': 'application/json', ...(opciones.headers || {}) },
});
const post = (ruta, cuerpo) => pedir(ruta, { method: 'POST', body: JSON.stringify(cuerpo) });

/* ── D-01 ─────────────────────────────────────────────────────────────── */

test('D-01: probar cédulas en /prellenar se corta en el 11.º intento', async () => {
  TABLAS = {
    eventos: { data: { id: 'ev-prellenar', padron: null }, error: null },
    event_form_fields: { data: [{ id: 'c1', etiqueta: 'Nombre' }], error: null },
    padron_previo: { data: null, error: null },
  };
  const estados = [];
  for (let i = 0; i < 11; i++) {
    const r = await post('/slug/padron-a/prellenar', { documento: String(1000000000 + i) });
    estados.push(r.status);
  }
  /* Los diez primeros contestan «no está» con un 200, que es justo lo que
     `authLimiter` no contaba. */
  assert.deepEqual(estados.slice(0, 10), Array(10).fill(200));
  assert.equal(estados[10], 429, 'el 11.º intento debía cortarse');

  /* El tope es por evento: otro evento desde la misma IP tiene su propio
     cupo, y quien se equivocó en uno no queda bloqueado en todos. */
  const otro = await post('/slug/padron-b/prellenar', { documento: '1' });
  assert.equal(otro.status, 200);
});

test('D-01: /prellenar-boleta e /invitacion-pendiente también cuentan los «no encontrado»', async () => {
  TABLAS = {
    eventos: { data: { id: 'ev-pb', owner_id: 'o1' }, error: null },
    event_form_fields: { data: [], error: null },
    tickets: { data: null, error: null },
    event_members: { data: null, error: null },
  };
  let ultimo;
  for (let i = 0; i < 11; i++) ultimo = await post('/slug/pb/prellenar-boleta', { codigo: `ZZZZZ${i}` });
  assert.equal(ultimo.status, 429);

  for (let i = 0; i < 11; i++) ultimo = await post('/invitacion-pendiente', { email: `x${i}@y.co` });
  assert.equal(ultimo.status, 429);
});

test('D-01: con Turnstile configurado, /prellenar pide el captcha', () => {
  /* El formulario público no llama a esta ruta (usa /prellenar-boleta), así
     que exigirlo no rompe nada. Se comprueba en el código porque el secreto
     se lee al cargar `lib/turnstile.js`. */
  const fs = require('node:fs');
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes/eventos.publicos.js'), 'utf8');
  const i = src.indexOf("router.post('/slug/:slug/prellenar',");
  const cuerpo = src.slice(i, src.indexOf('\nrouter.', i + 10));
  assert.match(cuerpo, /enumLimiter/);
  assert.match(cuerpo, /verifyTurnstile\(req\.body\?\.captcha_token/);
});

/* ── D-02 ─────────────────────────────────────────────────────────────── */

const PAGE_JSON_COMPLETO = {
  branding: { primary: '#f00' },
  pages: [{ id: 'inicio', blocks: [] }],
  checkout: { confirmacion_texto: 'Gracias' },
  mapa: { imagen_url: 'https://x/mapa.png', marcadores: [] },
  seo: { titulo: 'SEO' },
  wallet: { variantes: [] },
  tarjeta_contacto: { campos: [] },
  documentos: [{ nombre: 'Contrato artista.pdf', url: 'https://x/contrato.pdf' }],
  padron: { mapeo: { c1: 'NOMBRE' } },
  automatizaciones: [{ id: 'a1' }],
  emails: { confirmacion: { asunto: 'Hola' } },
  accesos: [{ id: 'p1', nombre: 'Puerta norte', staff: ['staff@x.co'], tipos: ['t1'] }],
  plantilla: true,
};

test('D-02: la página pública no trae documentos, padrón, correos ni staff', async () => {
  TABLAS = {
    eventos: {
      data: {
        id: 'ev-landing', slug: 'landing', titulo: 'Landing', estado: 'publicado', owner_id: 'o1',
        page_json: structuredClone(PAGE_JSON_COMPLETO), ticket_types: [],
      },
      error: null,
    },
  };
  const r = await pedir('/slug/landing');
  assert.equal(r.status, 200);
  const { evento } = await r.json();
  const pj = evento.page_json;
  const { CLAVES_PUBLICAS } = require('../lib/pageJsonPublico.js');
  for (const clave of Object.keys(pj)) {
    assert.ok(CLAVES_PUBLICAS.includes(clave) || clave === 'accesos', `salió «${clave}» en la página pública`);
  }
  for (const k of ['documentos', 'padron', 'automatizaciones', 'emails', 'plantilla']) {
    assert.equal(pj[k], undefined, `salió page_json.${k}`);
  }
  /* Lo que pinta la landing sigue llegando. */
  assert.deepEqual(pj.branding, { primary: '#f00' });
  assert.equal(pj.checkout.confirmacion_texto, 'Gracias');
  assert.equal(pj.mapa.imagen_url, 'https://x/mapa.png');
  assert.equal(pj.seo.titulo, 'SEO');
  /* Las puertas, sólo con su nombre (el bloque de mapa lo pinta). */
  assert.deepEqual(pj.accesos, [{ id: 'p1', nombre: 'Puerta norte' }]);
  assert.equal(evento.owner_id, undefined);
});

test('D-02: la lista blanca no deja pasar una clave nueva sin decidirlo', () => {
  const { pageJsonPublico } = require('../lib/pageJsonPublico.js');
  assert.deepEqual(pageJsonPublico({ branding: {}, secreto_nuevo: 'x' }), { branding: {} });
  assert.equal(pageJsonPublico(null), null);
});

/* ── D-04 ─────────────────────────────────────────────────────────────── */

function tablasReserva() {
  return {
    eventos: {
      data: {
        id: 'ev-gratis', owner_id: 'o1', titulo: 'Gratis', estado: 'publicado', deleted_at: null,
        aforo_total: null, aforo_vendido: 0, page_json: {},
      },
      error: null,
    },
    ticket_types: {
      data: { id: 'tt1', evento_id: 'ev-gratis', nombre: 'General', precio: 0, activo: true, cupo: null, vendidos: 0 },
      error: null,
    },
    acceso_tipos_boleta: { data: [], error: null },
    tickets: (q) => {
      if (q.filtros.guest_email === 'victima@x.co' && /codigo/.test(q.cols)) {
        return {
          data: [{
            id: 'tk-victima', codigo: 'SECRETO1', estado: 'pagado', qr_token: 'qr-victima',
            guest_nombre: 'Víctima Pérez', guest_email: 'victima@x.co', created_at: '2026-01-01',
          }],
          error: null,
        };
      }
      return { data: [], error: null, count: 0 };
    },
  };
}

test('D-04: registrarse con el nombre y el correo de otra persona NO devuelve su código', async () => {
  TABLAS = tablasReserva();
  CORREOS.length = 0;
  const r = await post('/slug/gratis/reservar', {
    ticket_type_id: 'tt1', email: 'victima@x.co', nombre: 'víctima  pérez',
  });
  assert.equal(r.status, 200);
  const cuerpo = await r.json();
  assert.equal(cuerpo.ya_estaba, true);
  const texto = JSON.stringify(cuerpo);
  assert.equal(texto.includes('SECRETO1'), false, 'la respuesta trae el código de la víctima');
  assert.equal(texto.includes('tk-victima'), false, 'la respuesta trae el id de la boleta');
  assert.equal(texto.includes('qr-victima'), false);
  assert.match(cuerpo.mensaje, /reenviamos tu boleta a tu correo/i);

  /* La boleta va al correo con el que se registró, que es de quien es. */
  await new Promise((ok) => setImmediate(ok));
  assert.equal(CORREOS.length, 1);
  assert.equal(CORREOS[0].to, 'victima@x.co');
  assert.equal(CORREOS[0].ctx.codigo, 'SECRETO1');

  /* Repetirlo no le llena el buzón: un reenvío cada diez minutos. */
  const r2 = await post('/slug/gratis/reservar', {
    ticket_type_id: 'tt1', email: 'victima@x.co', nombre: 'Víctima Pérez',
  });
  assert.equal((await r2.json()).ya_estaba, true);
  await new Promise((ok) => setImmediate(ok));
  assert.equal(CORREOS.length, 1);
});

test('D-04: con la sesión de ese mismo correo, confirmado, sí vuelve el código', async () => {
  const { sesionEsDelCorreo, respuestaYaEstaba } = require('../lib/yaEstabaRegistrado.js');
  const yaTenia = { id: 'tk', codigo: 'ABC123', estado: 'pagado' };

  /* Token de Supabase: la confirmación viene en el usuario. */
  assert.equal(await sesionEsDelCorreo({ id: 'u1', email: 'Ana@x.co', email_confirmed_at: '2026-01-01' }, 'ana@x.co'), true);
  assert.equal(await sesionEsDelCorreo({ id: 'u1', email: 'ana@x.co', email_confirmed_at: null }, 'ana@x.co'), false);
  /* Otra cuenta, aunque esté confirmada, no. */
  assert.equal(await sesionEsDelCorreo({ id: 'u2', email: 'otro@x.co', email_confirmed_at: 'x' }, 'ana@x.co'), false);
  assert.equal(await sesionEsDelCorreo(null, 'ana@x.co'), false);

  /* Token propio: se mira la cuenta. */
  const cuenta = (confirmado) => async () => ({ id: 'u1', email: 'ana@x.co', emailConfirmado: confirmado });
  assert.equal(await sesionEsDelCorreo({ id: 'u1', email: 'ana@x.co', _propio: true }, 'ana@x.co', { cuentaPorId: cuenta(true) }), true);
  assert.equal(await sesionEsDelCorreo({ id: 'u1', email: 'ana@x.co', _propio: true }, 'ana@x.co', { cuentaPorId: cuenta(false) }), false);
  assert.equal(await sesionEsDelCorreo({ id: 'u1', email: 'ana@x.co', _propio: true }, 'ana@x.co',
    { cuentaPorId: async () => { throw new Error('sin base'); } }), false);

  assert.equal(respuestaYaEstaba({ yaTenia, tipoNombre: 'General', sesionEsSuya: true }).ticket.codigo, 'ABC123');
  assert.equal(respuestaYaEstaba({ yaTenia, tipoNombre: 'General', sesionEsSuya: false }).ticket, null);
});

/* ── D-08 y D-12 ──────────────────────────────────────────────────────── */

test('D-08: /ticket/:codigo tapa el documento y los archivos privados', async () => {
  TABLAS = {
    tickets: (q) => (q.una
      ? {
        data: {
          id: 'tk1', codigo: 'BOLETA01', qr_token: 'qr', estado: 'pagado', user_id: 'u1',
          guest_nombre: 'Ana', guest_email: 'ana@x.co',
          respuestas: { doc: '1098765432', ciudad: 'Ibagué', cedula_pdf: 'privado:ev/tk1/cedula.pdf' },
          tipo: { nombre: 'General', precio: 0 },
          evento: { id: 'ev-t', slug: 't', titulo: 'T', page_json: structuredClone(PAGE_JSON_COMPLETO) },
        },
        error: null,
      }
      : { data: [], error: null }),
    event_form_fields: {
      data: [
        { id: 'doc', etiqueta: 'Documento', tipo: 'documento' },
        { id: 'ciudad', etiqueta: 'Ciudad', tipo: 'texto' },
        { id: 'cedula_pdf', etiqueta: 'Cédula escaneada', tipo: 'archivo', sensible: true },
      ],
      error: null,
    },
  };
  const r = await pedir('/ticket/BOLETA01');
  assert.equal(r.status, 200);
  const { ticket } = await r.json();
  assert.equal(ticket.respuestas.ciudad, 'Ibagué');
  assert.notEqual(ticket.respuestas.doc, '1098765432');
  assert.match(ticket.respuestas.doc, /•+432$/);
  assert.equal(JSON.stringify(ticket).includes('cedula.pdf'), false, 'salió la ruta del archivo privado');
  assert.equal(ticket.user_id, undefined);
  assert.equal(ticket.evento.page_json.documentos, undefined);
  assert.equal(ticket.evento.page_json.emails, undefined);
  assert.equal(ticket.evento.page_json.checkout.confirmacion_texto, 'Gracias');
});

test('D-08/D-12: un fallo de la base no sale en la respuesta', async () => {
  TABLAS = {
    tickets: { data: null, error: { message: "Unknown column 'tickets.secreto' in 'field list'" } },
  };
  const r = await pedir('/ticket/FALLA001');
  assert.equal(r.status, 500);
  const cuerpo = await r.json();
  assert.equal(JSON.stringify(cuerpo).includes('Unknown column'), false);
  assert.ok(cuerpo.ref, 'falta la referencia para buscarlo en el log');
});

test('D-08: /ticket/:codigo corta a quien prueba códigos, no a quien abre el suyo', async () => {
  TABLAS = { tickets: { data: null, error: null } };
  let ultimo;
  for (let i = 0; i < 31; i++) ultimo = await pedir(`/ticket/NOEXISTE${i}`);
  assert.equal(ultimo.status, 429);
});

test('D-12: ninguna respuesta de este archivo devuelve el mensaje de la base', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(path.join(__dirname, '..', 'routes/eventos.publicos.js'), 'utf8');
  assert.equal(/json\(\{\s*error:\s*\w+\.message\s*\}\)/.test(src), false);
});

/* ── Revisión del PR #138 ─────────────────────────────────────────────── */

test('D-08: /prellenar-boleta con el código NO devuelve el documento (ni tapado)', async () => {
  TABLAS = {
    eventos: { data: { id: 'ev-pc', owner_id: 'o1' }, error: null },
    tickets: {
      data: {
        respuestas: { doc: '1098765432', ciudad: 'Ibagué', etnia: 'Ninguno', cedula_pdf: 'privado:ev/tk1/cedula.pdf' },
        guest_nombre: 'Ana', guest_email: 'ana@x.co',
        evento: { id: 'ev-pc', owner_id: 'o1' },
      },
      error: null,
    },
    event_form_fields: {
      data: [
        { id: 'doc', etiqueta: 'Documento', tipo: 'documento' },
        { id: 'ciudad', etiqueta: 'Ciudad', tipo: 'texto' },
        { id: 'etnia', etiqueta: 'Autorreconocimiento étnico', tipo: 'select', sensible: true },
        { id: 'cedula_pdf', etiqueta: 'Cédula escaneada', tipo: 'archivo', sensible: true },
      ],
      error: null,
    },
  };
  const r = await post('/slug/prellenar-codigo/prellenar-boleta', { codigo: 'BOLETA01' });
  assert.equal(r.status, 200);
  const cuerpo = await r.json();
  const texto = JSON.stringify(cuerpo);
  assert.equal(cuerpo.encontrado, true);
  assert.equal(cuerpo.respuestas.ciudad, 'Ibagué');
  assert.equal('doc' in cuerpo.respuestas, false, 'el documento salió en el prellenado');
  assert.equal('etnia' in cuerpo.respuestas, false, 'un campo sensible salió en el prellenado');
  assert.equal(texto.includes('432'), false, 'salió el documento, aunque sea tapado');
  assert.equal(texto.includes('cedula.pdf'), false);
  /* Lo que no se devuelve se pide otra vez: el formulario lo muestra vacío. */
  assert.ok(cuerpo.faltan.some(f => f.id === 'doc'));
  assert.ok(cuerpo.faltan.some(f => f.id === 'etnia'));
});

test('D-01: el slug se normaliza antes del limitador; uno imposible es 404 sin tocar la base', async () => {
  TABLAS = {
    eventos: { data: { id: 'ev-n', owner_id: 'o1' }, error: null },
    event_form_fields: { data: [], error: null },
    tickets: { data: null, error: null },
  };
  /* `ev-norm`, `EV-NORM` y `ev-norm%20` son el mismo evento y comparten cupo. */
  const variantes = ['ev-norm', 'EV-NORM', 'ev-norm%20', '%20Ev-Norm%20%20'];
  const desde = PEDIDOS.length;
  let ultimo;
  for (let i = 0; i < 11; i++) {
    ultimo = await post(`/slug/${variantes[i % variantes.length]}/prellenar-boleta`, { codigo: `ZZZZZ${i}` });
    if (i < 10) assert.equal(ultimo.status, 200, `intento ${i + 1}`);
  }
  assert.equal(ultimo.status, 429);

  /* La base recibe el slug ya normalizado. */
  const slugs = PEDIDOS.slice(desde).filter(q => q.tabla === 'eventos' && 'slug' in q.filtros).map(q => q.filtros.slug);
  assert.ok(slugs.length && slugs.every(s => s === 'ev-norm'), slugs.join(','));

  const antes = PEDIDOS.length;
  for (const malo of ['ev_raro', 'ev%2Fotro', 'ev.norm', 'ñandú']) {
    const r = await post(`/slug/${encodeURIComponent(decodeURIComponent(malo))}/prellenar-boleta`, { codigo: 'BOLETA01' });
    assert.equal(r.status, 404, malo);
    const r2 = await post(`/slug/${encodeURIComponent(decodeURIComponent(malo))}/prellenar`, { documento: '123' });
    assert.equal(r2.status, 404, malo);
  }
  assert.equal(PEDIDOS.length, antes, 'un slug imposible llegó a la base');
});

test('D-08: /ticket/:codigo/formulario también corta a quien prueba códigos', async () => {
  TABLAS = { tickets: { data: null, error: null } };
  let ultimo;
  for (let i = 0; i < 31; i++) ultimo = await post(`/ticket/NOHAY${i}/formulario`, { respuestas: {} });
  assert.equal(ultimo.status, 429);
});
