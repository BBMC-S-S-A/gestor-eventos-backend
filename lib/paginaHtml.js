'use strict';

/* GESTEK — La página propia en HTML (puente v2).
 *
 * ── Qué se pidió ──────────────────────────────────────────────────────────
 *
 * Hacer la página del evento desde cero con una IA (por MCP o pegando el HTML)
 * y que se vea tal cual. Lo que hace GESTEK —registrar, cobrar, la boleta, el
 * QR, las inscripciones— lo sigue haciendo GESTEK: la página sólo es la cara.
 *
 * ── Por qué va aislada ────────────────────────────────────────────────────
 *
 * Un `<script>` del organizador no puede correr con el origen de GESTEK, donde
 * está la sesión de quien mira. Así que el HTML se sirve desde la API con
 * `Content-Security-Policy: sandbox` SIN `allow-same-origin` (origen opaco: ni
 * cookies, ni almacenamiento, ni CORS hacia la API) y SIN `allow-top-navigation`
 * (no puede llevarse la pestaña a otro sitio). Sólo se ve dentro de un iframe
 * del frontend (ver `Sec-Fetch-Dest` en las rutas).
 *
 * ── Cómo habla con GESTEK ─────────────────────────────────────────────────
 *
 * Por `postMessage`. La página PIDE (`ACCIONES`) y el host DECIDE. Las
 * acciones y los destinos son listas cerradas, idénticas a las del frontend
 * (`src/lib/puentePagina.js`), y el contrato se publica en
 * `GET /eventos/publicos/pagina-html/contrato`.
 *
 * Las páginas del puente v1 (`GESTEK.registrar/abrir`, `data-gestek` con
 * `data-boleta`) siguen funcionando igual.
 */

const MAX_HTML = 300000;
const MAX_HTML_BYTES = 400 * 1024;
const MAX_PAGINAS_HTML = 3;
const MAX_HISTORIAL = 5;
const MAX_BASE64 = 20 * 1024;

/* ── El contrato (copia literal en el frontend: src/lib/puentePagina.js) ── */
const VERSION_PUENTE = 2;
const ACCIONES = ['lista', 'altura', 'registrar', 'inscribir', 'abrir', 'ir', 'datos'];
const DESTINOS = ['agenda', 'mapa', 'mi-entrada', 'rueda', 'rueda-inscribirse', 'ranking', 'legal', 'torneos', 'networking', 'conectar'];
const EVENTOS_HOST = ['contexto', 'datos', 'registrado'];
const SECCIONES = ['evento', 'boletas', 'agenda', 'speakers', 'expositores', 'recompensas', 'torneos'];

const CONTEXTO_POR_DEFECTO = Object.freeze({
  vista_previa: false, tema: 'oscuro', idioma: 'es', invitado: false, hash: '', alto_vista: 800,
});

/* Una página `modo:'html'` dentro de `eventos.paginas` ya NO lleva el HTML: vive
   en la tabla `paginas_html` (ver lib/paginaHtmlServicio.js). Aquí sólo se
   comprueba lo que sí va en la entrada. */
function fallaPaginaHtml(pag, donde = 'La página') {
  if (pag?.modo !== 'html') return null;
  if (pag.id != null && (typeof pag.id !== 'string' || !pag.id.trim() || pag.id.length > 64)) {
    return `${donde}: el id de la página tiene que ser un texto de 1 a 64 caracteres.`;
  }
  if (pag.nombre != null && typeof pag.nombre !== 'string') return `${donde}: el nombre tiene que ser texto.`;
  return null;
}

/* El puente, tal cual corre dentro de la página. Se escribe como función y se
   serializa: así es JavaScript de verdad (lo revisa el linter) y no una cadena.
   ES5 a propósito: corre en el navegador de cualquiera. */
