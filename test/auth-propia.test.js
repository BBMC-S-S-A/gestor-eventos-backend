'use strict';

/**
 * Prueba del módulo de identidad propio, de punta a punta y sin MySQL.
 *
 * El repositorio se sustituye por uno en memoria con la misma forma. Eso deja
 * probar lo que de verdad puede fallar —el flujo, los estados, las respuestas—
 * sin depender de una base, que es lo que permite que esto corra en cualquier
 * sitio. Lo que NO cubre, y hay que probar contra el servidor de verdad, es el
 * SQL: eso lo hace scripts/probar-mysql.js.
 *
 *   npm test
 */

const test = require('node:test');
const assert = require('node:assert');
const path = require('path');

process.env.AUTH_JWT_SECRET = 'secreto-de-prueba-no-usar-en-produccion-0123456789';
process.env.SUPABASE_URL = 'https://ejemplo.supabase.co';
process.env.SUPABASE_SERVICE_KEY = 'clave-falsa-de-prueba';

/* ── Repositorio en memoria ───────────────────────────────────────────── */
const usuarios = new Map();
const identidades = new Map();
const sesiones = new Map();
const tokensTabla = new Map();
let intentos = [];
let seq = 1;

const memoria = {
  async porEmail(email) {
    const e = String(email).toLowerCase().trim();
    return [...usuarios.values()].find(u => u.email === e) || null;
  },
  async porId(id) { return usuarios.get(id) || null; },
  async crear({ id, email, passwordHash = null, metadata = {}, emailConfirmado = false }) {
    const u = {
      id, email: String(email).toLowerCase().trim(), passwordHash,
      metadata, emailConfirmado, bloqueadoHasta: null, creadoEn: new Date(),
    };
    usuarios.set(id, u);
    return u;
  },
  async actualizarPassword(id, hash) { usuarios.get(id).passwordHash = hash; },
  async actualizarMetadata(id, parcial) {
    const u = usuarios.get(id);
    u.metadata = { ...u.metadata, ...parcial };
    for (const [k, v] of Object.entries(parcial || {})) if (v === null) delete u.metadata[k];
    return u;
  },
  async confirmarEmail(id) { usuarios.get(id).emailConfirmado = true; },
  async marcarAcceso() {},
  async bloquearHasta(id, f) { usuarios.get(id).bloqueadoHasta = f; },

  async porIdentidad(prov, uid) {
    const key = `${prov}:${uid}`;
    const usuarioId = identidades.get(key)?.usuarioId;
    return usuarioId ? usuarios.get(usuarioId) : null;
  },
  async vincularIdentidad({ usuarioId, proveedor, proveedorUid, email }) {
    identidades.set(`${proveedor}:${proveedorUid}`, { usuarioId, email });
  },
  async identidadesDe() { return []; },

  async crearSesion({ usuarioId, refreshHash, expiraEn }) {
    const id = seq++;
    sesiones.set(refreshHash, { id, usuario_id: usuarioId, expira_en: expiraEn, revocado: 0 });
    return id;
  },
  async sesionViva(hash) {
    const s = sesiones.get(hash);
    if (!s || s.revocado || new Date(s.expira_en) <= new Date()) return null;
    return s;
  },
  async revocarSesion(hash) {
    const s = sesiones.get(hash);
    if (!s || s.revocado) return false;
    s.revocado = 1;
    return true;
  },
  async revocarTodas(usuarioId) {
    let n = 0;
    for (const s of sesiones.values()) if (s.usuario_id === usuarioId && !s.revocado) { s.revocado = 1; n++; }
    return n;
  },
  async sesionesDe(usuarioId) {
    return [...sesiones.values()].filter(s => s.usuario_id === usuarioId && !s.revocado);
  },
  async rotarSesion({ refreshHashViejo, refreshHashNuevo, usuarioId, expiraEn }) {
    const vieja = sesiones.get(refreshHashViejo);
    if (!vieja || vieja.revocado || new Date(vieja.expira_en) <= new Date()) return false;
    vieja.revocado = 1;
    sesiones.set(refreshHashNuevo, { id: seq++, usuario_id: usuarioId, expira_en: expiraEn, revocado: 0 });
    return true;
  },

  async crearToken({ usuarioId, tipo, tokenHash, expiraEn }) {
    tokensTabla.set(tokenHash, { id: seq++, usuario_id: usuarioId, tipo, expira_en: expiraEn, usado_en: null });
  },
  async tokenVivo(hash, tipo) {
    const t = tokensTabla.get(hash);
    if (!t || t.tipo !== tipo || t.usado_en || new Date(t.expira_en) <= new Date()) return null;
    return t;
  },
  async gastarToken(id) {
    const t = [...tokensTabla.values()].find(x => x.id === id);
    if (!t || t.usado_en) return false;
    t.usado_en = new Date();
    return true;
  },
  async invalidarTokens(usuarioId, tipo) {
    for (const t of tokensTabla.values()) {
      if (t.usuario_id === usuarioId && t.tipo === tipo && !t.usado_en) t.usado_en = new Date();
    }
  },

  async registrarIntento({ email, exito }) { intentos.push({ email, exito, en: Date.now() }); },
  async fallosRecientes(email, minutos) {
    const desde = Date.now() - minutos * 60000;
    return intentos.filter(i => i.email === String(email).toLowerCase().trim() && !i.exito && i.en > desde).length;
  },
  async barrer() { return { intentos: 0, sesiones: 0, tokens: 0 }; },
};

