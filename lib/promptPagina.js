'use strict';

/* GESTEK — El prompt para que una IA haga la página del evento.
 *
 * Pedido del 1 de diciembre de 2026: el modo desarrollador enseñaba el JSON de
 * la página («inicio.json», con ids y bloques) y eso, pegado en una IA, no le
 * dice qué hacer. Lo que hace falta es un encargo completo: qué evento es, qué
 * hay que mostrar, y sobre todo qué NO tiene que construir —el registro, el
 * pago, la boleta—, porque eso lo pone GESTEK y la página sólo lo llama.
 *
 * Es UNO para las dos puertas: el botón «Copiar prompt» del panel y la
 * herramienta `ver_prompt_pagina` del conector MCP. Si se escribiera dos
 * veces, la IA de uno y la del otro acabarían recibiendo reglas distintas.
 */

const { DESTINOS, MAX_HTML } = require('./paginaHtml.js');

const fmtFecha = (iso, tz) => {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleString('es-CO', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
      hour: '2-digit', minute: '2-digit', timeZone: tz || 'America/Bogota',
    });
  } catch { return iso; }
};

const precio = (t) => (Number(t.precio) > 0
  ? `${Number(t.precio).toLocaleString('es-CO')} ${t.currency || 'COP'}`
  : 'Gratis');

/* Lo que todavía no está configurado y la IA no puede inventar. Se le dice a
   la persona ANTES de copiar (en el panel) y a la IA dentro del prompt, para
   que deje el hueco en vez de rellenarlo con algo falso. */
function faltantes({ evento, boletas }) {
  const f = [];
  if (!boletas.length) f.push('No hay boletas a la venta: crea al menos una en «Entradas y dinero → Boletas».');
  if (!evento.cover_url) f.push('No hay portada: súbela en «Configuración → General».');
  if (!evento.descripcion) f.push('No hay descripción del evento.');
  if (!evento.location_nombre && evento.modalidad !== 'virtual') f.push('No hay lugar del evento.');
  return f;
}

