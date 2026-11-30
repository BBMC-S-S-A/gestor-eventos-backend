'use strict';

const { test, mock } = require('node:test');
const assert = require('node:assert/strict');

const soporte = '11111111-1111-4111-8111-111111111111';
const propietario = '22222222-2222-4222-8222-222222222222';
const visitante = '33333333-3333-4333-8333-333333333333';
process.env.GESTEK_SOPORTE_USUARIOS = ` ${soporte}, soporte@example.com `;
process.env.SUPABASE_URL ||= 'https://ficticio.supabase.co';
process.env.SUPABASE_SERVICE_KEY ||= 'falsa';

const supabase = require('../lib/supabase.js');
const auth = require('../middleware/auth.js');
const { esSoporteDeEventos } = require('../lib/soporteEventos.js');
const { assertPermiso } = require('../lib/acceso.js');
const { cargarEvento, puede } = require('../core/permisos');
const express = require('express');

test('soporte administra eventos sin adquirir su propiedad', async () => {
  assert.equal(esSoporteDeEventos(soporte), true);
  assert.equal(esSoporteDeEventos('soporte@example.com'), false);
  assert.equal(esSoporteDeEventos(visitante), false);

  const evento = {
    id: 'evento', titulo: 'Evento ajeno', owner_id: propietario, page_json: {},
  };
  const filtro = mock.fn();
  const actualizaciones = mock.fn();
  const actorAuditado = mock.fn();
  let errorMembresias = null;
  const fromOriginal = supabase.from;
  supabase.from = (tabla) => {
    const fila = tabla === 'eventos' ? evento : null;
    const consulta = {
      select: () => consulta,
      eq: () => consulta,
      is: () => consulta,
      order: () => consulta,
      range: () => consulta,
      or: valor => { filtro(valor); return consulta; },
      update: campos => { actualizaciones(campos); return consulta; },
      insert: datos => { if (tabla === 'audit_log') actorAuditado(datos.actor_id); return consulta; },
      single: async () => ({ data: fila, error: null }),
      maybeSingle: async () => ({ data: fila, error: null }),
      then: (resolver) => Promise.resolve({
        data: fila ? [fila] : [],
        count: fila ? 1 : 0,
        error: tabla === 'event_members' ? errorMembresias : null,
      }).then(resolver),
    };
    return consulta;
  };
  const authStub = mock.method(auth, 'verifySupabaseJWT', (req, res, next) => {
    const id = req.get('Authorization');
    if (!id) return res.sendStatus(401);
    req.user = { id };
    next();
  });

  const app = express();
  app.use(express.json());
  app.use('/eventos', require('../routes/eventos.js'));
  const server = await new Promise(resolve => {
    const instancia = app.listen(0, '127.0.0.1', () => resolve(instancia));
  });
  const base = `http://127.0.0.1:${server.address().port}/eventos`;
  const pedir = (ruta, id, options = {}) => fetch(base + ruta, {
    ...options, headers: { Authorization: id, 'Content-Type': 'application/json' },
  });
  try {
    const listado = await (await pedir('', soporte)).json();
    assert.equal(listado.esSoporte, true);
    assert.equal(listado.eventos[0].soyOwner, false);
    assert.equal(filtro.mock.callCount(), 0);
    await pedir('', visitante);
    assert.equal(filtro.mock.calls.at(-1).arguments[0], `owner_id.eq.${visitante}`);
    errorMembresias = { message: 'Consulta de equipo no disponible' };
    assert.equal((await pedir('', visitante)).status, 500);
    errorMembresias = null;

    const detalle = await (await pedir('/evento', soporte)).json();
    assert.equal(detalle.soyOwner, false);
    assert.deepEqual(detalle.permisos, ['*']);
    assert.equal((await pedir('/evento', visitante)).status, 404);
    assert.equal((await fetch(base + '/evento')).status, 401);

    const cambios = { method: 'PATCH', body: JSON.stringify({ titulo: 'Actualizado' }) };
    assert.equal((await pedir('/evento', soporte, cambios)).status, 200);
    assert.equal((await pedir('/evento', visitante, cambios)).status, 403);
    assert.equal(actualizaciones.mock.callCount(), 1);
    assert.deepEqual(actorAuditado.mock.calls[0].arguments, [soporte]);
    assert.equal((await pedir('/evento', soporte, { method: 'DELETE' })).status, 403);

    const recurso = await cargarEvento(evento.id, soporte);
    assert.equal(puede({ id: soporte }, 'gestionar_agenda', recurso), true);
    assert.equal(puede({ id: visitante }, 'gestionar_agenda', await cargarEvento(evento.id, visitante)), false);
    assert.equal((await assertPermiso(evento.id, soporte, ['gestionar_agenda'])).owner_id, propietario);
    await assert.rejects(assertPermiso(evento.id, visitante, ['gestionar_agenda']), /No autorizado/);
  } finally {
    await new Promise(resolve => server.close(resolve));
    supabase.from = fromOriginal;
    authStub.mock.restore();
  }
});
