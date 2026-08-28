'use strict';

/**
 * modules/auth/tokens.js — emisión y verificación de credenciales.
 *
 * Dos piezas con vidas distintas, a propósito:
 *
 * · El **access token** es un JWT firmado. Se verifica con la firma, sin tocar
 *   la base: es lo que quita la llamada de red que hoy hace middleware/auth.js
 *   en CADA petición contra Supabase. Vive poco (30 min por defecto) porque no
 *   se puede revocar: si se filtra, lo que lo apaga es que caduque.
 *
 * · El **refresh token** es una cadena aleatoria que sí vive en la base, y sólo
 *   como SHA-256. Es lo que se puede revocar, y por tanto lo que hace que
 *   "cerrar sesión" signifique algo y que se pueda echar a un dispositivo
 *   perdido. Mismo patrón que lib/oauth.js usa para los tokens del MCP.
 *
 * El JWT lleva `typ` dentro y se comprueba al verificar. Sin eso, un token de
 * refresco podría presentarse como uno de acceso; son errores que no dan
 * síntoma hasta que alguien los busca.
 */

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../../config/env.js');

const EMISOR = 'gestek';

function secreto() {
  if (!env.AUTH_JWT_SECRET) {
    throw new Error('AUTH_JWT_SECRET no está configurado: no se pueden firmar sesiones propias.');
  }
  return env.AUTH_JWT_SECRET;
}

/* Firma el access token.
   El contenido es deliberadamente mínimo — id y correo — porque un JWT viaja en
   cada petición y cualquiera que lo tenga puede leerlo: no es un sitio para
   meter datos del perfil. Lo que el backend necesita de verdad son 297 usos de
   req.user.id y 9 de req.user.email. */
function firmarAcceso(usuario) {
  return jwt.sign(
    {
      sub  : usuario.id,
      email: usuario.email,
      typ  : 'access',
    },
    secreto(),
    {
      algorithm: 'HS256',
      expiresIn: env.AUTH_ACCESS_TTL,
      issuer   : EMISOR,
    }
  );
}

/**
 * Verifica un access token propio.
 * Devuelve el contenido, o null si no es válido, ha caducado, no es nuestro o
 * no es del tipo esperado. No lanza: quien llama sólo necesita saber si sirve.
 *
 * `algorithms` fijado a HS256 no es un detalle: sin él, un atacante puede
 * presentar un token que dice `alg: none` y algunas bibliotecas lo aceptan.
 */
function verificarAcceso(token) {
  if (!token || !env.AUTH_JWT_SECRET) return null;
  try {
    const datos = jwt.verify(token, env.AUTH_JWT_SECRET, {
      algorithms: ['HS256'],
      issuer    : EMISOR,
    });
    if (datos.typ !== 'access') return null;
    return datos;
  } catch {
    return null;
  }
}

/* Refresh token: 32 bytes de aleatoriedad criptográfica en hexadecimal.
   No es un JWT y no lleva nada dentro — su valor es únicamente que coincida con
   una fila viva de usuario_sesiones. */
function generarRefresh() {
  return crypto.randomBytes(32).toString('hex');
}

/* Lo que se guarda en la base. Que sea SHA-256 y no bcrypt es correcto aquí:
   el token ya tiene 256 bits de entropía, así que no hay nada que adivinar por
   fuerza bruta y sí interesa que la comparación sea rápida y por índice. */
function hash(valor) {
  return crypto.createHash('sha256').update(String(valor)).digest('hex');
}

/* Token para los enlaces de correo (confirmación, recuperación).
   base64url y no hex: cabe en una URL sin escapar y es más corto de leer en un
   correo mal renderizado. */
function generarTokenEnlace() {
  return crypto.randomBytes(32).toString('base64url');
}

/* Comparación en tiempo constante, para lo que no va por índice.
   Comparar con === filtra información por el tiempo que tarda en fallar. */
function iguales(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

module.exports = {
  firmarAcceso,
  verificarAcceso,
  generarRefresh,
  generarTokenEnlace,
  hash,
  iguales,
};
