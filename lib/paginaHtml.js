'use strict';

/* GESTEK — La página propia en HTML.
 *
 * ── Qué se pidió ──────────────────────────────────────────────────────────
 *
 * Hacer la página del evento desde cero con una IA (o a mano) y pegarla en
 * GESTEK para que se vea tal cual. Lo que hace GESTEK —registrar, cobrar, la
 * boleta, el QR— lo sigue haciendo GESTEK: la página sólo es la cara.
 *
 * ── Por qué va aislada ────────────────────────────────────────────────────
 *
 * `lib/bloquesLanding.js` explica por qué la landing NO admite HTML libre: un
 * `<script>` en la página del evento correría con el origen de GESTEK, donde
 * está la sesión de quien la mira. Eso sigue siendo cierto, así que el HTML
 * propio nunca se pinta en la página de GESTEK. Se sirve desde la API, con la
 * cabecera `Content-Security-Policy: sandbox` (origen opaco: no lee cookies,
 * ni almacenamiento, ni la sesión de nadie), y la página de GESTEK lo muestra
 * en un iframe con el mismo `sandbox`.
 *
 * ── Cómo habla con GESTEK ─────────────────────────────────────────────────
 *
 * Por mensajes (`postMessage`). El puente de abajo va inyectado en el HTML:
 *
 *   <button data-gestek="registrar" data-boleta="ID">  → abre el registro
 *   <a data-gestek="agenda">                           → agenda, mapa, …
 *   GESTEK.registrar('ID') · GESTEK.abrir('agenda')   → lo mismo desde JS
 *   GESTEK.evento                                      → datos públicos
 *
 * La página de GESTEK escucha SÓLO a su iframe y decide qué hacer: el HTML
 * pide, no manda. Lo peor que puede hacer un HTML malicioso es pedir que se
 * abra un formulario de registro.
 */

const MAX_HTML = 300000;

/* Lo que la página puede pedirle a GESTEK además de registrarse. Es una lista
   cerrada: cualquier otra cosa la ignora la página. */
const DESTINOS = ['agenda', 'mapa', 'mi-entrada', 'rueda', 'ranking', 'legal'];

function fallaPaginaHtml(pag, donde = 'La página') {
  if (pag?.modo !== 'html') return null;
  if (typeof pag.html !== 'string' || !pag.html.trim()) return `${donde} es de HTML propio y no trae HTML.`;
  if (pag.html.length > MAX_HTML) {
    return `${donde}: el HTML mide ${pag.html.length.toLocaleString('es-CO')} caracteres y el máximo son ${MAX_HTML.toLocaleString('es-CO')}. Saca las imágenes en base64 y enlázalas por URL.`;
  }
  return null;
}

/* El puente, tal cual corre dentro de la página. Se escribe como función y se
   serializa: así es JavaScript de verdad (lo revisa el linter) y no una cadena. */
/* global window, document, ResizeObserver */
function puente() {
  var G = window.GESTEK = window.GESTEK || {};
  function enviar(m) {
    try { m.gestek = true; window.parent.postMessage(m, '*'); } catch (e) { /* sin padre */ }
  }
  G.registrar = function (boleta) { enviar({ accion: 'registrar', boleta: boleta || null }); };
  G.comprar = G.registrar;
  G.abrir = function (destino) { enviar({ accion: 'abrir', destino: String(destino || '') }); };
  document.addEventListener('click', function (e) {
    var el = e.target && e.target.closest ? e.target.closest('[data-gestek]') : null;
    if (!el) return;
    e.preventDefault();
    var a = el.getAttribute('data-gestek');
    if (a === 'registrar' || a === 'comprar') G.registrar(el.getAttribute('data-boleta'));
    else G.abrir(a);
  });
  var ultimo = 0;
  function altura() {
    var h = Math.ceil(Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0));
    if (h && h !== ultimo) { ultimo = h; enviar({ accion: 'altura', alto: h }); }
  }
  window.addEventListener('load', altura);
  if (window.ResizeObserver) new ResizeObserver(altura).observe(document.documentElement);
  setTimeout(altura, 300); setTimeout(altura, 1500);
}

