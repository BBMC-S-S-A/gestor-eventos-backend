'use strict';

/**
 * modules/auth — la única puerta del módulo de identidad.
 *
 * Nadie fuera de esta carpeta importa `servicio.js`, `repositorio.js` ni
 * `tokens.js`: se pide todo por aquí. Es la regla que permite sacar el módulo a
 * un microservicio sin ir persiguiendo imports por las 38 rutas del backend
 * (INDEPENDENCIA.md §4.2).
 *
 * Se monta desde index.js del backend así:
 *
 *   const auth = require('./modules/auth');
 *   auth.montar(app);
 *
 * Y no hace nada si `AUTH_PROPIA_ACTIVA` no está activa. Durante la migración
 * el login lo sigue atendiendo Supabase; esto se enciende cuando la base está
 * lista y los usuarios migrados, con una variable de entorno y sin desplegar.
 */

const express = require('express');
const env = require('../../config/env.js');
const servicio = require('./servicio.js');
const tokens = require('./tokens.js');
const repositorio = require('./repositorio.js');
const rutasPublicas = require('./rutas.js');

function activa() {
  return Boolean(env.AUTH_PROPIA_ACTIVA && env.AUTH_JWT_SECRET);
}

/* Rutas que exigen sesión. Van en un router aparte porque el middleware que las
   protege se le pasa desde fuera: el módulo no debe depender de una versión
   concreta de middleware/auth.js mientras dura la convivencia con Supabase. */
function rutasPrivadas(verificar) {
  const router = express.Router();
  router.use(verificar);

  /* Quién soy. Sirve al frontend para rehidratar sin guardar el perfil en el
     navegador. */
  router.get('/yo', async (req, res) => {
    const usuario = await repositorio.porId(req.user.id);
    if (!usuario) return res.status(404).json({ error: 'La cuenta ya no existe.' });
    res.json({ usuario: servicio.usuarioPublico(usuario) });
  });

  router.patch('/password', async (req, res) => {
    const r = await servicio.cambiarPassword({
      usuarioId     : req.user.id,
      passwordActual: req.body?.password_actual,
      passwordNueva : req.body?.password_nueva,
    });
    if (!r.ok) return res.status(400).json({ error: r.error, codigo: r.codigo });
    res.json({ ok: true });
  });

  /* Equivalente a supabase.auth.updateUser({ data }): mezcla claves sobre las
     que ya hay, no reemplaza el objeto entero. */
  router.patch('/perfil', async (req, res) => {
    const metadata = req.body?.metadata || req.body?.data || req.body;
    const r = await servicio.actualizarMetadata({ usuarioId: req.user.id, metadata });
    res.json(r);
  });

  /* Dónde tengo la sesión abierta, y cerrarlas todas. Es lo que convierte
     "me robaron el móvil" en algo que el usuario puede resolver solo. */
  router.get('/sesiones', async (req, res) => {
    res.json({ sesiones: await repositorio.sesionesDe(req.user.id) });
  });

  router.post('/sesiones/cerrar-todas', async (req, res) => {
    res.json(await servicio.cerrarTodas(req.user.id));
  });

  return router;
}

/**
 * Monta el módulo en la aplicación.
 * `verificar` es el middleware que valida el token; se inyecta para no crear
 * una dependencia circular con middleware/auth.js, que a su vez usa este
 * módulo para verificar la firma.
 */
function montar(app, { verificar } = {}) {
  if (!activa()) {
    if (env.IS_DEV) {
      console.log('[auth] Módulo propio inactivo (AUTH_PROPIA_ACTIVA distinto de true). Sigue Supabase.');
    }
    return false;
  }

  /* El callback de Google necesita saber a dónde devolver al navegador. */
  app.set('frontendUrl', (env.FRONTEND_URL || '').split(',')[0] || '');

  app.use('/auth', rutasPublicas);
  if (verificar) app.use('/auth', rutasPrivadas(verificar));

  console.log('[auth] Módulo propio activo en /auth');
  return true;
}

module.exports = {
  montar,
  activa,
  /* Lo que el resto del backend puede usar. El middleware necesita verificar
     firmas; la migración necesita crear usuarios con un id concreto. */
  verificarAcceso: tokens.verificarAcceso,
  servicio,
  repositorio,
};
