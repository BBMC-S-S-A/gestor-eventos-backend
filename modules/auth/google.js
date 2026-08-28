'use strict';

/**
 * modules/auth/google.js — «Entrar con Google», propio.
 *
 * Es el mismo flujo que ya usa lib/googleCalendar.js para conectar el
 * calendario del organizador, con dos diferencias:
 *
 * · El scope es de identidad (`openid email profile`), no de calendario. El de
 *   calendario obliga a verificar la app en Google y tarda; el de identidad es
 *   de los básicos y no necesita revisión.
 *
 * · El `state` lleva aleatoriedad y caducidad. El de googleCalendar.js firma
 *   sólo el id de usuario, así que sale siempre igual para la misma persona y
 *   se puede reutilizar; aquí, donde el `state` es lo único que protege contra
 *   que alguien te haga iniciar sesión con SU cuenta, eso no basta.
 *
 * **El `client_id` tiene que ser el MISMO que usa Supabase hoy.** El `sub` que
 * Google devuelve es estable por cliente: con otro client_id, las 22
 * identidades migradas no coinciden y esas cuentas dejan de reconocerse aunque
 * sus filas estén intactas. Ver INDEPENDENCIA.md §5.3.
 */

const crypto = require('crypto');
const env = require('../../config/env.js');

const AUTORIZAR = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN     = 'https://oauth2.googleapis.com/token';
const USERINFO  = 'https://www.googleapis.com/oauth2/v3/userinfo';

const SCOPE = 'openid email profile';
const VIDA_ESTADO_MS = 10 * 60 * 1000;   // 10 minutos para completar el consentimiento

function configurado() {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && redireccion());
}

function redireccion() {
  return env.GOOGLE_LOGIN_REDIRECT || null;
}

function secretoEstado() {
  /* Reutiliza el secreto de la auth propia: es el mismo dominio de confianza y
     una variable menos que configurar en cPanel. */
  return env.AUTH_JWT_SECRET || env.QR_JWT_SECRET;
}

/**
 * Acota el destino a una ruta interna.
 *
 * Firmar el destino evita que lo manipulen por el camino, pero no basta: el
 * propio endpoint de login firma lo que le pasen, así que sin esto bastaría
 * pedir `/auth/google?destino=https://sitio-falso` para obtener un enlace
 * legítimo, firmado por nosotros, que acaba en otro dominio. Es el patrón que
 * se usa para robar credenciales — el enlace es de verdad hasta el último paso.
 *
 * Se aceptan sólo rutas que empiezan por una barra y no por dos (`//host` es
 * una URL absoluta para el navegador, aunque no lo parezca).
 */
function destinoSeguro(destino) {
  const d = String(destino || '/');
  if (!d.startsWith('/') || d.startsWith('//') || d.includes('\\')) return '/';
  return d.slice(0, 300);
}

/**
 * Crea el `state`: aleatorio, con marca de tiempo y firmado.
 * Va firmado y no guardado en base a propósito — así el flujo no necesita
 * sesión previa ni una tabla más, y sigue siendo infalsificable.
 *
 * `destino` es a dónde volver dentro de la app después de entrar. Se firma con
 * el resto para que nadie pueda convertir el enlace de login en un redirector
 * abierto hacia un dominio ajeno.
 */
function crearEstado(destino = '/') {
  destino = destinoSeguro(destino);
  const nonce = crypto.randomBytes(16).toString('base64url');
  const ts = Date.now();
  const carga = `${nonce}.${ts}.${destino}`;
  const firma = crypto.createHmac('sha256', secretoEstado()).update(carga).digest('base64url');
  return Buffer.from(`${carga}.${firma}`).toString('base64url');
}

function verificarEstado(state) {
  try {
    const plano = Buffer.from(String(state || ''), 'base64url').toString('utf8');
    const partes = plano.split('.');
    if (partes.length < 4) return null;

    const firma = partes.pop();
    const carga = partes.join('.');
    const esperada = crypto.createHmac('sha256', secretoEstado()).update(carga).digest('base64url');

    const a = Buffer.from(firma);
    const b = Buffer.from(esperada);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    const [, ts, ...resto] = partes;
    if (Date.now() - Number(ts) > VIDA_ESTADO_MS) return null;

    /* Se vuelve a acotar al salir: si algún día se firma un estado desde otro
       sitio, esta comprobación sigue estando. */
    return { destino: destinoSeguro(resto.join('.') || '/') };
  } catch {
    return null;
  }
}

/* URL de consentimiento. */
function urlConsentimiento(destino = '/') {
  const p = new URLSearchParams({
    client_id    : env.GOOGLE_CLIENT_ID,
    redirect_uri : redireccion(),
    response_type: 'code',
    scope        : SCOPE,
    state        : crearEstado(destino),
    /* `select_account` y no `consent`: al entrar cada día, volver a pedir
       permisos que ya se dieron es ruido. Deja elegir cuenta, que es lo útil
       para quien tiene la personal y la del trabajo. */
    prompt       : 'select_account',
  });
  return `${AUTORIZAR}?${p.toString()}`;
}

async function intercambiarCodigo(code) {
  const body = new URLSearchParams({
    code,
    client_id    : env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri : redireccion(),
    grant_type   : 'authorization_code',
  });
  const r = await fetch(TOKEN, {
    method : 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const datos = await r.json();
  if (!r.ok) throw new Error(`Google token ${r.status}: ${JSON.stringify(datos).slice(0, 200)}`);
  return datos;
}

/**
 * Pide el perfil con el access_token recién obtenido.
 *
 * Se consulta a Google en vez de leer el `id_token` que viene en la respuesta:
 * fiarse del id_token exigiría verificar su firma contra las claves públicas de
 * Google (descargarlas, cachearlas, rotarlas). Preguntar por HTTPS a Google
 * directamente da la misma garantía sin nada de eso.
 */
async function perfil(accessToken) {
  const r = await fetch(USERINFO, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!r.ok) throw new Error(`Google userinfo ${r.status}`);
  const d = await r.json();
  return {
    sub            : d.sub,
    email          : d.email || null,
    emailVerificado: d.email_verified === true || d.email_verified === 'true',
    nombre         : d.name || null,
    foto           : d.picture || null,
  };
}

module.exports = { configurado, urlConsentimiento, verificarEstado, intercambiarCodigo, perfil, SCOPE };
