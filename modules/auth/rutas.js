'use strict';

/**
 * modules/auth/rutas.js — la capa HTTP del módulo. Traduce peticiones a
 * llamadas al servicio y respuestas del servicio a códigos de estado.
 *
 * Aquí no hay lógica de identidad: si algo decide *si* alguien puede entrar,
 * está en servicio.js. Es lo que permite sacar el módulo a un microservicio
 * cambiando sólo este archivo.
 *
 * Nada de esto se monta si `AUTH_PROPIA_ACTIVA` no está en true — ver index.js
 * del módulo. Durante la migración, Supabase sigue atendiendo el login.
 */

const express = require('express');
const servicio = require('./servicio.js');
const google = require('./google.js');
const correos = require('./correos.js');
const { authLimiter, lookupLimiter } = require('../../config/security.js');

const router = express.Router();

/* Datos de la petición que el servicio anota en la sesión, para que el usuario
   pueda después ver dónde la tiene abierta. */
function contexto(req) {
  return { userAgent: req.headers['user-agent'] || null, ip: req.ip || null };
}

/* Los correos se mandan sin bloquear la respuesta. Si el SMTP tarda o falla, el
   registro ya está hecho y el usuario puede pedir el reenvío; lo contrario es
   dejarlo mirando un spinner por culpa de un buzón lento. El fallo se registra,
   no se traga en silencio. */
function enviarEnSegundoPlano(promesa, queEra) {
  Promise.resolve(promesa).catch(e => {
    console.error(`[auth] no se pudo enviar el correo de ${queEra}:`, e.message);
  });
}

/* ── Registro ─────────────────────────────────────────────────────────── */
router.post('/registro', authLimiter, async (req, res) => {
  const { email, password, ...resto } = req.body || {};
  const metadata = resto.metadata || resto.data || resto;

  const r = await servicio.registrar({ email, password, metadata });
  if (!r.ok) return res.status(400).json({ error: r.error, codigo: r.codigo });

  if (r.yaExistia) {
    enviarEnSegundoPlano(correos.enviarCuentaExistente({ email }), 'cuenta existente');
  } else {
    enviarEnSegundoPlano(
      correos.enviarConfirmacion({ email, token: r.tokenConfirmacion, nombre: metadata?.nombre }),
      'confirmación'
    );
  }

  /* La misma respuesta en los dos casos: quien pregunta desde fuera no puede
     distinguir si el correo ya estaba registrado. */
  res.status(201).json({ ok: true, requiereConfirmacion: true });
});

/* ── Login ────────────────────────────────────────────────────────────── */
router.post('/login', authLimiter, async (req, res) => {
  const { email, password } = req.body || {};
  const r = await servicio.login({ email, password, ...contexto(req) });

  if (!r.ok) {
    if (r.codigo === 'sin_confirmar' && r.tokenConfirmacion) {
      enviarEnSegundoPlano(
        correos.enviarConfirmacion({ email: r.email, token: r.tokenConfirmacion }),
        'confirmación'
      );
    }
    const estado = r.codigo === 'bloqueado' ? 429 : 401;
    return res.status(estado).json({ error: r.error, codigo: r.codigo });
  }

  res.json(r);
});

/* ── Refresco ─────────────────────────────────────────────────────────── */
router.post('/refresh', async (req, res) => {
  const r = await servicio.refrescar({ refreshToken: req.body?.refresh_token, ...contexto(req) });
  if (!r.ok) return res.status(401).json({ error: r.error, codigo: r.codigo });
  res.json(r);
});

/* ── Cierre de sesión ─────────────────────────────────────────────────── */
router.post('/logout', async (req, res) => {
  await servicio.logout({ refreshToken: req.body?.refresh_token });
  res.json({ ok: true });
});

/* ── Confirmación de correo ───────────────────────────────────────────── */
router.post('/confirmar', async (req, res) => {
  const r = await servicio.confirmarEmail({ token: req.body?.token });
  if (!r.ok) return res.status(400).json({ error: r.error, codigo: r.codigo });
  res.json(r);
});

router.post('/reenviar-confirmacion', lookupLimiter, async (req, res) => {
  const r = await servicio.reenviarConfirmacion({ email: req.body?.email });
  if (r.tokenConfirmacion) {
    enviarEnSegundoPlano(
      correos.enviarConfirmacion({ email: r.email, token: r.tokenConfirmacion }),
      'confirmación'
    );
  }
  /* Siempre ok: decir "ese correo no existe" convierte esto en un buscador de
     cuentas. */
  res.json({ ok: true });
});

/* ── Recuperación de contraseña ───────────────────────────────────────── */
router.post('/recuperar', lookupLimiter, async (req, res) => {
  const r = await servicio.pedirRecuperacion({ email: req.body?.email });
  if (r.tokenRecuperacion) {
    enviarEnSegundoPlano(
      correos.enviarRecuperacion({ email: r.email, token: r.tokenRecuperacion }),
      'recuperación'
    );
  }
  res.json({ ok: true });
});

router.post('/restablecer', authLimiter, async (req, res) => {
  const r = await servicio.restablecerPassword({
    token   : req.body?.token,
    password: req.body?.password,
  });
  if (!r.ok) return res.status(400).json({ error: r.error, codigo: r.codigo });
  res.json({ ok: true });
});

/* ── Google ───────────────────────────────────────────────────────────── */

/* Devuelve la URL de consentimiento en vez de redirigir. Así el frontend
   decide cuándo navegar y puede enseñar su propio estado de carga. */
router.get('/google', (req, res) => {
  if (!google.configurado()) {
    return res.status(503).json({ error: 'Entrar con Google no está configurado.', codigo: 'google_off' });
  }
  res.json({ url: google.urlConsentimiento(req.query.destino || '/') });
});

/* Callback: aquí vuelve el navegador desde Google. Termina en una redirección
   al frontend, nunca en JSON — al otro lado hay una persona, no un cliente. */
router.get('/google/callback', async (req, res) => {
  const base = (req.app.get('frontendUrl') || '').replace(/\/$/, '');
  const irA = (ruta) => res.redirect(`${base}${ruta}`);

  const { code, state, error: errorGoogle } = req.query;
  if (errorGoogle || !code) return irA('/login?error=google');

  const estado = google.verificarEstado(state);
  if (!estado) return irA('/login?error=google_estado');

  try {
    const tok = await google.intercambiarCodigo(String(code));
    const perfil = await google.perfil(tok.access_token);

    const r = await servicio.entrarConProveedor({
      proveedor      : 'google',
      proveedorUid   : perfil.sub,
      email          : perfil.email,
      emailVerificado: perfil.emailVerificado,
      datos          : {
        metadata: { nombre: perfil.nombre, foto: perfil.foto },
        perfil  : { nombre: perfil.nombre, foto: perfil.foto },
      },
      ...contexto(req),
    });

    if (!r.ok) return irA('/login?error=google');

    /* Las credenciales viajan en el fragmento (#) y no en la query: el
       fragmento no se manda al servidor ni queda en sus logs, y el frontend lo
       lee y lo borra de la barra de direcciones acto seguido. Es lo mismo que
       hacía Supabase, y por la misma razón. */
    const frag = new URLSearchParams({
      access_token : r.access_token,
      refresh_token: r.refresh_token,
    });
    return res.redirect(`${base}${estado.destino}#${frag.toString()}`);
  } catch (e) {
    console.error('[auth] callback de Google falló:', e.message);
    return irA('/login?error=google');
  }
});

module.exports = router;
