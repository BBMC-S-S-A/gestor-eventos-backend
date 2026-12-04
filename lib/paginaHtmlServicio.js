'use strict';

/* GESTEK — La lógica de la página hecha por IA: guardar, publicar, versiones.
 *
 * UNA sola, para las dos puertas: los ejecutores MCP (lib/agente.js) y el REST
 * del editor (routes/eventos.js). Si cada una guardara a su manera, una
 * acabaría publicando lo que la otra sólo guardaba.
 *
 * ── Dónde vive el HTML ─────────────────────────────────────────────────────
 *
 * En la tabla `paginas_html` (migración 0141), NO en `eventos.paginas`. El
 * disparador `trg_puente_page_json` copia `paginas` a `page_json`, y hay rutas
 * públicas que devuelven `page_json` crudo (la boleta por código, por
 * ejemplo): un borrador guardado ahí se habría visto antes de publicarlo. En
 * `paginas` sólo queda `{id, nombre, modo:'html', version}`.
 *
 * Filas por (evento, página):
 *   · como mucho UN `borrador` (version NULL),
 *   · el publicado vigente es la fila `publicado` con la `version` mayor,
 *   · como mucho `MAX_HISTORIAL` filas `historial` (se borran las viejas).
 * MySQL no tiene índices parciales, así que estas reglas las mantiene este
 * archivo y no la base.
 *
 * ── Guardar no es publicar ─────────────────────────────────────────────────
 *
 * Guardar escribe el borrador y devuelve un enlace de vista previa firmado.
 * Publicar exige el hash COMPLETO de ese borrador: lo que el usuario vio es
 * lo que sale.
 *
 * ── Un agente no publica: pide ────────────────────────────────────────────
 *
 * El hash se lo devuelve el propio guardado al agente, así que pasarlo no
 * prueba que una persona viera nada. Por eso `solicitarPublicacion` (lo que
 * hace `publicar_pagina_html` por MCP) NO publica: copia el borrador a una
 * fila `pendiente` (como mucho una por página) y el dueño la confirma o la
 * rechaza desde GESTEK (`confirmarPendiente` / `rechazarPendiente`, rutas
 * REST con sesión). El editor del panel sí publica directo, con el hash.
 *
 * ── Quitar una página no la borra ─────────────────────────────────────────
 *
 * Si una página html desaparece de `paginas` (guardar_landing o el PATCH del
 * editor visual), sus filas pasan a `eliminada` (`retirarPaginas`) y se
 * pueden recuperar (`restaurarPaginaEliminada`). Quitar una que tenga versión
 * publicada exige además poder publicar (lo comprueban las rutas). Una página
 * que nunca se publicó se borra de verdad, y se guardan como mucho
 * `MAX_ELIMINADAS` páginas eliminadas por evento.
 */

const crypto = require('crypto');
const {
  revisarHtml, MAX_PAGINAS_HTML, MAX_HISTORIAL, sinHtml,
} = require('./paginaHtml.js');
const { MAX_PAGINAS } = require('./bloquesLanding.js');
const vista = require('./vistaPreviaPagina.js');
const { eventoEsPublico } = require('./datosPagina.js');

const MAX_HTML_RESPUESTA = 20000;
const MAX_COINCIDENCIAS = 20;
const MAX_REEMPLAZOS = 50;
/* Páginas quitadas (estado `eliminada`) que se conservan por evento. */
const MAX_ELIMINADAS = 3;
const SIGUIENTE = 'Pide al usuario que revise la vista previa. Si lo aprueba, publicar_pagina_html (pasando hash) deja la publicación pendiente y el dueño la confirma en GESTEK.';
const MENSAJE_PENDIENTE = 'La publicación quedó PENDIENTE: no está publicada. Pide al dueño que confirme en GESTEK (Tu página → Modo desarrollador → «Publicación pendiente»). Hasta que la confirme, el público sigue viendo la versión anterior.';
const ESTADOS_VERSION = new Set(['publicado', 'historial']);
const HASH_COMPLETO = /^[0-9a-f]{64}$/;
const AVISO_BORRADOR_EVENTO = 'El evento está en borrador: la página se verá cuando publiques el evento.';
const AVISO_FUSION = 'El HTML de una página no se cambia con este guardado; usa guardar_pagina_html.';
const COLS = 'id, evento_id, pagina_id, estado, version, hash, caracteres, nota, via, creado_por, creado_en';

class ErrorPagina extends Error {
  constructor(status, mensaje, detalle) {
    super(mensaje);
    this.status = status;
    if (detalle !== undefined) this.detalle = detalle;
  }
}

const sha256 = (s) => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
const idCorto = () => `p_${crypto.randomBytes(5).toString('hex')}`;
const ahoraIso = () => new Date().toISOString();
const esHtml = (p) => p && typeof p === 'object' && p.modo === 'html';
const heredado = (p) => (esHtml(p) && typeof p.html === 'string' && p.html.trim() ? p.html : null);

/* ── fusionarPaginasHtml (pura) ─────────────────────────────────────────────
 *
 * Lo que entra por `guardar_landing` o por el PATCH del editor visual NO puede
 * cambiar el HTML de una página: se queda con lo del servidor y sólo acepta el
 * nombre. Una página html nueva entra vacía (`version: 0`). Las que
 * desaparecen se devuelven en `borradas` para quitar sus filas. */