/* Los datos públicos que la página recibe en `GESTEK.evento`. Sólo lo que ya
   enseña la página pública: nada del organizador ni de los asistentes. */
function datosPublicos(evento, boletas = []) {
  return {
    id: evento.id,
    slug: evento.slug,
    titulo: evento.titulo,
    fecha_inicio: evento.fecha_inicio,
    fecha_fin: evento.fecha_fin,
    timezone: evento.timezone || null,
    lugar: evento.location_nombre || null,
    direccion: evento.location_direccion || null,
    modalidad: evento.modalidad || null,
    boletas: boletas.map(t => ({
      id: t.id,
      nombre: t.nombre,
      descripcion: t.descripcion || null,
      precio: Number(t.precio) || 0,
      moneda: t.currency || 'COP',
      agotada: t.cupo != null && (t.vendidos || 0) >= t.cupo,
    })),
  };
}

/* El HTML con el puente y los datos dentro, antes que cualquier script de la
   página. `<` se escapa en el JSON para que un `</script>` dentro de un título
   no cierre la etiqueta. */
function inyectar(html, datos, codigoPuente) {
  var json = JSON.stringify(datos || {}).replace(/</g, '\\u003c');
  var bloque = '<script>window.GESTEK={evento:' + json + '};(' + codigoPuente + ')();</script>';
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, function (m) { return m + bloque; });
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, function (m) { return m + bloque; });
  return bloque + html;
}

function documentoPagina(html, datos) {
  return inyectar(html, datos, puente.toString());
}

/* La cabecera que aísla la página. `sandbox` sin `allow-same-origin` = origen
   opaco. `frame-ancestors`: sólo GESTEK puede meterla en un iframe. Lo demás
   queda abierto a propósito: la página puede cargar fuentes, imágenes y
   librerías de donde quiera, porque ya no puede tocar nada de GESTEK. */
function cabecerasPagina(res, origenes) {
  const ancestros = ["'self'", ...origenes].join(' ');
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy',
    `sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation; frame-ancestors ${ancestros}`);
  res.setHeader('Cross-Origin-Opener-Policy', 'unsafe-none');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
}

/* La vista previa del editor: una página vacía que espera el HTML todavía SIN
   guardar por `postMessage` desde GESTEK y lo pinta con el mismo puente. Sólo
   acepta mensajes de los orígenes de GESTEK. */
function documentoVistaPrevia(origenes) {
  const permitidos = JSON.stringify(origenes).replace(/</g, '\\u003c');
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Vista previa</title></head>
<body style="margin:0;font-family:system-ui,sans-serif;color:#666;display:flex;align-items:center;justify-content:center;min-height:200px">
<p>Cargando la vista previa…</p>
<script>
(function () {
  var permitidos = ${permitidos};
  var inyectar = ${inyectar.toString()};
  var puente = ${JSON.stringify(puente.toString())};
  window.addEventListener('message', function (e) {
    if (permitidos.indexOf(e.origin) === -1) return;
    var d = e.data || {};
    if (d.gestek !== 'pintar' || typeof d.html !== 'string') return;
    document.open();
    document.write(inyectar(d.html, d.datos || {}, puente));
    document.close();
  });
  window.parent.postMessage({ gestek: true, accion: 'lista' }, '*');
})();
</script></body></html>`;
}

/* Las páginas tal y como viajan en la respuesta pública: sin el HTML (puede
   pesar cientos de KB y la página de GESTEK no lo pinta, lo pide aparte). */
function sinHtml(paginas) {
  if (!Array.isArray(paginas)) return paginas;
  return paginas.map(p => (p && p.modo === 'html' && typeof p.html === 'string'
    ? { ...p, html: undefined, tiene_html: true }
    : p));
}

module.exports = {
  MAX_HTML, DESTINOS,
  fallaPaginaHtml, datosPublicos, documentoPagina, documentoVistaPrevia,
  cabecerasPagina, sinHtml, puente, inyectar,
};
