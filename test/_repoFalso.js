'use strict';

/* Un repositorio de mentira, en memoria, con la misma superficie que
   `modules/auth/repositorio.js`.
 *
 * Existe por la razón por la que existe la regla de que sólo el repositorio
 * toca la base: si el servicio hablara con MySQL, probarlo exigiría un MySQL
 * levantado, y las pruebas que exigen infraestructura son las que se acaban
 * saltando. Con esto, las decisiones —que es donde están los fallos que
 * importan— se prueban con `node --test` y nada más.
 *
 * No imita a MySQL: imita el CONTRATO. Si una función de aquí y la de verdad se
 * separan, las pruebas pasan y producción falla, así que cualquier cambio en
 * `repositorio.js` tiene que llegar también aquí.
 */

const crypto = require('crypto');

function crearRepoFalso({ usuarios = [] } = {}) {
  const estado = {
    usuarios   : new Map(),
    identidades: [],
    sesiones   : [],
    tokens     : [],
    correosEnviados: [],
  };

  const normalizar = (email) => String(email || '').trim().toLowerCase();

  for (const u of usuarios) {
    estado.usuarios.set(u.id, {
      intentosFallidos: 0, bloqueadoHasta: null, metadata: {}, emailConfirmado: true,
      passwordHash: null, ...u, email: normalizar(u.email),
    });
  }

  const repo = {
    _estado: estado,
    normalizar,

    async porEmail(email) {
      const e = normalizar(email);
      return [...estado.usuarios.values()].find(u => u.email === e) || null;
    },

    async porId(id) {
      return estado.usuarios.get(id) || null;
    },

    async porIdentidad(proveedor, proveedorId) {
      const i = estado.identidades.find(x => x.proveedor === proveedor && x.proveedorId === String(proveedorId));
      return i ? estado.usuarios.get(i.usuarioId) || null : null;
    },

    async crear({ id, email, passwordHash, metadata, emailConfirmado }) {
      const u = {
        id, email: normalizar(email), passwordHash: passwordHash || null,
        metadata: metadata || {}, emailConfirmado: Boolean(emailConfirmado),
        intentosFallidos: 0, bloqueadoHasta: null,
      };
      estado.usuarios.set(id, u);
      return u;
    },

    async actualizarPassword(usuarioId, passwordHash) {
      estado.usuarios.get(usuarioId).passwordHash = passwordHash;
    },

    async actualizarMetadata(usuarioId, metadata) {
      const u = estado.usuarios.get(usuarioId);
      u.metadata = metadata;
      return u;
    },

    async marcarConfirmado(usuarioId) {
      estado.usuarios.get(usuarioId).emailConfirmado = true;
    },

    async marcarAcceso(usuarioId) {
      const u = estado.usuarios.get(usuarioId);
      u.intentosFallidos = 0;
      u.bloqueadoHasta = null;
    },

    async sumarIntentoFallido(usuarioId, { maximo, bloqueoMinutos }) {
      const u = estado.usuarios.get(usuarioId);
      u.intentosFallidos += 1;
      if (u.intentosFallidos >= maximo) {
        u.bloqueadoHasta = new Date(Date.now() + bloqueoMinutos * 60000);
      }
    },

    async enlazarIdentidad({ usuarioId, proveedor, proveedorId, email }) {
      const ya = estado.identidades.some(x => x.proveedor === proveedor && x.proveedorId === String(proveedorId));
      if (!ya) estado.identidades.push({ usuarioId, proveedor, proveedorId: String(proveedorId), email });
    },

    async crearSesion({ usuarioId, refreshHash, expiraAt, userAgent, ip }) {
      const s = {
        id: estado.sesiones.length + 1, usuarioId, refreshHash,
        expiraAt, usadoAt: null, revocadoAt: null, reemplazadaPor: null, userAgent, ip,
        creadoAt: new Date(),
      };
      estado.sesiones.push(s);
      return { id: s.id };
    },

    async sesionPorHash(refreshHash) {
      return estado.sesiones.find(s => s.refreshHash === refreshHash) || null;
    },

    async rotarSesion({ sesionVieja, usuarioId, refreshHash, expiraAt, userAgent, ip }) {
      const nueva = await repo.crearSesion({ usuarioId, refreshHash, expiraAt, userAgent, ip });
      const vieja = estado.sesiones.find(s => s.id === sesionVieja);
      vieja.usadoAt = new Date();
      vieja.revocadoAt = new Date();
      vieja.reemplazadaPor = nueva.id;
      return nueva;
    },

    async revocarSesion(refreshHash) {
      const s = estado.sesiones.find(x => x.refreshHash === refreshHash);
      if (s && !s.revocadoAt) s.revocadoAt = new Date();
    },

    async revocarTodas(usuarioId) {
      let n = 0;
      for (const s of estado.sesiones) {
        if (s.usuarioId === usuarioId && !s.revocadoAt) { s.revocadoAt = new Date(); n += 1; }
      }
      return n;
    },

    async sesionesDe(usuarioId) {
      return estado.sesiones.filter(s => s.usuarioId === usuarioId && !s.revocadoAt);
    },

    async crearTokenUnUso({ usuarioId, tipo, tokenHash, expiraAt }) {
      for (const t of estado.tokens) {
        if (t.usuarioId === usuarioId && t.tipo === tipo && !t.usadoAt) t.usadoAt = new Date();
      }
      estado.tokens.push({ id: estado.tokens.length + 1, usuarioId, tipo, tokenHash, expiraAt, usadoAt: null });
    },

    async tokenPorHash(tokenHash) {
      return estado.tokens.find(t => t.tokenHash === tokenHash) || null;
    },

    async marcarTokenUsado(id) {
      const t = estado.tokens.find(x => x.id === id);
      if (!t || t.usadoAt) return false;
      t.usadoAt = new Date();
      return true;
    },
  };

  return repo;
}

