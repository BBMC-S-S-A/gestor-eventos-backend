'use strict';

/* GESTEK — `GESTEK.evento`: los datos que recibe la página hecha por IA.
 *
 * UNA sola fuente para todo lo que enseña o describe la página propia:
 *   - la página pública y su refresco (`/slug/:slug/pagina-datos`),
 *   - la vista previa firmada del borrador,
 *   - la vista previa del editor,
 *   - la herramienta MCP `ver_datos_pagina`,
 *   - el prompt (`lib/promptPagina.js`).
 *
 * Antes había tres (`datosPublicos`, `datosVista` y el texto de
 * `contextoPagina`) y la IA veía unos datos y la página otros.
 *
 * Todo lo que sale de aquí llega a un iframe con `postMessage(…, '*')`, así
 * que se trata como PÚBLICO: nada de correos, códigos, QR, cupos exactos,
 * vendidos, dueño ni pasarelas. Lo comprueba una prueba de lista negra
 * (test/datosPagina.test.js).
 */

const { DESTINOS, SECCIONES } = require('./paginaHtml.js');

const MAX_AGENDA = 200;
const MAX_SPEAKERS = 100;
const MAX_EXPOSITORES = 200;
const RECORTE = { agenda: 60, speakers: 40, expositores: 60 };
const MAX_TEXTO_RECORTADO = 300;

/* La barrera de visibilidad de la página pública, la misma que aplica
   `GET /eventos/publicos/slug/:slug` a quien no es el dueño: publicado o
   cancelado (el cancelado se sirve para avisar a quien ya compró), y no
   borrado. Un borrador es 404. */
function eventoEsPublico(evento) {
  if (!evento || evento.deleted_at) return false;
  return evento.estado === 'publicado' || evento.estado === 'cancelado';
}