/* `pantalla_completa`: la página HTML ES la landing entera (sin la barra ni la
   portada de GESTEK; sólo la marca de agua). Sólo se guarda si es `true`. */
const completa = (p, prev) => {
  const v = typeof p?.pantalla_completa === 'boolean' ? p.pantalla_completa : prev?.pantalla_completa === true;
  return v ? { pantalla_completa: true } : {};
};

function fusionarPaginasHtml(anteriores, nuevas) {
  const antes = Array.isArray(anteriores) ? anteriores : [];
  if (!Array.isArray(nuevas)) return { paginas: nuevas, avisos: [], borradas: [], borradasPublicadas: [] };
  const previas = new Map(antes.filter(esHtml).filter(p => p.id).map(p => [p.id, p]));
  const avisos = new Set();
  const idsNuevos = new Set();

  const paginas = nuevas.map((p) => {
    if (!esHtml(p)) return p;
    const prev = p.id ? previas.get(p.id) : null;
    const legado = prev ? heredado(prev) : null;
    const traeHtml = ['html', 'html_borrador', 'historial'].some(k => p[k] !== undefined);
    if (traeHtml && !(p.html_borrador === undefined && p.historial === undefined && p.html === legado)) {
      avisos.add(AVISO_FUSION);
    }
    const id = (typeof p.id === 'string' && p.id.trim()) ? p.id : idCorto();
    idsNuevos.add(id);
    if (prev) {
      return {
        id, nombre: typeof p.nombre === 'string' && p.nombre.trim() ? p.nombre : (prev.nombre || 'Página'),
        modo: 'html', version: Number(prev.version) || 0,
        ...completa(p, prev),
        ...(legado ? { html: legado } : {}),
      };
    }
    return { id, nombre: typeof p.nombre === 'string' && p.nombre.trim() ? p.nombre : 'Página', modo: 'html', version: 0, ...completa(p) };
  });

  const borradas = [...previas.keys()].filter(id => !idsNuevos.has(id));
  /* Las que tienen algo publicado: quitarlas exige poder publicar. */
  const borradasPublicadas = borradas.filter(id => Number(previas.get(id).version) > 0 || heredado(previas.get(id)));
  const error = paginas.filter(esHtml).length > MAX_PAGINAS_HTML
    ? `Máximo ${MAX_PAGINAS_HTML} páginas hechas en HTML por evento.` : null;
  return { paginas, avisos: [...avisos], borradas, borradasPublicadas, ...(error ? { error } : {}) };
}