/* Correos de mentira: en vez de mandar nada, guardan el token del enlace, que
   es lo que la prueba necesita para seguir el flujo como lo seguiría alguien
   abriendo su bandeja. */
function crearCorreosFalsos(estado) {
  return {
    async confirmacion(usuario, token) {
      estado.correosEnviados.push({ tipo: 'confirmacion', para: usuario.email, token });
    },
    async recuperacion(usuario, token) {
      estado.correosEnviados.push({ tipo: 'recuperacion', para: usuario.email, token });
    },
    async avisarIntentoDeRegistro(usuario) {
      estado.correosEnviados.push({ tipo: 'aviso_registro', para: usuario.email });
    },
  };
}

const uuid = () => crypto.randomUUID();

/* ── Una base de mentira con la superficie de `lib/supabase.js` ─────────────
 *
 * Para las pruebas de la página hecha por IA (servicio, rutas y MCP): tablas en
 * memoria, filtros que se acumulan y se aplican al resolver, igual que el
 * cliente de verdad. Lo que no se usa (`or`, `gte`, `ilike`…) no filtra: una
 * prueba que dependa de eso tiene que añadirlo aquí.
 *
 * `instalarSupabaseFalso(base)` la pone en `require.cache` en lugar de
 * `lib/supabase.js`: hay que llamarlo ANTES de cargar cualquier módulo que la
 * pida. Cada archivo de prueba corre en su propio proceso, así que no se pisa
 * con los demás. */