const txt = (v) => (v == null || v === '' ? null : String(v));
const num = (v) => (v == null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
/* Texto de TERCEROS (ponentes, expositores, sesiones propuestas): sin
   etiquetas HTML. Si la página de la IA los pinta con innerHTML, que no haya
   nada que ejecutar. Se repite hasta 5 veces (`<<b>script>` → `<script>`) y lo
   que quede con pinta de etiqueta pierde el `<`. Lineal: `[^<>]*`.
   Y sin comillas rectas (N5): una página que concatena
   `title="' + x.descripcion + '"'` dejaba inyectar atributos (`" onmouseover=…`)
   sin ningún `<`. Se cambian por las tipográficas (“ ” ’), que se leen igual
   con textContent y no cierran ningún atributo. */
const comillasTipograficas = (s) => s
  .replace(/(^|[\s([{\u2014\u2013-])"/g, '$1\u201C')
  .replace(/"/g, '\u201D')
  .replace(/'/g, '\u2019');
function textoPlano(v) {
  if (v == null || v === '') return null;
  let s = String(v);
  for (let i = 0; i < 5; i++) {
    const limpio = s.replace(/<[a-z!/?][^<>]*>/gi, '');
    if (limpio === s) break;
    s = limpio;
  }
  s = comillasTipograficas(s.replace(/<(?=[a-z!/?])/gi, '‹')).trim();
  return s === '' ? null : s;
}
const fecha = (v) => (v == null ? null : (v instanceof Date ? v.toISOString() : String(v)));

function formatoPrecio(valor, moneda) {
  try {
    return new Intl.NumberFormat('es-CO', { style: 'currency', currency: moneda || 'COP', maximumFractionDigits: 0 }).format(valor);
  } catch {
    return `${Math.round(valor).toLocaleString('es-CO')} ${moneda || ''}`.trim();
  }
}

/* Una URL absoluta y web; lo demás se descarta. Sale NORMALIZADA
   (`new URL().href`): las comillas, los espacios y `<>` van codificados
   (`%22`…), y la `'` también (`%27`), que en la ruta la URL deja pasar. Así una
   web de expositor `https://a.co/x" onfocus="…` no inyecta atributos en una
   página que la concatene. Una URL que no se puede leer se descarta. */
function urlAbs(u) {
  if (typeof u !== 'string' || !u.trim()) return null;
  const t = u.trim();
  if (!/^https?:\/\//i.test(t)) return null;
  let url;
  try { url = new URL(t); } catch { return null; }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  return url.href.replace(/'/g, '%27');
}

function redesDe(v) {
  if (!v) return [];
  const vals = Array.isArray(v) ? v : (typeof v === 'object' ? Object.values(v) : []);
  return vals.map(x => (typeof x === 'string' ? x : x?.url)).map(urlAbs).filter(Boolean).slice(0, 10);
}

function enlacesDe(links) {
  if (!links) return [];
  if (Array.isArray(links)) {
    return links.map(l => ({ tipo: txt(l?.tipo || l?.type || l?.label || 'web'), url: urlAbs(l?.url || l?.href) }))
      .filter(l => l.url).slice(0, 20);
  }
  if (typeof links === 'object') {
    return Object.entries(links).map(([tipo, url]) => ({ tipo, url: urlAbs(url) })).filter(l => l.url).slice(0, 20);
  }
  return [];
}

/* Estado de una boleta para el público. `pocas` existe en el contrato pero la
   página pública de hoy no enseña «quedan pocas», así que no se usa (no se
   inventa un criterio que la otra página no aplica). `proximamente` tampoco:
   no hay columna de inicio de venta. */
function estadoBoleta(t, ahora) {
  if (t.venta_hasta && new Date(t.venta_hasta).getTime() < ahora) return 'cerrada';
  if (t.cupo != null && (Number(t.vendidos) || 0) >= Number(t.cupo)) return 'agotada';
  return 'disponible';
}

function tipoBoleta(t) {
  if (t.crea === 'stand') return 'stand';
  if (t.crea === 'equipo') return 'equipo';
  return 'general';
}

/* El diseño PUBLICADO de cada boleta (`page_json.tema.boletas.disenos`): el
   primero que la nombra en `tipos`. Va también a la página HTML para que
   pinte cada tipo con su diseño. `null` = el diseño general. */
function conDisenos(boletas, pj) {
  const disenos = pj && typeof pj === 'object' && pj.tema && typeof pj.tema === 'object'
    && pj.tema.boletas && Array.isArray(pj.tema.boletas.disenos) ? pj.tema.boletas.disenos : [];
  return boletas.map((b) => {
    const d = disenos.find(x => x && Array.isArray(x.tipos) && x.tipos.includes(b.id));
    if (!d) return { ...b, diseno: null };
    const c = d.colores && typeof d.colores === 'object' ? d.colores : {};
    return {
      ...b,
      diseno: {
        nombre: txt(d.nombre) || null, etiqueta: txt(d.etiqueta) || null,
        estilo: d.estilo || 'heredar', radio: d.radio || 'heredar', imagen_fondo: d.imagen_fondo || null,
        colores: {
          fondo: c.fondo || null, texto: c.texto || null, borde: c.borde || null,
          acento: c.acento || null, boton: c.boton || null, boton_texto: c.boton_texto || null,
        },
      },
    };
  });
}

/* Las imágenes con nombre que el organizador subió para su página
   (`page_json.imagenes_pagina`, ver «Imágenes de la página» en el editor):
   `{ fondo: 'https://…', juice: 'https://…' }`. Sólo https y nombres cortos
   en minúsculas; la página las pide por nombre (`GESTEK.evento.imagenes.fondo`). */
const NOMBRE_IMAGEN = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const MAX_IMAGENES_PAGINA = 40;
function imagenesDePagina(pj) {
  const lista = pj && typeof pj === 'object' && Array.isArray(pj.imagenes_pagina) ? pj.imagenes_pagina : [];
  const out = {};
  for (const x of lista.slice(0, MAX_IMAGENES_PAGINA)) {
    if (!x || typeof x !== 'object') continue;
    const nombre = typeof x.nombre === 'string' ? x.nombre.trim().toLowerCase() : '';
    const url = typeof x.url === 'string' ? x.url.trim() : '';
    if (!NOMBRE_IMAGEN.test(nombre) || !/^https:\/\/[^\s"'()<>]+$/.test(url) || url.length > 2000) continue;
    if (!(nombre in out)) out[nombre] = url;
  }
  return out;
}

/* El plano (sillas, mesas, palcos) tal como lo ve quien compra: qué hay y qué
   está libre, nunca de quién es. Es lo mismo que la ruta pública /mapa. Con él
   la página puede dibujar su propio plano (2D o 3D) y mandar la silla elegida
   con `GESTEK.registrar(boleta, { espacio })`. `null` = el evento no tiene plano. */
const MAX_SILLAS = 5000;
function armarPlano(p) {
  if (!p || !Array.isArray(p.unidades) || !p.unidades.length) return null;
  const espaciosLib = require('./espacios.js');
  const precioDe = new Map((p.loc || []).map(l => [l.espacio_id, l.ticket_type_id]));
  const resumen = espaciosLib.resumenPorPadre(p.unidades);
  const at = (u, k) => (u.atributos && typeof u.atributos === 'object' && u.atributos[k] != null ? String(u.atributos[k]) : null);
  return {
    secciones: (p.espacios || []).filter(e => e.modo !== 'vendible').map(e => ({
      id: String(e.id), nombre: txt(e.nombre), tipo: e.tipo || null, padre: e.parent_id || null,
      ...(resumen.get(e.id) || { total: 0, libres: 0 }),
    })),
    sillas: p.unidades.slice(0, MAX_SILLAS).map(u => ({
      id: String(u.id), nombre: txt(u.nombre), tipo: u.tipo || null, seccion: u.parent_id || null,
      libre: Boolean(u.libre), boleta: precioDe.get(u.id) || null, capacidad: u.capacidad ?? null,
      fila: at(u, 'fila'), numero: at(u, 'numero'),
    })),
    total_sillas: p.unidades.length,
  };
}

function armarBoletas(tipos, listas, ahora) {
  const conLista = (id) => {
    if (!listas) return false;
    if (listas instanceof Map) return listas.get(id) != null;
    if (listas instanceof Set) return listas.has(id);
    return false;
  };
  return (tipos || [])
    /* El MISMO filtro que la ruta pública: activas, visibles y sin lista de
       correos (las de lista son privadas: sólo por invitación personal). */
    .filter(t => t && t.activo && t.visible_publico !== false && !conLista(t.id) && t.privada !== true)
    .sort((a, b) => (a.orden || 0) - (b.orden || 0))
    .map((t) => {
      const moneda = txt(t.currency) || 'COP';
      const base = Number(t.precio) || 0;
      const preventaViva = t.early_bird_precio != null && t.early_bird_hasta
        && new Date(t.early_bird_hasta).getTime() > ahora;
      const precio = preventaViva ? Number(t.early_bird_precio) || 0 : base;
      const estado = estadoBoleta(t, ahora);
      return {
        id: String(t.id),
        nombre: txt(t.nombre),
        descripcion: txt(t.descripcion),
        moneda,
        precio,
        precio_base: base,
        precio_formateado: precio > 0 ? formatoPrecio(precio, moneda) : 'Gratis',
        preventa_hasta: preventaViva ? fecha(t.early_bird_hasta) : null,
        venta_hasta: fecha(t.venta_hasta),
        estado,
        lista_espera: estado === 'agotada',
        tipo: tipoBoleta(t),
      };
    });
}

function armarSpeaker(p) {
  if (!p) return null;
  return {
    id: String(p.id),
    nombre: textoPlano(p.nombre),
    cargo: textoPlano(p.cargo || p.rol),
    empresa: textoPlano(p.empresa),
    foto: urlAbs(p.foto_url || p.foto),
  };
}

function armarAgenda(sesiones, speakersPorId) {
  return (sesiones || [])
    .filter(s => s && s.moderacion !== 'pendiente' && s.moderacion !== 'rechazado')
    .slice(0, MAX_AGENDA)
    .map((s) => {
      const spk = s.speaker || (s.speaker_id ? speakersPorId.get(s.speaker_id) : null);
      return {
        id: String(s.id),
        titulo: textoPlano(s.titulo),
        descripcion: textoPlano(s.descripcion),
        inicio: fecha(s.inicio),
        fin: fecha(s.fin),
        sala: textoPlano(s.sala || s.ubicacion),
        track: textoPlano(s.track),
        tipo: txt(s.tipo),
        requiere_inscripcion: Boolean(s.requiere_inscripcion),
        lleno: s.cupo != null && (Number(s.inscritos) || 0) >= Number(s.cupo),
        speaker: spk ? armarSpeaker(spk) : null,
      };
    });
}

function armarSpeakers(speakers) {
  return (speakers || []).slice(0, MAX_SPEAKERS).map((p) => {
    const bio = textoPlano(p.bio);
    return {
      ...armarSpeaker(p),
      bio_corta: bio ? (bio.length > 280 ? `${bio.slice(0, 279)}…` : bio) : null,
      redes: redesDe(p.social_links || p.redes),
    };
  });
}

function armarExpositores(fichas) {
  return (fichas || []).slice(0, MAX_EXPOSITORES).map(f => ({
    id: String(f.id),
    nombre: textoPlano(f.nombre),
    descripcion: textoPlano(f.descripcion),
    logo: urlAbs(f.logo_url || f.logo),
    stand: textoPlano(f.stand),
    categoria: textoPlano(f.categoria_negocio || f.categoria),
    sitio_web: urlAbs(f.sitio_web),
  }));
}

function armarRecompensas(recompensas) {
  return (recompensas || []).map(r => ({
    nombre: txt(r.titulo || r.nombre),
    descripcion: txt(r.descripcion),
    puntos: num(r.costo_puntos ?? r.puntos),
    imagen: urlAbs(r.imagen_url || r.imagen),
  }));
}

function destinosDe({ evento, agenda, torneos, expositores, recompensas }) {
  const pj = (evento.page_json && typeof evento.page_json === 'object') ? evento.page_json : {};
  const aplica = {
    agenda: agenda.length > 0,
    mapa: Boolean(pj.mapa) || (evento.lat != null && evento.lng != null),
    'mi-entrada': true,
    rueda: Boolean(evento.networking_activo),
    'rueda-inscribirse': Boolean(evento.networking_activo),
    ranking: torneos.length > 0 || recompensas.length > 0,
    legal: true,
    torneos: torneos.length > 0,
    networking: expositores.length > 0,
    conectar: Boolean(pj.tarjeta_contacto),
    /* Siempre: la barra de una landing a pantalla completa la dibuja la
       página, y estos son sus dos botones de GESTEK. `explorar` sólo se
       enseña si `GESTEK.contexto.desde_explorador` (lo decide la página). */
    explorar: true,
    panel: true,
  };
  return DESTINOS.filter(d => aplica[d]);
}

function recortarTexto(v) {
  if (typeof v !== 'string' || v.length <= MAX_TEXTO_RECORTADO) return v;
  return `${v.slice(0, MAX_TEXTO_RECORTADO - 1)}…`;
}
function recortarTextos(x) {
  if (Array.isArray(x)) return x.map(recortarTextos);
  if (x && typeof x === 'object') {
    const o = {};
    for (const [k, v] of Object.entries(x)) {
      o[k] = typeof v === 'string' && !/^(url|url_publica|portada|foto|logo|imagen|sitio_web)$/.test(k) ? recortarTexto(v) : recortarTextos(v);
    }
    return o;
  }
  return x;
}

/* Pura: de las filas leídas a `GESTEK.evento` (contrato 1.2). Es la que se
   prueba sin base.
 *
 * filas = { evento, organizador?, tipos, listas?, sesiones, speakers,
 *           expositores, recompensas, torneos, frontend?, ahora? } */
function armarDatosPagina(filas, { secciones, recortar = false } = {}) {
  const f = filas || {};
  const ev = f.evento || {};
  const ahora = f.ahora != null ? new Date(f.ahora).getTime() : Date.now();
  const base = String(f.frontend || '').replace(/\/+$/, '');
  const org = f.organizador || ev.organizador || {};
  const marca = (ev.branding && typeof ev.branding === 'object') ? ev.branding : {};

  const speakersCrudos = f.speakers || [];
  const porId = new Map(speakersCrudos.map(p => [p.id, p]));
  const boletas = conDisenos(armarBoletas(f.tipos, f.listas, ahora), ev.page_json);
  let agenda = armarAgenda(f.sesiones, porId);
  let speakers = armarSpeakers(speakersCrudos);
  let expositores = armarExpositores(f.expositores);
  const recompensas = armarRecompensas(f.recompensas);
  const torneos = (f.torneos || []).map(t => ({ id: String(t.id), nombre: txt(t.nombre), estado: txt(t.estado) }));

  const destinos = destinosDe({ evento: ev, agenda, torneos, expositores, recompensas });
  const totales = { agenda: agenda.length, speakers: speakers.length, expositores: expositores.length };
  if (recortar) {
    agenda = agenda.slice(0, RECORTE.agenda);
    speakers = speakers.slice(0, RECORTE.speakers);
    expositores = expositores.slice(0, RECORTE.expositores);
  }

  let out = {
    id: String(ev.id || ''),
    slug: txt(ev.slug),
    titulo: txt(ev.titulo),
    descripcion: txt(ev.descripcion),
    url_publica: ev.slug ? `${base}/explorar/${ev.slug}` : null,
    fecha_inicio: fecha(ev.fecha_inicio),
    fecha_fin: fecha(ev.fecha_fin),
    timezone: txt(ev.timezone) || 'America/Bogota',
    modalidad: txt(ev.modalidad),
    lugar: txt(ev.location_nombre),
    direccion: txt(ev.location_direccion),
    lat: num(ev.lat),
    lng: num(ev.lng),
    edad_minima: num(ev.edad_minima),
    cancelado: ev.estado === 'cancelado',
    portada: urlAbs(ev.cover_url),
    imagenes: imagenesDePagina(ev.page_json),
    plano: armarPlano(f.plano),
    galeria: (Array.isArray(ev.gallery) ? ev.gallery : []).map(g => urlAbs(typeof g === 'string' ? g : g?.url)).filter(Boolean).slice(0, 30),
    marca: {
      color_primario: txt(marca.primary || marca.color_primario),
      color_secundario: txt(marca.accent || marca.secondary || marca.color_secundario),
      logo: urlAbs(marca.logo_url || marca.logo),
    },
    organizador: {
      nombre: txt(org.nombre),
      empresa: txt(org.empresa),
      logo: urlAbs(org.empresa_logo_url || org.logo),
    },
    enlaces: enlacesDe(ev.links),
    boletas,
    agenda,
    speakers,
    expositores,
    recompensas,
    torneos,
    destinos,
  };

  if (Array.isArray(secciones) && secciones.length) {
    const quiero = new Set(secciones.filter(s => SECCIONES.includes(s)));
    for (const s of SECCIONES) {
      if (s === 'evento') continue;
      if (!quiero.has(s)) delete out[s];
    }
  }
  if (recortar && out.plano && out.plano.sillas.length > 60) {
    out.plano = { ...out.plano, sillas: out.plano.sillas.slice(0, 60), sillas_recortadas: true };
  }
  if (recortar) {
    out = recortarTextos(out);
    out.totales = totales;
  }
  return out;
}

/* Lee por la fachada (Supabase o MySQL) y arma. Con `barrera` (la página
   pública) un evento que no es público devuelve null y la ruta responde 404. */
async function datosPagina(eventoId, { barrera = true, secciones, recortar = false, porSlug = false } = {}) {
  const supabase = require('./supabase.js');
  const { listasDeEntrada } = require('./accesoEntrada.js');
  const { baseFrontend } = require('./frontend.js');
  const { COLS_DIRECTORIO } = require('./expositores.js');

  let q = supabase.from('eventos').select(`id, slug, titulo, descripcion, cover_url, gallery, modalidad,
           fecha_inicio, fecha_fin, timezone, location_nombre, location_direccion, lat, lng, links,
           edad_minima, estado, deleted_at, branding, page_json, owner_id, networking_activo,
           organizador:profiles!owner_id(nombre, empresa, empresa_logo_url)`);
  q = porSlug ? q.eq('slug', eventoId) : q.eq('id', eventoId);
  const { data: evento, error } = await q.is('deleted_at', null).maybeSingle();
  if (error) throw new Error(error.message);
  if (!evento) return null;
  if (barrera && !eventoEsPublico(evento)) return null;

  const quiere = (s) => !Array.isArray(secciones) || !secciones.length || secciones.includes(s);

  let tipos = [];
  let listas = new Map();
  if (quiere('boletas')) {
    const r = await supabase.from('ticket_types')
      .select('id, nombre, descripcion, precio, currency, cupo, vendidos, early_bird_precio, early_bird_hasta, venta_hasta, orden, activo, visible_publico, crea')
      .eq('evento_id', evento.id).order('orden', { ascending: true });
    if (r.error) throw new Error(r.error.message);
    tipos = r.data || [];
    try { listas = await listasDeEntrada(tipos.map(t => t.id)); } catch { /* sin listas: ninguna es privada por lista */ }
  }

  let speakers = [];
  if (quiere('speakers') || quiere('agenda')) {
    const r = await supabase.from('speakers').select('*').eq('evento_id', evento.id).order('orden', { ascending: true });
    speakers = r.error ? [] : (r.data || []);
  }
  /* La agenda y los destinos se calculan siempre (los destinos dependen de
     ellos), aunque la sección no se devuelva. */
  const ses = await supabase.from('agenda_sessions')
    .select('id, titulo, descripcion, tipo, inicio, fin, ubicacion, track, cupo, inscritos, requiere_inscripcion, speaker_id, moderacion')
    .eq('evento_id', evento.id).order('inicio', { ascending: true }).limit(MAX_AGENDA + 50);
  const sesiones = ses.error ? [] : (ses.data || []);

  const exp = await supabase.from('networking_expositores').select(COLS_DIRECTORIO)
    .eq('evento_id', evento.id).eq('activo', true).eq('estado_ficha', 'completa')
    .order('orden', { ascending: true }).limit(MAX_EXPOSITORES);
  const expositores = exp.error ? [] : (exp.data || []);

  let recompensas = [];
  try { recompensas = await require('./saldoTicket.js').recompensasDisponibles(evento.owner_id, evento.id); } catch { recompensas = []; }

  const tor = await supabase.from('torneos').select('id, nombre, estado').eq('evento_id', evento.id).order('orden', { ascending: true });
  const torneos = tor.error ? [] : (tor.data || []);

  /* El plano: si alguna lectura falla, no hay plano (mejor que enseñarlo todo libre). */
  let plano = null;
  try {
    const esp = await supabase.from('espacios').select(require('./espacios.js').COLUMNAS)
      .eq('evento_id', evento.id).order('orden', { ascending: true });
    if (!esp.error && esp.data && esp.data.length) {
      const resv = await supabase.from('espacio_reservas').select('espacio_id, estado, expira_at')
        .eq('evento_id', evento.id).in('estado', ['retenido', 'vendido']);
      if (!resv.error) {
        const unidades = require('./espacios.js').mapaPublico({ espacios: esp.data, reservas: resv.data || [] });
        const loc = unidades.length
          ? await supabase.from('ticket_type_espacios').select('ticket_type_id, espacio_id').in('espacio_id', unidades.map(u => u.id))
          : { data: [] };
        if (!loc.error) plano = { espacios: esp.data, unidades, loc: loc.data || [] };
      }
    }
  } catch { plano = null; }

  return armarDatosPagina({
    evento, organizador: evento.organizador, tipos, listas, sesiones, speakers, expositores,
    recompensas, torneos, plano, frontend: baseFrontend(),
  }, { secciones, recortar });
}

/* ── Caché en memoria por slug (M4) ──────────────────────────────────────
 *
 * Cada `GESTEK.datos()` de cada visitante acaba en `/slug/:slug/pagina-datos`,
 * y cada petición son unas 8 consultas. Una página con `setInterval(datos, 10)`
 * en un recinto lleno tumbaba la base. Aquí se guarda la PROMESA 15 s: las
 * peticiones que llegan a la vez comparten una sola lectura. Se invalida al
 * guardar o publicar la página y al editar el evento; lo demás (boletas que
 * se venden, sesiones que se llenan) tarda como mucho 15 s en verse. */
const CACHE_MS = 15 * 1000;
const MAX_CACHE = 500;
const cache = new Map();

/* Las secciones pedidas, CANÓNICAS: sólo las válidas, sin repetir y en el
   orden de SECCIONES. Sin ninguna válida, `undefined` (= todas). Así la clave
   de la caché no se puede multiplicar permutando o repitiendo
   `?secciones=boletas,boletas,agenda…` (fallaba siempre y echaba a las
   entradas buenas): como mucho hay 2^7 claves por slug. Acepta lista o texto
   separado por comas. */
function normalizarSecciones(secciones) {
  if (secciones == null) return undefined;
  const lista = Array.isArray(secciones) ? secciones : String(secciones).split(',');
  const quiero = new Set(lista.map(x => String(x).trim()));
  const out = SECCIONES.filter(s => quiero.has(s));
  return out.length ? out : undefined;
}

function datosPaginaCacheada(slug, { secciones: pedidas } = {}) {
  const secciones = normalizarSecciones(pedidas);
  const clave = `${slug}|${secciones ? secciones.join(',') : ''}`;
  const ahora = Date.now();
  const hit = cache.get(clave);
  if (hit && hit.hasta > ahora) return hit.promesa;
  const promesa = datosPagina(slug, { barrera: true, porSlug: true, secciones });
  const entrada = { hasta: ahora + CACHE_MS, promesa };
  cache.delete(clave);
  cache.set(clave, entrada);
  promesa.catch(() => { if (cache.get(clave) === entrada) cache.delete(clave); });
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  return promesa;
}

/* Sin slug, se vacía entera. */
function invalidarDatosPagina(slug) {
  if (slug == null) { cache.clear(); return; }
  for (const k of [...cache.keys()]) if (k.startsWith(`${slug}|`)) cache.delete(k);
}

module.exports = {
  imagenesDePagina, armarDatosPagina, datosPagina, datosPaginaCacheada, invalidarDatosPagina, normalizarSecciones, textoPlano, urlAbs, CACHE_MS, eventoEsPublico, formatoPrecio, MAX_AGENDA, MAX_SPEAKERS, MAX_EXPOSITORES };
