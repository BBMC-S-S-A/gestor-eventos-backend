'use strict';

/* GESTEK — El enlace firmado para ver el BORRADOR de la página hecha por IA.
 *
 * El borrador no sale por ninguna ruta pública. Sólo se ve con este token:
 *   - firmado con HMAC-SHA256 (no se puede fabricar ni cambiar de evento),
 *   - caduca a los 30 minutos,
 *   - atado al hash del borrador (`h`, 16 primeros caracteres): si el borrador
 *     cambia, el enlace viejo da 410 y hay que pedir otro. Así lo que el usuario
 *     aprobó es exactamente lo que se publica (`publicar` exige ese hash).
 *
 * token = base64url(JSON {e, p, h, x}) + '.' + base64url(HMAC(clave, payload))
 */

const crypto = require('crypto');

const VIDA_MS = 30 * 60 * 1000;

function clave() {
  if (process.env.PAGINA_VISTA_SECRET) return Buffer.from(process.env.PAGINA_VISTA_SECRET, 'utf8');
  const base = process.env.JWT_SECRET || process.env.SUPABASE_JWT_SECRET || process.env.SUPABASE_SERVICE_KEY || '';
  if (!base) throw new Error('Falta PAGINA_VISTA_SECRET o JWT_SECRET para firmar la vista previa.');
  return crypto.createHmac('sha256', base).update('pagina-vista').digest();
}

const b64 = (buf) => Buffer.from(buf).toString('base64url');
const firma = (payload) => b64(crypto.createHmac('sha256', clave()).update(payload).digest());

function firmar({ e, p, h }, { ahora = Date.now() } = {}) {
  const x = ahora + VIDA_MS;
  const payload = b64(JSON.stringify({ e: String(e), p: String(p), h: String(h || '').slice(0, 16), x }));
  return { token: `${payload}.${firma(payload)}`, expira_en: new Date(x).toISOString() };
}

function verificar(token, { ahora = Date.now() } = {}) {
  if (typeof token !== 'string' || token.length > 1024) return null;
  const partes = token.split('.');
  if (partes.length !== 2 || !partes[0] || !partes[1]) return null;
  const [payload, dada] = partes;
  let esperada;
  try { esperada = Buffer.from(firma(payload)); } catch { return null; }
  const recibida = Buffer.from(dada);
  if (recibida.length !== esperada.length || !crypto.timingSafeEqual(recibida, esperada)) return null;
  let d;
  try { d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return null; }
  if (!d || typeof d.e !== 'string' || typeof d.p !== 'string' || typeof d.h !== 'string' || typeof d.x !== 'number') return null;
  if (d.x < ahora) return null;
  return d;
}

function urlVistaPrevia(token) {
  const { baseFrontend } = require('./frontend.js');
  return `${baseFrontend()}/vista-previa/${token}`;
}

module.exports = { firmar, verificar, urlVistaPrevia, VIDA_MS };