/* global window, document, ResizeObserver, console */
function puente() {
  var G = window.GESTEK = window.GESTEK || {};
  var dentro = false;
  try { dentro = window.parent && window.parent !== window; } catch (e) { dentro = true; }
  var oyentes = { datos: [], registrado: [], contexto: [] };
  function emitir(evt, x) {
    var l = (oyentes[evt] || []).slice();
    for (var i = 0; i < l.length; i++) { try { l[i](x); } catch (e) { if (window.console) console.error(e); } }
  }
  function enviar(accion, payload) {
    if (!dentro) return;
    var m = { gestek: true, v: 2, accion: accion };
    if (payload) for (var k in payload) if (Object.prototype.hasOwnProperty.call(payload, k)) m[k] = payload[k];
    try { window.parent.postMessage(m, '*'); } catch (e) { /* sin padre */ }
  }
  function acotar(n, a, b) { n = Math.round(Number(n) || 0); return n < a ? a : (n > b ? b : n); }
  if (!dentro && window.console) {
    console.warn('[GESTEK] Esta página se ve dentro de GESTEK. Fuera de un iframe los botones no hacen nada.');
  }

  G.version = 2;
  G.registrar = function (boleta, op) {
    var p = {};
    if (boleta != null && boleta !== '') p.boleta = String(boleta);
    if (op && op.cantidad != null && op.cantidad !== '') p.cantidad = parseInt(op.cantidad, 10);
    enviar('registrar', p);
  };
  G.comprar = G.registrar;
  G.inscribir = function (sesion) { enviar('inscribir', { sesion: String(sesion == null ? '' : sesion) }); };
  G.abrir = function (destino) { enviar('abrir', { destino: String(destino || '') }); };
  G.irA = function (id) {
    var el = document.getElementById(String(id == null ? '' : id).replace(/^#/, ''));
    if (!el) return;
    var y = el.getBoundingClientRect().top + (window.scrollY || window.pageYOffset || 0);
    enviar('ir', { y: acotar(y, 0, 40000) });
  };
  G.datos = function (seccion) {
    var ev = G.evento || {};
    enviar('datos', seccion ? { seccion: String(seccion) } : {});
    return Promise.resolve(seccion && seccion !== 'evento' ? ev[seccion] : ev);
  };
  G.on = function (evt, fn) { if (oyentes[evt] && typeof fn === 'function') oyentes[evt].push(fn); };
  G.off = function (evt, fn) {
    if (!oyentes[evt]) return;
    oyentes[evt] = oyentes[evt].filter(function (f) { return f !== fn; });
  };

  function fijarVh(c) {
    var h = c && Number(c.alto_vista);
    if (h > 0 && document.documentElement && document.documentElement.style) {
      document.documentElement.style.setProperty('--gestek-vh', Math.round(h) + 'px');
    }
  }
  fijarVh(G.contexto);

  /* Del host sólo se escucha al padre. Lo demás se ignora. */
  window.addEventListener('message', function (e) {
    if (e.source !== window.parent) return;
    var d = e.data;
    if (!d || typeof d.gestek !== 'string') return;
    if (d.gestek === 'contexto' && d.contexto && typeof d.contexto === 'object') {
      G.contexto = d.contexto; fijarVh(d.contexto); emitir('contexto', d.contexto);
    } else if (d.gestek === 'datos' && d.evento && typeof d.evento === 'object') {
      G.evento = d.evento; emitir('datos', d.evento);
    } else if (d.gestek === 'registrado') {
      emitir('registrado', { boleta: d.boleta == null ? null : String(d.boleta) });
    }
  });

  /* Un único oyente de clic para todos los atributos declarativos. */
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    var el = t.closest('[data-gestek]');
    if (el) {
      e.preventDefault();
      var a = el.getAttribute('data-gestek');
      if (a === 'registrar' || a === 'comprar') {
        G.registrar(el.getAttribute('data-boleta'), { cantidad: el.getAttribute('data-cantidad') });
      } else if (a === 'inscribir') {
        G.inscribir(el.getAttribute('data-sesion'));
      } else {
        G.abrir(a);
      }
      return;
    }
    var link = t.closest('a[href]');
    if (!link) return;
    var href = link.getAttribute('href') || '';
    if (href.charAt(0) === '#') { e.preventDefault(); if (href.length > 1) G.irA(href.slice(1)); return; }
    if (/^https?:\/\//i.test(href)) { e.preventDefault(); window.open(href, '_blank', 'noopener'); return; }
    e.preventDefault();
  });

  var ultimo = 0;
  function altura() {
    var h = Math.ceil(Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0));
    h = acotar(h, 200, 40000);
    if (h && h !== ultimo) { ultimo = h; enviar('altura', { alto: h }); }
  }
  enviar('lista', {});
  window.addEventListener('load', altura);
  if (window.ResizeObserver) new ResizeObserver(altura).observe(document.documentElement);
  setTimeout(altura, 300); setTimeout(altura, 1500);
}

