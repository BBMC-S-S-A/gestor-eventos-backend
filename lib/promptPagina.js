'use strict';

/* GESTEK — El encargo para que una IA haga la página del evento (v2).
 *
 * Es UNO para las dos puertas: el botón «Copiar prompt» del modo desarrollador
 * (`GET /eventos/:id/pagina/prompt`) y la herramienta MCP `ver_prompt_pagina`.
 * Se arma con el contrato (`lib/contratoPagina.js`), el flujo de trabajo y un
 * resumen corto de los datos —sólo para el tono—: la página no copia los datos,
 * los pinta desde `GESTEK.evento`, que es la misma fuente
 * (`lib/datosPagina.js`).
 */

const { CONTRATO_V2 } = require('./contratoPagina.js');

const FLUJO_MCP = [
  '1. `ver_contrato_pagina` (este contrato).',
  '2. `ver_datos_pagina` y `ver_imagenes_evento`. Si la página necesita imágenes propias (fondo, recortes, fotos), guárdalas con nombre con `guardar_imagen_pagina` y píntalas desde `GESTEK.evento.imagenes.<nombre>`.',
  '3. Diseña con total libertad creativa, pintando desde `GESTEK.evento`.',
  '4. `validar_pagina_html` y corrige los errores.',
  '5. `guardar_pagina_html` (crea un BORRADOR; no publica).',
  '6. Dale al usuario la `url_vista_previa`.',
  '7. Itera con `editar_pagina_html` (reemplazos puntuales) en vez de reenviar todo el HTML.',
  '8. Sólo con el OK explícito del usuario: `publicar_pagina_html` pasando el `hash` que devolvió el guardado. NO publica: deja una publicación PENDIENTE y el dueño la confirma en GESTEK (dile que entre a confirmarla).',
];

const fmtFecha = (iso, tz) => {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleString('es-CO', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone: tz || 'America/Bogota',
    });
  } catch { return iso; }
};

/* Lo que todavía no está configurado y la IA no puede inventar. */
function faltantes(evento) {
  const e = evento || {};
  const f = [];
  if (!(e.boletas || []).length) f.push('No hay boletas a la venta: crea al menos una en «Entradas y dinero → Boletas».');
  if (!e.portada) f.push('No hay portada: súbela en «Configuración → General».');
  if (!e.descripcion) f.push('No hay descripción del evento.');
  if (!e.lugar && e.modalidad !== 'virtual') f.push('No hay lugar del evento.');
  return f;
}

function promptPagina({ evento }) {
  const e = evento || {};
  const tz = e.timezone || 'America/Bogota';
  const falta = faltantes(e);
  const L = [];
  L.push(`Eres diseñador y desarrollador web. Diseña desde cero, con total libertad creativa, la página pública del evento «${e.titulo || ''}» en GESTEK, como UN solo archivo HTML.`);
  L.push('');
  L.push('## El evento (resumen para el tono; los datos se pintan desde `GESTEK.evento`)');
  L.push('');
  L.push(`- Título: ${e.titulo || '—'}`);
  if (e.organizador?.empresa || e.organizador?.nombre) L.push(`- Organiza: ${e.organizador.empresa || e.organizador.nombre}`);
  L.push(`- Empieza: ${fmtFecha(e.fecha_inicio, tz) || 'por definir'}${e.fecha_fin ? ` · Termina: ${fmtFecha(e.fecha_fin, tz)}` : ''}`);
  if (e.modalidad) L.push(`- Modalidad: ${e.modalidad}${e.lugar ? ` · ${e.lugar}` : ''}`);
  L.push(`- ${(e.boletas || []).length} boleta(s), ${(e.agenda || []).length} sesión(es), ${(e.speakers || []).length} ponente(s), ${(e.expositores || []).length} expositor(es).`);
  for (const b of (e.boletas || []).slice(0, 12)) L.push(`  - Boleta \`${b.id}\` · ${b.nombre} · ${b.precio_formateado} · ${b.estado}`);
  if (e.marca?.color_primario || e.marca?.color_secundario) {
    L.push(`- Colores de la marca: ${[e.marca.color_primario, e.marca.color_secundario].filter(Boolean).join(', ')}`);
  }
  if (e.url_publica) L.push(`- Dirección pública: ${e.url_publica}`);
  if (falta.length) {
    L.push('');
    L.push('### Lo que todavía no está configurado (no lo inventes: deja la sección fuera o con un texto neutro)');
    for (const x of falta) L.push(`- ${x}`);
  }
  L.push('');
  L.push('## Si estás conectado a GESTEK por MCP, sigue este flujo');
  L.push('');
  for (const x of FLUJO_MCP) L.push(x);
  L.push('');
  L.push('Nunca publiques sin la confirmación explícita del usuario en esta conversación.');
  L.push('');
  L.push('Reglas que se suelen olvidar: pinta los textos de `GESTEK.evento` con `textContent` o escapados (nunca `innerHTML` crudo con descripciones o bios); nada de `100vh` (usa `var(--gestek-vh)`); no hay `fetch` (usa `GESTEK.datos()`); librerías sólo de los CDN permitidos; no hay ventanas emergentes ni se puede navegar el marco (`window.open` y `location.href = …` se rechazan): los enlaces de fuera van con `GESTEK.externo(url)` o `<a href="https://…">`, y los abre GESTEK tras confirmarlo el visitante; los formularios no se envían: usa `click` en botones, no el evento `submit`; la página se porta IGUAL en la vista previa que publicada (no leas `location.pathname`/`href`/`search` ni `document.URL`, y no hay `vista_previa` en el contexto).');
  L.push('');
  L.push('## Landing completa (recomendado)');
  L.push('');
  L.push('Haz la página como la landing ENTERA del evento, como si fuera su propia web: guárdala con `pantalla_completa: true` (en el panel: «Landing a pantalla completa»). Entonces GESTEK no pinta su barra ni su portada y tu HTML lleva:');
  L.push('- una barra propia con el logo o el nombre del evento, tus enlaces (anclas `#seccion`), «Ver mi entrada» (`data-gestek="mi-entrada"`), «Mi panel» (`data-gestek="panel"`) y, sólo si `GESTEK.contexto.desde_explorador` es `true`, «Explorar eventos» (`data-gestek="explorar"`);');
  L.push('- la portada, las boletas con su botón `data-gestek="registrar" data-boleta="ID"`, lo que aplique del evento (agenda, ponentes, mapa, torneos) y un pie propio.');
  L.push('GESTEK siempre añade su marca de agua debajo de tu página; no la imites ni la tapes.');
  L.push('');
  L.push('Si NO estás conectado por MCP: devuelve SOLO el HTML completo, en un único bloque de código, listo para pegar en GESTEK (Tu página → Modo desarrollador → Página propia).');
  L.push('');
  L.push(CONTRATO_V2);
  return { prompt: L.join('\n'), faltantes: falta };
}

/* El prompt de un evento, leído por la fachada (sin barrera: es para el dueño). */
async function promptDeEvento(eventoId) {
  const { datosPagina } = require('./datosPagina.js');
  const evento = await datosPagina(eventoId, { barrera: false });
  if (!evento) throw new Error('Evento no encontrado.');
  return promptPagina({ evento });
}

module.exports = { promptPagina, promptDeEvento, faltantes, FLUJO_MCP };