/* Se inyecta antes de que servicio.js lo cargue. */
const rutaRepo = path.join(__dirname, '..', 'modules', 'auth', 'repositorio.js');
require.cache[require.resolve(rutaRepo)] = { id: rutaRepo, filename: rutaRepo, loaded: true, exports: memoria };

const servicio = require('../modules/auth/servicio.js');
const tokens = require('../modules/auth/tokens.js');

function limpiar() {
  usuarios.clear(); identidades.clear(); sesiones.clear(); tokensTabla.clear();
  intentos = [];
}

const CORREO = 'ana@ejemplo.com';
const CLAVE = 'una-contrasena-larga';

test('registro: crea la cuenta y entrega token de confirmación', async () => {
  limpiar();
  const r = await servicio.registrar({ email: CORREO, password: CLAVE, metadata: { nombre: 'Ana' } });
  assert.equal(r.ok, true);
  assert.ok(r.tokenConfirmacion);
  assert.equal(r.usuario.emailConfirmado, false);
  assert.equal(r.usuario.metadata.nombre, 'Ana');
});

test('registro: un correo repetido no revela que ya existe', async () => {
  limpiar();
  await servicio.registrar({ email: CORREO, password: CLAVE });
  const r = await servicio.registrar({ email: CORREO, password: 'otra-clave-larga' });
  /* ok:true igual que la primera vez — hacia fuera son indistinguibles. */
  assert.equal(r.ok, true);
  assert.equal(r.yaExistia, true);
  assert.equal(r.tokenConfirmacion, undefined);
  assert.equal(usuarios.size, 1, 'no debe crear una segunda cuenta');
});

test('registro: rechaza contraseñas cortas y de más de 72 bytes', async () => {
  limpiar();
  assert.equal((await servicio.registrar({ email: CORREO, password: 'corta' })).ok, false);
  const larga = 'á'.repeat(40); // 80 bytes en UTF-8
  const r = await servicio.registrar({ email: CORREO, password: larga });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'password_debil');
});

test('login: sin confirmar el correo no emite sesión', async () => {
  limpiar();
  await servicio.registrar({ email: CORREO, password: CLAVE });
  const r = await servicio.login({ email: CORREO, password: CLAVE });
  assert.equal(r.ok, false);
  assert.equal(r.codigo, 'sin_confirmar');
  assert.ok(r.tokenConfirmacion, 'debe reenviar el enlace');
});

