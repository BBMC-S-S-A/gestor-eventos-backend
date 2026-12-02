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
 * Publicar exige el hash de ese borrador: lo que el usuario vio es lo que sale.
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
const SIGUIENTE = 'Pide al usuario que revise la vista previa. Publica con publicar_pagina_html (pasando hash) sólo si lo aprueba.';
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
function fusionarPaginasHtml(anteriores, nuevas) {
  const antes = Array.isArray(anteriores) ? anteriores : [];
  if (!Array.isArray(nuevas)) return { paginas: nuevas, avisos: [], borradas: [] };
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
        ...(legado ? { html: legado } : {}),
      };
    }
    return { id, nombre: typeof p.nombre === 'string' && p.nombre.trim() ? p.nombre : 'Página', modo: 'html', version: 0 };
  });

  const borradas = [...previas.keys()].filter(id => !idsNuevos.has(id));
  const error = paginas.filter(esHtml).length > MAX_PAGINAS_HTML
    ? `Máximo ${MAX_PAGINAS_HTML} páginas hechas en HTML por evento.` : null;
  return { paginas, avisos: [...avisos], borradas, ...(error ? { error } : {}) };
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
      })),
      pagina: { id: entrada.id, nombre: entrada.nombre || 'Página' },
      publicado: p ? { version: Number(p.version) || 0, caracteres: p.caracteres, publicado_en: p.creado_en || null } : null,
      borrador: b ? { caracteres: b.caracteres, guardado_en: b.creado_en, hash: b.hash } : null,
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

  function firmarVista(eventoId, paginaId, hash) {
    const { token, expira_en } = vista.firmar({ e: eventoId, p: paginaId, h: hash });
    return { url_vista_previa: vista.urlVistaPrevia(token), expira_en, token };
  }

  async function guardarBorrador(eventoId, pagina, html, { nombre, nota, via = 'panel', userId = null } = {}) {
    const ev = await leerEvento(eventoId);
    const elegido = elegirPagina(ev, pagina, { crear: true, nombre });
    const texto = typeof html === 'string' ? html : '';
    const r = revisarHtml(texto, (await datos(ev.id, { barrera: false })) || {});
    if (!r.ok) throw new ErrorPagina(422, `El HTML tiene errores y no se guardó: ${r.errores.join(' ')}`, r);

    /* La entrada en `paginas`: nueva, o con el nombre cambiado. */
    let paginas = elegido.paginas;
    let entrada = elegido.pagina;
    if (!elegido.creada && typeof nombre === 'string' && nombre.trim() && nombre !== entrada.nombre) {
      entrada = { ...entrada, nombre: nombre.trim() };
      paginas = paginas.map((p, i) => (i === elegido.indice ? entrada : p));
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

  async function publicar(eventoId, pagina, { hash, nota, via = 'panel', userId = null } = {}) {
    const ev = await leerEvento(eventoId);
    const { pagina: entrada, indice, paginas } = elegirPagina(ev, pagina);
    const b = await borradorDe(ev.id, entrada.id);
    if (!b) throw new ErrorPagina(409, 'No hay borrador que publicar: guarda uno primero.');
    if (hash != null && hash !== '') {
      const h = String(hash);
      const coincide = h === b.hash || (h.length >= 16 && b.hash.startsWith(h));
      if (!coincide) throw new ErrorPagina(409, 'El borrador cambió desde la vista previa: vuelve a revisarla y publica con el hash nuevo.', { hash_actual: b.hash });
    }

    const todas = await filas(ev.id, entrada.id);
    const anteriores = todas.filter(f => f.estado === 'publicado');
    const legado = heredado(entrada);
    const vigente = Math.max(0, Number(entrada.version) || (legado ? 1 : 0),
      ...todas.filter(f => f.estado !== 'borrador').map(f => Number(f.version) || 0));
    const nueva = vigente + 1;

    /* 1 · El borrador pasa a publicado. Desde aquí ya gana (max version). */
    await q(db().from('paginas_html').update({
      estado: 'publicado', version: nueva, via, creado_por: userId || b.creado_por || null, creado_en: ahoraIso(),
      ...(nota ? { nota } : {}),
    }).eq('id', b.id));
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
    /* 3 · Historial con tope. */
    await podarHistorial(ev.id, entrada.id);
    /* 4 · La entrada en `paginas` dice qué versión está publicada. */
    const limpia = { id: entrada.id, nombre: entrada.nombre || 'Página', modo: 'html', version: nueva };
    await guardarPaginas(ev.id, paginas.map((p, i) => (i === indice ? limpia : p)));

    const { baseFrontend } = require('./frontend.js');
    return {
      ok: true,
      pagina: { id: entrada.id },
      version: nueva,
      url_publica: `${baseFrontend()}/explorar/${ev.slug}`,
      caracteres: b.caracteres,
      hash: b.hash,
      ...(ev.estado === 'borrador' ? { aviso: AVISO_BORRADOR_EVENTO } : {}),
    };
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
    const todas = (await filas(ev.id, entrada.id)).filter(f => f.estado !== 'borrador');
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
      .find(f => f.estado !== 'borrador' && Number(f.version) === v);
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
     vale; 410 si el borrador ya no es el firmado. No mira el estado del evento:
     la vista previa sirve también para un evento en borrador. */
  async function borradorPorToken(token) {
    const d = vista.verificar(token);
    if (!d) throw new ErrorPagina(404, 'Este enlace de vista previa caducó o no es válido.');
    const ev = await q(db().from('eventos').select('id, slug, titulo, estado, paginas')
      .eq('id', d.e).is('deleted_at', null).maybeSingle());
    if (!ev) throw new ErrorPagina(404, 'Este enlace de vista previa caducó o no es válido.');
    const entrada = (ev.paginas || []).find(p => esHtml(p) && p.id === d.p);
    const b = entrada ? await borradorDe(ev.id, d.p, { conHtml: true }) : null;
    if (!b || !String(b.hash).startsWith(d.h)) throw new ErrorPagina(410, 'La vista previa ya no corresponde al borrador; pide otra.');
    return {
      evento: ev, pagina: { id: entrada.id, nombre: entrada.nombre || 'Página' }, html: b.html, hash: b.hash,
      expira_en: new Date(d.x).toISOString(),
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

  async function borrarFilasDePaginas(eventoId, ids) {
    if (!ids?.length) return;
    await q(db().from('paginas_html').delete().eq('evento_id', eventoId).in('pagina_id', ids));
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
        tiene_borrador: suyas.some(f => f.estado === 'borrador'),
        caracteres: pub?.caracteres ?? (heredado(legado)?.length || 0),
      };
    });
  }

  return {
    elegirPagina, estado, validar, guardarBorrador, editarBorrador, publicar, versiones, restaurar,
    descartarBorrador, vistaPrevia, borradorPorToken, publicadoPorSlug, borrarFilasDePaginas,
    resumenPaginas, podarHistorial, leerEvento,
  };
}

const porDefecto = crearServicio();

module.exports = {
  ...porDefecto,
  crearServicio, fusionarPaginasHtml, ErrorPagina, sha256,
  MAX_HTML_RESPUESTA, MAX_REEMPLAZOS, SIGUIENTE, AVISO_FUSION, AVISO_BORRADOR_EVENTO,
};