function crearSupabaseFalso(tablasIniciales = {}) {
  const tablas = {};
  const escrituras = [];
  const poner = (t) => { for (const [k, v] of Object.entries(t)) tablas[k] = JSON.parse(JSON.stringify(v)); };
  poner(tablasIniciales);

  const casa = (fila, filtros) => filtros.every(([tipo, col, val]) => {
    const v = fila[col];
    if (tipo === 'eq') return v === val || (v != null && val != null && String(v) === String(val));
    if (tipo === 'neq') return v !== val;
    if (tipo === 'is') return val === null ? v == null : v === val;
    if (tipo === 'in') return (val || []).map(String).includes(String(v));
    return true;
  });

  function constructor(tabla) {
    const filtros = [];
    let modo = 'select';
    let carga = null;
    let orden = null;
    let limite = null;
    let opcionesSelect = {};
    let devolver = false;

    const filas = () => (tablas[tabla] = tablas[tabla] || []);
    let proxy = null;

    const ejecutar = () => {
      if (modo === 'insert') {
        const nuevas = (Array.isArray(carga) ? carga : [carga]).map(f => ({ ...f }));
        filas().push(...nuevas);
        escrituras.push({ tabla, modo, filas: nuevas.length });
        return { data: devolver ? nuevas.map(f => ({ ...f })) : null, error: null };
      }
      if (modo === 'update') {
        const tocadas = [];
        for (const f of filas()) if (casa(f, filtros)) { Object.assign(f, JSON.parse(JSON.stringify(carga))); tocadas.push({ ...f }); }
        escrituras.push({ tabla, modo, cambios: carga, filas: tocadas.length });
        return { data: devolver ? tocadas : null, error: null };
      }
      if (modo === 'delete') {
        const antes = filas().length;
        tablas[tabla] = filas().filter(f => !casa(f, filtros));
        escrituras.push({ tabla, modo, filas: antes - tablas[tabla].length });
        return { data: null, error: null };
      }
      let out = filas().filter(f => casa(f, filtros)).map(f => JSON.parse(JSON.stringify(f)));
      if (orden) {
        const [col, asc] = orden;
        out.sort((a, b) => ((a[col] ?? '') > (b[col] ?? '') ? 1 : (a[col] ?? '') < (b[col] ?? '') ? -1 : 0) * (asc ? 1 : -1));
      }
      if (limite != null) out = out.slice(0, limite);
      if (opcionesSelect.head) return { data: null, count: out.length, error: null };
      return { data: out, count: opcionesSelect.count ? out.length : undefined, error: null };
    };

    const api = {
      select(_c, op = {}) { if (modo === 'select') opcionesSelect = op || {}; else devolver = true; return proxy; },
      insert(c) { modo = 'insert'; carga = c; return proxy; },
      upsert(c) { modo = 'insert'; carga = c; return proxy; },
      update(c) { modo = 'update'; carga = c; return proxy; },
      delete() { modo = 'delete'; return proxy; },
      eq(c, v) { filtros.push(['eq', c, v]); return proxy; },
      neq(c, v) { filtros.push(['neq', c, v]); return proxy; },
      is(c, v) { filtros.push(['is', c, v]); return proxy; },
      in(c, v) { filtros.push(['in', c, v]); return proxy; },
      order(c, op = {}) { if (!orden) orden = [c, op.ascending !== false]; return proxy; },
      limit(n) { limite = n; return proxy; },
      maybeSingle() { const r = ejecutar(); return Promise.resolve({ data: (r.data || [])[0] || null, error: r.error }); },
      single() {
        const r = ejecutar();
        const d = (r.data || [])[0] || null;
        return Promise.resolve(d ? { data: d, error: null } : { data: null, error: { message: 'no rows', code: 'PGRST116' } });
      },
      then(ok, ko) { return Promise.resolve(ejecutar()).then(ok, ko); },
    };
    proxy = new Proxy(api, {
      get(t, k) {
        if (k in t) return t[k];
        if (typeof k === 'symbol') return undefined;
        return () => proxy;   // or, gte, lte, ilike, not, range…: no filtran
      },
    });
    return proxy;
  }

  return {
    from: constructor,
    rpc: async () => ({ data: null, error: null }),
    /* `tok-<id>` es la sesión del usuario <id>; cualquier otro token, inválido. */
    auth: {
      getUser: async (t) => (String(t).startsWith('tok-')
        ? { data: { user: { id: String(t).slice(4), email: `${String(t).slice(4)}@prueba.co` } }, error: null }
        : { data: { user: null }, error: { message: 'token inválido' } }),
    },
    _tablas: tablas,
    _escrituras: escrituras,
    _poner: poner,
    _vaciar() { for (const k of Object.keys(tablas)) delete tablas[k]; escrituras.length = 0; },
  };
}

function instalarSupabaseFalso(base) {
  const path = require('node:path');
  for (const f of ['supabase.js', 'supabaseCliente.js']) {
    const ruta = path.resolve(__dirname, '..', 'lib', f);
    require.cache[ruta] = { id: ruta, filename: ruta, loaded: true, exports: base, children: [], paths: [] };
  }
  return base;
}

module.exports = { crearRepoFalso, crearCorreosFalsos, uuid, crearSupabaseFalso, instalarSupabaseFalso };
