'use strict';

/* GESTEK — El contrato de la página hecha por IA (puente v2).
 *
 * Es el texto que lee el agente (`ver_contrato_pagina`), el que va dentro del
 * prompt (`lib/promptPagina.js`, que también usa el modo desarrollador) y el
 * que resume `instructions` del servidor MCP. UNO solo: si se escribiera en
 * cada sitio, la IA de una puerta y la de otra acabarían con reglas distintas.
 *
 * Las listas de ACCIONES y DESTINOS se escriben aquí a mano, a propósito: una
 * prueba (test/contratoPagina.test.js) las compara con las constantes de
 * lib/paginaHtml.js en los dos sentidos. Si se añade un destino y no se
 * explica aquí, la prueba se pone roja.
 */

const {
  MAX_HTML, MAX_HTML_BYTES, CDN_PERMITIDOS, MARCOS_PERMITIDOS, MAX_URL_EXTERNA,
} = require('./paginaHtml.js');

const sinEsquema = (u) => u.replace(/^https:\/\//, '');

const EJEMPLO_EVENTO = {
  id: 'b7c1…', slug: 'feria-2027', titulo: 'Feria de Innovación 2027',
  descripcion: 'Dos días de charlas, talleres y rueda de negocios.',
  url_publica: 'https://gestek.example/explorar/feria-2027',
  fecha_inicio: '2027-03-12T14:00:00Z', fecha_fin: '2027-03-13T23:00:00Z', timezone: 'America/Bogota',
  modalidad: 'presencial', lugar: 'Centro de Convenciones', direccion: 'Cra 1 # 2-3', lat: 4.6, lng: -74.08,
  edad_minima: null, cancelado: false,
  portada: 'https://…/portada.jpg', galeria: ['https://…/1.jpg'],
  imagenes: { fondo: 'https://…/fondo.png' },
  marca: { color_primario: '#0f172a', color_secundario: '#f59e0b', logo: 'https://…/logo.png' },
  organizador: { nombre: 'Ana', empresa: 'Innova SAS', logo: null },
  enlaces: [{ tipo: 'instagram', url: 'https://instagram.com/…' }],
  boletas: [{
    id: 'tt_1', nombre: 'General', descripcion: null, moneda: 'COP', precio: 50000, precio_base: 60000,
    precio_formateado: '$ 50.000', preventa_hasta: '2027-02-01T05:00:00Z', venta_hasta: null,
    estado: 'disponible', lista_espera: false, tipo: 'general',
  }],
  agenda: [{
    id: 's_1', titulo: 'Apertura', descripcion: null, inicio: '2027-03-12T14:00:00Z', fin: '2027-03-12T15:00:00Z',
    sala: 'Auditorio', track: 'principal', tipo: 'charla', requiere_inscripcion: false, lleno: false,
    speaker: { id: 'sp_1', nombre: 'Laura Gómez', cargo: 'CEO', empresa: 'X', foto: 'https://…/laura.jpg' },
  }],
  speakers: [{ id: 'sp_1', nombre: 'Laura Gómez', cargo: 'CEO', empresa: 'X', foto: 'https://…/laura.jpg', bio_corta: '…', redes: [] }],
  expositores: [{ id: 'ex_1', nombre: 'Acme', descripcion: '…', logo: null, stand: 'A-12', categoria: 'Software', sitio_web: null }],
  recompensas: [{ nombre: 'Camiseta', descripcion: null, puntos: 100, imagen: null }],
  torneos: [{ id: 't_1', nombre: 'Torneo FIFA', estado: 'abierto' }],
  destinos: ['agenda', 'mi-entrada', 'legal'],
};

const PLANTILLA = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <style>
    :root { --c1: #0f172a; --c2: #f59e0b; }
    body { margin: 0; font-family: system-ui, sans-serif; color: #0f172a; background: #fff; }
    .hero { min-height: calc(var(--gestek-vh, 800px) * .8); display: grid; place-items: center;
            text-align: center; color: #fff; background: var(--c1) center/cover no-repeat; padding: 48px 16px; }
    section { max-width: 1040px; margin: 0 auto; padding: 48px 16px; }
    .grid { display: grid; gap: 16px; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); }
    .card { border: 1px solid #e2e8f0; border-radius: 16px; padding: 20px; }
    button { min-height: 44px; padding: 0 20px; border: 0; border-radius: 999px; background: var(--c2); font-weight: 700; cursor: pointer; }
    button[disabled] { opacity: .5; cursor: default; }
  </style>
</head>
<body>
  <header class="hero" id="inicio">
    <div>
      <h1 id="titulo"></h1>
      <p id="fecha"></p>
      <button data-gestek="registrar">Quiero ir</button>
      <p><a href="#boletas" style="color:#fff">Ver boletas</a></p>
    </div>
  </header>
  <section id="boletas"><h2>Boletas</h2><div class="grid" id="lista-boletas"></div></section>
  <section id="agenda"><h2>Agenda</h2><div id="lista-agenda"></div>
    <p><a href="#" data-gestek="agenda">Ver la agenda completa</a></p></section>
  <section id="ponentes"><h2>Ponentes</h2><div class="grid" id="lista-ponentes"></div></section>
  <section id="faq"><h2>Preguntas frecuentes</h2>
    <details><summary>¿Cómo recibo mi entrada?</summary><p>Llega a tu correo después de registrarte.</p></details>
  </section>
  <footer><section><a href="#" data-gestek="legal">Términos y privacidad</a></section></footer>
  <script>
    function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
    function pintar(ev) {
      var tz = ev.timezone || 'America/Bogota';
      document.getElementById('titulo').textContent = ev.titulo || '';
      document.getElementById('fecha').textContent = ev.fecha_inicio
        ? new Date(ev.fecha_inicio).toLocaleString('es-CO', { dateStyle: 'full', timeStyle: 'short', timeZone: tz }) : '';
      if (ev.portada) document.querySelector('.hero').style.backgroundImage =
        'linear-gradient(#0009,#0009),url("' + ev.portada.replace(/"/g, '') + '")';
      if (ev.marca && ev.marca.color_primario) document.documentElement.style.setProperty('--c1', ev.marca.color_primario);
      document.getElementById('lista-boletas').innerHTML = (ev.boletas || []).map(function (b) {
        var boton = b.estado === 'disponible' || b.estado === 'pocas'
          ? '<button data-gestek="registrar" data-boleta="' + esc(b.id) + '">Registrarme</button>'
          : (b.estado === 'agotada' && b.lista_espera
            ? '<button data-gestek="registrar" data-boleta="' + esc(b.id) + '">Lista de espera</button>'
            : '<button disabled>' + (b.estado === 'agotada' ? 'Agotada' : 'No disponible') + '</button>');
        return '<div class="card"><h3>' + esc(b.nombre) + '</h3><p><strong>' + esc(b.precio_formateado) +
          '</strong></p><p>' + esc(b.descripcion || '') + '</p>' + boton + '</div>';
      }).join('') || '<p>Pronto abriremos el registro.</p>';
      document.getElementById('lista-agenda').innerHTML = (ev.agenda || []).slice(0, 8).map(function (s) {
        return '<div class="card"><strong>' + esc(new Date(s.inicio).toLocaleTimeString('es-CO',
          { hour: '2-digit', minute: '2-digit', timeZone: tz })) + '</strong> · ' + esc(s.titulo) +
          (s.speaker ? ' — ' + esc(s.speaker.nombre) : '') +
          (s.requiere_inscripcion && !s.lleno ? ' <button data-gestek="inscribir" data-sesion="' + esc(s.id) + '">Inscribirme</button>' : '') +
          '</div>';
      }).join('');
      document.getElementById('lista-ponentes').innerHTML = (ev.speakers || []).map(function (p) {
        return '<div class="card">' + (p.foto ? '<img src="' + esc(p.foto) + '" alt="' + esc(p.nombre) +
          '" style="width:96px;height:96px;border-radius:50%;object-fit:cover">' : '') +
          '<h3>' + esc(p.nombre) + '</h3><p>' + esc([p.cargo, p.empresa].filter(Boolean).join(', ')) + '</p></div>';
      }).join('');
    }
    pintar(GESTEK.evento);
    GESTEK.on('datos', pintar);
  </script>
</body>
</html>`;

const CONTRATO_V2 = [
  '# Contrato de la página del evento en GESTEK (puente v2)',
  '',
  'Tu página es UN archivo HTML completo (CSS y JS dentro; librerías y fuentes sólo de los CDN permitidos, ver «Red y CDN»). GESTEK la sirve aislada en un iframe (`sandbox` sin `allow-same-origin`) y le inyecta, antes de cualquier script tuyo, `window.GESTEK = { version: 2, evento, contexto }` y un puente.',
  'GESTEK es el backend: registra, cobra, emite la boleta con su QR, inscribe a las sesiones y manda los correos. Tu página sólo PIDE con el puente; GESTEK abre sus propios formularios encima. La página pide y GESTEK decide.',
  '',
  '## API del puente (JavaScript)',
  '',
  '- `GESTEK.registrar(boletaId?, { cantidad? })` (alias `GESTEK.comprar`): abre el registro/compra de esa boleta. Sin id, GESTEK elige (la de la invitación o la única disponible) o baja a las boletas.',
  '- `GESTEK.inscribir(sesionId)`: inscripción a una sesión de la agenda que `requiere_inscripcion`.',
  '- `GESTEK.abrir(destino)`: abre una sección de GESTEK (lista cerrada, ver DESTINOS).',
  `- \`GESTEK.externo(url)\`: abre un enlace FUERA de GESTEK (sólo \`http(s)://\`, hasta ${MAX_URL_EXTERNA} caracteres). Lo abre GESTEK en una pestaña nueva con \`noopener,noreferrer\`, tras un clic del visitante y una confirmación. La página NO tiene ventanas emergentes (\`window.open\` no abre nada) ni puede navegar su propio marco: ésta es la única salida.`,
  '- `GESTEK.irA(idAncla)`: desplaza la página hasta el elemento con ese id (el scroll real lo hace GESTEK).',
  '- `GESTEK.datos(seccion?)` → Promise: devuelve al instante lo inyectado (la sección o el evento entero) y pide a GESTEK un refresco; cuando llega, actualiza `GESTEK.evento` y emite `datos`.',
  '- `GESTEK.on(evento, fn)` / `GESTEK.off(evento, fn)`: eventos `datos` (llegó `GESTEK.evento` nuevo), `registrado` (`{boleta}` tras un registro) y `contexto`.',
  '',
  '## Atributos declarativos (sin JavaScript)',
  '',
  '- `<button data-gestek="registrar" data-boleta="ID" data-cantidad="2">` (también `comprar`).',
  '- `<button data-gestek="inscribir" data-sesion="ID">`.',
  '- `<a data-gestek="agenda">` y cualquier otro destino de la lista.',
  '- `<a href="#seccion">` hace scroll a esa sección; `<a href="https://…">` lo abre GESTEK en una pestaña nueva tras confirmarlo el visitante (igual que `GESTEK.externo`); los demás `href` se ignoran.',
  '- Los formularios NO se envían (no hay `allow-forms`) y el evento `submit` no llega a dispararse: si pintas un buscador o un filtro, reacciona al `click` de un `<button type="button">` (o a `input`/`change`), nunca a `submit`.',
  '',
  'ACCIONES (de la página a GESTEK; las manda el puente, tú no las escribes a mano): `lista`, `altura`, `final`, `registrar`, `inscribir`, `abrir`, `ir`, `datos`, `externo`.',
  '',
  'DESTINOS (para `GESTEK.abrir` y `data-gestek`): `agenda`, `mapa`, `mi-entrada`, `rueda`, `rueda-inscribirse`, `ranking`, `legal`, `torneos`, `networking`, `conectar`, `explorar`, `panel`.',
  '`explorar` vuelve al explorador de eventos de GESTEK y `panel` abre «Mi panel» (o el inicio de sesión). Píntalos en tu barra sólo si la página es de pantalla completa; `explorar`, además, sólo cuando `GESTEK.contexto.desde_explorador` sea `true`.',
  'Usa sólo los que aparecen en `GESTEK.evento.destinos`: son los que aplican a este evento.',
  '',
  '## `GESTEK.evento`',
  '',
  '`GESTEK.evento.plano` (o `null`): `{ secciones: [{ id, nombre, tipo, padre, total, libres }], sillas: [{ id, nombre, tipo, seccion, libre, boleta, capacidad, fila, numero }], total_sillas }`. Con él puedes dibujar tu propio plano (2D o 3D) y, cuando el visitante elija una silla libre, llamar `GESTEK.registrar(silla.boleta, { espacio: silla.id })` o usar `<button data-gestek="registrar" data-boleta="…" data-espacio="…">`: GESTEK la retiene unos minutos y abre el formulario con esa silla. No dibujes como libre una silla con `libre: false`.',
  '',
  '`GESTEK.evento.imagenes` son las imágenes que el organizador subió con nombre en «Imágenes de la página» (`{ fondo: "https://…" }`). Úsalas por su nombre (`GESTEK.evento.imagenes.fondo`) y deja un respaldo (color o degradado) por si una falta.',
  '',
  'Datos públicos y vivos del evento. Las boletas traen `estado`: `disponible` | `pocas` | `agotada` | `cerrada` | `proximamente`, y `lista_espera` (si está agotada y se puede apuntar a la lista: el botón sigue siendo `data-gestek="registrar"` y dice «Lista de espera»). Cada boleta trae `diseno`: el diseño que el organizador le asignó a ese tipo en el tema (`{ nombre, etiqueta, estilo, radio, imagen_fondo, colores: { fondo, texto, borde, acento, boton, boton_texto } }`) o `null` si usa el general. Píntala con él: varias boletas pueden compartir diseño y otra llevar uno distinto. `precio` es el vigente (preventa incluida) y `precio_formateado` ya viene listo. La agenda trae `lleno` y `requiere_inscripcion`. Ejemplo:',
  '',
  '```json',
  JSON.stringify(EJEMPLO_EVENTO, null, 2),
  '```',
  '',
  '## `GESTEK.contexto`',
  '',
  '`{ tema: "oscuro"|"claro", idioma: "es"|"en", invitado, hash, alto_vista, desde_explorador, pantalla_completa }`. `pantalla_completa: true` quiere decir que tu página ES la landing entera: GESTEK no pinta su barra ni su portada, así que la barra, la portada y el pie son tuyos (GESTEK sólo añade su marca de agua debajo). Además el marco mide lo que la ventana y la página tiene SU PROPIO scroll: puedes usar una barra `position: sticky`/`fixed`, animaciones ligadas al scroll (`IntersectionObserver`, `scroll`) y secciones de `var(--gestek-vh)` de alto; las anclas (`#seccion`, `GESTEK.irA`) se desplazan dentro de la página. GESTEK lo actualiza (evento `contexto`) y fija la variable CSS `--gestek-vh` con el alto real de la ventana: úsala en lugar de `100vh`.',
  '',
  '## Igual en la vista previa que publicada',
  '',
  'La página tiene que portarse EXACTAMENTE igual en la vista previa que publicada: lo que el dueño aprueba es lo que ve. Por eso no sabe dónde está (el contexto no dice si es vista previa) y se RECHAZA el HTML que lo intente averiguar: leer `location.pathname`, `location.href`, `location.search`, `document.URL`, `document.referrer` o `baseURI`, convertir `location` en texto (`String(location)`, `\'\' + location`, `` `${location}` ``, `JSON.stringify(location)`) o usarlo como valor (`f(location)`, `document.location` sin propiedad), `location.ancestorOrigins`, `performance.getEntries…`, o mencionar `vista_previa` o la ruta del borrador. `location.hash` sí se puede leer (anclas). Este filtro es una mitigación, no una garantía: no lo pongas a prueba. Se AVISA de `setTimeout`/`setInterval` de más de 60 s y de comparaciones con la fecha actual (`Date.now()`, `new Date()`): úsalas sólo para cosas visibles, como una cuenta regresiva.',
  '',
  '## Pinta desde `GESTEK.evento`',
  '',
  'No copies los datos en el HTML: píntalos desde `GESTEK.evento` y repinta con `GESTEK.on("datos", pintar)`. Así la página sigue al día cuando cambian precios, agenda o cupos, sin volver a guardarla.',
  '',
  '**Regla de seguridad:** todo texto de `GESTEK.evento` (títulos, descripciones, bios, nombres de expositores…) se pinta con `textContent` o ESCAPADO (como la función `esc` de la plantilla). Nunca con `innerHTML` sin escapar: descripciones de expositores y bios de ponentes las escriben terceros.',
  '',
  '## Prohibido (se rechaza o no funciona)',
  '',
  '- `height`/`min-height` de `100vh` (y `h-screen`, `min-h-screen`, `h-dvh`): se RECHAZA. Dentro del marco 100vh es el alto del propio marco y la página crecería sin fin. Usa `var(--gestek-vh)`. Evita también `position: fixed`.',
  '- Imágenes en base64 de más de 20 KB.',
  `- Más de ${MAX_HTML.toLocaleString('es-CO')} caracteres o ${MAX_HTML_BYTES / 1024} KB.`,
  '- Formularios de datos personales, de registro, de inicio de sesión o de pago (`type=password`, campos de tarjeta, `<form action="https://…">`). Los pinta GESTEK.',
  '- `window.top`, `top.location`, `parent.location` y `<meta http-equiv="refresh">`.',
  '- Navegar el propio marco o abrir ventanas desde el script: `location = …`, `location.href = …` o `+= …` (y `pathname`, `search`…), `location.assign(…)`, `location.replace(…)` y `window.open(…)` con una URL externa o construida, también con `document.`, `top.` o `parent.` delante: se RECHAZA. También los rodeos: guardar `location` en otra variable (`var L = location`), `window[…]` calculado, `Object.assign(location, …)` y `Reflect.set(location, …)`. Para moverte dentro de la página, `location.hash = \'#ancla\'` o `GESTEK.irA(id)`; para salir, `GESTEK.externo(url)`. Este filtro es una defensa en profundidad, no una garantía: no lo pongas a prueba.',
  '- `fetch`, `XMLHttpRequest`, `WebSocket` y `sendBeacon` (no hay red: `connect-src \'none\'`; usa `GESTEK.datos()`), `localStorage`, `sessionStorage` y `document.cookie` (fallan: origen opaco).',
  '- Ventanas emergentes (no hay `allow-popups`: `window.open` no abre nada) y formularios que se envían (no hay `allow-forms`: usa `click` en botones, no el evento `submit`). Para enlaces de fuera usa `GESTEK.externo(url)` o `<a href="https://…">`: los abre GESTEK y el visitante lo confirma.',
  '',
  '## Red y CDN',
  '',
  `La página se sirve con una CSP de contención. Scripts, estilos y fuentes: en línea o de estos CDN: ${CDN_PERMITIDOS.map(c => `\`${sinEsquema(c)}\``).join(', ')}. Fuentes de Google (\`fonts.googleapis.com\`, \`fonts.gstatic.com\`) también. Cualquier otro origen NO carga.`,
  '- No hay `fetch` ni ninguna otra conexión: los datos llegan con `GESTEK.evento` y `GESTEK.datos()`.',
  '- Imágenes (`https:`, `data:`, `blob:`) y vídeo/audio (`https:`) de cualquier sitio.',
  `- Iframes sólo de vídeo y mapas: ${MARCOS_PERMITIDOS.map(c => `\`${sinEsquema(c)}\``).join(', ')}.`,
  '',
  '## Imágenes',
  '',
  'Usa las del evento (`ver_imagenes_evento`: portada, galería, logo, fotos de ponentes y logos de expositores), SVG en línea o CSS. Nada de imágenes de terceros sin permiso.',
  '',
  '## SEO',
  '',
  'El título y la descripción para buscadores y redes los pone GESTEK. No gastes esfuerzo en `<meta>` salvo `viewport`.',
  '',
  '## Seguridad',
  '',
  'El HTML puede enviar a terceros lo que el visitante escriba en él. Lo mitigan la CSP (`connect-src \'none\'`, `form-action \'none\'`), el sandbox (sólo `allow-scripts`: sin formularios ni ventanas emergentes) y la validación. Quedan dos riesgos aceptados, y responde el organizador: la vía de las imágenes (`img-src https:`) y navegar el propio marco (`location.href = …`), que la CSP no puede cerrar; la validación lo rechaza cuando lo ve escrito (incluidos los rodeos más comunes) y GESTEK recarga el marco (y lo bloquea si insiste), pero un código ofuscado podría lograrlo una vez: el filtro es defensa en profundidad, no garantía. Del mismo modo, la vista previa enseña el código que se va a publicar, no garantiza lo que hará: por eso la página no puede saber si está en vista previa. No pidas datos personales: el registro lo hace GESTEK.',
  '',
  '## Plantilla mínima que funciona',
  '',
  '```html',
  PLANTILLA,
  '```',
].join('\n');

module.exports = { CONTRATO_V2, PLANTILLA, EJEMPLO_EVENTO };
