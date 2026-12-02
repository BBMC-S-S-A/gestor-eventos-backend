/* GESTEK — Solicitud de reunión del asistente «Cotiza tu evento».
   Helpers puros (validar y armar el correo); la ruta vive en routes/cotizacion.js.
   Sin precios ni base de datos: la solicitud sólo se convierte en un correo. */
'use strict';

const TOPES = {
  nombre: 120, correo: 160, telefono: 40, empresa: 160, fecha: 60, mensaje: 2000, resp: 80,
};
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/;

const limpiar = (v, max) =>
  (typeof v === 'string' ? v : '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim()
    .slice(0, max);

/* Devuelve { ok:true, datos } o { ok:false, error }. */
function validarSolicitud(body) {
  const b = body && typeof body === 'object' ? body : {};
  const nombre = limpiar(b.nombre, TOPES.nombre);
  const correo = limpiar(b.correo, TOPES.correo).toLowerCase();
  if (nombre.length < 2) return { ok: false, error: 'Escribe tu nombre.' };
  if (!EMAIL_RE.test(correo)) return { ok: false, error: 'Escribe un correo válido.' };
  const r = b.respuestas && typeof b.respuestas === 'object' ? b.respuestas : {};
  const preocupaciones = (Array.isArray(r.preocupaciones) ? r.preocupaciones : [])
    .slice(0, 12).map((p) => limpiar(p, TOPES.resp)).filter(Boolean);
  return {
    ok: true,
    datos: {
      nombre, correo,
      telefono: limpiar(b.telefono, TOPES.telefono),
      empresa: limpiar(b.empresa, TOPES.empresa),
      fecha: limpiar(b.fecha, TOPES.fecha),
      mensaje: limpiar(b.mensaje, TOPES.mensaje),
      respuestas: {
        tipo: limpiar(r.tipo, TOPES.resp),
        tamano: limpiar(r.tamano, TOPES.resp),
        duracion: limpiar(r.duracion, TOPES.resp),
        cobra: limpiar(r.cobra, TOPES.resp),
        lugar: limpiar(r.lugar, TOPES.resp),
        preocupaciones,
      },
    },
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function armarCorreo(d) {
  const r = d.respuestas;
  const filas = [
    ['Nombre', d.nombre], ['Correo', d.correo], ['WhatsApp / teléfono', d.telefono],
    ['Empresa / organización', d.empresa], ['Fecha aproximada', d.fecha],
    ['Tipo de evento', r.tipo], ['Tamaño', r.tamano], ['Duración', r.duracion],
    ['¿Cobra entrada?', r.cobra], ['¿Ya tiene lugar?', r.lugar],
    ['Le preocupa', r.preocupaciones.join(', ')], ['Mensaje', d.mensaje],
  ].map(([k, v]) => [k, v || '—']);
  const html = `<h2>Nueva solicitud de reunión · Cotiza tu evento</h2>
<table cellpadding="6" style="border-collapse:collapse;font-family:sans-serif;font-size:14px">
${filas.map(([k, v]) => `<tr><td style="font-weight:bold;vertical-align:top">${esc(k)}</td><td>${esc(v).replace(/\n/g, '<br>')}</td></tr>`).join('\n')}
</table>
<p style="color:#666;font-size:12px">Responde a este correo para escribirle directamente.</p>`;
  return { subject: `Solicitud de reunión: ${d.nombre}${d.empresa ? ' · ' + d.empresa : ''}`, html };
}

module.exports = { validarSolicitud, armarCorreo, TOPES, EMAIL_RE };
