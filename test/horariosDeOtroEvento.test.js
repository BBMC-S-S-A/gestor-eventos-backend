'use strict';

/* D-05: los horarios de la rueda de OTRO evento no se tocan.
 *
 * ── Lo que estaba roto ───────────────────────────────────────────────────
 *
 * `DELETE` y `PATCH /eventos/:eventoId/networking/horarios/:id` comprobaban
 * con `exige()` y `assertOwner` que la persona manda en `:eventoId`, pero el
 * horario se buscaba solo por `id`. Los ids son públicos en la parrilla de la
 * landing (`/eventos/publicos/slug/:slug/rueda`), así que quien organizara un
 * evento cualquiera podía borrar o bloquear franjas de la rueda de otro.
 *
 * Se corre sin base: Supabase, la sesión y los permisos están simulados, y lo
 * que se mira es la respuesta y qué quedó escrito.
 *
 * Correr: npm test
 */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const http = require('node:http');
const Module = require('node:module');
const express = require('express');

/* ── Doble de Supabase ─────────────────────────────────────────────────── */
function baseSimulada(tablas) {
  const datos = JSON.parse(JSON.stringify(tablas));
  const escrituras = [];

  const casa = (fila, filtros) => filtros.every(([tipo, col, val]) => {
    if (tipo === 'eq') return fila[col] === val;
    if (tipo === 'in') return val.includes(fila[col]);
    return true;
  });

  /* El embebido `networking_expositores!expositor_id(evento_id)` se resuelve a
     mano: es lo único que hace falta para saber de qué evento es la franja. */
  const conRelaciones = (tabla, fila, cols) => {
    const out = { ...fila };
    if (tabla === 'networking_horarios' && /networking_expositores!expositor_id/.test(cols || '')) {
      const exp = (datos.networking_expositores || []).find(e => e.id === fila.expositor_id);
      out.networking_expositores = exp ? { evento_id: exp.evento_id } : null;
    }
    return out;
  };

  function constructor(tabla) {
    const filtros = [];
    let modo = 'select';
    let cambios = null;
    let cols = '';

    const ejecutar = () => {
      const filas = datos[tabla] || [];
      if (modo === 'select') {
        return { data: filas.filter(f => casa(f, filtros)).map(f => conRelaciones(tabla, f, cols)), error: null };
      }
      if (modo === 'delete') {
        const quedan = filas.filter(f => !casa(f, filtros));
        const borradas = filas.length - quedan.length;
        datos[tabla] = quedan;
        escrituras.push({ tabla, modo, filtros: [...filtros], tocadas: borradas });
        return { data: null, error: null };
      }
      const tocadas = [];
      for (const f of filas) {
        if (!casa(f, filtros)) continue;
        Object.assign(f, cambios);
        tocadas.push({ ...f });
      }
      escrituras.push({ tabla, modo, filtros: [...filtros], tocadas: tocadas.length });
      return { data: tocadas, error: null };
    };

    const api = {
      select(c) { if (modo === 'select') cols = c; return api; },
      update(c) { modo = 'update'; cambios = c; return api; },
      delete() { modo = 'delete'; return api; },
      eq(col, val) { filtros.push(['eq', col, val]); return api; },
      in(col, val) { filtros.push(['in', col, val]); return api; },
      order() { return api; },
      maybeSingle() {
        const r = ejecutar();
        return Promise.resolve({ data: (r.data && r.data[0]) || null, error: r.error });
      },
      then(resolver, rechazar) { return Promise.resolve(ejecutar()).then(resolver, rechazar); },
    };
    return api;
  }

  return { cliente: { from: constructor }, datos, escrituras };
}

/* Carga `routes/networking.js` con la base, la sesión y los permisos simulados.
   La persona manda en el evento A (y en ningún otro). */
function cargarRutas(simulada) {
  const ruta = path.resolve(__dirname, '../routes/networking.js');
  delete require.cache[ruta];
  const originalLoad = Module._load;
  const pasa = () => (req, _res, next) => next();
  Module._load = function (pedido) {
    const p = String(pedido);
    if (p.endsWith('/supabase.js') || p.endsWith('/supabase')) return simulada.cliente;
    if (p.endsWith('/core/permisos')) return { exige: pasa, sesion: pasa };
    if (p.endsWith('/middleware/auth.js')) {
      return { verifySupabaseJWT: (req, _res, next) => { req.user = { id: 'u-a' }; next(); } };
    }
    if (p.endsWith('/lib/acceso.js')) {
      return {
        assertPermiso: async (eventoId) => {
          if (eventoId !== 'evento-a') throw new Error('No autorizado.');
          return { id: eventoId, owner_id: 'u-a' };
        },
      };
    }
    return originalLoad.apply(this, arguments);
  };
  try { return require(ruta); }
  finally { Module._load = originalLoad; delete require.cache[ruta]; }
}