function promptPagina({ evento, boletas = [], sesiones = [], speakers = [], urlPublica }) {
  const tz = evento.timezone || 'America/Bogota';
  const b = evento.branding || {};
  const colores = [
    b.primary && `principal ${b.primary}`,
    b.accent && `acento ${b.accent}`,
    b.fondo && `fondo ${b.fondo}`,
  ].filter(Boolean).join(', ');
  const logo = b.logo_url || evento.organizador?.empresa_logo_url || null;
  const falta = faltantes({ evento, boletas });

  const L = [];
  L.push(`Eres diseñador y desarrollador web. Haz la página pública del evento «${evento.titulo}» como UN solo archivo HTML.`);
  L.push('');
  L.push('## Cómo funciona (léelo antes de empezar)');
  L.push('');
  L.push('El evento ya existe en GESTEK, la plataforma que lo gestiona. GESTEK es el backend: registra a la gente, cobra, emite la boleta con su QR y manda los correos. Tu página es SÓLO la parte visual. Cuando alguien quiera inscribirse o comprar, tu página se lo pide a GESTEK y GESTEK abre su propio formulario encima.');
  L.push('');
  L.push('Por eso, NO hagas:');
  L.push('- Formularios de registro, de compra, de pago ni de inicio de sesión.');
  L.push('- Llamadas a APIs, bases de datos ni servicios de pago.');
  L.push('- Contadores de cupos o precios inventados: usa los datos de abajo.');
  L.push('');
  L.push('## Cómo conectar los botones con GESTEK');
  L.push('');
  L.push('GESTEK inyecta un pequeño puente en tu página. Úsalo así:');
  L.push('');
  L.push('```html');
  L.push('<!-- Abre el registro/compra de UNA boleta concreta (usa su id, ver abajo) -->');
  L.push('<button data-gestek="registrar" data-boleta="ID_DE_LA_BOLETA">Regístrate</button>');
  L.push('');
  L.push('<!-- Sin data-boleta: GESTEK deja elegir la boleta -->');
  L.push('<button data-gestek="registrar">Quiero ir</button>');
  L.push('');
  L.push(`<!-- Otras secciones de GESTEK: ${DESTINOS.join(', ')} -->`);
  L.push('<a href="#" data-gestek="agenda">Ver la agenda completa</a>');
  L.push('```');
  L.push('');
  L.push('Desde JavaScript: `GESTEK.registrar("ID_DE_LA_BOLETA")`, `GESTEK.abrir("agenda")`. En `GESTEK.evento` están los datos públicos del evento (título, fechas, lugar y boletas con id, precio y si están agotadas), por si quieres pintarlos dinámicamente.');
  L.push('');
  L.push('## Requisitos técnicos');
  L.push('');
  L.push('- Un solo archivo HTML completo, desde `<!doctype html>`. CSS y JS dentro del archivo. Puedes usar librerías y fuentes por CDN (por ejemplo Tailwind por CDN o Google Fonts).');
  L.push('- Primero el celular: la mayoría entra desde el teléfono. Que se vea bien desde 360 px y también en computador.');
  L.push('- Que el botón de inscribirse se vea sin tener que bajar mucho, y que vuelva a aparecer al final.');
  L.push('- Imágenes por URL (las de abajo). No metas imágenes en base64: la página no puede pasar de ' + MAX_HTML.toLocaleString('es-CO') + ' caracteres.');
  L.push('- En español, accesible (contraste suficiente, textos alternativos, botones de al menos 44 px de alto).');
  L.push('- La página corre aislada: no tiene acceso a cookies, ni a localStorage, ni a la sesión del visitante. No los uses.');
  L.push('- No pongas barra de navegación del sitio de GESTEK ni pie legal de GESTEK: los pone GESTEK alrededor.');
  L.push('');
  L.push('## Datos del evento');
  L.push('');
  L.push(`- Nombre: ${evento.titulo}`);
  if (evento.organizador?.empresa || evento.organizador?.nombre) L.push(`- Organiza: ${evento.organizador.empresa || evento.organizador.nombre}`);
  if (evento.categoria?.nombre) L.push(`- Categoría: ${evento.categoria.nombre}`);
  L.push(`- Empieza: ${fmtFecha(evento.fecha_inicio, tz) || 'por definir'}`);
  if (evento.fecha_fin) L.push(`- Termina: ${fmtFecha(evento.fecha_fin, tz)}`);
  L.push(`- Zona horaria: ${tz}`);
  if (evento.modalidad) L.push(`- Modalidad: ${evento.modalidad}`);
  if (evento.location_nombre) L.push(`- Lugar: ${evento.location_nombre}${evento.location_direccion ? ` — ${evento.location_direccion}` : ''}`);
  if (evento.lat && evento.lng) L.push(`- Mapa: https://www.google.com/maps?q=${evento.lat},${evento.lng}`);
  if (evento.aforo_total) L.push(`- Aforo: ${evento.aforo_total} personas`);
  if (evento.edad_minima) L.push(`- Edad mínima: ${evento.edad_minima} años`);
  if (urlPublica) L.push(`- Dirección pública de la página: ${urlPublica}`);
  if (evento.descripcion) {
    L.push('');
    L.push('Descripción (úsala, puedes resumirla, no inventes datos que no estén aquí):');
    L.push('');
    L.push(String(evento.descripcion).trim());
  }
  L.push('');
  L.push('### Identidad visual');
  L.push('');
  if (colores) L.push(`- Colores: ${colores}.`);
  if (logo) L.push(`- Logo: ${logo}`);
  if (evento.cover_url) L.push(`- Portada: ${evento.cover_url}`);
  const galeria = Array.isArray(evento.gallery) ? evento.gallery.filter(Boolean).slice(0, 8) : [];
  if (galeria.length) L.push(`- Galería: ${galeria.join(' , ')}`);
  if (!colores && !logo && !evento.cover_url) L.push('- No hay identidad definida: elige una sobria que encaje con el evento.');
  L.push('');
  L.push('### Boletas (cada botón de registro usa el id de su boleta)');
  L.push('');
  if (!boletas.length) L.push('- Todavía no hay boletas a la venta. Pon un botón `data-gestek="registrar"` sin `data-boleta`.');
  for (const t of boletas) {
    const extra = [];
    if (t.early_bird_precio != null && t.early_bird_hasta) extra.push(`precio anticipado ${Number(t.early_bird_precio).toLocaleString('es-CO')} hasta ${fmtFecha(t.early_bird_hasta, tz)}`);
    if (t.venta_hasta) extra.push(`venta hasta ${fmtFecha(t.venta_hasta, tz)}`);
    if (t.cupo != null && (t.vendidos || 0) >= t.cupo) extra.push('AGOTADA');
    L.push(`- id \`${t.id}\` · ${t.nombre} · ${precio(t)}${t.descripcion ? ` · ${String(t.descripcion).trim()}` : ''}${extra.length ? ` (${extra.join('; ')})` : ''}`);
  }
  if (sesiones.length) {
    L.push('');
    L.push(`### Agenda (${sesiones.length} actividades${sesiones.length > 30 ? '; aquí van las primeras 30, enlaza la completa con data-gestek="agenda"' : ''})`);
    L.push('');
    for (const s of sesiones.slice(0, 30)) {
      const quien = s.speaker?.nombre ? ` — ${s.speaker.nombre}` : '';
      L.push(`- ${fmtFecha(s.inicio, tz) || ''} · ${s.titulo}${quien}${s.ubicacion ? ` · ${s.ubicacion}` : ''}`);
    }
  }
  if (speakers.length) {
    L.push('');
    L.push('### Speakers');
    L.push('');
    for (const p of speakers.slice(0, 24)) {
      const cargo = [p.cargo, p.empresa].filter(Boolean).join(', ');
      L.push(`- ${p.nombre}${cargo ? ` — ${cargo}` : ''}${p.foto_url ? ` · foto: ${p.foto_url}` : ''}`);
    }
  }
  if (falta.length) {
    L.push('');
    L.push('### Lo que todavía no está configurado');
    L.push('');
    L.push('No lo inventes: deja la sección fuera o con un texto neutro.');
    for (const x of falta) L.push(`- ${x}`);
  }
  L.push('');
  L.push('## Qué devolver');
  L.push('');
  L.push('Devuelve SOLO el HTML completo, en un único bloque de código, listo para pegar en GESTEK (Tu página → Modo desarrollador → Página propia). Si te conectaron a GESTEK por MCP, guárdalo con la herramienta `guardar_pagina_html`.');

  return { prompt: L.join('\n'), faltantes: falta };
}

module.exports = { promptPagina, faltantes };