test('login: confirmado, entrega access y refresh utilizables', async () => {
  limpiar();
  const reg = await servicio.registrar({ email: CORREO, password: CLAVE });
  await servicio.confirmarEmail({ token: reg.tokenConfirmacion });

  const r = await servicio.login({ email: CORREO, password: CLAVE });
  assert.equal(r.ok, true);
  assert.ok(r.access_token && r.refresh_token);

  const datos = tokens.verificarAcceso(r.access_token);
  assert.equal(datos.email, CORREO);
  assert.equal(datos.sub, r.usuario.id);
});

test('login: la contraseña equivocada y la cuenta inexistente dicen lo mismo', async () => {
  limpiar();
  const reg = await servicio.registrar({ email: CORREO, password: CLAVE });
  await servicio.confirmarEmail({ token: reg.tokenConfirmacion });

  const malaClave = await servicio.login({ email: CORREO, password: 'no-es-la-clave' });
  const noExiste  = await servicio.login({ email: 'nadie@ejemplo.com', password: CLAVE });

  assert.equal(malaClave.error, noExiste.error);
  assert.equal(malaClave.codigo, noExiste.codigo);
});

test('login: se bloquea tras demasiados fallos seguidos', async () => {
  limpiar();
  const reg = await servicio.registrar({ email: CORREO, password: CLAVE });
  await servicio.confirmarEmail({ token: reg.tokenConfirmacion });

  for (let i = 0; i < 8; i++) await servicio.login({ email: CORREO, password: 'mal' });

  const r = await servicio.login({ email: CORREO, password: CLAVE });
  assert.equal(r.codigo, 'bloqueado', 'ni con la contraseña correcta mientras dura el bloqueo');
});

test('confirmación: el enlace sirve una sola vez', async () => {
  limpiar();
  const reg = await servicio.registrar({ email: CORREO, password: CLAVE });
  assert.equal((await servicio.confirmarEmail({ token: reg.tokenConfirmacion })).ok, true);
  assert.equal((await servicio.confirmarEmail({ token: reg.tokenConfirmacion })).ok, false);
});

test('refresh: rota, y el token viejo deja de servir', async () => {
  limpiar();
  const reg = await servicio.registrar({ email: CORREO, password: CLAVE });
  await servicio.confirmarEmail({ token: reg.tokenConfirmacion });
  const ses = await servicio.login({ email: CORREO, password: CLAVE });

  const r1 = await servicio.refrescar({ refreshToken: ses.refresh_token });
  assert.equal(r1.ok, true);
  assert.notEqual(r1.refresh_token, ses.refresh_token, 'debe entregar uno nuevo');

  const reusado = await servicio.refrescar({ refreshToken: ses.refresh_token });
  assert.equal(reusado.ok, false, 'el refresh gastado no vale');

  assert.equal((await servicio.refrescar({ refreshToken: r1.refresh_token })).ok, true);
});

test('logout: revoca el refresh', async () => {
  limpiar();
  const reg = await servicio.registrar({ email: CORREO, password: CLAVE });
  await servicio.confirmarEmail({ token: reg.tokenConfirmacion });
  const ses = await servicio.login({ email: CORREO, password: CLAVE });

  await servicio.logout({ refreshToken: ses.refresh_token });
  assert.equal((await servicio.refrescar({ refreshToken: ses.refresh_token })).ok, false);
});

test('recuperación: cambia la clave y tumba todas las sesiones abiertas', async () => {
  limpiar();
  const reg = await servicio.registrar({ email: CORREO, password: CLAVE });
  await servicio.confirmarEmail({ token: reg.tokenConfirmacion });
  const ses = await servicio.login({ email: CORREO, password: CLAVE });

  const pedido = await servicio.pedirRecuperacion({ email: CORREO });
  assert.ok(pedido.tokenRecuperacion);

  const nueva = 'otra-contrasena-larga';
  assert.equal((await servicio.restablecerPassword({ token: pedido.tokenRecuperacion, password: nueva })).ok, true);

  /* La sesión que había abierta el posible intruso ya no vale. */
  assert.equal((await servicio.refrescar({ refreshToken: ses.refresh_token })).ok, false);
  assert.equal((await servicio.login({ email: CORREO, password: nueva })).ok, true);
});