/* ── El servicio, con la base inyectable (las pruebas usan una en memoria) ── */
function crearServicio({ db: dbInyectada, datosPagina: datosInyectados } = {}) {
  const db = () => dbInyectada || require('./supabase.js');
  const datos = (id, op) => (datosInyectados || require('./datosPagina.js').datosPagina)(id, op);

  async function q(promesa) {
    const { data, error } = await promesa;
    if (error) throw new ErrorPagina(500, error.message || String(error));
    return data;
  }

  async function leerEvento(eventoId) {
    const ev = await q(db().from('eventos')
      .select('id, slug, titulo, estado, deleted_at, paginas, owner_id')
      .eq('id', eventoId).is('deleted_at', null).maybeSingle());
    if (!ev) throw new ErrorPagina(404, 'Evento no encontrado.');
    return ev;
  }

  async function guardarPaginas(eventoId, paginas) {
    await q(db().from('eventos').update({ paginas }).eq('id', eventoId));
  }

  const invalidar = (slug) => {
    try { require('./datosPagina.js').invalidarDatosPagina(slug); } catch { /* sin caché */ }
  };

  /* id, índice (en `paginas`) o 'nueva'. Por defecto, la primera html. */
  function elegirPagina(evento, pagina, { crear = false, nombre } = {}) {
    const paginas = Array.isArray(evento?.paginas) ? evento.paginas : [];
    const htmls = paginas.filter(esHtml);
    if (pagina === 'nueva') {
      if (!crear) throw new ErrorPagina(400, "«nueva» sólo vale al guardar (guardar_pagina_html).");
      if (paginas.length >= MAX_PAGINAS) throw new ErrorPagina(422, `El evento ya tiene ${MAX_PAGINAS} páginas, el máximo.`);
      if (htmls.length >= MAX_PAGINAS_HTML) {
        throw new ErrorPagina(422, `Ya hay ${MAX_PAGINAS_HTML} páginas hechas en HTML, el máximo. Edita una existente.`);
      }
      const entrada = { id: idCorto(), nombre: (typeof nombre === 'string' && nombre.trim()) || 'Página', modo: 'html', version: 0 };
      return { pagina: entrada, indice: paginas.length, paginas: [...paginas, entrada], creada: true };
    }
    if (pagina === undefined || pagina === null || pagina === '') {
      const i = paginas.findIndex(esHtml);
      if (i === -1) throw new ErrorPagina(404, "El evento no tiene página hecha en HTML: crea una con pagina:'nueva'.");
      return { pagina: paginas[i], indice: i, paginas, creada: false };
    }
    let i = paginas.findIndex(p => esHtml(p) && p.id === String(pagina));
    if (i === -1 && /^\d+$/.test(String(pagina))) {
      const n = Number(pagina);
      if (esHtml(paginas[n])) i = n;
    }
    if (i === -1) throw new ErrorPagina(404, `No existe la página «${pagina}» hecha en HTML en este evento.`);
    return { pagina: paginas[i], indice: i, paginas, creada: false };
  }

  async function filas(eventoId, paginaId, estado, { conHtml = false } = {}) {
    let c = db().from('paginas_html').select(conHtml ? `${COLS}, html` : COLS)
      .eq('evento_id', eventoId).eq('pagina_id', paginaId);
    if (estado) c = c.eq('estado', estado);
    return (await q(c)) || [];
  }

  async function borradorDe(eventoId, paginaId, op) {
    const fs = await filas(eventoId, paginaId, 'borrador', op);
    return fs.sort((a, b) => String(b.creado_en).localeCompare(String(a.creado_en)))[0] || null;
  }

  /* El publicado vigente; si no hay fila pero la entrada trae html heredado (de
     antes de `paginas_html`), ése cuenta como publicado v1. */
  async function publicadoDe(eventoId, entrada, op = {}) {
    /* Si la tabla todavía no existe (código desplegado antes que la 0141), la
       lectura cae al HTML heredado en vez de tumbar la página pública. */
    let fs = [];
    try { fs = await filas(eventoId, entrada.id, 'publicado', op); } catch (e) {
      if (!heredado(entrada)) throw e;
    }
    const v = fs.sort((a, b) => (Number(b.version) || 0) - (Number(a.version) || 0))[0];
    if (v) return v;
    const legado = heredado(entrada);
    if (!legado) return null;
    return {
      heredado: true, version: Number(entrada.version) || 1, html: legado, hash: sha256(legado),
      caracteres: legado.length, creado_en: null, via: 'heredado', nota: null,
    };
  }

  function recorte(html, { desde, hasta, max }) {
    const total = html.length;
    const d = Math.max(0, Math.min(Number(desde) || 0, total));
    let h = hasta != null ? Math.max(d, Math.min(Number(hasta), total)) : total;
    if (max) h = Math.min(h, d + max);
    return { texto: html.slice(d, h), truncado: d > 0 || h < total, rango: { desde: d, hasta: h, total } };
  }

  function coincidencias(html, buscar) {
    const out = [];
    if (!buscar) return out;
    let pos = html.indexOf(buscar);
    while (pos !== -1 && out.length < MAX_COINCIDENCIAS) {
      const ini = Math.max(0, pos - 100);
      out.push({ pos, fragmento: html.slice(ini, pos + buscar.length + 100) });
      pos = html.indexOf(buscar, pos + Math.max(1, buscar.length));
    }
    return out;
  }

  async function estado(eventoId, pagina, incluir = 'nada', { desde, hasta, buscar, maxHtml } = {}) {
    const ev = await leerEvento(eventoId);
    const { pagina: entrada } = elegirPagina(ev, pagina);
    const quiereB = incluir === 'borrador' || incluir === 'ambos';
    const quiereP = incluir === 'publicado' || incluir === 'ambos';
    const necesitaHtml = quiereB || quiereP || Boolean(buscar);

    const borradores = await q(db().from('paginas_html').select('pagina_id, caracteres')
      .eq('evento_id', ev.id).eq('estado', 'borrador'));
    const conBorrador = new Set((borradores || []).map(b => b.pagina_id));

    const b = await borradorDe(ev.id, entrada.id, { conHtml: necesitaHtml });
    const p = await publicadoDe(ev.id, entrada, { conHtml: necesitaHtml });
    const out = {
      paginas: (ev.paginas || []).filter(esHtml).map(x => ({
        id: x.id, nombre: x.nombre || 'Página', modo: 'html', version: Number(x.version) || 0, tiene_borrador: conBorrador.has(x.id),
        ...completa(x),
      })),
      pagina: { id: entrada.id, nombre: entrada.nombre || 'Página' },
      publicado: p ? { version: Number(p.version) || 0, caracteres: p.caracteres, publicado_en: p.creado_en || null } : null,
      borrador: b ? { caracteres: b.caracteres, guardado_en: b.creado_en, hash: b.hash } : null,
      pendiente: await resumenPendiente(ev.id, entrada.id),
    };
    let truncado = false;
    let rango;
    const poner = (obj, fila) => {
      if (!obj || typeof fila?.html !== 'string') return;
      const r = recorte(fila.html, { desde, hasta, max: maxHtml });
      obj.html = r.texto;
      if (r.truncado) { truncado = true; rango = r.rango; }
    };
    if (quiereP) poner(out.publicado, p);
    if (quiereB) poner(out.borrador, b);
    if (truncado) { out.truncado = true; out.rango = rango; }
    if (buscar) {
      const fuente = b && typeof b.html === 'string' ? b : p;
      out.buscado_en = fuente === b ? 'borrador' : (fuente ? 'publicado' : null);
      out.coincidencias = fuente && typeof fuente.html === 'string' ? coincidencias(fuente.html, String(buscar)) : [];
    }
    return out;
  }

  async function validar(eventoId, html) {
    const d = await datos(eventoId, { barrera: false });
    return revisarHtml(html, d || {});
  }

  /* `k`: qué fila enseña el enlace ('borrador' o 'pendiente'). */
  function firmarVista(eventoId, paginaId, hash, k = 'borrador') {
    const { token, expira_en } = vista.firmar({ e: eventoId, p: paginaId, h: hash, k });
    return { url_vista_previa: vista.urlVistaPrevia(token), expira_en, token };
  }

  async function guardarBorrador(eventoId, pagina, html, { nombre, nota, via = 'panel', userId = null, pantalla_completa } = {}) {
    const ev = await leerEvento(eventoId);
    const elegido = elegirPagina(ev, pagina, { crear: true, nombre });
    const texto = typeof html === 'string' ? html : '';
    const r = revisarHtml(texto, (await datos(ev.id, { barrera: false })) || {});
    if (!r.ok) throw new ErrorPagina(422, `El HTML tiene errores y no se guardó: ${r.errores.join(' ')}`, r);

    /* La entrada en `paginas`: nueva, o con el nombre cambiado. */
    let paginas = elegido.paginas;
    let entrada = elegido.pagina;
    const cambiaNombre = !elegido.creada && typeof nombre === 'string' && nombre.trim() && nombre !== entrada.nombre;
    const cambiaModo = typeof pantalla_completa === 'boolean' && pantalla_completa !== (entrada.pantalla_completa === true);
    if (cambiaNombre || cambiaModo) {
      entrada = { ...entrada, ...(cambiaNombre ? { nombre: nombre.trim() } : {}) };
      if (cambiaModo) {
        if (pantalla_completa) entrada.pantalla_completa = true; else delete entrada.pantalla_completa;
      }
      paginas = elegido.creada ? paginas.map(p => (p.id === entrada.id ? entrada : p)) : paginas.map((p, i) => (i === elegido.indice ? entrada : p));
      await guardarPaginas(ev.id, paginas);
    } else if (elegido.creada) {
      await guardarPaginas(ev.id, paginas);
    }

    const hash = sha256(texto);
    const fila = {
      html: texto, hash, caracteres: texto.length, nota: nota || null, via, creado_por: userId || null, creado_en: ahoraIso(),
    };
    const previos = await filas(ev.id, entrada.id, 'borrador');
    if (previos.length) {
      await q(db().from('paginas_html').update(fila).eq('id', previos[0].id));
      if (previos.length > 1) {
        await q(db().from('paginas_html').delete().in('id', previos.slice(1).map(x => x.id)));
      }
    } else {
      await q(db().from('paginas_html').insert({
        id: crypto.randomUUID(), evento_id: ev.id, pagina_id: entrada.id, estado: 'borrador', version: null, ...fila,
      }));
    }

    invalidar(ev.slug);
    const v = firmarVista(ev.id, entrada.id, hash);
    return {
      ok: true,
      pagina: { id: entrada.id, nombre: entrada.nombre || 'Página' },
      borrador: { caracteres: texto.length, hash },
      avisos: r.avisos,
      resumen: r.resumen,
      url_vista_previa: v.url_vista_previa,
      expira_en: v.expira_en,
      siguiente: SIGUIENTE,
    };
  }

  async function editarBorrador(eventoId, pagina, reemplazos, opciones = {}) {
    if (!Array.isArray(reemplazos) || reemplazos.length < 1 || reemplazos.length > MAX_REEMPLAZOS) {
      throw new ErrorPagina(400, `\`reemplazos\` tiene que ser una lista de 1 a ${MAX_REEMPLAZOS} elementos {buscar, poner}.`);
    }
    const ev = await leerEvento(eventoId);
    const { pagina: entrada } = elegirPagina(ev, pagina);
    const b = await borradorDe(ev.id, entrada.id, { conHtml: true });
    const base = b?.html ?? (await publicadoDe(ev.id, entrada, { conHtml: true }))?.html;
    if (typeof base !== 'string') throw new ErrorPagina(404, 'No hay HTML que editar en esa página: usa guardar_pagina_html.');

    let texto = base;
    const fallos = [];
    reemplazos.forEach((r, i) => {
      const buscar = r?.buscar;
      const poner = r?.poner;
      if (typeof buscar !== 'string' || !buscar) { fallos.push(`reemplazos[${i}]: falta 'buscar'`); return; }
      if (typeof poner !== 'string') { fallos.push(`reemplazos[${i}]: falta 'poner'`); return; }
      const n = texto.split(buscar).length - 1;
      if (n !== 1) { fallos.push(`reemplazos[${i}]: 'buscar' aparece ${n} veces`); return; }
      if (!fallos.length) texto = texto.replace(buscar, () => poner);
    });
    if (fallos.length) {
      throw new ErrorPagina(422, `No se aplicó ningún cambio. ${fallos.join('; ')}. Cada 'buscar' tiene que aparecer exactamente una vez (usa ver_pagina_html con buscar para ver el contexto).`, { errores: fallos });
    }
    return guardarBorrador(ev.id, entrada.id, texto, opciones);
  }

  /* El hash que se publica: COMPLETO (64 hex) y del borrador actual. Un
     prefijo ya no vale: el token de vista previa lleva 16 caracteres y no
     puede servir de visto bueno. */
  function exigirHash(hash, actual) {
    const h = typeof hash === 'string' ? hash.trim().toLowerCase() : '';
    if (!HASH_COMPLETO.test(h)) {
      throw new ErrorPagina(400, 'Falta `hash` (los 64 caracteres que devolvió el guardado): se publica exactamente el borrador que se revisó.');
    }
    if (h !== actual) {
      throw new ErrorPagina(409, 'El borrador cambió desde la vista previa: vuelve a revisarla y publica con el hash nuevo.', { hash_actual: actual });
    }
  }

  /* Convierte una fila (el borrador o la pendiente) en la versión publicada. */
  async function promover(ev, elegido, fila, { nota, via, userId }) {
    const { pagina: entrada, indice, paginas } = elegido;
    const todas = await filas(ev.id, entrada.id);
    const anteriores = todas.filter(f => f.estado === 'publicado');
    const legado = heredado(entrada);
    const vigente = Math.max(0, Number(entrada.version) || (legado ? 1 : 0),
      ...todas.filter(f => f.version != null).map(f => Number(f.version) || 0));
    const nueva = vigente + 1;

    /* 1 · La fila pasa a publicado. Desde aquí ya gana (max version). */
    await q(db().from('paginas_html').update({
      estado: 'publicado', version: nueva, via, creado_por: userId || fila.creado_por || null, creado_en: ahoraIso(),
      ...(nota ? { nota } : {}),
    }).eq('id', fila.id));
    /* 2 · El anterior, al historial (y el heredado, si lo había, también). */
    if (anteriores.length) {
      await q(db().from('paginas_html').update({ estado: 'historial' }).in('id', anteriores.map(f => f.id)));
    } else if (legado) {
      await q(db().from('paginas_html').insert({
        id: crypto.randomUUID(), evento_id: ev.id, pagina_id: entrada.id, estado: 'historial',
        version: Number(entrada.version) || 1, html: legado, hash: sha256(legado), caracteres: legado.length,
        nota: 'Versión de antes de paginas_html', via: 'heredado', creado_por: null, creado_en: ahoraIso(),
      }));
    }
    /* 3 · Una pendiente de este mismo HTML ya no tiene nada que confirmar. */
    const pend = todas.filter(f => f.estado === 'pendiente' && f.id !== fila.id && f.hash === fila.hash);
    if (pend.length) await q(db().from('paginas_html').delete().in('id', pend.map(f => f.id)));
    /* 4 · Historial con tope. */
    await podarHistorial(ev.id, entrada.id);
    /* 5 · La entrada en `paginas` dice qué versión está publicada. */
    const limpia = { id: entrada.id, nombre: entrada.nombre || 'Página', modo: 'html', version: nueva, ...completa(entrada) };
    await guardarPaginas(ev.id, paginas.map((p, i) => (i === indice ? limpia : p)));
    invalidar(ev.slug);

    const { baseFrontend } = require('./frontend.js');
    return {
      ok: true,
      pagina: { id: entrada.id },
      version: nueva,
      url_publica: `${baseFrontend()}/explorar/${ev.slug}`,
      caracteres: fila.caracteres,
      hash: fila.hash,
      ...(ev.estado === 'borrador' ? { aviso: AVISO_BORRADOR_EVENTO } : {}),
    };
  }

  /* Publicar directo: el editor del panel (una persona con sesión). */
  async function publicar(eventoId, pagina, { hash, nota, via = 'panel', userId = null } = {}) {
    const ev = await leerEvento(eventoId);
    const elegido = elegirPagina(ev, pagina);
    const b = await borradorDe(ev.id, elegido.pagina.id);
    if (!b) throw new ErrorPagina(409, 'No hay borrador que publicar: guarda uno primero.');
    exigirHash(hash, b.hash);
    return promover(ev, elegido, b, { nota, via, userId });
  }

  /* ── Publicación pendiente (lo que pide un agente) ── */

  async function pendienteDe(eventoId, paginaId, op) {
    const fs = await filas(eventoId, paginaId, 'pendiente', op);
    return fs.sort((a, b) => String(b.creado_en).localeCompare(String(a.creado_en)))[0] || null;
  }

  /* La forma de la pendiente que ve el panel (en `estado()` y en
     `verPendiente`): siempre con SU enlace de vista previa, firmado con el
     hash de la pendiente y `k:'pendiente'`. El aviso «Tu agente pidió
     publicar» no puede enseñar el borrador y confirmar otra cosa. */
  function formaPendiente(eventoId, paginaId, p) {
    const v = firmarVista(eventoId, paginaId, p.hash, 'pendiente');
    return {
      hash: p.hash, caracteres: p.caracteres, nota: p.nota || null, via: p.via || null, solicitada_en: p.creado_en || null,
      url_vista_previa: v.url_vista_previa, expira_en: v.expira_en,
    };
  }

  async function resumenPendiente(eventoId, paginaId) {
    let p = null;
    try { p = await pendienteDe(eventoId, paginaId); } catch { return null; }
    if (!p) return null;
    return formaPendiente(eventoId, paginaId, p);
  }

  async function solicitarPublicacion(eventoId, pagina, { hash, nota, via = 'agente', userId = null } = {}) {
    const ev = await leerEvento(eventoId);
    const { pagina: entrada } = elegirPagina(ev, pagina);
    const b = await borradorDe(ev.id, entrada.id, { conHtml: true });
    if (!b) throw new ErrorPagina(409, 'No hay borrador que publicar: guarda uno primero.');
    exigirHash(hash, b.hash);
    const previas = await filas(ev.id, entrada.id, 'pendiente');
    if (previas.length) await q(db().from('paginas_html').delete().in('id', previas.map(f => f.id)));
    await q(db().from('paginas_html').insert({
      id: crypto.randomUUID(), evento_id: ev.id, pagina_id: entrada.id, estado: 'pendiente', version: null,
      html: b.html, hash: b.hash, caracteres: b.caracteres, nota: nota || null, via, creado_por: userId || null, creado_en: ahoraIso(),
    }));
    const v = firmarVista(ev.id, entrada.id, b.hash, 'pendiente');
    return {
      ok: true,
      pendiente: true,
      publicado: false,
      pagina: { id: entrada.id, nombre: entrada.nombre || 'Página' },
      hash: b.hash,
      caracteres: b.caracteres,
      url_vista_previa: v.url_vista_previa,
      expira_en: v.expira_en,
      mensaje: MENSAJE_PENDIENTE,
    };
  }

  async function verPendiente(eventoId, pagina) {
    const ev = await leerEvento(eventoId);
    const { pagina: entrada } = elegirPagina(ev, pagina);
    const p = await pendienteDe(ev.id, entrada.id);
    return {
      pagina: { id: entrada.id, nombre: entrada.nombre || 'Página' },
      pendiente: p ? formaPendiente(ev.id, entrada.id, p) : null,
    };
  }

  /* El dueño confirma lo que vio: el hash de la pendiente, completo. */
  async function confirmarPendiente(eventoId, pagina, { hash, userId = null, via = 'panel-confirmacion' } = {}) {
    const ev = await leerEvento(eventoId);
    const elegido = elegirPagina(ev, pagina);
    const p = await pendienteDe(ev.id, elegido.pagina.id);
    if (!p) throw new ErrorPagina(404, 'No hay ninguna publicación pendiente en esta página.');
    exigirHash(hash, p.hash);
    const r = await promover(ev, elegido, p, { nota: p.nota, via: p.via ? `${p.via}+ok`.slice(0, 32) : via, userId });
    return { ...r, confirmada: true, solicitada_por: p.via || null };
  }

  async function rechazarPendiente(eventoId, pagina) {
    const ev = await leerEvento(eventoId);
    const { pagina: entrada } = elegirPagina(ev, pagina);
    const ps = await filas(ev.id, entrada.id, 'pendiente');
    if (!ps.length) throw new ErrorPagina(404, 'No hay ninguna publicación pendiente en esta página.');
    await q(db().from('paginas_html').delete().in('id', ps.map(f => f.id)));
    return { ok: true, pagina: { id: entrada.id }, rechazada: true, hash: ps[0].hash };
  }

  async function podarHistorial(eventoId, paginaId) {
    const hist = (await filas(eventoId, paginaId, 'historial'))
      .sort((a, b) => (Number(b.version) || 0) - (Number(a.version) || 0));
    const sobran = hist.slice(MAX_HISTORIAL);
    if (sobran.length) await q(db().from('paginas_html').delete().in('id', sobran.map(f => f.id)));
  }

  async function versiones(eventoId, pagina) {
    const ev = await leerEvento(eventoId);
    const { pagina: entrada } = elegirPagina(ev, pagina);
    const todas = (await filas(ev.id, entrada.id)).filter(f => ESTADOS_VERSION.has(f.estado));
    const lista = todas.map(f => ({
      version: Number(f.version) || 0, estado: f.estado, publicado_en: f.creado_en || null, via: f.via || null,
      caracteres: f.caracteres, nota: f.nota || null,
    }));
    if (!lista.length && heredado(entrada)) {
      lista.push({ version: Number(entrada.version) || 1, estado: 'publicado', publicado_en: null, via: 'heredado', caracteres: entrada.html.length, nota: null });
    }
    return { versiones: lista.sort((a, b) => b.version - a.version) };
  }

  async function restaurar(eventoId, pagina, version, opciones = {}) {
    const v = Number(version);
    if (!Number.isInteger(v) || v < 1) throw new ErrorPagina(400, '`version` tiene que ser un entero positivo.');
    const ev = await leerEvento(eventoId);
    const { pagina: entrada } = elegirPagina(ev, pagina);
    const fila = (await filas(ev.id, entrada.id, null, { conHtml: true }))
      .find(f => ESTADOS_VERSION.has(f.estado) && Number(f.version) === v);
    let html = fila?.html;
    if (html == null && heredado(entrada) && (Number(entrada.version) || 1) === v) html = entrada.html;
    if (typeof html !== 'string') throw new ErrorPagina(404, `No existe la versión ${v} de esa página (mira listar_versiones_pagina).`);
    return guardarBorrador(ev.id, entrada.id, html, { nota: `Restaurada la versión ${v}`, ...opciones });
  }

  async function descartarBorrador(eventoId, pagina) {
    const ev = await leerEvento(eventoId);
    const { pagina: entrada } = elegirPagina(ev, pagina);
    await q(db().from('paginas_html').delete().eq('evento_id', ev.id).eq('pagina_id', entrada.id).eq('estado', 'borrador'));
    return { ok: true };
  }

  async function vistaPrevia(eventoId, pagina) {
    const ev = await leerEvento(eventoId);
    const { pagina: entrada } = elegirPagina(ev, pagina);
    const b = await borradorDe(ev.id, entrada.id);
    if (!b) throw new ErrorPagina(404, 'No hay borrador: guarda uno para poder verlo.');
    const v = firmarVista(ev.id, entrada.id, b.hash);
    return { url_vista_previa: v.url_vista_previa, expira_en: v.expira_en, hash: b.hash };
  }

  /* Lo que ven las rutas `/pagina-html/borrador/:token`. 404 si el token no
     vale (también los de antes, sin tipo o con medio hash); 410 si la fila ya
     no es la firmada. Sirve SÓLO la fila del tipo del token (`k`) y compara el
     hash ENTERO: un enlace de borrador nunca enseña la pendiente ni al revés.
     No mira el estado del evento: la vista previa sirve también para un
     evento en borrador. */
  async function borradorPorToken(token) {
    const d = vista.verificar(token);
    if (!d) throw new ErrorPagina(404, 'Este enlace de vista previa caducó o no es válido.');
    const ev = await q(db().from('eventos').select('id, slug, titulo, estado, paginas')
      .eq('id', d.e).is('deleted_at', null).maybeSingle());
    if (!ev) throw new ErrorPagina(404, 'Este enlace de vista previa caducó o no es válido.');
    const entrada = (ev.paginas || []).find(p => esHtml(p) && p.id === d.p);
    const pendiente = d.k === 'pendiente';
    const fila = !entrada ? null
      : (pendiente ? await pendienteDe(ev.id, d.p, { conHtml: true }) : await borradorDe(ev.id, d.p, { conHtml: true }));
    if (!fila || String(fila.hash) !== d.h) {
      throw new ErrorPagina(410, pendiente
        ? 'La publicación pendiente ya no es la de este enlace; vuelve a abrir el aviso.'
        : 'La vista previa ya no corresponde al borrador; pide otra.');
    }
    return {
      evento: ev, pagina: { id: entrada.id, nombre: entrada.nombre || 'Página' }, html: fila.html, hash: fila.hash,
      tipo: d.k, expira_en: new Date(d.x).toISOString(),
    };
  }

  /* El HTML publicado para la ruta pública: con la barrera de visibilidad. */
  async function publicadoPorSlug(slug, pagina) {
    const ev = await q(db().from('eventos').select('id, slug, estado, deleted_at, paginas')
      .eq('slug', slug).is('deleted_at', null).maybeSingle());
    if (!ev || !eventoEsPublico(ev)) return null;
    let entrada;
    try { entrada = elegirPagina(ev, pagina).pagina; } catch { return null; }
    const p = await publicadoDe(ev.id, entrada, { conHtml: true });
    if (!p || typeof p.html !== 'string') return null;
    return { evento: ev, pagina: entrada, html: p.html, version: p.version };
  }

  /* Las páginas que desaparecen de `paginas`.
     · Una que NUNCA se publicó (sin filas con versión) se borra de verdad: no
       hay nada en el aire que recuperar, y conservarla dejaba que un ciclo
       «guardar página nueva → guardar_landing sin ella» llenara la base.
     · Las demás pasan a `eliminada` (borrado SUAVE, recuperable). Una
       pendiente no se conserva: nadie va a confirmarla.
     · Y como mucho MAX_ELIMINADAS páginas eliminadas por evento: si se pasa,
       se purgan las de actividad más vieja (la `creado_en` mayor de sus
       filas), nunca una de las que se acaban de quitar. */
  async function retirarPaginas(eventoId, ids) {
    if (!ids?.length) return;
    await q(db().from('paginas_html').delete().eq('evento_id', eventoId).in('pagina_id', ids).eq('estado', 'pendiente'));
    const suyas = (await q(db().from('paginas_html').select('id, pagina_id, version')
      .eq('evento_id', eventoId).in('pagina_id', ids))) || [];
    const conVersion = new Set(suyas.filter(f => f.version != null).map(f => f.pagina_id));
    const nunca = ids.filter(id => !conVersion.has(id));
    const publicadas = ids.filter(id => conVersion.has(id));
    if (nunca.length) await q(db().from('paginas_html').delete().eq('evento_id', eventoId).in('pagina_id', nunca));
    if (publicadas.length) {
      await q(db().from('paginas_html').update({ estado: 'eliminada' }).eq('evento_id', eventoId).in('pagina_id', publicadas));
      await podarEliminadas(eventoId, new Set(publicadas));
    }
    const ev = await q(db().from('eventos').select('slug').eq('id', eventoId).maybeSingle()).catch(() => null);
    invalidar(ev?.slug);
  }

  async function podarEliminadas(eventoId, recientes = new Set()) {
    const fs = (await q(db().from('paginas_html').select('pagina_id, creado_en')
      .eq('evento_id', eventoId).eq('estado', 'eliminada'))) || [];
    const ultima = new Map();
    for (const f of fs) {
      const t = String(f.creado_en || '');
      if (!ultima.has(f.pagina_id) || t > ultima.get(f.pagina_id)) ultima.set(f.pagina_id, t);
    }
    const sobran = ultima.size - MAX_ELIMINADAS;
    if (sobran <= 0) return;
    const purgar = [...ultima.entries()]
      .filter(([id]) => !recientes.has(id))
      .sort((a, b) => a[1].localeCompare(b[1]))
      .slice(0, sobran)
      .map(([id]) => id);
    if (purgar.length) {
      await q(db().from('paginas_html').delete().eq('evento_id', eventoId).eq('estado', 'eliminada').in('pagina_id', purgar));
    }
  }

  /* Las páginas quitadas que se pueden recuperar. */
  async function paginasEliminadas(eventoId) {
    const ev = await leerEvento(eventoId);
    const vivas = new Set((ev.paginas || []).filter(esHtml).map(p => p.id));
    const fs = ((await q(db().from('paginas_html').select(COLS).eq('evento_id', ev.id).eq('estado', 'eliminada'))) || [])
      .filter(f => !vivas.has(f.pagina_id));
    const porPagina = new Map();
    for (const f of fs) {
      const x = porPagina.get(f.pagina_id) || { pagina_id: f.pagina_id, version: 0, versiones: 0, tiene_borrador: false, caracteres: 0, publicado_en: null };
      if (f.version == null) x.tiene_borrador = true;
      else {
        x.versiones++;
        if (Number(f.version) > x.version) { x.version = Number(f.version); x.caracteres = f.caracteres; x.publicado_en = f.creado_en || null; }
      }
      porPagina.set(f.pagina_id, x);
    }
    return { paginas: [...porPagina.values()] };
  }

  /* La deshace: la versión mayor vuelve a ser la publicada, las demás al
     historial y el borrador (si lo había) vuelve a ser borrador. La página
     vuelve al final de `paginas`. */
  async function restaurarPaginaEliminada(eventoId, paginaId, { nombre } = {}) {
    const ev = await leerEvento(eventoId);
    const paginas = Array.isArray(ev.paginas) ? ev.paginas : [];
    if (paginas.some(p => p?.id === paginaId)) throw new ErrorPagina(409, `Ya hay una página «${paginaId}» en el evento.`);
    if (paginas.length >= MAX_PAGINAS) throw new ErrorPagina(422, `El evento ya tiene ${MAX_PAGINAS} páginas, el máximo.`);
    if (paginas.filter(esHtml).length >= MAX_PAGINAS_HTML) {
      throw new ErrorPagina(422, `Ya hay ${MAX_PAGINAS_HTML} páginas hechas en HTML, el máximo.`);
    }
    const fs = await filas(ev.id, paginaId, 'eliminada');
    if (!fs.length) throw new ErrorPagina(404, 'No hay ninguna página eliminada con ese id.');
    const conVersion = fs.filter(f => f.version != null).sort((a, b) => Number(b.version) - Number(a.version));
    const borradores = fs.filter(f => f.version == null).sort((a, b) => String(b.creado_en).localeCompare(String(a.creado_en)));
    if (conVersion[0]) await q(db().from('paginas_html').update({ estado: 'publicado' }).eq('id', conVersion[0].id));
    if (conVersion.length > 1) await q(db().from('paginas_html').update({ estado: 'historial' }).in('id', conVersion.slice(1).map(f => f.id)));
    if (borradores[0]) await q(db().from('paginas_html').update({ estado: 'borrador' }).eq('id', borradores[0].id));
    if (borradores.length > 1) await q(db().from('paginas_html').delete().in('id', borradores.slice(1).map(f => f.id)));
    await podarHistorial(ev.id, paginaId);
    const version = conVersion[0] ? Number(conVersion[0].version) : 0;
    const entrada = { id: paginaId, nombre: (typeof nombre === 'string' && nombre.trim()) || 'Página recuperada', modo: 'html', version };
    await guardarPaginas(ev.id, [...paginas, entrada]);
    invalidar(ev.slug);
    return { ok: true, pagina: { id: paginaId, nombre: entrada.nombre }, version, tiene_borrador: Boolean(borradores[0]) };
  }

  /* Para `ver_landing`: las páginas html con su estado, sin HTML. */
  async function resumenPaginas(eventoId, paginas) {
    const htmls = (paginas || []).filter(esHtml);
    if (!htmls.length) return paginas;
    let fs = [];
    try {
      fs = (await q(db().from('paginas_html').select('pagina_id, estado, version, caracteres').eq('evento_id', eventoId))) || [];
    } catch { /* sin la tabla: se enseña lo que dice `paginas` */ }
    return sinHtml(paginas).map((p) => {
      if (!esHtml(p)) return p;
      const suyas = fs.filter(f => f.pagina_id === p.id);
      const pub = suyas.filter(f => f.estado === 'publicado').sort((a, b) => b.version - a.version)[0];
      const legado = htmls.find(x => x.id === p.id);
      return {
        id: p.id, nombre: p.nombre, modo: 'html', version: Number(p.version) || 0,
        ...completa(p),
        tiene_borrador: suyas.some(f => f.estado === 'borrador'),
        tiene_pendiente: suyas.some(f => f.estado === 'pendiente'),
        caracteres: pub?.caracteres ?? (heredado(legado)?.length || 0),
      };
    });
  }

  return {
    elegirPagina, estado, validar, guardarBorrador, editarBorrador, publicar, versiones, restaurar,
    descartarBorrador, vistaPrevia, borradorPorToken, publicadoPorSlug,
    solicitarPublicacion, verPendiente, confirmarPendiente, rechazarPendiente,
    retirarPaginas, borrarFilasDePaginas: retirarPaginas, paginasEliminadas, restaurarPaginaEliminada,
    resumenPaginas, podarHistorial, podarEliminadas, leerEvento,
  };
}

const porDefecto = crearServicio();

module.exports = {
  ...porDefecto,
  crearServicio, fusionarPaginasHtml, ErrorPagina, sha256,
  MAX_HTML_RESPUESTA, MAX_REEMPLAZOS, MAX_ELIMINADAS, SIGUIENTE, AVISO_FUSION, AVISO_BORRADOR_EVENTO, MENSAJE_PENDIENTE,
};