/* Lo que se escribe en `window.GESTEK` antes de cualquier script de la
   página. `<` se escapa en el JSON para que un `</script>` dentro de un título
   no cierre la etiqueta; U+2028/2029 también, que rompen un literal JS. */
function jsonSeguro(x) {
  return JSON.stringify(x == null ? {} : x)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function inyectar(html, global, codigoPuente) {
  var bloque = '<script>window.GESTEK=' + jsonSeguro(global) + ';(' + codigoPuente + ')();</script>';
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, function (m) { return m + bloque; });
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, function (m) { return m + bloque; });
  return bloque + html;
}

function contextoCompleto(contexto) {
  const c = { ...CONTEXTO_POR_DEFECTO, ...(contexto || {}) };
  return {
    vista_previa: Boolean(c.vista_previa),
    tema: c.tema === 'claro' ? 'claro' : 'oscuro',
    idioma: c.idioma === 'en' ? 'en' : 'es',
    invitado: Boolean(c.invitado),
    hash: typeof c.hash === 'string' && /^#?[\w-]{0,64}$/.test(c.hash) ? c.hash : '',
    alto_vista: Math.max(200, Math.min(Number(c.alto_vista) || 800, 40000)),
  };
}

/* El documento que se sirve: el HTML con `window.GESTEK = {version, evento,
   contexto}` y el puente. */
function inyectarPuente(html, evento, contexto) {
  return inyectar(String(html || ''), {
    version: VERSION_PUENTE,
    evento: evento || {},
    contexto: contextoCompleto(contexto),
  }, puente.toString());
}

/* Las cabeceras que aíslan la página. */
function cabecerasPagina(res, origenes) {
  const ancestros = ["'self'", ...(origenes || [])].join(' ');
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy',
    `sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox; form-action 'none'; frame-ancestors ${ancestros}`);
  res.setHeader('Cross-Origin-Opener-Policy', 'unsafe-none');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
}

/* La vista previa del editor: una página vacía que espera el HTML todavía SIN
   guardar por `postMessage` desde GESTEK y lo pinta con el mismo puente. Sólo
   acepta mensajes de los orígenes de GESTEK. */
