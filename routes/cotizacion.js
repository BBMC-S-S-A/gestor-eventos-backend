/* GESTEK — POST /publico/cotizacion
   Solicitud de reunión del asistente «Cotiza tu evento» (público, sin sesión).
   Sin tabla: se valida y se manda por correo al equipo comercial. */
'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const crypto = require('node:crypto');
const { sendMail } = require('../lib/email.js');
const { validarSolicitud, armarCorreo } = require('../lib/cotizacion.js');

const router = express.Router();
router.use(require('../core/permisos').publica('Formulario público de contacto comercial: quien cotiza aún no tiene cuenta.'));

/* 5 solicitudes por hora y por IP; cuentan todas (también las fallidas). */
const limitador = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({
    error: 'Demasiadas solicitudes. Inténtalo más tarde o escríbenos a gestek02@gmail.com.',
  }),
});

router.post('/publico/cotizacion', limitador, async (req, res) => {
  /* Honeypot: un bot lo llena; respondemos 200 sin hacer nada. */
  if (req.body && typeof req.body.web === 'string' && req.body.web.trim() !== '') {
    return res.json({ ok: true });
  }
  const v = validarSolicitud(req.body);
  if (!v.ok) return res.status(400).json({ error: v.error });

  const destino = process.env.COTIZACIONES_EMAIL || 'gestek02@gmail.com';
  const { subject, html } = armarCorreo(v.datos);
  const id = crypto.randomBytes(4).toString('hex');
  try {
    const r = await sendMail({ to: destino, subject, html, replyTo: v.datos.correo });
    if (!r || !r.ok) {
      console.warn(`[cotizacion] ${id} ${new Date().toISOString()} no enviada: ${r?.skipped || 'error'}`);
      return res.status(503).json({
        error: 'No pudimos enviar tu solicitud ahora. Escríbenos a gestek02@gmail.com.',
      });
    }
    console.log(`[cotizacion] ${id} ${new Date().toISOString()} enviada`);
    return res.json({ ok: true });
  } catch {
    console.warn(`[cotizacion] ${id} fallo de envío`);
    return res.status(503).json({
      error: 'No pudimos enviar tu solicitud ahora. Escríbenos a gestek02@gmail.com.',
    });
  }
});

module.exports = router;
