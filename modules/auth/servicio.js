'use strict';

/**
 * modules/auth/servicio.js — la lógica de identidad. No sabe de HTTP.
 *
 * Todo lo que devuelve tiene la forma { ok: true, ... } o { ok: false, error,
 * codigo }. Ni lanza excepciones para el flujo normal ni toca `res`: así el
 * mismo servicio sirve para las rutas de hoy y para el microservicio de mañana
 * (INDEPENDENCIA.md §4.2), y se puede probar sin levantar un servidor.
 *
 * Dos criterios que atraviesan el archivo:
 *
 * · **No confirmar ni desmentir qué correos existen.** El login contesta lo
 *   mismo si la cuenta no existe que si la contraseña está mal, y pedir
 *   recuperación responde igual haya cuenta o no. Lo contrario convierte
 *   cualquiera de los dos en una lista de clientes.
 *
 * · **El freno vive en la cuenta, no en la IP.** express-rate-limit cuenta por
 *   IP y en memoria: no ve a quien reparte los intentos entre muchas IP y se
 *   reinicia cuando Passenger recicla el proceso. Los dos frenos se suman.
 */

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const env = require('../../config/env.js');
const repo = require('./repositorio.js');
const tokens = require('./tokens.js');

/* Coste de bcrypt. 10 es el que usaba GoTrue y el que tienen los 10 hashes que
   se migran; subirlo aquí no los reescribe (se rehashean al siguiente login) y
   en el Passenger compartido de cPanel cada punto más duplica el tiempo de CPU
   por login. 10 sigue siendo sólido en 2026. */
const COSTE_BCRYPT = 10;

/**
 * Hash de relleno para comparar cuando la cuenta no existe.
 *
 * Se genera de verdad, al cargar el módulo, sobre un valor aleatorio. Un hash
 * escrito a mano no vale: bcrypt detecta que está malformado y sale en 0 ms,
 * mientras que uno válido tarda ~55 ms, y esa diferencia es exactamente el
 * canal que esto viene a tapar — mide cuáles de una lista de correos tienen
 * cuenta sin necesidad de acertar ninguna contraseña.
 *
 * Es un coste único de ~55 ms en el arranque del proceso.
 */
const HASH_RELLENO = bcrypt.hashSync(crypto.randomBytes(32).toString('hex'), COSTE_BCRYPT);

const MAX_FALLOS = 8;          // por cuenta
const VENTANA_FALLOS = 15;     // minutos
const TTL_CONFIRMACION_H = 24;
const TTL_RECUPERACION_MIN = 60;

/* Las respuestas de error son deliberadamente pocas y vagas hacia fuera.
   El `codigo` es para el frontend; el texto, para el usuario. */
const ERRORES = {
  credenciales: { error: 'Correo o contraseña incorrectos.', codigo: 'credenciales' },
  bloqueado   : { error: 'Demasiados intentos fallidos. Probá de nuevo en unos minutos.', codigo: 'bloqueado' },
  sinConfirmar: { error: 'Falta confirmar el correo. Te mandamos el enlace otra vez.', codigo: 'sin_confirmar' },
  sesion      : { error: 'La sesión expiró. Iniciá sesión de nuevo.', codigo: 'sesion_invalida' },
  enlace      : { error: 'El enlace no es válido o ya se usó.', codigo: 'enlace_invalido' },
};

function fallo(cual) { return { ok: false, ...ERRORES[cual] }; }

function normalizarEmail(email) {
  return String(email || '').toLowerCase().trim();
}