const datosIniciales = () => ({
  networking_expositores: [
    { id: 'mesa-a', evento_id: 'evento-a', nombre: 'Mesa de A' },
    { id: 'mesa-b', evento_id: 'evento-b', nombre: 'Mesa de B' },
  ],
  networking_horarios: [
    { id: 'h-a', expositor_id: 'mesa-a', inicio: '2026-12-10T10:00:00Z', fin: '2026-12-10T10:30:00Z', bloqueado: false, bloqueo_motivo: null },
    { id: 'h-b', expositor_id: 'mesa-b', inicio: '2026-12-10T10:00:00Z', fin: '2026-12-10T10:30:00Z', bloqueado: false, bloqueo_motivo: null },
  ],
  networking_citas: [],
});

async function conServidor(sim, fn) {
  const app = express();
  app.use(express.json());
  app.use('/eventos', cargarRutas(sim));
  const servidor = http.createServer(app);
  await new Promise(r => servidor.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${servidor.address().port}`;
  try { return await fn(base); }
  finally { await new Promise(r => servidor.close(r)); }
}

const pedir = (base, metodo, ruta, cuerpo) => fetch(base + ruta, {
  method: metodo,
  headers: { 'content-type': 'application/json' },
  body: cuerpo ? JSON.stringify(cuerpo) : undefined,
});

/* ── El ataque ───────────────────────────────────────────────────────── */

test('DELETE de un horario de otro evento da 404 y no borra nada', async () => {
  const sim = baseSimulada(datosIniciales());
  await conServidor(sim, async (base) => {
    const r = await pedir(base, 'DELETE', '/eventos/evento-a/networking/horarios/h-b');
    assert.equal(r.status, 404);
  });
  assert.ok(sim.datos.networking_horarios.some(h => h.id === 'h-b'), 'se borró el horario de otro evento');
  assert.equal(sim.escrituras.length, 0, 'hubo escrituras aunque se contestó 404');
});

test('PATCH de un horario de otro evento da 404 y no lo bloquea', async () => {
  const sim = baseSimulada(datosIniciales());
  await conServidor(sim, async (base) => {
    const r = await pedir(base, 'PATCH', '/eventos/evento-a/networking/horarios/h-b', { bloqueado: true, motivo: 'x' });
    assert.equal(r.status, 404);
  });
  const hb = sim.datos.networking_horarios.find(h => h.id === 'h-b');
  assert.equal(hb.bloqueado, false, 'se bloqueó el horario de otro evento');
  assert.equal(sim.escrituras.length, 0, 'hubo escrituras aunque se contestó 404');
});

test('un horario que no existe también da 404', async () => {
  const sim = baseSimulada(datosIniciales());
  await conServidor(sim, async (base) => {
    assert.equal((await pedir(base, 'DELETE', '/eventos/evento-a/networking/horarios/no-existe')).status, 404);
    assert.equal((await pedir(base, 'PATCH', '/eventos/evento-a/networking/horarios/no-existe', { bloqueado: true })).status, 404);
  });
  assert.equal(sim.escrituras.length, 0);
});

/* ── Lo propio sigue funcionando ─────────────────────────────────────── */

test('el horario propio se puede bloquear y borrar', async () => {
  const sim = baseSimulada(datosIniciales());
  await conServidor(sim, async (base) => {
    const p = await pedir(base, 'PATCH', '/eventos/evento-a/networking/horarios/h-a', { bloqueado: true, motivo: 'Llega tarde' });
    assert.equal(p.status, 200);
    const cuerpo = await p.json();
    assert.equal(cuerpo.horario.bloqueado, true);

    const d = await pedir(base, 'DELETE', '/eventos/evento-a/networking/horarios/h-a');
    assert.equal(d.status, 200);
  });
  assert.ok(!sim.datos.networking_horarios.some(h => h.id === 'h-a'), 'no se borró el horario propio');
  assert.ok(sim.datos.networking_horarios.some(h => h.id === 'h-b'), 'se llevó por delante el de otro evento');
});

test('borrar un horario propio con cita sigue pidiendo cancelarla antes', async () => {
  const datos = datosIniciales();
  datos.networking_citas.push({ id: 'c1', horario_id: 'h-a', estado: 'confirmada' });
  const sim = baseSimulada(datos);
  await conServidor(sim, async (base) => {
    const r = await pedir(base, 'DELETE', '/eventos/evento-a/networking/horarios/h-a');
    assert.equal(r.status, 400);
  });
  assert.ok(sim.datos.networking_horarios.some(h => h.id === 'h-a'));
});
