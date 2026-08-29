'use strict';

/**
 * config/env.js — single source of truth de env vars.
 * Validates critical vars at startup. Fail-fast en producción si falta algo.
 *
 * Usage: const env = require('./config/env');
 */

const REQUIRED_IN_PRODUCTION = ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'QR_JWT_SECRET'];
const IS_PROD = process.env.NODE_ENV === 'production';

for (const key of REQUIRED_IN_PRODUCTION) {
  if (!process.env[key]) {
    if (IS_PROD) {
      console.error(`\n[FATAL] Variable de entorno "${key}" no está configurada.`);
      console.error('[FATAL] El servidor no puede iniciar sin esta variable en producción.\n');
      process.exit(1);
    } else {
      console.warn(`[WARN]  Variable "${key}" no configurada (entorno: ${process.env.NODE_ENV || 'development'}).`);
    }
  }
}

if (!process.env.QR_JWT_SECRET) {
  console.warn('[WARN]  QR_JWT_SECRET no configurado. Los QR de tickets usarán un secreto débil de dev.');
}

module.exports = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  IS_PROD,
  IS_DEV  : !IS_PROD,

  PORT: parseInt(process.env.PORT, 10) || 3000,

  /* Auth: durante la migración conviven los dos. Supabase sigue siendo válido
     mientras queden sesiones suyas vivas; AUTH_JWT_SECRET firma las nuestras.
     Cuando AUTH_PROPIA_ACTIVA sea true el login lo atiende `modules/auth`. */
  SUPABASE_URL        : process.env.SUPABASE_URL,
  SUPABASE_SERVICE_KEY: process.env.SUPABASE_SERVICE_KEY,
  QR_JWT_SECRET       : process.env.QR_JWT_SECRET || 'DEV_ONLY_QR_SECRET_NOT_FOR_PRODUCTION',

  AUTH_JWT_SECRET  : process.env.AUTH_JWT_SECRET || null,
  /* Cuánto vive el access token. Corto a propósito: si se filtra, caduca solo.
     La sesión larga la sostiene el refresh, que sí se puede revocar. */
  AUTH_ACCESS_TTL  : process.env.AUTH_ACCESS_TTL || '30m',
  AUTH_REFRESH_DIAS: parseInt(process.env.AUTH_REFRESH_DIAS, 10) || 30,
  AUTH_PROPIA_ACTIVA: process.env.AUTH_PROPIA_ACTIVA === 'true',

  /* Google OAuth — el mismo client_id de Supabase, o los 22 usuarios que entran
     por Google dejan de ser reconocidos. Ver INDEPENDENCIA.md §5.3. */
  GOOGLE_CLIENT_ID    : process.env.GOOGLE_CLIENT_ID     || null,
  GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET || null,
  GOOGLE_LOGIN_REDIRECT: process.env.GOOGLE_LOGIN_REDIRECT || null,

  /* Archivos propios. La carpeta va FUERA del código: dentro, un despliegue
     se llevaría por delante las portadas y los documentos. */
  ARCHIVOS_DIR   : process.env.ARCHIVOS_DIR || null,
  /* Base pública desde la que se sirven. Se guarda dentro de las filas, así que
     cambiarla obliga a reescribir 13 columnas: conviene acertar a la primera y
     que sea un dominio propio y estable. */
  ARCHIVOS_URL   : process.env.ARCHIVOS_URL || null,
  ARCHIVOS_PROPIOS_ACTIVO: process.env.ARCHIVOS_PROPIOS_ACTIVO === 'true',
  /* Cuota por usuario. 0 = sin límite. */
  ARCHIVOS_CUOTA_MB: parseInt(process.env.ARCHIVOS_CUOTA_MB, 10) || 200,

  /* MySQL propio. En cPanel el socket es local: no sale a la red. */
  DB_HOST    : process.env.DB_HOST || 'localhost',
  DB_PORT    : parseInt(process.env.DB_PORT, 10) || 3306,
  DB_USER    : process.env.DB_USER || null,
  DB_PASSWORD: process.env.DB_PASSWORD || null,
  DB_NAME    : process.env.DB_NAME || null,
  DB_SOCKET  : process.env.DB_SOCKET || null,
  DB_POOL    : parseInt(process.env.DB_POOL, 10) || 10,

  /* URLs */
  FRONTEND_URL   : process.env.FRONTEND_URL || null,
  API_PUBLIC_URL : process.env.API_PUBLIC_URL || null,

  /* Features opcionales */
  ENABLE_SOCKETS: process.env.ENABLE_SOCKETS === 'true',
  SENTRY_DSN    : process.env.SENTRY_DSN || null,

  /* Mercado Pago — plataforma (cuenta GESTEK) para el plan Pro */
  MP_PLATFORM_ACCESS_TOKEN: process.env.MP_PLATFORM_ACCESS_TOKEN || null,
  MP_PLATFORM_PUBLIC_KEY  : process.env.MP_PLATFORM_PUBLIC_KEY   || null,
  ALLOW_DEV_PRO_ACTIVATION: process.env.ALLOW_DEV_PRO_ACTIVATION === 'true',

  /* Web Push VAPID */
  VAPID_PUBLIC_KEY : process.env.VAPID_PUBLIC_KEY  || null,
  VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY || null,
  VAPID_CONTACT    : process.env.VAPID_CONTACT     || 'mailto:hello@gestek.io',

  /* Rate limiting (configurable por entorno) */
  RATE_LIMIT_AUTH_MAX   : parseInt(process.env.RATE_LIMIT_AUTH_MAX,    10) || 20,
  RATE_LIMIT_AUTH_WINDOW: parseInt(process.env.RATE_LIMIT_AUTH_WINDOW, 10) || 15,
  RATE_LIMIT_API_MAX    : parseInt(process.env.RATE_LIMIT_API_MAX,     10) || 300,
  RATE_LIMIT_API_WINDOW : parseInt(process.env.RATE_LIMIT_API_WINDOW,  10) || 15,
};
