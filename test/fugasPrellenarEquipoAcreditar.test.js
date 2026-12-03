/* Tres puertas que se abren sólo con el código de la boleta y devolvían datos
 * sensibles enteros:
 *
 *   B1  GET /eventos/publicos/slug/:slug/sesiones/:id/prellenar?codigo=
 *       → ya no devuelve el documento ni nada sensible (ni del evento ni del
 *         sub-evento), y lleva limitador.
 *   B2  GET /eventos/publicos/equipo/:codigo/panel
 *       → `sugeridas` sin el documento; probar códigos se corta.
 *   B3  GET /acreditar/:codigo
 *       → el documento sale tapado; reenviarlo tapado no lo pisa; un documento
 *         a medio tapar se rechaza; los errores no llevan el mensaje de la base;
 *         probar códigos se corta.
 *
 * Igual que `fugasEndpointsPublicos.test.js`: routers de verdad sobre un
 * Express en un puerto libre y una base de mentira en memoria.
 *
 * Correr: npm test */
'use strict';

const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

let TABLAS = {};
const PEDIDOS = [];

function consulta(tabla) {
  const q = { tabla, filtros: {}, op: 'select', cols: '', una: false, valores: null };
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
        if (['insert', 'update', 'delete', 'upsert'].includes(k)) { q.op = k; q.valores = args[0]; }
        return cadena;
      };
    },
  });
  return cadena;
}

function inyectar(rel, exports) {
  const ruta = require.resolve(path.join('..', rel));
  require.cache[ruta] = { id: ruta, filename: ruta, loaded: true, exports };
}

let servidor;
let base;

