/* GESTEK — Qué parte de `page_json` puede ver el público (D-02).
 *
 * `eventos.page_json` es la configuración ENTERA del evento: además de lo que
 * pinta la página pública guarda los documentos internos (contratos, riders,
 * con su URL), el mapeo de columnas del padrón, las automatizaciones, las
 * plantillas de correo y las puertas con el staff asignado a cada una. La
 * página pública lo devolvía tal cual a cualquier visitante anónimo.
 *
 * Esto es una LISTA BLANCA, no una lista negra: una clave nueva que alguien
 * guarde mañana en `page_json` no sale al público hasta que se añada aquí a
 * propósito. Es el lado seguro de equivocarse: lo peor que pasa es que una
 * sección nueva no se vea en la landing, y eso se nota en la primera prueba.
 *
 * Cada clave está porque la lee alguna pantalla pública del frontend
 * (landing, EmbedPage, /mi-ticket, mapa, agenda, la escarapela y su PDF):
 *
 *   branding, pages, blocks, navbar   la landing y su barra (EventoPublicoPage,
 *                                     EmbedPage, EventChrome, BarraEvento)
 *   tema                              el TEMA de la página (barra, fondo, logo,
 *                                     animaciones, boletas, pie; lib/temaPagina.js).
 *                                     Sin esta clave el tema publicado nunca llegaba
 *                                     al público. El borrador y la pendiente
 *                                     (`tema_borrador`, `tema_pendiente`) NO salen.
 *   seo                               título y metadatos del <head>
 *   checkout                          el proceso de registro y la confirmación
 *   mapa, zonas                       el bloque de mapa y /mapa (zonas: nombre
 *                                     y aforo máximo, nunca reglas ni staff)
 *   wallet, credenciales, piezas      el diseño de la escarapela, su PNG y PDF
 *   pasaporte, puntos                 el pasaporte y las reglas de puntos
 *   tarjeta_contacto                  qué datos comparte la escarapela
 *   tipos_extra                       los tipos propios de la agenda pública
 *   botones                           los botones de registro configurados
 *
 * Y `accesos` sale RECORTADO a `{id, nombre}`: el bloque de mapa pone el
 * nombre de la puerta sobre su marcador, pero las reglas de cada puerta (qué
 * boletas admite, qué staff la atiende) son operación interna.
 *
 * Fuera, entre otras: `documentos`, `padron`, `automatizaciones`, `emails`,
 * `plantilla`, `caso_exito` (tiene su propia ruta pública, ya recortada),
 * `plano_fondo`. */

'use strict';

const CLAVES_PUBLICAS = Object.freeze([
  'branding', 'pages', 'blocks', 'navbar',
  'tema',
  'seo', 'checkout',
  'mapa', 'zonas',
  'wallet', 'credenciales', 'piezas',
  'pasaporte', 'puntos',
  'tarjeta_contacto',
  'tipos_extra',
  'botones',
]);

function esObjetoPlano(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/* Sólo lo que hace falta para poner nombre a una puerta en el plano. */
function accesosPublicos(accesos) {
  if (!Array.isArray(accesos)) return undefined;
  return accesos
    .filter(a => esObjetoPlano(a) && a.id != null)
    .map(a => ({ id: a.id, nombre: typeof a.nombre === 'string' ? a.nombre : '' }));
}

function pageJsonPublico(pageJson) {
  if (!esObjetoPlano(pageJson)) return pageJson ?? null;
  const salida = {};
  for (const clave of CLAVES_PUBLICAS) {
    if (pageJson[clave] !== undefined) salida[clave] = pageJson[clave];
  }
  const accesos = accesosPublicos(pageJson.accesos);
  if (accesos) salida.accesos = accesos;
  return salida;
}

module.exports = { pageJsonPublico, CLAVES_PUBLICAS };