function emailValido(email) {
  /* Deliberadamente laxo: validar correos con una expresión estricta rechaza
     direcciones legítimas. Quien decide de verdad si existe es el correo de
     confirmación. */
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

/* Mínimos de contraseña. Longitud por encima de composición: una frase larga
   vale más que ocho caracteres con un símbolo obligatorio. */
function passwordAceptable(password) {
  const p = String(password || '');
  if (p.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (p.length > 200) return 'La contraseña es demasiado larga.';
  /* bcrypt ignora todo lo que pase de 72 bytes; avisar es mejor que truncar
     en silencio y que la mitad de la frase no cuente. */
  if (Buffer.byteLength(p, 'utf8') > 72) {
    return 'La contraseña es demasiado larga (máximo 72 bytes).';
  }
  return null;
}

function expiracionRefresh() {
  return new Date(Date.now() + env.AUTH_REFRESH_DIAS * 24 * 60 * 60 * 1000);
}

/* Lo que se le devuelve al cliente sobre sí mismo. Nunca incluye el hash. */
function usuarioPublico(u) {
  return {
    id             : u.id,
    email          : u.email,
    emailConfirmado: u.emailConfirmado,
    metadata       : u.metadata || {},
  };
}

/* Emite el par de credenciales y deja la sesión anotada. */
async function emitirSesion(usuario, contexto = {}) {
  const refresh = tokens.generarRefresh();
  await repo.crearSesion({
    usuarioId  : usuario.id,
    refreshHash: tokens.hash(refresh),
    expiraEn   : expiracionRefresh(),
    userAgent  : contexto.userAgent,
    ip         : contexto.ip,
  });
  return {
    access_token : tokens.firmarAcceso(usuario),
    refresh_token: refresh,
    expires_in   : env.AUTH_ACCESS_TTL,
    usuario      : usuarioPublico(usuario),
  };
}

/* ── Registro ─────────────────────────────────────────────────────────── */

/**
 * Crea la cuenta y devuelve el token de confirmación para que la capa de
 * rutas mande el correo. El servicio no envía correos: así se puede probar sin
 * SMTP y el envío puede fallar sin dejar la cuenta a medias.
 */
async function registrar({ email, password, metadata = {} }) {
  const correo = normalizarEmail(email);
  if (!emailValido(correo)) return { ok: false, error: 'Correo inválido.', codigo: 'email_invalido' };

  const problema = passwordAceptable(password);
  if (problema) return { ok: false, error: problema, codigo: 'password_debil' };

  const existente = await repo.porEmail(correo);
  if (existente) {
    /* No se dice "ese correo ya existe": sería un oráculo de cuentas. Se
       responde como si se hubiera creado y se manda un correo distinto — el de
       "ya tenés cuenta" — que sólo puede leer quien controla el buzón. */
    return { ok: true, yaExistia: true, usuario: usuarioPublico(existente) };
  }

  const id = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(String(password), COSTE_BCRYPT);
  const usuario = await repo.crear({ id, email: correo, passwordHash, metadata, emailConfirmado: false });

  const token = tokens.generarTokenEnlace();
  await repo.crearToken({
    usuarioId: usuario.id,
    tipo     : 'confirmacion',
    tokenHash: tokens.hash(token),
    expiraEn : new Date(Date.now() + TTL_CONFIRMACION_H * 3600 * 1000),
  });

  return { ok: true, usuario: usuarioPublico(usuario), tokenConfirmacion: token };
}

/* ── Login ────────────────────────────────────────────────────────────── */

async function login({ email, password, userAgent, ip }) {
  const correo = normalizarEmail(email);

  const fallos = await repo.fallosRecientes(correo, VENTANA_FALLOS);
  if (fallos >= MAX_FALLOS) return fallo('bloqueado');

  const usuario = await repo.porEmail(correo);

  /* Se compara igual aunque no haya usuario ni contraseña guardada. Sin esto,
     una cuenta inexistente responde en un milisegundo y una existente en
     cincuenta, y esa diferencia dice cuáles existen. */
  const hashParaComparar = usuario?.passwordHash || HASH_RELLENO;
  const coincide = await bcrypt.compare(String(password || ''), hashParaComparar);

  if (!usuario || !usuario.passwordHash || !coincide) {
    await repo.registrarIntento({ email: correo, ip, exito: false });
    return fallo('credenciales');
  }

  if (usuario.bloqueadoHasta && new Date(usuario.bloqueadoHasta) > new Date()) {
    return fallo('bloqueado');
  }

  if (!usuario.emailConfirmado) {
    /* No se emite sesión, pero sí se prepara un enlace nuevo: quien llega aquí
       es alguien con la contraseña correcta que no confirmó. */
    await repo.invalidarTokens(usuario.id, 'confirmacion');
    const token = tokens.generarTokenEnlace();
    await repo.crearToken({
      usuarioId: usuario.id,
      tipo     : 'confirmacion',
      tokenHash: tokens.hash(token),
      expiraEn : new Date(Date.now() + TTL_CONFIRMACION_H * 3600 * 1000),
    });
    return { ...fallo('sinConfirmar'), tokenConfirmacion: token, email: usuario.email };
  }

  await repo.registrarIntento({ email: correo, ip, exito: true });
  await repo.marcarAcceso(usuario.id);

  const sesion = await emitirSesion(usuario, { userAgent, ip });
  return { ok: true, ...sesion };
}

/* ── Refresco ─────────────────────────────────────────────────────────── */

/**
 * Cambia un refresh por un par nuevo. El viejo queda revocado en la misma
 * transacción — rotación, igual que hace lib/oauth.js con los tokens del MCP.
 *
 * Si llega un refresh que ya se gastó, no se emite nada: o es un token robado
 * o un cliente confundido, y en los dos casos lo correcto es cortar.
 */
async function refrescar({ refreshToken, userAgent, ip }) {
  if (!refreshToken) return fallo('sesion');

  const hashViejo = tokens.hash(refreshToken);
  const sesion = await repo.sesionViva(hashViejo);
  if (!sesion) return fallo('sesion');

  const usuario = await repo.porId(sesion.usuario_id);
  if (!usuario) return fallo('sesion');

  const refreshNuevo = tokens.generarRefresh();
  const rotado = await repo.rotarSesion({
    refreshHashViejo: hashViejo,
    refreshHashNuevo: tokens.hash(refreshNuevo),
    usuarioId       : usuario.id,
    expiraEn        : expiracionRefresh(),
    userAgent,
    ip,
  });
  if (!rotado) return fallo('sesion');

  return {
    ok           : true,
    access_token : tokens.firmarAcceso(usuario),
    refresh_token: refreshNuevo,
    expires_in   : env.AUTH_ACCESS_TTL,
    usuario      : usuarioPublico(usuario),
  };
}

async function logout({ refreshToken }) {
  if (refreshToken) await repo.revocarSesion(tokens.hash(refreshToken));
  /* Siempre ok: cerrar sesión no puede fallar de cara al usuario. */
  return { ok: true };
}

async function cerrarTodas(usuarioId) {
  const n = await repo.revocarTodas(usuarioId);
  return { ok: true, cerradas: n };
}

/* ── Confirmación de correo ───────────────────────────────────────────── */

async function confirmarEmail({ token }) {
  if (!token) return fallo('enlace');
  const fila = await repo.tokenVivo(tokens.hash(token), 'confirmacion');
  if (!fila) return fallo('enlace');

  const gastado = await repo.gastarToken(fila.id);
  if (!gastado) return fallo('enlace');

  await repo.confirmarEmail(fila.usuario_id);
  const usuario = await repo.porId(fila.usuario_id);
  return { ok: true, usuario: usuarioPublico(usuario) };
}

async function reenviarConfirmacion({ email }) {
  const correo = normalizarEmail(email);
  const usuario = await repo.porEmail(correo);
  /* Respuesta idéntica exista o no la cuenta. */
  if (!usuario || usuario.emailConfirmado) return { ok: true };

  await repo.invalidarTokens(usuario.id, 'confirmacion');
  const token = tokens.generarTokenEnlace();
  await repo.crearToken({
    usuarioId: usuario.id,
    tipo     : 'confirmacion',
    tokenHash: tokens.hash(token),
    expiraEn : new Date(Date.now() + TTL_CONFIRMACION_H * 3600 * 1000),
  });
  return { ok: true, tokenConfirmacion: token, email: usuario.email };
}

/* ── Recuperación de contraseña ───────────────────────────────────────── */

async function pedirRecuperacion({ email }) {
  const correo = normalizarEmail(email);
  const usuario = await repo.porEmail(correo);
  /* Siempre ok. Si no hay cuenta, no se manda nada y no se dice. */
  if (!usuario) return { ok: true };

  await repo.invalidarTokens(usuario.id, 'recuperacion');
  const token = tokens.generarTokenEnlace();
  await repo.crearToken({
    usuarioId: usuario.id,
    tipo     : 'recuperacion',
    tokenHash: tokens.hash(token),
    expiraEn : new Date(Date.now() + TTL_RECUPERACION_MIN * 60 * 1000),
  });
  return { ok: true, tokenRecuperacion: token, email: usuario.email };
}

/**
 * Cambia la contraseña con el enlace del correo y **cierra todas las sesiones**.
 * Eso último no es celo: si alguien pide recuperar es porque puede haber
 * perdido el control de la cuenta, y dejar vivas las sesiones abiertas del
 * intruso vacía de sentido el cambio.
 */
async function restablecerPassword({ token, password }) {
  const problema = passwordAceptable(password);
  if (problema) return { ok: false, error: problema, codigo: 'password_debil' };

  const fila = await repo.tokenVivo(tokens.hash(token || ''), 'recuperacion');
  if (!fila) return fallo('enlace');

  const gastado = await repo.gastarToken(fila.id);
  if (!gastado) return fallo('enlace');

  const hash = await bcrypt.hash(String(password), COSTE_BCRYPT);
  await repo.actualizarPassword(fila.usuario_id, hash);
  await repo.confirmarEmail(fila.usuario_id);   // quien recibe el correo, lo controla
  await repo.revocarTodas(fila.usuario_id);

  return { ok: true };
}

/* Cambio de contraseña con sesión iniciada: hace falta la actual. */
async function cambiarPassword({ usuarioId, passwordActual, passwordNueva }) {
  const problema = passwordAceptable(passwordNueva);
  if (problema) return { ok: false, error: problema, codigo: 'password_debil' };

  const usuario = await repo.porId(usuarioId);
  if (!usuario) return fallo('sesion');

  /* Quien entró por Google no tiene contraseña: para él esto es "ponerla",
     y no se le puede pedir la anterior. */
  if (usuario.passwordHash) {
    const coincide = await bcrypt.compare(String(passwordActual || ''), usuario.passwordHash);
    if (!coincide) return { ok: false, error: 'La contraseña actual no es correcta.', codigo: 'credenciales' };
  }

  const hash = await bcrypt.hash(String(passwordNueva), COSTE_BCRYPT);
  await repo.actualizarPassword(usuarioId, hash);
  return { ok: true };
}

/* ── Perfil (metadata) ────────────────────────────────────────────────── */

async function actualizarMetadata({ usuarioId, metadata }) {
  const usuario = await repo.actualizarMetadata(usuarioId, metadata);
  return { ok: true, usuario: usuarioPublico(usuario) };
}

/* ── Entrada por proveedor externo ────────────────────────────────────── */

/**
 * Resuelve el login de Google. Tres casos, y el tercero es el delicado:
 *
 * 1. La identidad ya está vinculada → entra.
 * 2. No está, pero hay una cuenta con ese correo → se vincula.
 * 3. No hay nada → se crea la cuenta, ya confirmada.
 *
 * El caso 2 sólo es seguro porque Google nos dice si el correo está verificado.
 * Vincular por correo sin esa garantía permitiría entrar a la cuenta de otro
 * registrando ese correo en un proveedor que no lo comprueba.
 */
async function entrarConProveedor({ proveedor, proveedorUid, email, emailVerificado, datos, userAgent, ip }) {
  const correo = normalizarEmail(email);

  let usuario = await repo.porIdentidad(proveedor, proveedorUid);

  if (!usuario && correo && emailVerificado) {
    usuario = await repo.porEmail(correo);
  }

  if (!usuario) {
    if (!correo) return { ok: false, error: 'El proveedor no entregó un correo.', codigo: 'sin_email' };
    const id = crypto.randomUUID();
    usuario = await repo.crear({
      id,
      email          : correo,
      passwordHash   : null,
      metadata       : datos?.metadata || {},
      emailConfirmado: true,
    });
  }

  await repo.vincularIdentidad({
    usuarioId   : usuario.id,
    proveedor,
    proveedorUid,
    email       : correo || null,
    datos       : datos?.perfil || null,
  });

  if (!usuario.emailConfirmado) await repo.confirmarEmail(usuario.id);
  await repo.marcarAcceso(usuario.id);

  const fresco = await repo.porId(usuario.id);
  const sesion = await emitirSesion(fresco, { userAgent, ip });
  return { ok: true, ...sesion };
}

module.exports = {
  registrar, login, refrescar, logout, cerrarTodas,
  confirmarEmail, reenviarConfirmacion,
  pedirRecuperacion, restablecerPassword, cambiarPassword,
  actualizarMetadata, entrarConProveedor,
  usuarioPublico,
  /* Expuestos para las pruebas y para el script de migración. */
  _internos: { passwordAceptable, normalizarEmail, emailValido, COSTE_BCRYPT },
};