function documentoVistaPrevia(origenes) {
  const permitidos = jsonSeguro(origenes || []);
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
    var ctx = d.contexto && typeof d.contexto === 'object' ? d.contexto : {};
    ctx.vista_previa = true;
    if (!ctx.alto_vista) ctx.alto_vista = 800;
    document.open();
    document.write(inyectar(d.html, { version: ${VERSION_PUENTE}, evento: d.datos || {}, contexto: ctx }, puente));
    document.close();
  });
  window.parent.postMessage({ gestek: true, v: ${VERSION_PUENTE}, accion: 'lista' }, '*');
})();
</script></body></html>`;
}

/* Las páginas tal y como viajan en las respuestas públicas y del panel: sin
   HTML (ni el heredado de antes de `paginas_html`, ni borradores ni historial),
   y con `tiene_html` para que el menú no enseñe una página vacía. */
function sinHtml(paginas) {
  if (!Array.isArray(paginas)) return paginas;
  return paginas.map((p) => {
    if (!p || p.modo !== 'html') return p;
    const resto = { ...p };
    delete resto.html; delete resto.html_borrador; delete resto.historial;
    const heredado = typeof p.html === 'string' && p.html.trim() !== '';
    return { ...resto, version: Number(p.version) || 0, tiene_html: Number(p.version) > 0 || heredado };
  });
}

/* ── revisarHtml ────────────────────────────────────────────────────────────
 *
 * HEURÍSTICA con expresiones regulares, SIN parser de HTML. Complementa al
 * sandbox (que es la seguridad de verdad), no lo sustituye: no ve los campos
 * que se crean en tiempo de ejecución ni un `fetch` hacia fuera construido a
 * trozos. Lo que hace es cazar los errores habituales y decirlos en palabras
 * que una persona (o una IA) pueda corregir.
 */

const bytesUtf8 = (s) => Buffer.byteLength(String(s || ''), 'utf8');
const unicos = (xs) => [...new Set(xs)];

function hostDe(u) {
  try { return new URL(u).host.toLowerCase(); } catch { return null; }
}

/* Hosts de imágenes que no requieren aviso: los de las imágenes del evento y
   los del almacenamiento de GESTEK. */
function hostsPropios(datos) {
  const hosts = new Set();
  const añadir = (u) => { const h = typeof u === 'string' ? hostDe(u) : null; if (h) hosts.add(h); };
  const d = datos || {};
  añadir(d.portada);
  (d.galeria || []).forEach(añadir);
  añadir(d.marca?.logo); añadir(d.organizador?.logo);
  (d.speakers || []).forEach(s => añadir(s?.foto));
  (d.expositores || []).forEach(x => añadir(x?.logo));
  (d.recompensas || []).forEach(r => añadir(r?.imagen));
  añadir(process.env.SUPABASE_URL); añadir(process.env.BACKEND_URL); añadir(process.env.STORAGE_URL);
  return hosts;
}

function revisarHtml(html, datos = {}) {
  const errores = [];
  const avisos = [];
  const texto = typeof html === 'string' ? html : '';
  const caracteres = texto.length;
  const bytes = bytesUtf8(texto);
  const resumen = {
    caracteres, bytes, anclas: [], botones: [], boletas_sin_boton: [],
    destinos_usados: [], scripts_externos: [], imagenes: [], checklist: [],
  };

  if (!texto.trim()) {
    errores.push('El HTML está vacío.');
    return { ok: false, errores, avisos, resumen };
  }
  if (caracteres > MAX_HTML) {
    errores.push(`El HTML mide ${caracteres.toLocaleString('es-CO')} caracteres y el máximo son ${MAX_HTML.toLocaleString('es-CO')}. Saca las imágenes en base64 y enlázalas por URL.`);
  }
  if (bytes > MAX_HTML_BYTES) {
    errores.push(`El HTML pesa ${Math.ceil(bytes / 1024)} KB y el máximo son ${MAX_HTML_BYTES / 1024} KB. Quita imágenes en base64 o texto repetido.`);
  }
  /* Para no pasar regex costosas por un documento enorme. */
  const cuerpo = caracteres > MAX_HTML * 2 ? texto.slice(0, MAX_HTML * 2) : texto;

  for (const m of cuerpo.matchAll(/data:image\/[a-z0-9.+-]+;base64,([A-Za-z0-9+/=\s]+)/gi)) {
    if (m[1].length > MAX_BASE64) {
      errores.push(`Hay una imagen en base64 de ${Math.ceil(m[1].length / 1024)} KB (el máximo son 20 KB). Usa las imágenes del evento (ver_imagenes_evento), SVG en línea o CSS.`);
      break;
    }
  }
  if (/<input\b[^>]*\btype\s*=\s*["']?password\b/i.test(cuerpo)) {
    errores.push('La página no puede pedir contraseñas (<input type="password">). El inicio de sesión lo pone GESTEK.');
  }
  if (/\bautocomplete\s*=\s*["']?cc-/i.test(cuerpo)
    || /<(?:input|select|textarea)\b[^>]*\b(?:name|id)\s*=\s*["']?[^"'\s>]*(?:tarjeta|cvv|cc-number)/i.test(cuerpo)) {
    errores.push('La página no puede pedir datos de tarjeta. El pago lo hace GESTEK: usa data-gestek="registrar".');
  }
  if (/<form\b[^>]*\baction\s*=\s*["']?\s*(?:https?:)?\/\//i.test(cuerpo)) {
    errores.push('Un <form> no puede enviar a una URL externa (form action="https://…"). Los formularios los pinta GESTEK.');
  }
  if (/<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i.test(cuerpo)) {
    errores.push('No uses <meta http-equiv="refresh">: la página no puede redirigir.');
  }
  if (/\bwindow\s*\.\s*top\b|\btop\s*\.\s*location\b|\bparent\s*\.\s*location\b/.test(cuerpo)) {
    errores.push('No uses window.top, top.location ni parent.location: la página no puede salir de su marco. Usa GESTEK.abrir(destino).');
  }

  /* ── Lo que se puede guardar pero conviene corregir ── */
  const boletas = Array.isArray(datos.boletas) ? datos.boletas : [];
  const agenda = Array.isArray(datos.agenda) ? datos.agenda : [];
  const idsBoleta = new Set(boletas.map(b => String(b.id)));
  const idsSesion = new Set(agenda.map(s => String(s.id)));

  resumen.anclas = unicos([...cuerpo.matchAll(/\bid\s*=\s*["']([^"'\s>]{1,64})["']/gi)].map(m => m[1])).slice(0, 200);

  const botones = [];
  for (const m of cuerpo.matchAll(/<[a-z][^>]*\bdata-gestek\s*=\s*["']([^"']*)["'][^>]*>/gi)) {
    const tag = m[0];
    const tipo = m[1].trim();
    const attr = (n) => (new RegExp(`\\b${n}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag) || [])[1];
    if (tipo === 'registrar' || tipo === 'comprar') {
      const boleta = attr('data-boleta');
      botones.push({ tipo: 'registrar', ...(boleta ? { boleta } : {}), resuelto: boleta ? idsBoleta.has(boleta) : boletas.length > 0 });
    } else if (tipo === 'inscribir') {
      const sesion = attr('data-sesion');
      botones.push({ tipo: 'inscribir', ...(sesion ? { sesion } : {}), resuelto: Boolean(sesion && idsSesion.has(sesion)) });
    } else {
      botones.push({ tipo: 'abrir', destino: tipo, resuelto: DESTINOS.includes(tipo) });
    }
  }
  for (const m of cuerpo.matchAll(/GESTEK\s*\.\s*(registrar|comprar)\s*\(\s*["']([^"']+)["']/g)) {
    botones.push({ tipo: 'registrar', boleta: m[2], resuelto: idsBoleta.has(m[2]) });
  }
  for (const m of cuerpo.matchAll(/GESTEK\s*\.\s*inscribir\s*\(\s*["']([^"']+)["']/g)) {
    botones.push({ tipo: 'inscribir', sesion: m[1], resuelto: idsSesion.has(m[1]) });
  }
  for (const m of cuerpo.matchAll(/GESTEK\s*\.\s*abrir\s*\(\s*["']([^"']+)["']/g)) {
    botones.push({ tipo: 'abrir', destino: m[1], resuelto: DESTINOS.includes(m[1]) });
  }
  resumen.botones = botones.slice(0, 200);

  for (const b of botones) {
    if (b.tipo === 'registrar' && b.boleta && !b.resuelto) avisos.push(`La boleta «${b.boleta}» no existe o no es pública: ese botón no abrirá nada. Usa los ids de GESTEK.evento.boletas.`);
    if (b.tipo === 'inscribir' && !b.resuelto) avisos.push(`La sesión «${b.sesion || '(sin id)'}» no está en la agenda: ese botón no abrirá nada.`);
    if (b.tipo === 'abrir' && !b.resuelto) avisos.push(`El destino «${b.destino}» no existe. Los válidos: ${DESTINOS.join(', ')}.`);
  }
  resumen.destinos_usados = unicos(botones.filter(b => b.tipo === 'abrir' && b.resuelto).map(b => b.destino));

  /* Las boletas se pueden pintar desde GESTEK.evento.boletas: si el HTML lo
     hace, cuenta como que todas tienen botón. */
  const pintaBoletas = /GESTEK\s*\.\s*evento\s*\.\s*boletas|evento\s*\.\s*boletas|\.boletas\b/.test(cuerpo)
    && /GESTEK\s*\.\s*(registrar|comprar)\s*\(|data-gestek\s*=\s*["'](registrar|comprar)/.test(cuerpo);
  const conBoton = new Set(botones.filter(b => b.tipo === 'registrar' && b.boleta).map(b => b.boleta));
  resumen.boletas_sin_boton = pintaBoletas ? [] : boletas
    .filter(b => (b.estado === 'disponible' || b.estado === 'pocas') && !conBoton.has(String(b.id)))
    .map(b => String(b.id));

  if (!/<meta\b[^>]*name\s*=\s*["']?viewport/i.test(cuerpo)) {
    avisos.push('Falta <meta name="viewport" content="width=device-width,initial-scale=1">: en el celular se verá diminuta.');
  }
  if (/\b100vh\b|\bmin-h-screen\b|\bh-screen\b|position\s*:\s*fixed/i.test(cuerpo)) {
    avisos.push('Evita 100vh, h-screen, min-h-screen y position:fixed: dentro del marco miden el alto de la página entera. Usa var(--gestek-vh).');
  }
  if (/(?:fetch|XMLHttpRequest)\b[\s\S]{0,200}?(?:\/eventos\/|\/api\/|\/mcp\b)/i.test(cuerpo)) {
    avisos.push('No llames a la API de GESTEK con fetch/XMLHttpRequest (falla: origen opaco). Usa GESTEK.datos().');
  }
  if (/\blocalStorage\b|\bsessionStorage\b|document\s*\.\s*cookie/.test(cuerpo)) {
    avisos.push('localStorage, sessionStorage y document.cookie fallan aquí (origen opaco): la página corre aislada.');
  }
  if (!/GESTEK\s*\./.test(cuerpo) && !/data-gestek/.test(cuerpo)) {
    avisos.push('La página no usa GESTEK ni data-gestek: nadie podría registrarse desde ella.');
  }

  resumen.scripts_externos = unicos([...cuerpo.matchAll(/<script\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map(m => m[1])).slice(0, 50);
  resumen.imagenes = unicos([
    ...[...cuerpo.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["']/gi)].map(m => m[1]),
    ...[...cuerpo.matchAll(/url\(\s*["']?(https?:\/\/[^"')\s]+)["']?\s*\)/gi)].map(m => m[1]),
  ]).filter(u => !u.startsWith('data:')).slice(0, 100);

  const propios = hostsPropios(datos);
  const ajenas = resumen.imagenes.filter(u => /^https?:\/\//i.test(u) && !propios.has(hostDe(u)));
  if (ajenas.length) {
    avisos.push(`Hay ${ajenas.length} imagen(es) de otros dominios (${unicos(ajenas.map(hostDe)).slice(0, 3).join(', ')}): usa las imágenes del evento, SVG o CSS, salvo que tengas permiso.`);
  }

  /* El checklist: frases cortas para la persona que revisa. */
  const ck = resumen.checklist;
  const hayRegistro = botones.some(b => b.tipo === 'registrar') || /GESTEK\s*\.\s*(registrar|comprar)\s*\(/.test(cuerpo);
  ck.push(hayRegistro ? 'Hay botón de registro' : 'No hay botón de registro');
  for (const id of resumen.boletas_sin_boton) {
    const b = boletas.find(x => String(x.id) === id);
    ck.push(`La boleta ${b?.nombre || id} no tiene botón`);
  }
  const pintaFecha = /fecha_inicio/.test(cuerpo) || (datos.fecha_inicio && cuerpo.includes(String(datos.fecha_inicio).slice(0, 10)));
  if (!pintaFecha) ck.push('No aparece la fecha del evento');
  if (resumen.anclas.includes('boletas')) ck.push('Hay ancla #boletas');
  if (/GESTEK\s*\.\s*on\s*\(\s*["']datos["']/.test(cuerpo)) ck.push('Se repinta con GESTEK.on("datos")');

  return { ok: errores.length === 0, errores: unicos(errores), avisos: unicos(avisos), resumen };
}

module.exports = {
  MAX_HTML, MAX_HTML_BYTES, MAX_PAGINAS_HTML, MAX_HISTORIAL,
  VERSION_PUENTE, ACCIONES, DESTINOS, EVENTOS_HOST, SECCIONES, CONTEXTO_POR_DEFECTO,
  fallaPaginaHtml, revisarHtml, inyectarPuente, cabecerasPagina, documentoVistaPrevia,
  sinHtml, puente, inyectar, contextoCompleto, bytesUtf8,
};