before(async () => {
  inyectar('lib/supabase.js', { from: (t) => consulta(t), rpc: async () => ({ data: null, error: null }) });
  inyectar('lib/emailPlantillas.js', { enviarEmailEvento: async () => ({ ok: true }) });
  inyectar('lib/auditar.js', { auditar: async () => {} });
  inyectar('lib/avisoDeAcreditacion.js', { avisarAcreditacionPendiente: () => {} });
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use('/acreditar', require('../routes/acreditados.js').publico);
  app.use('/eventos/publicos/equipo', require('../routes/equipoTorneo.js'));
  app.use('/eventos/publicos', require('../routes/sesiones.js').publico);
  await new Promise((ok) => { servidor = app.listen(0, '127.0.0.1', ok); });
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(() => new Promise((ok) => servidor.close(ok)));

/* `ticketLimiter` es uno solo para todas las rutas que lo llevan (como en
   producción): cada prueba empieza con el cupo de la IP local limpio. */
beforeEach(() => {
  const { ticketLimiter } = require('../config/security.js');
  for (const ip of ['127.0.0.1', '::ffff:127.0.0.1']) ticketLimiter.resetKey(ip);
});

const pedir = (ruta, opciones = {}) => fetch(base + ruta, {
  ...opciones,
  headers: { 'Content-Type': 'application/json', ...(opciones.headers || {}) },
});

/* Lo que la víctima contestó al inscribirse al evento. */
const CAMPOS_EVENTO = [
  { id: 'ev-doc', etiqueta: 'Documento', tipo: 'documento' },
  { id: 'ev-ciudad', etiqueta: 'Ciudad', tipo: 'texto' },
  { id: 'ev-foto', etiqueta: 'Foto del documento', tipo: 'archivo', sensible: true },
  { id: 'ev-salud', etiqueta: 'Condición de salud', tipo: 'texto', sensible: true },
];
const RESPUESTAS_VICTIMA = {
  'ev-doc': '1098765432', 'ev-ciudad': 'Ibagué',
  'ev-foto': 'privado://docs/x.jpg', 'ev-salud': 'Diabetes',
};
const camposSegun = (destino) => (q) => {
  if (q.filtros.session_id) return { data: destino, error: null };
  if (q.filtros.torneo_id) return { data: destino, error: null };
  return { data: CAMPOS_EVENTO, error: null };
};

/* ── B1 ───────────────────────────────────────────────────────────────── */

test('B1: el prellenado de un sub-evento por código no devuelve lo sensible', async () => {
  /* El sub-evento pregunta lo mismo; «Documento» incluso como texto, para que
     no baste con cambiar el tipo en el destino. */
  const destino = [
    { id: 's-doc', etiqueta: 'Documento', tipo: 'texto', session_id: 'ses-1' },
    { id: 's-ciudad', etiqueta: 'Ciudad', tipo: 'texto', session_id: 'ses-1' },
    { id: 's-salud', etiqueta: 'Condición de salud', tipo: 'texto', session_id: 'ses-1' },
    { id: 's-doc2', etiqueta: 'Documento', tipo: 'documento', session_id: 'ses-1' },
  ];
  TABLAS = {
    eventos: { data: { id: 'ev-b1', estado: 'publicado', deleted_at: null }, error: null },
    agenda_sessions: { data: { id: 'ses-1', evento_id: 'ev-b1', formulario_modo: 'propio' }, error: null },
    event_form_fields: camposSegun(destino),
    tickets: { data: { id: 't1', estado: 'pagado', respuestas: RESPUESTAS_VICTIMA }, error: null },
  };
  const r = await pedir('/eventos/publicos/slug/feria-b1/sesiones/ses-1/prellenar?codigo=ABCD1234');
  assert.equal(r.status, 200);
  const cuerpo = await r.json();
  assert.deepEqual(cuerpo.respuestas, { 's-ciudad': 'Ibagué' });
  const texto = JSON.stringify(cuerpo);
  assert.ok(!texto.includes('1098765432'), 'el documento no debía salir');
  assert.ok(!texto.includes('432'), 'ni tapado');
  assert.ok(!texto.includes('Diabetes'));
  assert.ok(!texto.includes('privado://'));
});

test('B1: probar códigos en el prellenado de sub-eventos se corta', async () => {
  TABLAS = {
    eventos: { data: { id: 'ev-b1b', estado: 'publicado', deleted_at: null }, error: null },
    agenda_sessions: { data: { id: 'ses-1', evento_id: 'ev-b1b', formulario_modo: 'propio' }, error: null },
    event_form_fields: camposSegun([{ id: 's-ciudad', etiqueta: 'Ciudad', tipo: 'texto' }]),
    tickets: { data: null, error: null },
  };
  const estados = [];
  for (let i = 0; i < 121; i++) {
    const r = await pedir(`/eventos/publicos/slug/feria-barrido/sesiones/ses-1/prellenar?codigo=ZZZZ${i}`);
    estados.push(r.status);
  }
  /* Un código que no existe contesta 200 vacío (no dice si existe)… */
  assert.deepEqual(estados.slice(0, 120), Array(120).fill(200));
  /* …y aun así el barrido se corta. */
  assert.equal(estados[120], 429);
  /* Y agotar este cupo NO bloquea «Mi boleta»: /ticket/:codigo tiene su propio
     limitador y no cuenta los 429 de aquí. */
  const ticket = await pedir('/eventos/publicos/ticket/NOEXISTE');
  assert.notEqual(ticket.status, 429);
});

/* ── B2 ───────────────────────────────────────────────────────────────── */

test('B2: el panel del capitán no sugiere el documento ni lo sensible', async () => {
  const destino = [
    { id: 'tq-doc', etiqueta: 'Documento', tipo: 'texto', torneo_id: 'tor-1' },
    { id: 'tq-ciudad', etiqueta: 'Ciudad', tipo: 'texto', torneo_id: 'tor-1' },
    { id: 'tq-salud', etiqueta: 'Condición de salud', tipo: 'texto', torneo_id: 'tor-1', sensible: true },
  ];
  TABLAS = {
    tickets: { data: { id: 't2', evento_id: 'ev-b2', estado: 'pagado', codigo: 'EQUIPO01', respuestas: RESPUESTAS_VICTIMA }, error: null },
    torneo_equipos: (q) => (q.una
      ? { data: { id: 'eq-1', torneo_id: 'tor-1', nombre: 'Los de antes', respuestas: {} }, error: null }
      : { data: [], error: null }),
    torneos: { data: { id: 'tor-1', nombre: 'Copa', estado: 'armando', evento_id: 'ev-b2' }, error: null },
    eventos: { data: { id: 'ev-b2', slug: 'copa' }, error: null },
    event_form_fields: camposSegun(destino),
    torneo_partidos: { data: [], error: null },
  };
  const r = await pedir('/eventos/publicos/equipo/EQUIPO01/panel');
  assert.equal(r.status, 200);
  const cuerpo = await r.json();
  assert.deepEqual(cuerpo.sugeridas, { 'tq-ciudad': 'Ibagué' });
  const texto = JSON.stringify(cuerpo);
  assert.ok(!texto.includes('1098765432'));
  assert.ok(!texto.includes('Diabetes'));
});

test('B2: probar códigos en el panel del capitán se corta', async () => {
  TABLAS = { tickets: { data: null, error: null } };
  const estados = [];
  for (let i = 0; i < 31; i++) {
    const r = await pedir(`/eventos/publicos/equipo/NOEXISTE${i}/panel`);
    estados.push(r.status);
  }
  assert.deepEqual(estados.slice(0, 30), Array(30).fill(404));
  assert.equal(estados[30], 429);
});

/* ── B3 ───────────────────────────────────────────────────────────────── */

const BOLETA_B3 = {
  id: 't3', evento_id: 'ev-b3', estado: 'pagado', codigo: 'STAND001', guest_nombre: 'Stand',
  tipo: { nombre: 'Stand', requiere_autorizacion: true, autoriza: 'organizador' },
};
const PUESTO = {
  id: 'p1', ticket_id: 't3', orden: 1, nombre: 'Ana', email: 'ana@x.co',
  documento: '79123456', telefono: '3001112233', foto_url: null, estado: 'asignado',
  autorizado_at: '2026-11-01T00:00:00Z', autorizado_por: 'Org', qr_token: 'tok', credencial_gen: 0,
};

function tablasB3() {
  const updates = [];
  TABLAS = {
    tickets: { data: BOLETA_B3, error: null },
    ticket_puestos: (q) => {
      if (q.op === 'update') {
        updates.push(q.valores);
        return { data: { ...PUESTO, ...q.valores }, error: null };
      }
      return q.una ? { data: PUESTO, error: null } : { data: [PUESTO], error: null };
    },
  };
  return updates;
}

test('B3: /acreditar/:codigo tapa el documento al leer', async () => {
  tablasB3();
  const r = await pedir('/acreditar/STAND001');
  assert.equal(r.status, 200);
  const { puestos } = await r.json();
  assert.equal(puestos.length, 1);
  assert.ok(!puestos[0].documento.includes('79123456'));
  assert.match(puestos[0].documento, /^•+456$/);
});

test('B3: reenviar el documento tapado no lo pisa ni quita la autorización', async () => {
  const updates = tablasB3();
  const leido = await (await pedir('/acreditar/STAND001')).json();
  const p = leido.puestos[0];
  /* Lo que manda la pantalla: el formulario entero, con el documento tal como
     se mostró. */
  const r = await pedir('/acreditar/STAND001/puestos/p1', {
    method: 'PATCH',
    body: JSON.stringify({ nombre: 'Ana', documento: p.documento, email: 'ana.nueva@x.co', telefono: p.telefono }),
  });
  assert.equal(r.status, 200);
  assert.equal(updates.length, 1);
  assert.ok(!('documento' in updates[0]), 'el documento tapado no debía escribirse');
  assert.ok(!('autorizado_at' in updates[0]), 'sin cambio de persona no se pierde la autorización');
  assert.equal(updates[0].email, 'ana.nueva@x.co');
  const cuerpo = await r.json();
  assert.ok(!JSON.stringify(cuerpo).includes('79123456'));
});

test('B3: sólo el documento tapado sin más cambios no escribe nada', async () => {
  const updates = tablasB3();
  const r = await pedir('/acreditar/STAND001/puestos/p1', {
    method: 'PATCH', body: JSON.stringify({ documento: '•••••456' }),
  });
  assert.equal(r.status, 400);
  assert.equal(updates.length, 0);
});

test('B3: un documento a medio tapar se rechaza; uno nuevo se guarda', async () => {
  const updates = tablasB3();
  const malo = await pedir('/acreditar/STAND001/puestos/p1', {
    method: 'PATCH', body: JSON.stringify({ nombre: 'Ana', documento: '••••456' }),
  });
  assert.equal(malo.status, 400);
  assert.equal(updates.length, 0);

  const sust = await pedir('/acreditar/STAND001/puestos/p1/sustituir', {
    method: 'POST', body: JSON.stringify({ nombre: 'Primo', documento: '•••••456' }),
  });
  assert.equal(sust.status, 400);
  assert.equal(updates.length, 0);

  const bueno = await pedir('/acreditar/STAND001/puestos/p1', {
    method: 'PATCH', body: JSON.stringify({ nombre: 'Ana', documento: '80111222' }),
  });
  assert.equal(bueno.status, 200);
  assert.equal(updates[0].documento, '80111222');
  /* Cambiar el documento sí es cambiar de persona. */
  assert.equal(updates[0].autorizado_at, null);
});

test('B3: un error de la base no sale en la respuesta', async () => {
  TABLAS = { tickets: { data: null, error: { message: 'relation "tickets" secret_col does not exist' } } };
  const r = await pedir('/acreditar/STAND002');
  assert.equal(r.status, 500);
  const texto = await r.text();
  assert.ok(!texto.includes('secret_col'));
});

test('B3: probar códigos en /acreditar se corta', async () => {
  TABLAS = { tickets: { data: null, error: null } };
  const estados = [];
  for (let i = 0; i < 31; i++) {
    const r = await pedir(`/acreditar/NOEXISTE${i}`);
    estados.push(r.status);
  }
  assert.deepEqual(estados.slice(0, 30), Array(30).fill(404));
  assert.equal(estados[30], 429);
});

/* ── B2b: la ficha del equipo (`equipo.respuestas`) ───────────────────────── */

const CAMPOS_FICHA = [
  { id: 'tq-doc', etiqueta: 'Documento del capitán', tipo: 'documento', torneo_id: 'tor-1', obligatorio: true },
  { id: 'tq-ciudad', etiqueta: 'Ciudad', tipo: 'texto', torneo_id: 'tor-1' },
];
function montarFicha(respuestas) {
  const escrituras = [];
  TABLAS = {
    tickets: { data: { id: 't9', evento_id: 'ev-f', estado: 'pagado', codigo: 'FICHA001', respuestas: {} }, error: null },
    torneo_equipos: (q) => {
      if (q.op === 'update') {
        escrituras.push(q.valores);
        return { data: { id: 'eq-9', nombre: 'Los de antes', respuestas: q.valores.respuestas || respuestas }, error: null };
      }
      return q.una
        ? { data: { id: 'eq-9', torneo_id: 'tor-1', nombre: 'Los de antes', respuestas }, error: null }
        : { data: [], error: null };
    },
    torneos: { data: { id: 'tor-1', nombre: 'Copa', estado: 'armando', evento_id: 'ev-f' }, error: null },
    eventos: { data: { id: 'ev-f', slug: 'copa' }, error: null },
    event_form_fields: { data: CAMPOS_FICHA, error: null },
    torneo_partidos: { data: [], error: null },
  };
  return escrituras;
}
const ficha = (respuestas) => pedir('/eventos/publicos/equipo/FICHA001/ficha', { method: 'PUT', body: JSON.stringify({ respuestas }) });

test('B2b: el panel del capitán tapa el documento de la ficha', async () => {
  montarFicha({ 'tq-doc': '1098765432', 'tq-ciudad': 'Ibagué' });
  const r = await pedir('/eventos/publicos/equipo/FICHA001/panel');
  assert.equal(r.status, 200);
  const cuerpo = await r.json();
  assert.equal(cuerpo.equipo.respuestas['tq-ciudad'], 'Ibagué');
  assert.notEqual(cuerpo.equipo.respuestas['tq-doc'], '1098765432');
  assert.match(cuerpo.equipo.respuestas['tq-doc'], /^•+432$/);
  assert.ok(!JSON.stringify(cuerpo).includes('1098765432'));
});

test('B2b: reenviar el documento tapado conserva el guardado y la respuesta sale tapada', async () => {
  const escrituras = montarFicha({ 'tq-doc': '1098765432', 'tq-ciudad': 'Ibagué' });
  const tapado = (await (await pedir('/eventos/publicos/equipo/FICHA001/panel')).json()).equipo.respuestas['tq-doc'];
  const r = await ficha({ 'tq-doc': tapado, 'tq-ciudad': 'Honda' });
  assert.equal(r.status, 200);
  assert.equal(escrituras.length, 1);
  assert.equal(escrituras[0].respuestas['tq-doc'], '1098765432', 'el documento real no se pisa con la máscara');
  assert.equal(escrituras[0].respuestas['tq-ciudad'], 'Honda');
  assert.ok(!JSON.stringify(await r.json()).includes('1098765432'));
});

test('B2b: un documento a medio tapar se rechaza y un documento nuevo se guarda', async () => {
  const escrituras = montarFicha({ 'tq-doc': '1098765432' });
  const mal = await ficha({ 'tq-doc': '••••12' });
  assert.equal(mal.status, 400);
  assert.equal(escrituras.length, 0);
  const bien = await ficha({ 'tq-doc': '55443322' });
  assert.equal(bien.status, 200);
  assert.equal(escrituras[0].respuestas['tq-doc'], '55443322');
});