test('recuperación: no delata si el correo existe', async () => {
  limpiar();
  const r = await servicio.pedirRecuperacion({ email: 'nadie@ejemplo.com' });
  assert.equal(r.ok, true);
  assert.equal(r.tokenRecuperacion, undefined);
});

test('Google: primera vez crea la cuenta; la segunda entra a la misma', async () => {
  limpiar();
  const datos = {
    proveedor: 'google', proveedorUid: '117', email: 'ana@gmail.com',
    emailVerificado: true, datos: { metadata: { nombre: 'Ana' } },
  };
  const a = await servicio.entrarConProveedor(datos);
  assert.equal(a.ok, true);
  const b = await servicio.entrarConProveedor(datos);
  assert.equal(b.usuario.id, a.usuario.id);
  assert.equal(usuarios.size, 1);
});

test('Google: vincula con la cuenta que ya tenía ese correo verificado', async () => {
  limpiar();
  const reg = await servicio.registrar({ email: CORREO, password: CLAVE });
  await servicio.confirmarEmail({ token: reg.tokenConfirmacion });

  const r = await servicio.entrarConProveedor({
    proveedor: 'google', proveedorUid: '999', email: CORREO, emailVerificado: true, datos: {},
  });
  assert.equal(r.usuario.id, reg.usuario.id, 'debe ser la misma cuenta, no una nueva');
  assert.equal(usuarios.size, 1);
});

test('Google: con el correo sin verificar NO se apropia de una cuenta ajena', async () => {
  limpiar();
  const reg = await servicio.registrar({ email: CORREO, password: CLAVE });
  await servicio.confirmarEmail({ token: reg.tokenConfirmacion });

  const r = await servicio.entrarConProveedor({
    proveedor: 'google', proveedorUid: '666', email: CORREO, emailVerificado: false, datos: {},
  });
  assert.notEqual(r.usuario.id, reg.usuario.id, 'sin verificar, no puede caer en la cuenta existente');
});

test('cambio de contraseña: exige la actual', async () => {
  limpiar();
  const reg = await servicio.registrar({ email: CORREO, password: CLAVE });
  await servicio.confirmarEmail({ token: reg.tokenConfirmacion });

  const mal = await servicio.cambiarPassword({
    usuarioId: reg.usuario.id, passwordActual: 'no-es', passwordNueva: 'nueva-clave-larga',
  });
  assert.equal(mal.ok, false);

  const bien = await servicio.cambiarPassword({
    usuarioId: reg.usuario.id, passwordActual: CLAVE, passwordNueva: 'nueva-clave-larga',
  });
  assert.equal(bien.ok, true);
});

test('metadata: mezcla claves y borra con null', async () => {
  limpiar();
  const reg = await servicio.registrar({ email: CORREO, password: CLAVE, metadata: { nombre: 'Ana', rol: 'organizador' } });
  await servicio.actualizarMetadata({ usuarioId: reg.usuario.id, metadata: { ciudad: 'Bogotá' } });
  let u = await memoria.porId(reg.usuario.id);
  assert.equal(u.metadata.nombre, 'Ana', 'lo anterior se conserva');
  assert.equal(u.metadata.ciudad, 'Bogotá');

  await servicio.actualizarMetadata({ usuarioId: reg.usuario.id, metadata: { ciudad: null } });
  u = await memoria.porId(reg.usuario.id);
  assert.equal('ciudad' in u.metadata, false);
});

test('el hash bcrypt de GoTrue ($2a$) se verifica tal cual', async () => {
  limpiar();
  const bcrypt = require('bcryptjs');
  /* Así llega un usuario migrado: con su hash $2a$ y sin pasar por registrar(). */
  const hash2a = '$2a$' + bcrypt.hashSync(CLAVE, 10).slice(4);
  await memoria.crear({
    id: '11111111-2222-4333-8444-555555555555',
    email: CORREO, passwordHash: hash2a, emailConfirmado: true,
  });
  const r = await servicio.login({ email: CORREO, password: CLAVE });
  assert.equal(r.ok, true, 'un usuario migrado entra con su contraseña de siempre');
});
