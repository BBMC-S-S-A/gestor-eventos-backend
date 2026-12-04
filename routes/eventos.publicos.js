const { puedeRegistrarEntrada, puedeObtenerEntrada, listasDeEntrada, identidadDeEntrada, resolverEnlaceEntrada, resolverInvitaciones } = require('../lib/accesoEntrada.js');
const express = require('express');
const { esSoporteDeEventos } = require('../lib/soporteEventos.js');
const crypto = require('crypto');
const supabase = require('../lib/supabase.js');
const {
  cabecerasPagina, inyectarPuente, documentoVistaPrevia, sinHtml,
  VERSION_PUENTE, ACCIONES, DESTINOS, EVENTOS_HOST, SECCIONES, SANDBOX, CDN_PERMITIDOS, MARCOS_PERMITIDOS, MAX_URL_EXTERNA,
} = require('../lib/paginaHtml.js');
const { datosPagina, datosPaginaCacheada, eventoEsPublico, normalizarSecciones } = require('../lib/datosPagina.js');
const paginaHtmlServicio = require('../lib/paginaHtmlServicio.js');
const { baseFrontend } = require('../lib/frontend.js');
/* Los mismos orígenes que CORS (incluye los de desarrollo): son los únicos
   que pueden meter la página propia en un iframe. */
const { ALLOWED_ORIGINS } = require('../config/security.js');
const contadores = require('../lib/contadores.js');
const { precioDeCompra, consumirPromocion } = require('../lib/precioTicket.js');
const { enlaceBoleta } = require('../lib/enlacePublico.js');
const { ocupacion, zonasDelEvento, agendaPorZona } = require('../lib/aforoZonas.js');
const { saldoDeTicket, recompensasDisponibles } = require('../lib/saldoTicket.js');
const { verifySupabaseJWTOptional } = require('../middleware/auth.js');
const { memoriaCorta } = require('../lib/memoriaCorta.js');
const { tieneDuracion, textoDuracion, venceEl } = require('../lib/vigenciaDuracion.js');
const { signTicketQR, verifyTicketQR } = require('../lib/qr.js');
const { leerEscaneo } = require('../lib/leerEscaneo.js');
const { emitirPuestos, modoDelTipo } = require('../lib/emitirPuestos.js');
const { boletaQueYaTenia } = require('../lib/yaEstabaRegistrado.js');
const { tramoPedido, datosDelTramo, filtrarPorTexto } = require('../lib/tramoDeLista.js');
const { tarjetaPublica, camposElegidos } = require('../lib/tarjetaContacto.js');
const geometria = require('../lib/geometriaDelPlano.js');
const rolDeBoleta = require('../lib/rolDeBoleta.js');
const { anotarConstancia } = require('../lib/constanciaLegal.js');
const { notificar } = require('../lib/notificar.js');
const { verifyTurnstile } = require('../lib/turnstile.js');
const verificarBoleta = require('../lib/verificarBoleta.js');
const espaciosLib = require('../lib/espacios.js');
const sillaDeLaCompra = require('../lib/sillaDeLaCompra.js');
const { personasDeEspacio } = require('../lib/cuantasPersonas.js');
const { enviarEmailEvento } = require('../lib/emailPlantillas.js');
/* `COLUMNAS_CAMPO` y no una lista escrita a mano: las dos consultas de abajo
   tenían su propia copia recortada, y por eso `grupo`, `ayuda` y `buscable` se
   guardaban, se editaban en el panel… y no llegaban nunca a la página pública.
   El servidor es la autoridad, pero sólo si sirve lo que guarda. */
const { validarFormulario, normalizarRespuestas, COLUMNAS_CAMPO, camposDelEvento } = require('../lib/formularioCampos.js');
const { bucketDe, formatosDe, rutaNueva, MAX_BYTES } = require('../lib/archivoDeFormulario.js');
const { avisarExpositorSiAplica } = require('../lib/avisoExpositor.js');
const { validarOferta, consumirOferta, devolverOferta, hayCupoLibre } = require('../lib/waitlistOferta.js');
const { ESTADOS_EN_AGENDA, armarAgenda, resumenDeAgenda } = require('../lib/agendaDeMesa.js');
const { prellenarFicha, porEtiqueta, prellenar } = require('../lib/heredarRespuestas.js');
const { loQueYaContesto } = require('../lib/loQueYaContesto.js');
const { limpiarOrigen } = require('../lib/origenDeRegistro.js');
const { conSitio } = require('../lib/eventoSitio.js');
const { sinBorradores: sinBorradoresDeTema } = require('../lib/temaServicio.js');
const casoExito = require('../lib/casoExito.js');
const { bloqueDeSeccion } = require('../lib/bloquesLanding.js');
const {
  COLS_TARJETA, COLS_DIRECTORIO, CAMPOS_EDITABLES_EXPOSITOR, conZona,
} = require('../lib/expositores.js');
const { authLimiter, vistaBorradorLimiter, paginaPublicaLimiter, paginaDatosLimiter } = require('../config/security.js');
const { hashDocumento, emparejar } = require('../lib/padronPrevio.js');
const { conZonas } = require('../lib/zonasTabla.js');
const miRegistro = require('../lib/miRegistroAnterior.js');
const { generarCodigo } = require('../lib/codigos.js');
/* Fugas de las rutas públicas (D-01, D-02, D-04, D-08): limitadores que
   cuentan lo que se tantea, la lista blanca de `page_json` y las respuestas
   del formulario tapadas en la boleta. */
const { enumLimiter, ticketLimiter } = require('../config/security.js');
const { pageJsonPublico } = require('../lib/pageJsonPublico.js');
const { respuestasPublicas, sinDatosSensibles, esSensible } = require('../lib/respuestasPublicas.js');

/* El slug de las rutas que llevan `enumLimiter`, normalizado ANTES del
   limitador (D-01): sin espacios y en minúsculas, como lo cuenta su clave. Un
   slug que no puede existir (`lib/slug.js` sólo genera `[a-z0-9-]`) responde
   404 sin tocar la base ni gastar cupo: con una intercalación PAD SPACE,
   `slug%20`, `slug%20%20`… encontrarían el mismo evento. */
const SLUG_VALIDO = /^[a-z0-9-]+$/;
function slugPublico(req, res, next) {
  const slug = String(req.params?.slug || '').trim().toLowerCase();
  if (!SLUG_VALIDO.test(slug)) return res.status(404).json({ error: 'Evento no encontrado.' });
  req.params.slug = slug;
  next();
}
const { sesionEsDelCorreo, tocaReenviar, respuestaYaEstaba } = require('../lib/yaEstabaRegistrado.js');

function clientIp(req) {
  return (req.headers['x-forwarded-for']?.split(',')[0] || req.socket?.remoteAddress || '').trim();
}

/* Un fallo de la base no se le cuenta al público (D-12): con la capa de MySQL
   (`core/db/postgrest.js`) el mensaje puede traer SQL, tablas y columnas. Se
   anota entero en el log con una referencia corta, y la respuesta lleva sólo
   esa referencia, que es lo que hace falta para encontrarlo después. */
function errorInterno(res, err, donde = 'publicos') {
  const ref = crypto.randomBytes(4).toString('hex');
  console.error(`[${donde}] ref=${ref}:`, err?.message || err);
  return res.status(500).json({ error: 'Algo falló de nuestro lado. Intenta de nuevo en un momento.', ref });
}

function visitorHash(req) {
  const ip = (req.headers['x-forwarded-for']?.split(',')[0] || req.socket.remoteAddress || '').trim();
  const ua = req.headers['user-agent'] || '';
  const day = new Date().toISOString().slice(0, 10);
  return crypto.createHash('sha256').update(`${ip}::${ua}::${day}`).digest('hex').slice(0, 24);
}

function classifySource(referrer) {
  if (!referrer) return 'direct';
  const r = referrer.toLowerCase();
  if (/google|bing|duckduckgo|yandex/.test(r)) return 'search';
  if (/instagram|facebook|x\.com|twitter|tiktok|linkedin|whatsapp|telegram|youtube/.test(r)) return 'social';
  if (/mail|gmail|outlook/.test(r)) return 'email';
  return 'otro';
}

const router = express.Router();

/* La página pública del evento: se abre sin cuenta, que es el punto de un
   evento. Las rutas de aquí que sí tocan datos de una persona se autentican
   por el código de su boleta, no por sesión. Declarado en bloque porque el
   motivo es el mismo para todas. */
router.use(require('../core/permisos').publica('Página pública del evento: se abre sin cuenta; lo que toca datos de una persona va por el código de su boleta.'));
router.use(verifySupabaseJWTOptional);

/* GET /eventos/publicos — listado de eventos publicados vigentes (para /explorar) */
router.get('/', async (req, res) => {
  const { q, categoria, ciudad } = req.query;
  /* La misma aritmetica sin red que tenian las demas listas, y esta es la MAS
     expuesta: se abre sin cuenta, asi que cualquiera puede mandar `page=abc` o
     `limit=100000`. Lo primero esta MEDIDO contra produccion: responde 200 con
     la lista vacia, o sea que la pagina de explorar decia «no hay eventos»
     habiendo siete. No se cae; miente, que es peor.
     Se conservan las 24 por defecto, que es lo que pinta la cuadricula. */
  const tramo = tramoPedido(req.query, { porDefecto: 24, tope: 60 });
  const ahora = new Date().toISOString();

  let query = supabase
    .from('eventos')
    .select(
      `id, slug, titulo, descripcion, cover_url, gallery, modalidad,
       fecha_inicio, fecha_fin, location_nombre, location_direccion,
       currency, modo_publico, url_externa,
       categoria:categorias(slug, nombre),
       organizador:profiles!owner_id(nombre, handle, avatar_url, empresa, branding, empresa_logo_url)`,
      { count: 'exact' }
    )
    .eq('estado', 'publicado')
    .is('deleted_at', null)
    .or(`fecha_fin.gte.${ahora},and(fecha_fin.is.null,fecha_inicio.gte.${ahora})`)
    .order('fecha_inicio', { ascending: true })
    .range(tramo.desde, tramo.hasta);

  /* Por palabras: quien busca «summit tech» no sabe en que orden lo escribio
     quien organiza, y hasta ahora no encontraba «TechNova Summit». */
  query = filtrarPorTexto(query, q, ['titulo']);
  query = filtrarPorTexto(query, ciudad, ['location_nombre']);
  if (categoria) {
    const { data: cat } = await supabase.from('categorias').select('id').eq('slug', categoria).maybeSingle();
    if (cat) query = query.eq('categoria_id', cat.id);
  }

  const { data, error, count } = await query;
  if (error) return errorInterno(res, error);
  res.json({ eventos: data, ...datosDelTramo(tramo, count) });
});


/* ── Casos de éxito ───────────────────────────────────────────────────────
   Vitrina pública de eventos terminados, con cifras AGREGADAS y anónimas.
   Las boletas se piden sin datos de la persona: sólo lo que se cuenta. */
const COLS_CASO = `id, slug, titulo, descripcion, cover_url, gallery, fecha_inicio, fecha_fin,
  location_nombre, location_direccion, estado, timezone, branding, paginas, page_json,
  categoria:categorias(nombre)`;

async function contar(tabla, eventoId) {
  const { count, error } = await supabase.from(tabla)
    .select('id', { count: 'exact', head: true }).eq('evento_id', eventoId);
  if (error) throw new Error(error.message);
  return count || 0;
}

/* Boletas por tramos: el tope por consulta es de mil filas. */
async function boletasDelCaso(eventoId) {
  const todas = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await supabase.from('tickets')
      .select('estado, checked_in_at, primer_ingreso_at, precio_pagado, ticket_type_id')
      .eq('evento_id', eventoId).range(desde, desde + 999);
    if (error) throw new Error(error.message);
    todas.push(...(data || []));
    if (!data || data.length < 1000) break;
  }
  return todas;
}

async function metricasDelCaso(evento) {
  const caso = casoExito.casoDe(evento);
  const [tickets, tiposR, cuenta] = await Promise.all([
    boletasDelCaso(evento.id),
    supabase.from('ticket_types').select('id, activo').eq('evento_id', evento.id),
    Promise.all(['agenda_sessions', 'speakers', 'networking_expositores', 'torneos', 'networking_citas', 'event_form_fields']
      .map(t => contar(t, evento.id))),
  ]);
  if (tiposR.error) throw new Error(tiposR.error.message);
  const tipos = (tiposR.data || []).filter(t => t.activo !== false);
  const ids = (tiposR.data || []).map(t => t.id);
  let invitaciones = 0;
  if (ids.length) {
    const { count, error } = await supabase.from('acceso_tipos_boleta')
      .select('ticket_type_id', { count: 'exact', head: true }).in('ticket_type_id', ids);
    if (error) throw new Error(error.message);
    invitaciones = count || 0;
  }
  const [actividades, speakers, expositores, torneos, rueda, campos] = cuenta;
  const conteos = {
    tipos_boleta: tipos.length, actividades, speakers, expositores, torneos, rueda,
    invitaciones, campos_formulario: campos,
  };
  const metricas = casoExito.agregarMetricas({
    tickets, conteos, zona: evento.timezone, mostrarIngresos: caso.mostrar_ingresos === true,
  });
  return { metricas, conteos };
}

/* GET /eventos/publicos/casos — tarjetas del listado */
router.get('/casos', async (req, res) => {
  const { data: livianos, error } = await supabase
    .from('eventos').select('id, estado, fecha_inicio, fecha_fin, page_json->caso_exito')
    .is('deleted_at', null);
  if (error) return errorInterno(res, error);

  const ahora = new Date();
  /* La única marca de curación es `publicado` (sólo soporte la cambia). Esta
     lista es la de /casos Y la de las piezas del inicio: no hay otra. */
  const elegibles = casoExito.ordenarCasos((livianos || [])
    .filter(e => e.caso_exito?.publicado === true
      && casoExito.eventoTerminado(e, ahora)));
  const ids = elegibles.map(e => e.id);
  if (!ids.length) {
    res.set('Cache-Control', 'public, max-age=300');
    return res.json({ casos: [] });
  }

  try {
    const { data: eventos, error: errEv } = await supabase
      .from('eventos').select(COLS_CASO).in('id', ids);
    if (errEv) throw new Error(errEv.message);

    const casos = [];
    for (const raw of eventos || []) {
      const evento = conSitio(raw);
      if (!casoExito.estaPublicado(evento, ahora)) continue;
      const { metricas } = await metricasDelCaso(evento);
      const caso = casoExito.casoDe(evento);
      casos.push({
        id: evento.id,
        slug: evento.slug,
        titulo: caso.titulo || evento.titulo,
        cover_url: evento.cover_url || null,
        fecha_inicio: evento.fecha_inicio,
        ciudad: casoExito.ciudadDe(evento),
        location_nombre: evento.location_nombre || null,
        categoria: evento.categoria?.nombre || null,
        cifras: casoExito.cifrasDeTarjeta(metricas, caso.cifras),
      });
    }
    const pos = new Map(ids.map((id, i) => [id, i]));
    casos.sort((a, b) => pos.get(a.id) - pos.get(b.id));
    res.set('Cache-Control', 'public, max-age=300');
    res.json({ casos: casos.map(({ id, ...resto }) => resto) });
  } catch (e) {
    errorInterno(res, e);
  }
});

/* GET /eventos/publicos/casos/:slug — el caso completo */
router.get('/casos/:slug', async (req, res) => {
  try {
    const { data: raw, error } = await supabase
      .from('eventos').select(COLS_CASO).eq('slug', req.params.slug).is('deleted_at', null).maybeSingle();
    if (error) throw new Error(error.message);
    const evento = raw ? conSitio(raw) : null;
    if (!evento || !casoExito.estaPublicado(evento, new Date())) {
      return res.status(404).json({ error: 'Caso no encontrado.' });
    }

    const { metricas, conteos } = await metricasDelCaso(evento);
    const caso = casoExito.casoDe(evento);
    const marca = evento.page_json?.branding || {};
    res.set('Cache-Control', 'public, max-age=300');
    res.json({
      evento: {
        slug: evento.slug,
        titulo: evento.titulo,
        descripcion: evento.descripcion || '',
        cover_url: evento.cover_url || null,
        gallery: Array.isArray(evento.gallery) ? evento.gallery : [],
        branding: {
          primary: marca.primary || null, bg: marca.bg || null,
          accent: marca.accent || null, logo_url: marca.logo_url || null,
        },
        fecha_inicio: evento.fecha_inicio,
        fecha_fin: evento.fecha_fin,
        ciudad: casoExito.ciudadDe(evento),
        lugar: evento.location_nombre || null,
        categoria: evento.categoria?.nombre || null,
        redes: casoExito.redesDe(evento.paginas),
      },
      caso: {
        titulo: caso.titulo || evento.titulo,
        resumen: caso.resumen || '',
        testimonio: caso.testimonio || '',
        testimonio_autor: caso.testimonio_autor || '',
        destacar: Array.isArray(caso.destacar) ? caso.destacar : [],
        necesidad: caso.necesidad || '',
        ayuda: Array.isArray(caso.ayuda) ? caso.ayuda : [],
        cifras: Array.isArray(caso.cifras) ? caso.cifras : [],
        secciones: Array.isArray(caso.secciones) ? caso.secciones : [],
      },
      metricas,
      funciones_usadas: casoExito.funcionesUsadas({ metricas, conteos, page_json: evento.page_json }),
    });
  } catch (e) {
    errorInterno(res, e);
  }
});


/* GET /eventos/publicos/ticket/:codigo
   Incluye `respuestas` (del formulario personalizado, si ya se llenaron) y
   `evento.campos_formulario` (para saber qué preguntas hacen falta).

   `fecha_fin` y `page_json` se añadieron después, porque su ausencia rompía
   dos cosas en la página de la boleta sin dar ningún error:

   - Sin `fecha_fin`, el enlace «Añadir a Google Calendar» caía a su respaldo
     de dos horas. En un evento de dos días el asistente se guardaba una cita
     de 9 a 11 de la mañana del primer día. Importa más de lo que parece: al
     dejar los recordatorios en manos del calendario, esa cita es el único
     aviso que recibe.
   - Sin `page_json`, la escarapela digital se pintaba siempre con el diseño
     por defecto. El organizador la configura en Asistentes → Tarjeta, la
     previsualiza, la guarda… y el asistente nunca veía su marca ni su logo,
     ni en pantalla ni en la versión impresa. */
/* GET /eventos/publicos/verificar/:codigo — «¿esta boleta es real?»
 *
 * Para quien está a punto de COMPRARLE una entrada a otra persona. La reventa
 * ocurre fuera de GESTEK —el dinero no pasa por aquí— y lo único que la
 * plataforma asegura es que la boleta existe, es de este evento, es de este
 * sitio, no se ha usado y no está anulada.
 *
 * ── Es una superficie distinta de `/ticket/:codigo`, y a propósito ─────
 *
 * En GESTEK el código de la boleta ES la credencial: `/ticket/:codigo` devuelve
 * la entrada entera con su `qr_token`. Mandar aquí a quien va a comprar sería
 * regalarle la boleta: confirmaría que es real quedándose con ella.
 *
 * Ésta dice lo justo para confiar y nada que sirva para entrar. Ver
 * `lib/verificarBoleta.js` para qué se omite y por qué.
 *
 * Lleva `authLimiter` porque contesta sobre la existencia de un código: sin
 * límite, probar códigos hasta dar con uno bueno es cuestión de tiempo.
 */
router.get('/verificar/:codigo', authLimiter, async (req, res) => {
  const codigo = String(req.params.codigo || '').trim().toUpperCase().replace(/\s+/g, '');
  /* Un código corto no se busca: es un tanteo, y contestar «no existe» a algo
     que no puede existir gasta base por nada. */
  if (codigo.length < 4) return res.json(verificarBoleta.respuestaPublica({ ticket: null }));

  const { data: ticket, error } = await supabase
    .from('tickets')
    /* `id` se pide para poder buscar su sitio, y NO se devuelve: ver
       `respuestaPublica`. Es una llave más y no hace falta para confiar. */
    .select(`id, codigo, estado, guest_nombre, ticket_type_id,
             tipo:ticket_types!ticket_type_id(nombre, precio),
             evento:eventos!evento_id(titulo, fecha_inicio, location_nombre, estado, deleted_at)`)
    .eq('codigo', codigo).maybeSingle();
  /* El error se mira: sin esto, una consulta fallida diría «no encontramos esta
     boleta» sobre una entrada perfectamente válida, y quien está comprando se
     echaría atrás por un fallo nuestro. */
  if (error) return res.status(500).json({ error: 'No pudimos comprobarla ahora. Intenta de nuevo.' });

  /* Un evento borrado se trata como si la boleta no existiera: enseñar el
     título de algo que ya no está sólo confunde. */
  if (!ticket || ticket.evento?.deleted_at) {
    return res.json(verificarBoleta.respuestaPublica({ ticket: null }));
  }

  /* El sitio, si el evento vende por plano. Es la mitad de lo que se compra en
     un concierto y lo que hay que poder cotejar con lo que dijo el vendedor. */
  let espacio = null;
  const { data: reserva } = await supabase
    .from('espacio_reservas')
    .select('espacio:espacios!espacio_id(nombre)')
    .eq('ticket_id', ticket.id).eq('estado', 'vendido').maybeSingle();
  if (reserva?.espacio) espacio = reserva.espacio;

  res.json(verificarBoleta.respuestaPublica({
    ticket, evento: ticket.evento, tipo: ticket.tipo, espacio,
    esGratis: Number(ticket.tipo?.precio || 0) === 0,
  }));
});

/* `ticketLimiter` (D-08): cuenta los códigos que no existen —lo que se
   tantea—, no las boletas que se abren; en la puerta de un evento cientos de
   asistentes salen por la misma IP. */
router.get('/ticket/:codigo', ticketLimiter, async (req, res) => {
  const codigo = req.params.codigo.toUpperCase().trim();
  if (!codigo || codigo.length < 4) return res.status(400).json({ error: 'Código inválido.' });

  /* `crea` (0093) dice si esta boleta trae un stand o un equipo detrás, y con
     eso la página ofrece el enlace al portal que toque.

     Con reintento sin esa columna, y no por costumbre: esta es la página donde
     alguien mira su entrada en la puerta del evento. Si la base de un
     despliegue no tiene la 0093, el select falla ENTERO y lo que se rompe no es
     un enlace de más: es la boleta. */
  /* `tipo.precio` viaja para poder distinguir dos cosas que se ven iguales en
     pantalla: una reserva gratuita legítimamente «apartada», y una compra cuyo
     pago no se completó. La segunda tiene que enterarse ANTES de plantarse en
     la puerta, y sin el precio no hay forma de saber cuál es cuál. */
  const COLS = (extra, extraBoleta) => `
      id, codigo, qr_token, estado, precio_pagado, created_at, checked_in_at, respuestas,
      guest_nombre, guest_email, user_id${extraBoleta},
      tipo:ticket_types!ticket_type_id(nombre, descripcion, precio, currency, es_expositor${extra}),
      evento:eventos!evento_id(id, slug, titulo, fecha_inicio, fecha_fin, location_nombre, cover_url, page_json,
                               modalidad, url_virtual, timezone)
    `;

  /* Las columnas de más, de la más completa a la más vieja.
   *
   * Esto era un `if` con un reintento para `crea`. Al añadir `instrucciones`
   * (0121) haría falta otro `if` anidado, y al siguiente otro: tres escaleras
   * de `if` para lo mismo es como se acaba con una rama que nadie prueba.
   *
   * En lista, añadir una columna nueva es poner una línea arriba. Y el último
   * intento no lleva ninguna, así que una base sin ninguna de las dos sigue
   * enseñando la boleta — que es lo único que no puede fallar aquí: ésta es la
   * página que alguien abre en la puerta del evento. */
  const EXTRAS = [', crea, instrucciones, vigencia_cantidad, vigencia_unidad', ', crea, instrucciones', ', crea', ''];
  /* Lo mismo para las columnas de la BOLETA. La tarjeta de contacto (0133) es
     opcional: si la base no la tiene, la boleta se enseña igual y la sección de
     la tarjeta no sale. Esta página es la que alguien abre en la puerta del
     evento; que falte una migración no puede dejarla sin su QR. */
  const EXTRAS_BOLETA = [', contacto_oculto, primer_ingreso_at', ', contacto_oculto', ''];
  let data = null;
  let error = null;
  for (const extraBoleta of EXTRAS_BOLETA) {
    for (const extra of EXTRAS) {
      ({ data, error } = await supabase
        .from('tickets').select(COLS(extra, extraBoleta)).eq('codigo', codigo).maybeSingle());
      if (!error) break;
      console.error(`[ticket] sin \`${extra.trim() || 'columnas de más'}\`: ${error.message}`);
    }
    if (!error) break;
  }

  if (error) return errorInterno(res, error);
  if (!data) return res.status(404).json({ error: 'Boleta no encontrada.' });

  /* Vigencia por duración (0136): «válida 2 días», y si ya entró, hasta
     cuándo. Antes del primer ingreso sólo se dice la duración: aún no corre. */
  if (tieneDuracion(data.tipo)) {
    data.vigencia = {
      duracion: textoDuracion(data.tipo),
      vence_at: venceEl(data.tipo, data.primer_ingreso_at, data.evento?.timezone),
    };
  }

  if (data.evento?.id) {
    data.evento.campos_formulario = await camposDelEvento(data.evento.id);

    /* Qué verá quien escanee el QR de esta persona, dicho con las etiquetas
       del evento. Se resuelve aquí, con la misma regla que la tarjeta pública
       (`lib/tarjetaContacto.js`), para que «Mi boleta» no le prometa a nadie
       una lista distinta de la que de verdad se enseña. Vacío = el evento no
       comparte contactos, y la sección no sale. */
    data.tarjeta_contacto = {
      campos: camposElegidos(data.evento.page_json?.tarjeta_contacto, data.evento.campos_formulario || [])
        .map(c => c.etiqueta),
      oculto: Boolean(data.contacto_oculto),
    };

    /* ── A qué actividades está inscrita esta boleta ──────────────────────
     *
     * Dentro de un evento NO se emite una boleta por taller. Sería un código
     * más por actividad, y quien llega a la puerta del Encuentro de Mujeres
     * con tres QR en el teléfono no sabe cuál enseñar — y la persona de la
     * puerta tampoco. La escarapela es una y sirve para todo: el escáner del
     * taller lee ESE mismo QR y busca la inscripción por `ticket_id`.
     *
     * Lo que faltaba era decirlo. La inscripción existía en la base y no se
     * veía en ninguna parte: quien se apuntaba a dos talleres se quedaba sin
     * forma de comprobar que quedó apuntado, y sin saber a qué hora ni dónde.
     * Va en la boleta porque es donde se mira antes de entrar.
     *
     * Si la 0055 no está aplicada, esto no existe y la boleta se enseña igual:
     * es información de más, no la boleta. */
    const { data: inscripciones } = await supabase
      .from('sesion_inscripciones')
      .select('id, estado, asistio_at, sesion:agenda_sessions!session_id(id, titulo, inicio, fin, ubicacion)')
      .eq('ticket_id', data.id)
      .neq('estado', 'cancelada');

    data.actividades = (inscripciones || [])
      .filter(i => i.sesion)
      .map(i => ({
        inscripcion_id: i.id,
        estado: i.estado,
        /* Que ya entró se dice: en un evento de dos días, «¿fui a ése?» es una
           pregunta real, y la respuesta está aquí. */
        asistio: Boolean(i.asistio_at),
        ...i.sesion,
      }))
      .sort((a, b) => new Date(a.inicio) - new Date(b.inicio));
  }

  /* Puntos, historial y qué puede reclamar: es lo que vuelve híbrida la
     escarapela — el asistente ve en su móvil lo que le fueron marcando y a
     qué le alcanza. El saldo respeta el alcance que fijó el organizador. */
  const { data: inter } = await supabase
    .from('ticket_interacciones')
    .select('id, tipo, puntos, motivo_texto, nota, lugar, created_at')
    .eq('ticket_id', data.id)
    .order('created_at', { ascending: false })
    .limit(50);
  data.interacciones = inter || [];

  /* Y lo que NO viene de un stand: la entrada al evento y cada sub-evento al
     que fue. Vive en `points_log` porque cuelga de la cuenta y no de la
     boleta, así que hay que pedirlo aparte — pero para quien lo mira es el
     mismo historial, y verlo partido en dos sitios era justamente lo que
     hacía imposible responder "¿de dónde salieron mis puntos?".

     Sólo para quien tiene cuenta: sin `user_id` no hay nada que buscar. */
  data.actividad = [];
  if (data.user_id && data.evento?.id) {
    const { data: log, error: eLog } = await supabase
      .from('points_log')
      .select('id, accion, puntos, origen_tipo, detalle, created_at')
      .eq('user_id', data.user_id).eq('evento_id', data.evento.id)
      .order('created_at', { ascending: false })
      .limit(50);
    /* Si la 0082 no está aplicada, las columnas nuevas no existen y Postgres
       responde 42703. Se reintenta con lo que sí hay: el historial se ve, sin
       el detalle. Es preferible a esconderlo entero por una migración que
       todavía no ha corrido. */
    if (eLog && (eLog.code === '42703' || /column .* does not exist/i.test(eLog.message || ''))) {
      const { data: basico } = await supabase
        .from('points_log')
        .select('id, accion, puntos, created_at')
        .eq('user_id', data.user_id).eq('evento_id', data.evento.id)
        .order('created_at', { ascending: false })
        .limit(50);
      data.actividad = basico || [];
    } else {
      data.actividad = log || [];
    }
  }

  if (data.evento?.id) {
    const { data: ev } = await supabase
      .from('eventos').select('owner_id, page_json').eq('id', data.evento.id).maybeSingle();
    if (ev?.owner_id) {
      const saldo = await saldoDeTicket(data, { organizadorId: ev.owner_id, eventoId: data.evento.id });
      data.puntos = saldo.saldo;
      data.puntos_detalle = saldo;
      const recs = await recompensasDisponibles(ev.owner_id, data.evento.id);
      data.recompensas = recs.map(r => ({ ...r, alcanzable: !r.agotada && saldo.saldo >= r.costo_puntos }));
      const { data: mis } = await supabase
        .from('canjes').select('id, titulo, costo_puntos, codigo, estado, created_at')
        .eq('ticket_id', data.id).order('created_at', { ascending: false });
      data.canjes = mis || [];
    }

    /* Pasaporte gamificado: cada expositor distinto que le marcó la escarapela
       es un sello. Al reunir la meta, se desbloquea el premio. */
    const pasa = ev?.page_json?.pasaporte;
    if (pasa?.activo) {
      const { data: visitas } = await supabase.from('ticket_interacciones')
        .select('expositor_id').eq('ticket_id', data.id).not('expositor_id', 'is', null);
      const ids = [...new Set((visitas || []).map(v => v.expositor_id))];
      let expos = [];
      if (ids.length) {
        const { data: e } = await supabase.from('networking_expositores')
          .select(COLS_TARJETA).in('id', ids);
        expos = e || [];
      }
      const meta = Number(pasa.meta) > 0 ? Number(pasa.meta) : ids.length;
      data.pasaporte = {
        activo: true,
        titulo: pasa.titulo || 'Pasaporte del evento',
        descripcion: pasa.descripcion || '',
        premio_texto: pasa.premio_texto || '',
        meta,
        visitados: ids.length,
        expositores_visitados: expos,
        completo: meta > 0 && ids.length >= meta,
      };
    }
  }
  if (data.puntos == null) data.puntos = (inter || []).reduce((s, r) => s + (r.puntos || 0), 0);

  /* `user_id` se pidió para poder buscar su actividad, pero NO sale de aquí:
     esta ruta es pública —basta el código de la boleta— y devolverlo
     entregaría el identificador de cuenta de esa persona a cualquiera que
     tenga el código. Se usa dentro y se descarta antes de responder. */
  delete data.user_id;

  /* Lo que sale con el código es la boleta, no la ficha entera (D-08): el
     documento va tapado y los archivos privados sólo dicen que existen. Y de
     la configuración del evento, sólo lo que pinta una página pública (D-02):
     contratos, padrón, correos y puertas con su staff se quedan dentro. */
  data.respuestas = respuestasPublicas(data.respuestas, data.evento?.campos_formulario);
  if (data.evento) data.evento.page_json = pageJsonPublico(data.evento.page_json);

  res.json({ ticket: data });
});

/* POST /eventos/publicos/slug/:slug/prellenar  { documento }
   Si esa persona ya estaba en el padrón de eventos anteriores, devuelve lo que
   se sabía de ella para rellenar el formulario, y qué preguntas quedan.

   ── Por qué esto es delicado y qué lo sujeta ──────────────────────────────

   Responde con datos personales a partir de un número de cédula. Sin cuidado
   es un extractor: se prueban documentos en serie y se cosecha. Lo que lo
   evita, y las cinco cosas hacen falta juntas:

     · `enumLimiter` (10 cada 15 min por IP y evento). NO `authLimiter`: ése
       sólo cuenta las respuestas 4xx/5xx, y aquí «no está» es un 200, así que
       probar cédulas no gastaba cupo (D-01).
     · Turnstile: el formulario público no llama a esta ruta, así que pedir el
       captcha no le cuesta nada a nadie y le cierra la puerta a un script.
     · Va POR POST y no por GET: una cédula en la query string queda escrita en
       los logs de acceso del servidor y en el historial del navegador.
     · Se busca por HASH con la sal del evento, así que el padrón sólo responde
       contra el evento que lo subió.
     · Y devuelve SÓLO los campos que ESTE formulario pregunta. Lo que el
       organizador subió de más no sale nunca.

   Cuando no hay coincidencia contesta lo mismo que si el padrón estuviera
   vacío: `encontrado: false` y la lista de preguntas. No se distingue «no está»
   de «no hay padrón», que es lo que haría útil probar cédulas. */
router.post('/slug/:slug/prellenar', slugPublico, enumLimiter, async (req, res) => {
  const doc = req.body?.documento;
  if (!doc) return res.status(400).json({ error: 'Falta el documento.' });

  const cap = await verifyTurnstile(req.body?.captcha_token, clientIp(req));
  if (!cap.ok) return res.status(400).json({ error: 'Verificación anti-bot fallida. Recarga e intenta de nuevo.' });

  /* `page_json->padron` y no `page_json` entero: esto se llama cada vez que
     alguien escribe su documento en el formulario, y la landing completa de un
     evento grande es mucho jsonb para leer sólo el mapeo de columnas. */
  const { data: ev } = await supabase
    .from('eventos').select('id, page_json->padron').eq('slug', req.params.slug).maybeSingle();
  if (!ev) return res.status(404).json({ error: 'Evento no encontrado.' });

  /* El mapeo que hizo el organizador: qué columna del archivo llena cada
     pregunta. Si no hay, `emparejar` cae al cruce por nombre de siempre.
     PostgREST devuelve la proyección con el nombre del último tramo de la
     ruta (`padron`), pero se acepta también `page_json.padron` por si esa
     convención cambia: si el mapeo llegara como `undefined` el prellenado
     volvería en silencio al cruce por nombre, y ese silencio es justo lo que
     costó descubrir este problema la primera vez. */
  const cfgPadron = ev.padron ?? ev.page_json?.padron ?? null;
  const mapeo = cfgPadron?.mapeo && typeof cfgPadron.mapeo === 'object' ? cfgPadron.mapeo : null;

  const listaCampos = await camposDelEvento(ev.id, { columnas: 'id, etiqueta' });

  const hash = hashDocumento(ev.id, doc);
  if (!hash) return res.json({ encontrado: false, respuestas: {}, faltan: listaCampos.map(c => ({ id: c.id, etiqueta: c.etiqueta })) });

  const { data: fila, error } = await supabase
    .from('padron_previo').select('datos')
    .eq('evento_id', ev.id).eq('documento_hash', hash).maybeSingle();

  /* Si la 0085 no está aplicada, esto responde que no hay nada — que es la
     verdad desde fuera— en vez de un error que no le dice nada a quien está
     llenando un formulario. */
  if (error || !fila) {
    return res.json({ encontrado: false, respuestas: {}, faltan: listaCampos.map(c => ({ id: c.id, etiqueta: c.etiqueta })) });
  }

  const { respuestas, faltan } = emparejar(fila.datos, listaCampos, mapeo);
  res.json({ encontrado: Object.keys(respuestas).length > 0, respuestas, faltan });
});

/* POST /eventos/publicos/slug/:slug/mi-entrada  { email, codigo }
 *
 * «Ver mi entrada» para quien NO tiene sesión: el correo con el que se registró
 * Y el código de su boleta. Las dos cosas, nunca una sola: el código solo ya
 * abre `/ticket/:codigo`, pero aquí se pide además el correo para que quien
 * escribe a ciegas no pueda confirmar qué códigos existen ni de quién son.
 *
 * Todas las negativas son la MISMA respuesta (404, mismo texto): evento sin
 * esa boleta, correo que no es el suyo, boleta anulada. Así tampoco se puede
 * distinguir un código real de uno inventado. Devuelve sólo lo mínimo para ir a
 * la boleta: el código y el primer nombre. */
router.post('/slug/:slug/mi-entrada', slugPublico, enumLimiter, async (req, res) => {
  const codigo = String(req.body?.codigo || '').trim().toUpperCase().replace(/\s+/g, '');
  const email = String(req.body?.email || '').trim().toLowerCase();
  const nada = () => res.status(404).json({ encontrada: false, error: 'No encontramos una entrada con ese correo y ese código en este evento.' });
  if (codigo.length < 4 || codigo.length > 32 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return nada();

  const { data: ev } = await supabase.from('eventos').select('id').eq('slug', req.params.slug).maybeSingle();
  if (!ev) return nada();
  const { data: t } = await supabase.from('tickets')
    .select('codigo, estado, guest_nombre, guest_email, evento_id')
    .eq('codigo', codigo).maybeSingle();
  if (!t || t.evento_id !== ev.id) return nada();
  if (['anulado', 'cancelado'].includes(t.estado)) return nada();
  if (String(t.guest_email || '').trim().toLowerCase() !== email) return nada();
  res.json({ encontrada: true, codigo: t.codigo, nombre: String(t.guest_nombre || '').split(' ')[0] || '' });
});

/* POST /eventos/publicos/slug/:slug/prellenar-boleta
 *     { codigo }  ó  { documento, email }
 *
 * Traer los datos de un registro anterior, de la base de registrados del
 * evento — no del Excel que subió el organizador.
 *
 * ── Por qué la base de registrados y no el padrón ────────────────────────
 *
 * El padrón es una lista que el organizador sube a mano, y está desactualizada
 * desde el momento en que alguien se registra. Quien ya se inscribió está en
 * `tickets`, con sus respuestas tal como las escribió: ése es el dato bueno, y
 * además existe sin que nadie tenga que subir nada.
 *
 * Y resuelve el caso que de verdad duele: un evento con varias boletas
 * —la entrada general y tres actividades— donde quien ya se registró tiene que
 * volver a teclear diez preguntas para inscribirse a la siguiente.
 *
 * ── El código basta solo; el documento NO ────────────────────────────────
 *
 * El código es una llave larga y aleatoria, pero circula: va en URLs
 * (`/mi-ticket/CODE`), en logs y en capturas. Por eso `/ticket/:codigo` tapa
 * el documento y los archivos privados (D-08), y aquí, con el código, esos
 * datos NO se devuelven: ni tapados ni enteros. Tapados no sirven, porque el
 * prellenado se copia en el formulario y se envía con `/reservar` (un
 * `••••••432` acabaría guardado como documento); se quitan y la persona los
 * vuelve a escribir (salen en `faltan`). Con documento y correo no hace falta:
 * quien pregunta ya trae el documento.
 *
 * Una cédula no es eso. No es un secreto —está impresa, se fotocopia, se deja
 * en porterías— y al otro lado están las respuestas del formulario, que en una
 * ficha de caracterización incluyen fecha de nacimiento, comuna, identidad de
 * género, autorreconocimiento étnico, situación de víctima y discapacidad: lo
 * que la Ley 1581 llama datos sensibles.
 *
 * Con el documento suelto esto sería un buscador de personas. Por eso va
 * SIEMPRE con el correo: las dos cosas las tiene quien es dueño de los datos, y
 * ninguna de las dos sola abre nada.
 *
 * Lo que sí se acota:
 *
 *   · Sólo boletas del MISMO ORGANIZADOR. Un código de otra empresa no
 *     prellena aquí, aunque exista.
 *   · Sólo las respuestas a las preguntas que ESTE formulario hace, cruzadas
 *     por etiqueta. Lo que se supiera de más no sale nunca.
 *   · `enumLimiter`, porque contesta sobre la existencia de un código y probar
 *     códigos es barato. No `authLimiter`: «no encontrado» es un 200 y ése no
 *     lo contaba (D-01).
 *   · Por POST: un código en la query string queda escrito en los logs del
 *     servidor y en el historial del navegador.
 *   · Y no distingue «no existe» de «es de otro organizador»: distinguirlas es
 *     justo lo que haría útil ir probando.
 */
router.post('/slug/:slug/prellenar-boleta', slugPublico, enumLimiter, async (req, res) => {
  const codigo = String(req.body?.codigo || '').trim().toUpperCase().replace(/\s+/g, '');

  const { data: ev } = await supabase
    .from('eventos').select('id, owner_id').eq('slug', req.params.slug).maybeSingle();
  if (!ev) return res.status(404).json({ error: 'Evento no encontrado.' });

  const campos = await camposDelEvento(ev.id);
  const nada = () => res.json({
    encontrado: false,
    respuestas: {},
    faltan: campos.map(c => ({ id: c.id, etiqueta: c.etiqueta })),
  });

  /* Se busca la boleta anterior por una de las dos llaves. Una sola ruta y una
     sola respuesta para las dos: separadas, una acabaría devolviendo un campo
     que la otra no, y la pantalla tendría que saber cuál preguntó. */
  let boleta = null;
  let deEvento = ev.id;

  if (codigo) {
    /* Un código corto es un tanteo, y contestar a algo que no puede existir
       gasta base por nada. */
    if (codigo.length < 4) return nada();

    const { data } = await supabase
      .from('tickets')
      .select('respuestas, guest_nombre, guest_email, evento:eventos!evento_id(id, owner_id)')
      .eq('codigo', codigo).maybeSingle();

    /* Del mismo organizador o nada. Sin esta comprobación, un código de otra
       empresa traería aquí los datos de una persona que no tiene nada que ver
       con este evento. */
    if (!data || data.evento?.owner_id !== ev.owner_id) return nada();
    boleta = data;
    deEvento = data.evento.id;
  } else {
    /* Documento MÁS correo, nunca el documento solo. Una cédula no es un
       secreto —está impresa, se fotocopia, se deja en porterías— y al otro lado
       están las respuestas del formulario, que en una ficha de caracterización
       incluyen datos sensibles. Con el documento suelto esto sería un buscador
       de personas. */
    boleta = await miRegistro.porDocumentoYCorreo({
      eventoId: ev.id, campos,
      documento: req.body?.documento, email: req.body?.email,
    });
    if (!boleta) return nada();
  }

  /* Las respuestas se cruzan POR ETIQUETA y no por id de campo: la boleta puede
     ser de otra edición, donde «Ciudad de residencia» era otra pregunta con
     otro id. Es el mismo cruce que ya usan la inscripción a un sub-evento y la
     ficha del expositor. */
  const camposOrigen = await camposDelEvento(deEvento);
  /* Por código, lo sensible se queda fuera en los dos extremos: en la boleta
     de origen (un campo sensible allí no se hereda aunque aquí se llame igual)
     y en este formulario (ver arriba, «El código basta solo»). */
  const sabido = porEtiqueta(codigo ? camposOrigen.filter(c => !esSensible(c)) : camposOrigen,
    boleta.respuestas || {});
  const heredadas = prellenar({ camposDestino: campos, sabido, yaEscrito: {} });
  const respuestas = codigo ? sinDatosSensibles(heredadas, campos) : heredadas;

  res.json({
    encontrado: Object.keys(respuestas).length > 0 || Boolean(boleta.guest_nombre),
    respuestas,
    /* Nombre y correo se devuelven aparte porque no son preguntas del
       organizador: son lo que la plataforma necesita para emitir la boleta. */
    nombre: boleta.guest_nombre || null,
    email: boleta.guest_email || null,
    faltan: campos
      .filter(c => respuestas[c.id] === undefined)
      .map(c => ({ id: c.id, etiqueta: c.etiqueta })),
  });
});

/* ── La tarjeta de contacto de una escarapela ───────────────────────────
 *
 * GET /eventos/publicos/contacto/:codigo
 *
 * La otra cara del QR: el escáner del evento lee el código y abre la puerta;
 * la cámara de otro asistente lee la misma URL y llega aquí.
 *
 * Qué se enseña lo decide `lib/tarjetaContacto.js`: los datos de contacto que
 * el organizador eligió para su evento, de quien no haya pedido ocultarlos.
 * Nunca una pregunta que no sea de contacto, aunque alguien la haya dejado en
 * la lista.
 *
 * `authLimiter` porque, como `/verificar`, contesta sobre la existencia de un
 * código: sin freno, esto sería una forma de recorrer códigos a ciegas. */
/* La tarjeta de una boleta, ya buscada por `filtrar` (por código o por id).
 *
 * Una sola función para las dos puertas de entrada —el enlace impreso en el QR
 * y la página de «conectar»— porque las dos tienen que contestar EXACTAMENTE lo
 * mismo: si una comprobara el estado de la boleta y la otra no, la que no lo
 * hace sería la forma de saltarse la regla. */
async function responderTarjeta(res, filtrar, { soloEvento = null } = {}) {
  const { data: ticket, error } = await filtrar(
    supabase
      .from('tickets')
      .select(`id, estado, guest_nombre, guest_email, respuestas, contacto_oculto,
               usuario:profiles!user_id(nombre, email),
               evento:eventos!evento_id(id, titulo, slug, estado, deleted_at, page_json)`)
  ).maybeSingle();

  if (error) {
    /* Sin la 0134 aplicada la columna no existe. Se dice qué pasa en vez de
       un 500 a secas: esto lo abre alguien con el móvil delante de otra
       persona, y «algo salió mal» ahí no ayuda a nadie. */
    if (/contacto_oculto/.test(error.message || '')) {
      return res.status(503).json({ error: 'Las tarjetas de contacto todavía no están disponibles en este evento.' });
    }
    return errorInterno(res, error);
  }
  if (!ticket) return res.status(404).json({ error: 'No encontramos esa escarapela.' });
  if (['invalido', 'reembolsado', 'cancelado'].includes(ticket.estado)) {
    return res.status(404).json({ error: 'Esa escarapela ya no es válida.' });
  }
  const ev = ticket.evento || {};
  if (ev.deleted_at || ev.estado !== 'publicado') {
    return res.status(404).json({ error: 'No encontramos esa escarapela.' });
  }
  /* En la página de «conectar» de un evento, sólo cuentan las escarapelas de
     ESE evento: escanear la de otro no puede servir para mirar sus datos. */
  if (soloEvento && ev.id !== soloEvento) {
    return res.status(404).json({ error: 'Esa escarapela es de otro evento.' });
  }

  /* Si esta lectura fallara, `camposDelEvento` lo anota y devuelve vacío, y la
     tarjeta contesta «el evento no comparte» — que es el lado seguro: mejor no
     enseñar un contacto que enseñar uno sin haber podido comprobar la regla. */
  const camposForm = await camposDelEvento(ev.id, { columnas: 'id, etiqueta, tipo, sensible', ordenar: false });

  return res.json({
    ...tarjetaPublica({ ticket, config: ev.page_json?.tarjeta_contacto, camposForm }),
    evento: { titulo: ev.titulo, slug: ev.slug },
  });
}

router.get('/contacto/:codigo', authLimiter, async (req, res) => {
  const codigo = String(req.params.codigo || '').toUpperCase().trim();
  if (codigo.length < 4) return res.status(400).json({ error: 'Código inválido.' });
  return responderTarjeta(res, q => q.eq('codigo', codigo));
});

/* POST /eventos/publicos/slug/:slug/conectar — «escanea para conectar».
 *
 * La página de networking del evento abre la cámara del celular —sin cuenta,
 * sin instalar nada— y manda aquí lo que leyó. Sirve con las escarapelas que
 * YA están impresas, que es el motivo de que exista: FESTECH las imprimió con
 * la firma completa o con el código corto, y ninguna de las dos formas abre
 * una página al escanearla con la cámara normal. Aquí se entienden las tres:
 *
 *   · el enlace `…/p/CODIGO` (las que se impriman desde ahora),
 *   · el código corto suelto,
 *   · la firma completa, que se VERIFICA con la clave del servidor antes de
 *     creerle el id de boleta que lleva dentro.
 *
 * Y siempre acotado a este evento. `authLimiter` sólo cuenta las peticiones
 * que fallan, así que escanear gente real no gasta cupo; quien prueba códigos
 * a ciegas, sí. */
router.post('/slug/:slug/conectar', authLimiter, async (req, res) => {
  const texto = String(req.body?.qr || '').trim().slice(0, 2000);
  if (!texto) return res.status(400).json({ error: 'No llegó nada escaneado.' });

  const { data: ev } = await supabase
    .from('eventos').select('id, estado, deleted_at').eq('slug', req.params.slug).maybeSingle();
  if (!ev || ev.deleted_at || ev.estado !== 'publicado') {
    return res.status(404).json({ error: 'Este evento no existe o no está publicado.' });
  }

  /* Un enlace impreso en el QR: se queda el código que lleva. */
  const enlace = texto.match(/\/(?:p|mi-ticket)\/([A-Za-z0-9]+)/);
  const { qr_token, codigo } = enlace ? { qr_token: null, codigo: enlace[1].toUpperCase() } : leerEscaneo({ qr_token: texto });

  if (qr_token) {
    const r = verifyTicketQR(qr_token);
    if (!r.ok) return res.status(400).json({ error: 'Ese QR no es una escarapela de este evento.' });
    if (r.evento_id !== ev.id) return res.status(404).json({ error: 'Esa escarapela es de otro evento.' });
    return responderTarjeta(res, q => q.eq('id', r.ticket_id), { soloEvento: ev.id });
  }
  if (!codigo) return res.status(400).json({ error: 'Ese QR no es una escarapela de este evento.' });
  return responderTarjeta(res, q => q.eq('codigo', codigo).eq('evento_id', ev.id), { soloEvento: ev.id });
});

/* PUT /eventos/publicos/contacto/:codigo — «no quiero que aparezcan mis datos».
 *
 * Con el código de su boleta y sin cuenta, igual que «mi boleta»: quien tiene
 * el código es quien tiene la escarapela en la mano. Ocultar y volver a
 * mostrar es el mismo gesto, y ninguno de los dos toca el ingreso: con los
 * datos ocultos, el QR sigue abriendo la puerta. */
router.put('/contacto/:codigo', authLimiter, async (req, res) => {
  const codigo = String(req.params.codigo || '').toUpperCase().trim();
  if (codigo.length < 4) return res.status(400).json({ error: 'Código inválido.' });
  if (typeof req.body?.oculto !== 'boolean') {
    return res.status(400).json({ error: 'Falta decir si los datos se ocultan o se muestran.' });
  }

  const { data: ticket, error: e1 } = await supabase
    .from('tickets').select('id, estado').eq('codigo', codigo).maybeSingle();
  if (e1) return errorInterno(res, e1);
  if (!ticket) return res.status(404).json({ error: 'Boleta no encontrada.' });
  if (['invalido', 'reembolsado', 'cancelado'].includes(ticket.estado)) {
    return res.status(400).json({ error: 'Esa boleta ya no es válida.' });
  }

  const { error: e2 } = await supabase
    .from('tickets').update({ contacto_oculto: req.body.oculto }).eq('id', ticket.id);
  if (e2) {
    if (/contacto_oculto/.test(e2.message || '')) {
      return res.status(503).json({ error: 'Falta aplicar la migración 0134: todavía no se puede guardar esta preferencia.' });
    }
    return errorInterno(res, e2);
  }
  res.json({ ok: true, oculto: req.body.oculto });
});

/* `ticketLimiter` como `/ticket/:codigo`: un código que no existe responde 404
   y uno que existe 400 («ya completado» o un error de validación), así que
   también contesta si un código existe. Cuenta los fallos, no los aciertos. */
router.post('/ticket/:codigo/formulario', ticketLimiter, async (req, res) => {
  const codigo = req.params.codigo.toUpperCase().trim();
  const respuestas = req.body?.respuestas && typeof req.body.respuestas === 'object' ? req.body.respuestas : {};

  const { data: ticket, error: e1 } = await supabase
    .from('tickets')
    .select('id, evento_id, respuestas, ticket_type_id')
    .eq('codigo', codigo)
    .maybeSingle();
  if (e1) return errorInterno(res, e1);
  if (!ticket) return res.status(404).json({ error: 'Boleta no encontrada.' });
  if (ticket.respuestas) return res.status(400).json({ error: 'Esta boleta ya tiene el formulario completado.' });

  /* COLUMNAS_CAMPO y no una lista recortada a mano: sin `visible_si` aquí,
     `validarFormulario` no puede saber que un campo estaba OCULTO por su
     condición, y lo exige igual — el mismo bug que en /reservar y /comprar. */
  const campos = await camposDelEvento(ticket.evento_id, { ordenar: false });

  /* Antes aquí solo se comprobaba que un obligatorio no llegara vacío: un campo
     de correo aceptaba "hola", uno de número aceptaba letras y una selección
     aceptaba cualquier texto aunque no estuviera entre sus opciones. Con una
     ficha de caracterización eso ensucia el dato justo donde luego hay que
     reportar. */
  const fallo = validarFormulario(campos, respuestas, ticket.ticket_type_id);
  if (fallo) return res.status(400).json({ error: fallo });

  const limpias = normalizarRespuestas(campos, respuestas);
  const { error: e2 } = await supabase
    .from('tickets')
    .update({ respuestas: Object.keys(limpias).length ? limpias : {} })
    .eq('id', ticket.id);
  if (e2) return errorInterno(res, e2);

  res.json({ ok: true });
});

/* ─────────── Ficha del expositor (boleta-Stand) ───────────
   La empresa edita su propia ficha con el código de su boleta-Stand, igual
   que el asistente completa su formulario. Editar la ficha propia no emite
   valor (a diferencia de dar puntos), así que el código basta como credencial. */

/* Resuelve la ficha por el código de una boleta cuyo tipo es_expositor. */
async function resolverFichaExpositor(codigo) {
  const cod = String(codigo || '').toUpperCase().trim();
  if (cod.length < 4) return { error: 'Código inválido.' };
  const { data: ticket } = await supabase
    .from('tickets')
    .select('id, evento_id, estado, guest_nombre, guest_email, ticket_type_id, respuestas, tipo:ticket_types!ticket_type_id(nombre, es_expositor)')
    .eq('codigo', cod).maybeSingle();
  if (!ticket) return { error: 'Boleta no encontrada.' };
  const { data: ficha } = await supabase
    .from('networking_expositores').select('*').eq('ticket_id', ticket.id).maybeSingle();
  /* Una boleta normal también tiene ficha si su dueño se inscribió él mismo
     en la rueda (POST /slug/:slug/rueda/inscribir). Lo que no se admite es
     una boleta normal SIN ficha: ahí no hay nada suyo que editar. */
  if (!ticket.tipo?.es_expositor && !ficha) return { error: 'Esta boleta no es de expositor.' };
  return { ticket, ficha };
}

/* GET /eventos/publicos/expositor/:codigo — la empresa carga su ficha. */
router.get('/expositor/:codigo', async (req, res) => {
  const { error, ticket, ficha } = await resolverFichaExpositor(req.params.codigo);
  if (error) return res.status(error === 'Código inválido.' ? 400 : 404).json({ error });

  const { data: evento } = await supabase
    .from('eventos').select('id, slug, titulo, cover_url, fecha_inicio, fecha_fin, timezone')
    .eq('id', ticket.evento_id).maybeSingle();

  /* Lo que esta empresa ya contestó al comprar su stand.
   *
   * Quien abre esta ficha acaba de rellenar el formulario del evento, donde muy
   * probablemente ya escribió su teléfono, su web y su sector. Volvérselo a
   * pedir en la ficha es hacerle escribir dos veces lo mismo — y como la ficha
   * es PÚBLICA, lo que no rellena se queda en blanco a la vista de todos.
   *
   * Aquí el cruce es al revés que en un formulario: de la etiqueta que el
   * organizador escribió a la columna de la ficha que significa. La lista de
   * sinónimos vive en `lib/heredarRespuestas.js` y es corta a propósito.
   *
   * Va como SUGERENCIA y no guardado: es la ficha de la empresa y la escribe
   * ella. Lo que ya tenga puesto no se propone siquiera. */
  const sabido = await loQueYaContesto(ticket.evento_id, ticket.respuestas);
  const sugeridas = ficha ? prellenarFicha({ sabido, fichaActual: ficha }) : {};

  res.json({
    ficha: ficha || null,
    /* Aparte de la ficha: si llegaran mezcladas, la empresa vería su ficha
       «ya completa» sin haberla enviado nunca — y la pública seguiría vacía. */
    sugeridas,
    pagada: ticket.estado === 'pagado' || ticket.estado === 'usado',
    ticket: { codigo: req.params.codigo.toUpperCase().trim(), nombre: ticket.guest_nombre, email: ticket.guest_email },
    evento,
  });
});

/* ── El plano, para quien compra ────────────────────────────────────────
 *
 * Tres rutas: ver qué hay libre, retener mientras se paga, y soltar.
 *
 * Están aquí y no en `routes/espacios.js` porque **quien compra no tiene
 * cuenta**. Pedirle que se registre para elegir silla es perder la venta.
 */

/* GET /eventos/publicos/slug/:slug/mapa
 *
 * El estado del plano, YA AGREGADO: id del espacio y si está libre. Lo que no
 * sale es de quién es cada reserva — `sesion_compra` identifica un carrito y
 * `ticket_id` lleva a una persona. Un mapa que dijera «vendida a X» sería una
 * lista de asistentes servida sin autenticación.
 */
router.get('/slug/:slug/mapa', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { data: evento } = await supabase
    .from('eventos').select('id, estado, deleted_at').eq('slug', req.params.slug).maybeSingle();
  if (!evento || evento.deleted_at || evento.estado !== 'publicado') {
    return res.status(404).json({ error: 'Evento no disponible.' });
  }

  const { data: espacios, error } = await supabase
    .from('espacios').select(espaciosLib.COLUMNAS)
    .eq('evento_id', evento.id).order('orden', { ascending: true });
  if (error) return errorInterno(res, error);

  /* Sin espacios no hay plano, y eso NO es un error: la inmensa mayoría de los
     eventos se venden por aforo. Se contesta vacío y el frontend enseña el
     formulario de siempre. */
  if (!espacios?.length) return res.json({ hay_plano: false, unidades: [], secciones: [] });

  /* Los errores se miran: una consulta fallida aquí enseñaría el plano entero
     libre, y la gente intentaría comprar sillas vendidas. */
  const { data: reservas, error: eRes } = await supabase
    .from('espacio_reservas').select('espacio_id, estado, expira_at')
    .eq('evento_id', evento.id).in('estado', ['retenido', 'vendido']);
  if (eRes) return errorInterno(res, eRes);

  const unidades = espaciosLib.mapaPublico({ espacios, reservas });

  const { data: loc, error: eLoc } = await supabase
    .from('ticket_type_espacios').select('ticket_type_id, espacio_id')
    .in('espacio_id', unidades.map(u => u.id));
  if (eLoc) return errorInterno(res, eLoc);
  const precioDe = new Map(loc.map(l => [l.espacio_id, l.ticket_type_id]));

  const resumen = espaciosLib.resumenPorPadre(unidades);

  res.json({
    hay_plano: true,
    /* Las secciones van con su cuenta de libres: es el número que se mira antes
       de abrir el plano, y el que decide si merece la pena abrirlo. */
    secciones: espacios
      .filter(e => e.modo !== 'vendible')
      .map(e => ({
        id: e.id, nombre: e.nombre, tipo: e.tipo, parent_id: e.parent_id,
        /* La forma del bloque. Es lo que dibuja el PRIMER nivel del mapa —«122»,
           «GENERAL B», la tarima— y sin ella el público entra directo a dos mil
           sillas sin saber dónde está mirando. */
        geometria: e.geometria,
        ...(resumen.get(e.id) || { total: 0, libres: 0 }),
      })),
    unidades: unidades.map(u => ({ ...u, ticket_type_id: precioDe.get(u.id) || null })),
    /* Las localidades con su color y su precio. En el mapa de un concierto el
       color ES el precio —«la roja son 450 mil, la azul 180»— así que sin esto
       el plano no dice lo único que hay que saber antes de elegir. */
    localidades: await localidadesDelMapa(evento.id, [...new Set(loc.map(l => l.ticket_type_id))], req.user),
    minutos_retencion: espaciosLib.MINUTOS_RETENCION,
  });
});

/* Las localidades que aparecen en el plano, con su color.
 *
 * `color` es de la 0119 y se pide en su PROPIA consulta a propósito: pedirla
 * junto al nombre y el precio haría que, en un despliegue sin la migración, el
 * select fallara ENTERO y el mapa se quedara sin precios. Sin ella, cada
 * localidad recibe un color de la paleta por su posición —el organizador las
 * ordena por precio— y el plano se ve igual de bien. */
async function localidadesDelMapa(eventoId, ids, usuario) {
  const listas = await listasDeEntrada(ids);
  const identidad = await identidadDeEntrada(listas, usuario);
  ids = ids.filter(id => puedeObtenerEntrada(listas.get(id), identidad));
  if (!ids.length) return [];
  const { data } = await supabase.from('ticket_types')
    .select('id, nombre, precio, currency').eq('evento_id', eventoId).in('id', ids).order('precio', { ascending: false });
  if (!data?.length) return [];

  let colores = new Map();
  try {
    const { data: c } = await supabase.from('ticket_types').select('id, color').in('id', ids);
    colores = new Map((c || []).map(x => [x.id, geometria.colorValido(x.color)]));
  } catch { /* sin la 0119: paleta por posición */ }

  return data.map((t, i) => ({
    id: t.id, nombre: t.nombre, precio: t.precio, currency: t.currency,
    color: colores.get(t.id) || geometria.colorPorDefecto(i),
  }));
}

/* POST /eventos/publicos/slug/:slug/retener  { espacio_id, sesion }
 *
 * Lo difícil de todo esto, y son cuatro líneas — porque el trabajo lo hace la
 * base. `retener_espacio` es una función de Postgres con un índice único parcial
 * detrás: la segunda persona que pida la misma silla choca contra el índice
 * DURANTE la escritura, no después de comprobar. No hay ventana.
 */
router.post('/slug/:slug/retener', async (req, res) => {
  const sesion = espaciosLib.sesionValida(req.body?.sesion);
  if (!sesion) return res.status(400).json({ error: 'Falta identificar el carrito.' });
  if (!req.body?.espacio_id) return res.status(400).json({ error: 'Falta la silla.' });

  const { data: evento } = await supabase
    .from('eventos').select('id, estado, deleted_at').eq('slug', req.params.slug).maybeSingle();
  if (!evento || evento.deleted_at || evento.estado !== 'publicado') {
    return res.status(404).json({ error: 'Evento no disponible.' });
  }

  const { data, error } = await supabase.rpc('retener_espacio', {
    p_espacio: req.body.espacio_id,
    p_evento : evento.id,
    p_sesion : sesion,
    p_minutos: espaciosLib.MINUTOS_RETENCION,
  });

  if (error) {
    const t = espaciosLib.traducirError(error);
    if (t) return res.status(t.estado).json({ error: t.mensaje });
    return errorInterno(res, error);
  }

  const r = Array.isArray(data) ? data[0] : data;
  res.json({ ok: true, espacio_id: req.body.espacio_id, expira_at: r?.expira_at || null });
});

/* POST /eventos/publicos/slug/:slug/soltar  { espacio_id, sesion }
 *
 * Cerrar el formulario tiene que devolver la silla. Sin esto, cada persona que
 * se lo piensa deja una silla bloqueada diez minutos, y en una preventa eso es
 * un mapa en rojo sin una sola venta.
 */
router.post('/slug/:slug/soltar', async (req, res) => {
  const sesion = espaciosLib.sesionValida(req.body?.sesion);
  if (!sesion || !req.body?.espacio_id) return res.json({ ok: false });

  const { data, error } = await supabase.rpc('liberar_espacio', {
    p_espacio: req.body.espacio_id,
    p_sesion : sesion,
  });
  /* Soltar nunca es un error para quien llama: si ya no era suya, ya está
     soltada. Devolver un 400 aquí haría que cerrar una ventana enseñara un
     mensaje rojo por algo que salió bien. */
  if (error) console.error(`[espacios] soltar: ${error.message}`);
  res.json({ ok: Boolean(data) });
});

/* POST /eventos/publicos/slug/:slug/archivo/destino  { campo_id }
 *
 * A dónde va este archivo. Lo decide el SERVIDOR, no el navegador.
 *
 * ── Por qué no lo elige quien sube ──────────────────────────────────────
 *
 * Si el navegador supiera «este campo es sensible → sube al bucket privado»,
 * bastaría con no creérselo: subir el documento al bucket público y guardar su
 * URL. Y no fallaría nada — la respuesta se guardaría igual, la pantalla se
 * vería igual, y el archivo quedaría con un enlace eterno en el CSV. Nadie lo
 * notaría hasta que circulara.
 *
 * Así que el navegador pregunta a dónde, y sólo puede subir a donde le digan:
 * la ruta lleva el id del evento y la hora, y las políticas del bucket privado
 * no dejan leer ni sobrescribir nada.
 *
 * Contesta también los formatos y el tope, para que la pantalla los diga ANTES
 * de que alguien elija un archivo de 40 MB y espere a que falle.
 */
router.post('/slug/:slug/archivo/destino', async (req, res) => {
  const campoId = String(req.body?.campo_id || '').trim();
  if (!campoId) return res.status(400).json({ error: 'Falta el campo.' });

  const { data: evento } = await supabase
    .from('eventos').select('id, estado, deleted_at').eq('slug', req.params.slug).maybeSingle();
  if (!evento || evento.estado !== 'publicado' || evento.deleted_at) {
    return res.status(404).json({ error: 'Este evento no existe o no está publicado.' });
  }

  /* Aquí hubo un apaño que pedía la columna `sensible` y se caía a la lista
     sin ella: la 0115 estaba escrita y sin aplicar, y sin ese apaño elegir un
     archivo tiraba el formulario entero. La 0115 está aplicada, `sensible`
     está en `COLUMNAS_CAMPO`, y el apaño sobra.

     La pregunta puede ser del formulario del evento, de un sub-evento o de un
     torneo: las tres viven en esta tabla y se distinguen por `session_id` y
     `torneo_id`. Se filtra por `evento_id` y no por ninguna de las dos, que es
     lo que hace que un adjunto funcione igual en los tres. */
  /* SIN `is('session_id', null)`, a propósito y a diferencia de las demás: aquí
     se busca UN campo por su id para recibir su adjunto, y un campo de la
     inscripción a un taller también puede pedir un archivo. Filtrar aquí
     rompería justo el caso que el comentario de arriba dice que se quería. */
  const { data: campo } = await supabase
    .from('event_form_fields').select(COLUMNAS_CAMPO)
    .eq('id', campoId).eq('evento_id', evento.id).maybeSingle();

  if (!campo) return res.status(404).json({ error: 'Esa pregunta no es de este evento.' });
  if (campo.tipo !== 'archivo' && campo.tipo !== 'foto') {
    return res.status(400).json({ error: 'Esa pregunta no pide un archivo.' });
  }

  const extension = String(req.body?.extension || '').toLowerCase();
  res.json({
    bucket: bucketDe(campo),
    privado: Boolean(campo.sensible),
    ruta: rutaNueva({ eventoId: evento.id, campoId, extension }),
    formatos: formatosDe(campo),
    max_bytes: MAX_BYTES,
  });
});

/* GET /eventos/publicos/expositor/:codigo/citas — la agenda de SU mesa.
 *
 * ── Por qué por el código y no por la cuenta ────────────────────────────
 *
 * Una rueda tiene dos lados y sólo uno podía consultar su día: quien visita ve
 * «Mis citas», y la empresa sentada en la mesa no tenía ninguna pantalla. Para
 * saber a quién iba a recibir a las 10:15 había que pedírselo a quien organiza,
 * que lo leía de la parrilla — y el día del evento eso es una fila de gente
 * preguntando lo mismo.
 *
 * Va por el código de la boleta-stand, que es el canal que la empresa YA usa
 * para editar su ficha: sin cuenta, sin invitación y sin una contraseña más
 * que recordar. Pedirle que se registre en GESTEK para ver su propia agenda
 * sería inventar un trámite donde ya hay una puerta abierta.
 *
 * ── Lo que NO viaja ─────────────────────────────────────────────────────
 *
 * Los nombres y correos de la contraparte SÍ: es con quien esa empresa se va a
 * sentar, y una agenda que dice «10:15 · ocupado» no sirve de nada. Lo que no
 * viaja es nada de las otras mesas: la consulta se ata a la ficha que resuelve
 * el código, no a un id que venga en la URL.
 */
router.get('/expositor/:codigo/citas', async (req, res) => {
  const { error, ticket, ficha } = await resolverFichaExpositor(req.params.codigo);
  if (error) return res.status(error === 'Código inválido.' ? 400 : 404).json({ error });
  if (!ficha) return res.status(409).json({ error: 'La ficha aún no está lista. Si acabas de pagar, espera unos segundos.' });

  /* Con y sin las columnas de la 0113: mientras no esté aplicada no hay
     bloqueos, en vez de no haber agenda. */
  const pedir = (cols) => supabase
    .from('networking_horarios').select(cols).eq('expositor_id', ficha.id);
  let { data: horarios, error: eH } = await pedir('id, inicio, fin, bloqueado, bloqueo_motivo');
  if (eH) ({ data: horarios, error: eH } = await pedir('id, inicio, fin'));
  if (eH) return errorInterno(res, eH);

  const ids = (horarios || []).map(h => h.id);
  let citas = [];
  if (ids.length) {
    const { data, error: eC } = await supabase
      .from('networking_citas')
      .select('id, horario_id, estado, user_id, guest_email, guest_nombre, resultado, hubo_acuerdo')
      .eq('evento_id', ticket.evento_id)
      .in('horario_id', ids)
      .in('estado', ESTADOS_EN_AGENDA);
    if (eC) return errorInterno(res, eC);
    citas = data || [];
  }

  /* Quién es cada contraparte. No se puede pedir con un embed
     `profiles!user_id`: `networking_citas.user_id` apunta a `auth.users` y no
     a `public.profiles` —comprobado contra la API—, así que PostgREST contesta
     PGRST200 y la agenda saldría sin un solo nombre. */
  const ids2 = [...new Set(citas.map(c => c.user_id).filter(Boolean))];
  let personas = new Map();
  if (ids2.length) {
    const { data: perfiles } = await supabase
      .from('profiles').select('id, nombre, email').in('id', ids2);
    personas = new Map((perfiles || []).map(p => [p.id, p]));
  }

  const agenda = armarAgenda({ horarios: horarios || [], citas, personas });

  const { data: evento } = await supabase
    .from('eventos').select('id, slug, titulo, timezone').eq('id', ticket.evento_id).maybeSingle();

  /* Quien vende no tiene mesa: sus citas son las que reservó en las mesas de
     los compradores, con el correo de su boleta. */
  let reservadas = [];
  if (ficha.rol === 'vendedor' && ticket.guest_email) {
    const { data: rs, error: eR } = await supabase
      .from('networking_citas')
      .select('id, estado, horario:networking_horarios!horario_id(inicio, fin, mesa:networking_expositores!expositor_id(nombre, stand))')
      .eq('evento_id', ticket.evento_id)
      .ilike('guest_email', ticket.guest_email)
      .in('estado', ESTADOS_EN_AGENDA);
    if (eR) return errorInterno(res, eR);
    reservadas = (rs || [])
      .map(c => ({ id: c.id, estado: c.estado, inicio: c.horario?.inicio, fin: c.horario?.fin, mesa: c.horario?.mesa?.nombre, stand: c.horario?.mesa?.stand }))
      .sort((a, b) => String(a.inicio).localeCompare(String(b.inicio)));
  }

  res.json({
    expositor: { id: ficha.id, nombre: ficha.nombre, stand: ficha.stand, rol: ficha.rol },
    evento,
    resumen: resumenDeAgenda(agenda),
    agenda,
    reservadas,
  });
});

/* PUT /eventos/publicos/expositor/:codigo — la empresa edita SU ficha.
   Nunca puede tocar evento_id, ticket_id ni activo.

   `zona_id` tampoco: dónde se monta cada stand lo decide el plano del evento,
   no el expositor. Ver `lib/expositores.js`, donde esa asimetría está escrita
   junto a la lista del organizador para que se puedan comparar. */
const CAMPOS_FICHA = CAMPOS_EDITABLES_EXPOSITOR;

router.put('/expositor/:codigo', async (req, res) => {
  const { error, ticket, ficha } = await resolverFichaExpositor(req.params.codigo);
  if (error) return res.status(error === 'Código inválido.' ? 400 : 404).json({ error });
  if (!ficha) return res.status(409).json({ error: 'La ficha aún no está lista. Si acabas de pagar, espera unos segundos.' });

  const updates = {};
  for (const k of CAMPOS_FICHA) if (k in req.body) updates[k] = req.body[k];
  if ('tipo_persona' in updates && !['natural', 'empresa'].includes(updates.tipo_persona)) {
    return res.status(400).json({ error: 'Tipo inválido.' });
  }
  if ('nombre' in updates && !String(updates.nombre).trim()) {
    return res.status(400).json({ error: 'El nombre es obligatorio.' });
  }
  if (req.body.marcar_completa) updates.estado_ficha = 'completa';
  if (Object.keys(updates).length === 0) return res.status(400).json({ error: 'Sin cambios.' });

  const { data, error: eUpd } = await supabase
    .from('networking_expositores').update(updates).eq('id', ficha.id).select('*').single();
  if (eUpd) return errorInterno(res, eUpd);
  res.json({ ficha: data });
});


/* Middleware: sirve de `memoria` la respuesta a un visitante SIN sesión, y
 * guarda las respuestas 200 que `sePuede(cuerpo)` acepte.
 *
 * Con sesión, siempre fresco: es el organizador revisando lo que acaba de
 * guardar (o su equipo), y a él un retraso de 20 s le parece un fallo; además
 * su respuesta puede depender de quién es (el borrador que sólo ve el dueño).
 * La memoria es para los visitantes anónimos, que son quienes se registran. */
function recordarParaAnonimos(memoria, claveDe, sePuede = () => true) {
  return (req, res, next) => {
    if (req.headers.authorization) {
      res.set('Cache-Control', 'private, no-store');
      return next();
    }
    const clave = claveDe(req);
    const ya = memoria.leer(clave);
    if (ya) return res.json(ya);
    const json = res.json.bind(res);
    res.json = (cuerpo) => {
      if (res.statusCode === 200 && sePuede(cuerpo)) memoria.guardar(clave, cuerpo);
      return json(cuerpo);
    };
    next();
  };
}

/* POST /eventos/publicos/slug/:slug/rueda/inscribir
 *
 * Quien ya tiene boleta se da de alta en la rueda de negocios él mismo, como
 * comprador o vendedor, con el código de su boleta.
 *
 * ── Por qué el código y no el correo ─────────────────────────────────────
 *
 * El correo de otra persona lo sabe cualquiera; el código sólo lo tiene quien
 * recibió la boleta (va impreso en la escarapela y en el correo). Es la misma
 * credencial con la que una empresa edita su ficha de stand.
 *
 * Una boleta, una ficha: si ya se inscribió se le devuelve la que tiene
 * (`ya: true`) y el papel no se cambia desde aquí — cambiarse de lado en una
 * rueda ya armada es decisión de quien la organiza. */
const CAMPOS_INSCRIPCION = ['nombre', 'nit', 'categoria_negocio', 'descripcion', 'contacto_telefono', 'sitio_web'];

router.post('/slug/:slug/rueda/inscribir', authLimiter, async (req, res) => {
  const cod = String(req.body?.codigo || '').toUpperCase().trim();
  const rol = req.body?.rol;
  if (cod.length < 4) return res.status(400).json({ error: 'Escribe el código de tu boleta.' });
  if (!['comprador', 'vendedor'].includes(rol)) return res.status(400).json({ error: 'Elige si vienes a comprar o a vender.' });
  const nombre = String(req.body?.nombre || '').trim();
  if (!nombre) return res.status(400).json({ error: 'El nombre de la empresa es obligatorio.' });

  const { data: evento } = await supabase
    .from('eventos').select('id, estado, deleted_at').eq('slug', req.params.slug).maybeSingle();
  if (!evento || evento.deleted_at || evento.estado !== 'publicado') {
    return res.status(404).json({ error: 'Este evento no existe o no está publicado.' });
  }

  const { data: ticket } = await supabase
    .from('tickets').select('id, evento_id, estado, guest_nombre, guest_email')
    .eq('codigo', cod).eq('evento_id', evento.id).maybeSingle();
  /* Mismo mensaje para «no existe» y «es de otro evento»: distinguirlos le
     diría a quien prueba códigos cuáles son boletas de verdad. */
  if (!ticket) return res.status(404).json({ error: 'No encontramos esa boleta en este evento.' });
  if (['invalido', 'reembolsado', 'cancelado'].includes(ticket.estado)) {
    return res.status(409).json({ error: 'Esa boleta no está activa.' });
  }

  const { data: ya } = await supabase
    .from('networking_expositores').select('id, nombre, rol').eq('ticket_id', ticket.id).maybeSingle();
  if (ya) return res.json({ ya: true, ficha: ya, codigo: cod });

  const fila = {
    evento_id: evento.id, ticket_id: ticket.id, rol, activo: true,
    estado_ficha: 'completa', tipo_persona: 'empresa',
    contacto_nombre: ticket.guest_nombre || null,
    contacto_email: ticket.guest_email || null,
  };
  for (const k of CAMPOS_INSCRIPCION) {
    const v = String(req.body?.[k] ?? '').trim();
    if (v) fila[k] = v.slice(0, k === 'descripcion' ? 2000 : 200);
  }
  fila.nombre = nombre.slice(0, 200);

  const { data, error } = await supabase
    .from('networking_expositores').insert(fila).select('id, nombre, rol').single();
  if (error) {
    /* Dos pestañas a la vez: la segunda choca con la única por ticket_id. */
    if (error.code === '23505') {
      const { data: otra } = await supabase
        .from('networking_expositores').select('id, nombre, rol').eq('ticket_id', ticket.id).maybeSingle();
      return res.json({ ya: true, ficha: otra, codigo: cod });
    }
    return errorInterno(res, error);
  }
  res.status(201).json({ ya: false, ficha: data, codigo: cod });
});

/* Agenda y rueda conservan la memoria anónima. La landing consulta el acceso vigente. */
const paginaPublica = memoriaCorta({ ms: 20 * 1000 });
router.get('/slug/:slug', async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const { slug } = req.params;

  const { data: evento, error } = await supabase
    .from('eventos')
    .select(`
      id, slug, titulo, descripcion, cover_url, gallery, modalidad,
      fecha_inicio, fecha_fin, timezone, location_nombre, location_direccion,
      lat, lng, url_virtual, links, currency, edad_minima,
      aforo_total, aforo_vendido, page_json, estado,
      branding, paginas, navbar,
      modo_publico, url_externa,
      pago_llave, pago_qr_url, pago_instrucciones,
      owner_id,
      categoria:categorias(slug, nombre),
      organizador:profiles!owner_id(nombre, handle, avatar_url, empresa, branding, empresa_logo_url),
      ticket_types(id, nombre, descripcion, precio, currency, cupo, vendidos,
                   early_bird_precio, early_bird_hasta, venta_hasta, orden, activo,
                   visible_publico, vigencia_cantidad, vigencia_unidad)
    `)
    .eq('slug', slug)
    .is('deleted_at', null)
    .maybeSingle();

  if (error) return errorInterno(res, error);
  /* El dueño y soporte pueden abrir la vista previa autenticada de un borrador. */
  const puedePrevisualizar = Boolean(req.user?.id)
    && (req.user.id === evento?.owner_id || esSoporteDeEventos(req.user.id));

  /* Un evento CANCELADO no es un evento que no existe.
   *
   * Antes caía en el 404 de abajo junto con los borradores, y eso deja a quien
   * ya compró mirando «este evento no existe» — con la boleta en el correo y
   * el dinero cobrado. La pregunta que trae a esa persona a la página es
   * exactamente «¿sigue en pie?», y un 404 contesta otra cosa.
   *
   * Así que el cancelado se sirve igual, con la bandera puesta: la página
   * pública la mira, lo dice de frente y no deja comprar más. Un borrador sí
   * sigue siendo 404: ahí no hay nadie a quien avisar. */
  const cancelado = evento?.estado === 'cancelado';
  /* `eventoEsPublico` (lib/datosPagina.js) es la misma barrera que usan la
     página propia en HTML y sus datos: una sola regla de «qué es público». */
  if (!evento || (!eventoEsPublico(evento) && !puedePrevisualizar)) {
    return res.status(404).json({ error: 'Este evento no existe o no está publicado.' });
  }
  if (cancelado) evento.cancelado = true;

  const listas = await listasDeEntrada((evento.ticket_types || []).map(t => t.id));
  /* `?inv=` es el enlace personal de un invitado (ver `resolverInvitacion`).
     Le enseña SU entrada aunque no tenga sesión, aunque la entrada esté fuera
     de la lista pública, y le dice a la página con qué correo se registra. */
  /* Un mismo enlace puede abrir VARIAS entradas del evento (ver
     `resolverInvitaciones`): `ticket_type_ids` las trae todas, y
     `ticket_type_id` —la primera— queda por los clientes que leen sólo una. */
  const invitacion = req.query.inv ? resolverInvitaciones(listas, evento.owner_id, String(req.query.inv)) : null;
  if (invitacion) {
    evento.invitacion = {
      email: invitacion.email,
      ticket_type_ids: invitacion.tipoIds,
      ticket_type_id: invitacion.tipoIds[0],
    };
  }
  /* `?entrada=` es el enlace de UNA entrada para cualquiera que lo tenga (ver
     `firmaEnlaceEntrada`): abre una entrada escondida de la página, o lleva
     directo al formulario de una visible. Las de lista de correos quedan
     fuera —ésas son sólo por invitación personal—. */
  const porEnlace = req.query.entrada
    ? resolverEnlaceEntrada(
      (evento.ticket_types || []).filter(t => t.activo && listas.get(t.id) == null).map(t => t.id),
      String(req.query.entrada))
    : null;
  if (porEnlace) evento.enlace_entrada = { ticket_type_id: porEnlace };
  evento.ticket_types = (evento.ticket_types || [])
    .filter(t => t.activo)
    /* 0127 · Las credenciales internas —montaje, prensa, proveedores— no salen
       en la landing.
       Hasta ahora lo único que escondía un tipo era `activo`, y eso lo apaga
       entero: tampoco se puede emitir. Así que una credencial de montaje o
       aparecía a la venta junto a la entrada general, o no existía.
       `!== false` y no `=== true` a propósito: en un servidor sin la migración
       aplicada la columna no viene y `undefined` tiene que significar visible,
       que es lo que hacen todas las boletas de hoy. */
    .filter(t => invitacion?.tipoIds.includes(t.id) || t.id === porEnlace
      /* Una entrada con lista de correos es PRIVADA: no sale en la página
         para nadie —ni para un invitado con sesión iniciada—, sólo por su
         enlace personal (1 de diciembre de 2026: «que no aparezca nunca y
         que sólo salga la invitación»). Antes se le enseñaba a quien entrara
         con un correo de la lista, y eso obligaba a marcar además «No mostrar
         en la página pública» para que de verdad no apareciera. */
      || (t.visible_publico !== false && listas.get(t.id) == null))
    .sort((a, b) => (a.orden || 0) - (b.orden || 0));

  /* Qué ES cada boleta: la entrada al evento, una actividad de dentro, o un
     complemento. Sin esto la lista sale plana y quien compra elige a ojo.
   *
   * Va en su PROPIA consulta y con reintento, no dentro del select de arriba:
   * `rol` es de la 0121 y `crea` de la 0093, y pedir una columna que un
   * despliegue no tenga rompería el select ENTERO — o sea, la página pública
   * del evento se quedaría sin boletas. Es la misma trampa que ya costó una
   * vez con `modo_entrada`, y aquí el precio sería la página entera.
   *
   * Sin ninguna de las dos, la lista se pinta como hasta ahora. */
  if (evento.ticket_types.length) {
    const ids = evento.ticket_types.map(t => t.id);
    const papeles = await (async () => {
      const conRol = await supabase.from('ticket_types').select('id, crea, rol, instrucciones').in('id', ids);
      if (!conRol.error) return conRol.data;
      const soloCrea = await supabase.from('ticket_types').select('id, crea').in('id', ids);
      return soloCrea.error ? [] : soloCrea.data;
    })();
    const porId = new Map((papeles || []).map(p => [p.id, p]));
    evento.ticket_types = evento.ticket_types.map(t => ({
      ...t,
      rol: rolDeBoleta.rolValido(porId.get(t.id)?.rol),
      /* Lo que la boleta trae, dicho con lo que la base ya sabía: una que crea
         un equipo es una postulación, una que crea un stand trae un stand. */
      trae: rolDeBoleta.queTrae(porId.get(t.id)?.crea),
      /* Qué tiene que hacer quien compre ESTA boleta: un paso adicional, un
         lugar donde presentarse. El evento ya tenía un mensaje de confirmación,
         pero es uno para todo: con actividades, cada una tiene el suyo. */
      instrucciones: porId.get(t.id)?.instrucciones || null,
    }));
  }

  evento.campos_formulario = await camposDelEvento(evento.id);

  /* ── ¿Hay padrón de ediciones anteriores? ────────────────────────────────
   *
   * El formulario público ofrecía SIEMPRE «¿Ya viniste a un evento nuestro?
   * Escribe tu documento». En un evento sin padrón eso es pedirle la cédula a
   * alguien para nada: la consulta no puede encontrar nada, y de paso es el
   * dato más sensible del formulario pedido antes que el nombre.
   *
   * Se manda sólo si HAY, y con `head: true`: la cuenta exacta no importa —lo
   * único que se decide con esto es si se enseña un campo— y traer las filas
   * sería leer el padrón entero de un evento grande en cada visita. */
  const { count: enPadron } = await supabase
    .from('padron_previo')
    .select('id', { count: 'exact', head: true })
    .eq('evento_id', evento.id);
  evento.tiene_padron = (enPadron || 0) > 0;

  /* Banderas para mostrar botones opcionales en la página pública, solo
     cuando el módulo correspondiente está realmente configurado. */
  const { count: expCount } = await supabase
    .from('networking_expositores')
    .select('id', { count: 'exact', head: true })
    .eq('evento_id', evento.id);
  evento.tiene_networking = (expCount || 0) > 0;

  /* `tiene_torneo` se calcula más abajo, junto con la lista que necesita el
     bloque de la landing: contar aquí y volver a contar allí eran dos consultas
     para la misma pregunta, y la respuesta la da la lista. */

  /* "Espacio del evento": el calendario de sub-eventos aplica a CUALQUIER
     evento (una convención de anime tiene stands, torneos y shows aunque no
     sea de categoría "educación"). Antes se limitaba a 4 categorías; ahora
     basta con que haya sub-eventos cargados. */
  const { count: sessionsCount } = await supabase
    .from('agenda_sessions')
    .select('id', { count: 'exact', head: true })
    .eq('evento_id', evento.id);
  evento.tiene_espacio = (sessionsCount || 0) > 0;
  evento.tiene_agenda  = evento.tiene_espacio; // alias retrocompatible

  /* Catálogo de recompensas para el bloque "Premios" de la landing (sin saldo:
     eso es por boleta y va en /mi-ticket). */
  try {
    const { data: owner } = await supabase
      .from('eventos').select('owner_id').eq('id', evento.id).maybeSingle();
    if (owner?.owner_id) {
      evento.recompensas = await recompensasDisponibles(owner.owner_id, evento.id);
      /* Qué pasarelas tiene conectadas el organizador (sin exponer llaves). */
      const { data: pay } = await supabase.from('profiles')
        .select('mp_access_token, wompi_public_key').eq('id', owner.owner_id).maybeSingle();
      evento.pago_mp = Boolean(pay?.mp_access_token);
      evento.pago_wompi = Boolean(pay?.wompi_public_key);
    }
  } catch { evento.recompensas = []; }

  /* Expositores para el bloque "Directorio de expositores": solo fichas
     activas y ya publicadas (estado_ficha='completa'), con sus franjas. */
  try {
    const { data: fichas } = await supabase
      .from('networking_expositores')
      .select(COLS_DIRECTORIO)
      .eq('evento_id', evento.id).eq('activo', true).eq('estado_ficha', 'completa')
      .order('orden', { ascending: true }).order('nombre', { ascending: true });
    /* Con el nombre de la zona resuelto: la ficha guarda el id (0088) y quien
       mira el directorio necesita leer "Zona Gamer", no un identificador. Una
       zona que ya no existe deja `zona_nombre` en null y la ficha sale igual —
       el stand sigue estando, lo que caducó es su ubicación. */
    const zonas = await zonasDelEvento(evento.id).catch(() => []);
    const lista = conZona(fichas || [], zonas);
    if (lista.length) {
      const { data: franjas } = await supabase
        .from('agenda_sessions').select('id, titulo, inicio, fin, ubicacion, expositor_id')
        .in('expositor_id', lista.map(f => f.id))
        .neq('moderacion', 'pendiente').neq('moderacion', 'rechazado')
        .order('inicio', { ascending: true });
      const porExpo = {};
      for (const fr of (franjas || [])) (porExpo[fr.expositor_id] = porExpo[fr.expositor_id] || []).push(fr);
      for (const f of lista) f.franjas = porExpo[f.id] || [];
    }
    evento.expositores = lista;
    evento.tiene_expositores = lista.length > 0;
  } catch { evento.expositores = []; evento.tiene_expositores = false; }

  /* Lo que el evento hace, para los bloques «Agenda» y «Torneos» de la landing.
     Hasta ahora el catálogo de bloques tenía veinticinco tipos y ninguno para
     lo que el evento ES: quien montaba la página podía poner patrocinadores,
     galería y testimonios, pero no el programa ni el torneo. La información
     estaba y vivía sólo en páginas hermanas a las que hay que saber ir.

     Van con tope: una landing enseña lo que viene, no un listado entero. El
     bloque enlaza a la página completa. */
  try {
    const { data: proximas } = await supabase
      .from('agenda_sessions')
      /* `descripcion` desde el 11-sep: el bloque de agenda de la landing decia
         de cada actividad el titulo y la hora, y «Torneo gamer» a secas no dice
         que es. La columna ya estaba rellena en 14 de las 18 actividades de
         produccion. Mismo arreglo que en `lib/aforoZonas.js` para el mapa, que
         es el otro sitio donde se listan actividades. */
      .select('id, titulo, descripcion, tipo, inicio, fin, ubicacion, track, cupo, inscritos, requiere_inscripcion')
      .eq('evento_id', evento.id)
      .neq('moderacion', 'pendiente').neq('moderacion', 'rechazado')
      .order('inicio', { ascending: true })
      .limit(24);
    /* `libres` y `lleno` calculados aquí y no en la pantalla, igual que en
       `mapa_sesiones` y por la misma razón: la resta se hace en UN sitio. Dos
       pantallas restando por su cuenta acaban discrepando —una cuenta las
       canceladas y la otra no— y entonces la misma actividad dice «quedan 3»
       en el mapa y «completo» en la agenda.
       Es el dato que cambia lo que hace quien lo lee: «me apunto luego» y «me
       apunto ya» no son la misma decisión. */
    evento.agenda = (proximas || []).map(s => ({
      ...s,
      libres: s.cupo == null ? null : Math.max(0, s.cupo - (s.inscritos || 0)),
      lleno : s.cupo != null && (s.inscritos || 0) >= s.cupo,
    }));
  } catch { evento.agenda = []; }

  try {
    const { data: torneos } = await supabase
      .from('torneos').select('id, nombre, disciplina, formato, estado')
      .eq('evento_id', evento.id)
      .order('orden', { ascending: true }).order('created_at', { ascending: true });
    const lista = torneos || [];
    if (lista.length) {
      /* Cuántos equipos tiene cada uno: es el dato que dice si el torneo está
         vivo o es un nombre puesto hace un mes. Una cuenta y no las filas. */
      const { data: eqs } = await supabase
        .from('torneo_equipos').select('torneo_id').in('torneo_id', lista.map(t => t.id));
      const cuenta = {};
      for (const e of (eqs || [])) cuenta[e.torneo_id] = (cuenta[e.torneo_id] || 0) + 1;
      for (const t of lista) t.equipos = cuenta[t.id] || 0;
    }
    evento.torneos = lista;
    evento.tiene_torneo = lista.length > 0;
  } catch { evento.torneos = []; evento.tiene_torneo = false; }

  /* Sub-eventos ubicados en el mapa: se resuelven en vivo (título/hora frescos)
     a partir de los marcadores tipo 'sesion' de page_json.mapa. */
  try {
    const marc = Array.isArray(evento.page_json?.mapa?.marcadores) ? evento.page_json.mapa.marcadores : [];
    const sesionIds = [...new Set(marc.filter(m => m?.tipo === 'sesion' && m.sesion_id).map(m => m.sesion_id))];
    if (sesionIds.length) {
      /* Van tambien el cupo y los inscritos: en el mapa la pregunta del
         visitante no es solo "donde es el taller" sino "todavia puedo entrar".
         Sin eso, el marcador manda a la agenda a averiguarlo. */
      const { data: ses } = await supabase
        .from('agenda_sessions')
        .select('id, titulo, tipo, inicio, fin, ubicacion, track, cupo, inscritos, requiere_inscripcion')
        .in('id', sesionIds);
      evento.mapa_sesiones = (ses || []).map(s => ({
        ...s,
        libres: s.cupo == null ? null : Math.max(0, s.cupo - (s.inscritos || 0)),
        lleno : s.cupo != null && (s.inscritos || 0) >= s.cupo,
      }));
    } else {
      evento.mapa_sesiones = [];
    }
  } catch { evento.mapa_sesiones = []; }

  /* Aforo de las zonas en el mapa publico: SOLO si el organizador lo activa.

     Apagado por defecto y a proposito. Es un dato de operacion, y calcularlo
     aqui sale caro justo donde mas caro es: esta respuesta la pide cada
     visitante que abre la pagina, no un punado de gente del panel. Quien lo
     encienda sabe lo que gana --"la Zona Gamer esta llena, ve a otra"-- y lo
     que cuesta. */
  try {
    const zonasDecl = await zonasDelEvento(evento.id);
    const enElPlano = new Set(
      (Array.isArray(evento.page_json?.mapa?.marcadores) ? evento.page_json.mapa.marcadores : [])
        .filter(m => m?.tipo === 'zona' && m.zona_id).map(m => m.zona_id)
    );
    const puestas = zonasDecl.filter(z => enElPlano.has(z.id));

    if (puestas.length === 0) {
      evento.mapa_zonas = [];
      evento.mapa_aforo = null;
    } else {
      /* La AGENDA de cada zona sale siempre: saber que a las 3 hay torneo de
         FIFA en la Zona Gamer es información de visitante, y es lo que hace
         que valga la pena tocar el circulito.

         La OCUPACIÓN sólo si el organizador la publicó. Es dato de operación y
         se calcula por visitante, no por miembro del panel. */
      const agenda = await agendaPorZona(evento.id, puestas).catch(() => ({}));
      const conAforo = evento.page_json?.mapa?.mostrar_aforo ? await ocupacion(evento.id) : [];
      const aforoPorId = new Map(conAforo.map(z => [z.id, z]));

      evento.mapa_zonas = puestas.map(z => {
        const viva = aforoPorId.get(z.id);
        const a = agenda[z.id] || { agenda: [], ahora: [], siguiente: null };
        return {
          id: z.id, nombre: z.nombre, aforo_max: z.aforo_max,
          agenda: a.agenda, ahora: a.ahora, siguiente: a.siguiente,
          dentro: viva ? viva.dentro : null,
          lleno : viva ? Boolean(z.aforo_max && viva.dentro >= z.aforo_max) : null,
          ocupacion_pct: viva ? viva.ocupacion_pct : null,
          excedido: viva ? viva.excedido : null,
          /* Semáforo para el efecto "en fuego" del mapa (lib/aforoZonas.js):
             'en_fuego' al 100%, 'caliente' desde el 85%. null sin aforo
             publicado o sin tope — el círculo es sólo el sitio. */
          nivel: viva ? viva.nivel : null,
        };
      });
      /* Se conserva `mapa_aforo` con la forma de antes: hay páginas publicadas
         que ya la leen y no tienen por qué enterarse de este cambio. */
      evento.mapa_aforo = evento.page_json?.mapa?.mostrar_aforo
        ? evento.mapa_zonas.map(z => ({ id: z.id, nombre: z.nombre, dentro: z.dentro, aforo_max: z.aforo_max, lleno: z.lleno }))
        : null;
    }
  } catch { evento.mapa_zonas = []; evento.mapa_aforo = null; }

  supabase.from('event_views').insert({
    evento_id    : evento.id,
    visitor_hash : visitorHash(req),
    source       : classifySource(req.headers['referer'] || req.headers['referrer']),
    referrer     : req.headers['referer'] || null,
  }).then(() => {}, () => {});

  /* owner_id solo hacía falta para decidir si el dueño puede previsualizar
     su borrador (arriba) — no es dato del público, no viaja en la respuesta. */
  delete evento.owner_id;

  /* De `page_json`, sólo lo que pinta la página pública (D-02,
     lib/pageJsonPublico.js). Las zonas y la marca se añaden abajo desde sus
     tablas y columnas, que ya son públicas. */
  evento.page_json = pageJsonPublico(evento.page_json);

  /* ── `?seccion=` — la respuesta recortada para un embed ───────────────────
     Quien incrusta UNA sección en su web recibía la landing ENTERA y se
     quedaba con su bloque en el navegador. Todo lo demás —el resto de bloques
     con su configuración, las otras páginas— seguía ahí, en el DOM de una web
     ajena, invisible pero legible.

     Se recorta aquí y no en una ruta nueva a propósito: la decisión de quién
     puede ver este evento (borrador sólo para el dueño, `deleted_at`, los
     contadores de arriba) ya está resuelta en esta función y no debe existir
     una segunda copia que se olvide de la mitad.

     El bloque sale de la landing ya validada, así que va tal cual: lo escribió
     `fallaPaginas` y no hay nada nuevo que sanear. Cuando la sección no es un
     bloque —el torneo, la agenda, el registro— o no está puesta en la página,
     se van TODAS las páginas: esas secciones se alimentan del evento y el
     frontend las pinta con sus valores por defecto. */
  if (req.query.seccion !== undefined) {
    const bloque = bloqueDeSeccion(evento.paginas, req.query.seccion);
    evento.paginas = bloque ? [{ blocks: [bloque] }] : [];
    if (evento.page_json && typeof evento.page_json === 'object') {
      /* `blocks` suelto es la forma de antes de que hubiera páginas; se recorta
         igual, que si no el recorte se salta por la puerta vieja. */
      evento.page_json = { ...evento.page_json, pages: evento.paginas, blocks: [] };
    }
  }

  /* `conSitio` devuelve el evento con la marca, las páginas y el navbar
     también dentro de `page_json` (0064). La página pública lleva años
     leyendo `page_json.branding` y no tiene por qué enterarse de que ahora
     viven en columnas propias. */
  /* Y con sus zonas dentro, que desde la 0092 ya no viven en `page_json`: el
     bloque de mapa de la landing las busca ahí para poner nombre a cada punto
     del plano. */
  /* El HTML de una página propia no viaja aquí: pesa, y la página de GESTEK
     no lo pinta —lo pide aparte, aislado (`/slug/:slug/pagina-html/:pagina`). */
  evento.paginas = sinHtml(evento.paginas);
  /* El borrador y la publicación pendiente del tema no son públicos: sólo el
     tema publicado viaja en `page_json.tema` (lib/temaServicio.js). */
  const publico = conSitio(await conZonas(evento));
  if (publico.page_json) publico.page_json = sinBorradoresDeTema(publico.page_json);
  res.json({ evento: publico });
});

/* ── Página propia en HTML (lib/paginaHtml.js, lib/paginaHtmlServicio.js) ──
 *
 * Se sirve desde la API y no desde la página de GESTEK, con `sandbox` en la
 * cabecera: el HTML lo escribió el organizador (o su IA) y lo ve todo el
 * público, así que no puede correr con el origen de GESTEK.
 *
 * Y SÓLO como iframe: si el navegador dice que lo abre como pestaña
 * (`Sec-Fetch-Dest: document`), se redirige a la página del evento en el
 * frontend. Así el HTML del usuario nunca es «una página de la API» que se
 * pueda mandar por enlace. Sin la cabecera (clientes viejos, curl) se sirve:
 * el sandbox sigue aislándolo. */
function seAbreComoIframe(req, res) {
  /* La respuesta depende de esta cabecera (HTML o redirección): una caché
     compartida (CDN, proxy) tiene que separarlas, o serviría el HTML a una
     navegación de pestaña (N7). */
  if (res) res.vary('Sec-Fetch-Dest');
  const dest = String(req.get('sec-fetch-dest') || '').toLowerCase();
  return !dest || dest === 'iframe';
}

const CABECERAS_BORRADOR = {
  'Cache-Control': 'no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Referrer-Policy': 'no-referrer',
};

function errorPagina(res, e, { texto = false } = {}) {
  const status = e?.status || 500;
  const mensaje = status >= 500 ? 'No se pudo cargar la página.' : e.message;
  if (status >= 500) console.error('[pagina-html]', e?.message);
  if (texto) return res.status(status).type('text/plain').send(mensaje);
  return res.status(status).json({ error: mensaje, ...(e?.detalle !== undefined && status < 500 ? { detalle: e.detalle } : {}) });
}

router.get('/slug/:slug/pagina-html/:pagina', paginaPublicaLimiter, async (req, res) => {
  if (!seAbreComoIframe(req, res)) {
    return res.redirect(302, `${baseFrontend()}/explorar/${encodeURIComponent(req.params.slug)}`);
  }
  try {
    const pub = await paginaHtmlServicio.publicadoPorSlug(req.params.slug, req.params.pagina);
    if (!pub) return res.status(404).type('text/plain').send('Esta página no existe o no está publicada.');
    const evento = await datosPaginaCacheada(pub.evento.slug);
    if (!evento) return res.status(404).type('text/plain').send('Esta página no existe o no está publicada.');
    cabecerasPagina(res, ALLOWED_ORIGINS);
    res.setHeader('Cache-Control', 'public, max-age=60');
    /* El mismo contexto que la vista previa del borrador: la página no puede
       saber si está publicada o en vista previa (NR2). */
    res.send(inyectarPuente(pub.html, evento, {}));
  } catch (e) { return errorPagina(res, e, { texto: true }); }
});

/* Los datos vivos de la página (`GESTEK.datos()` → el host los pide aquí y
   se los pasa al iframe). La misma barrera que la página: no público → 404. */
router.get('/slug/:slug/pagina-datos', paginaDatosLimiter, async (req, res) => {
  try {
    /* Canónicas (válidas, sin repetir, en orden): la clave de la caché. */
    const secciones = normalizarSecciones(typeof req.query.secciones === 'string' ? req.query.secciones : undefined);
    const evento = await datosPaginaCacheada(req.params.slug, { secciones });
    if (!evento) return res.status(404).json({ error: 'Este evento no existe o no está publicado.' });
    res.set('Cache-Control', 'public, max-age=30');
    res.json({ evento });
  } catch (e) { return errorPagina(res, e); }
});

/* El contrato del puente: lo copia el frontend (src/lib/puentePagina.js) y una
   prueba de instantánea compara las dos copias. */
router.get('/pagina-html/contrato', (_req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  res.json({
    version: VERSION_PUENTE, acciones: ACCIONES, destinos: DESTINOS, eventos_host: EVENTOS_HOST, secciones: SECCIONES,
    /* El host usa el mismo `sandbox` en su iframe y valida `externo` con el
       mismo tope; las listas de la CSP van para enseñarlas en el editor. */
    sandbox: SANDBOX, max_url_externa: MAX_URL_EXTERNA, cdn_permitidos: CDN_PERMITIDOS, marcos_permitidos: MARCOS_PERMITIDOS,
  });
});

/* El BORRADOR, sólo con el enlace firmado (lib/vistaPreviaPagina.js): 30 min,
   atado al hash del borrador. Funciona aunque el evento esté en borrador. */
router.get('/pagina-html/borrador/:token', vistaBorradorLimiter, async (req, res) => {
  res.set(CABECERAS_BORRADOR);
  if (!seAbreComoIframe(req, res)) {
    return res.redirect(302, `${baseFrontend()}/vista-previa/${encodeURIComponent(req.params.token)}`);
  }
  try {
    const b = await paginaHtmlServicio.borradorPorToken(req.params.token);
    const evento = await datosPagina(b.evento.id, { barrera: false });
    cabecerasPagina(res, ALLOWED_ORIGINS);
    res.set(CABECERAS_BORRADOR);
    /* Sin `vista_previa`: la página tiene que portarse igual aquí que
       publicada. Quien sabe que es vista previa es el host, no el HTML. */
    res.send(inyectarPuente(b.html, evento || {}, {}));
  } catch (e) { return errorPagina(res, e); }
});

router.get('/pagina-html/borrador/:token/datos', vistaBorradorLimiter, async (req, res) => {
  res.set(CABECERAS_BORRADOR);
  try {
    const b = await paginaHtmlServicio.borradorPorToken(req.params.token);
    const evento = await datosPagina(b.evento.id, { barrera: false });
    res.json({
      evento_id: b.evento.id, slug: b.evento.slug, titulo: b.evento.titulo,
      pagina: b.pagina, tipo: b.tipo, hash: b.hash, expira_en: b.expira_en, evento,
    });
  } catch (e) { return errorPagina(res, e); }
});

/* La vista previa del editor: pinta el HTML que todavía no se ha guardado,
   que le llega por `postMessage` desde el panel. También sólo como iframe. */
router.get('/pagina-html/vista', (req, res) => {
  if (!seAbreComoIframe(req, res)) return res.redirect(302, baseFrontend());
  cabecerasPagina(res, ALLOWED_ORIGINS);
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.send(documentoVistaPrevia(ALLOWED_ORIGINS));
});

/* Carga pública (solo lectura) de un torneo: equipos + partidos sin datos
   sensibles. Reutilizada por la vista singular y la de un torneo concreto. */
async function cargarTorneoPublico(torneo) {
  const { data: equipos, error: eEquipos } = await supabase
    .from('torneo_equipos').select('id, nombre, foto_url').eq('torneo_id', torneo.id).order('created_at', { ascending: true });
  const { data: partidos, error: ePartidos } = await supabase
    .from('torneo_partidos')
    .select('id, ronda, orden, equipo_a_id, equipo_b_id, marcador_a, marcador_b, estado, cancha, fecha_hora, fase, grupo')
    .eq('torneo_id', torneo.id)
    .order('ronda', { ascending: true })
    .order('orden', { ascending: true });
  /* Cuándo y dónde se juega, que sale del sub-evento vinculado.

     La página pública de un torneo enseñaba el nombre, la disciplina, el
     formato y dos equipos. Ni fecha, ni sede, ni a qué hora — y es la pantalla
     que abre alguien para decidir si le interesa. El dato existía: la N-Fase 2
     puso el «¿cuándo se juega?» dentro del alta del torneo, en
     `agenda_sessions.torneo_id`, y esta consulta nunca lo miró.

     `maybeSingle` no: un torneo puede tener varias sesiones —una por jornada— y
     lo que interesa es la primera, que es cuando empieza. */
  const { data: cuando } = await supabase
    .from('agenda_sessions')
    .select('id, titulo, inicio, fin, ubicacion, track')
    .eq('torneo_id', torneo.id)
    .order('inicio', { ascending: true })
    .limit(1);

  /* Esto lo ve el PÚBLICO: una llave vacía se lee como «el torneo aún no
     tiene equipos», y con eso alguien decide no venir. Si lo que pasó es que
     no pudimos leerlo, al menos queda dicho dónde mirar. */
  if (eEquipos)  console.error(`[público] equipos del torneo ${torneo.id}: ${eEquipos.message}`);
  if (ePartidos) console.error(`[público] partidos del torneo ${torneo.id}: ${ePartidos.message}`);

  return {
    torneo,
    equipos: equipos || [],
    partidos: partidos || [],
    cuando: (cuando && cuando[0]) || null,
  };
}

async function eventoPublicado(slug, requesterId) {
  /* Se traen también el título y el organizador: las páginas públicas que
     cuelgan del evento (torneo, agenda) necesitan pintar su cabecera y el
     enlace de vuelta, y antes solo recibían el id — por eso flotaban sin
     contexto. */
  const { data: evento } = await supabase
    .from('eventos')
    .select(`id, estado, titulo, slug, owner_id,
             organizador:profiles!owner_id(nombre, empresa, branding, empresa_logo_url)`)
    .eq('slug', slug).is('deleted_at', null).maybeSingle();
  if (!evento) return null;
  /* Igual que en /slug/:slug: el dueño puede previsualizar su borrador,
     nadie más. */
  const puedePrevisualizar = Boolean(requesterId) && (requesterId === evento.owner_id || esSoporteDeEventos(requesterId));
  if (evento.estado !== 'publicado' && !puedePrevisualizar) return null;
  delete evento.owner_id;
  return evento;
}

/* GET /eventos/publicos/slug/:slug/torneos — lista de torneos del evento. */
router.get('/slug/:slug/torneos', async (req, res) => {
  const evento = await eventoPublicado(req.params.slug, req.user?.id);
  if (!evento) return res.status(404).json({ error: 'Evento no disponible.' });
  const { data: torneos, error: eTorneos } = await supabase
    .from('torneos').select('id, nombre, formato, estado, disciplina, fase_actual, orden')
    .eq('evento_id', evento.id)
    .order('orden', { ascending: true }).order('created_at', { ascending: true });
  /* Lista vacía en público = «este evento no tiene torneos». Es una afirmación,
     y aquí se estaba haciendo también cuando la consulta fallaba. */
  if (eTorneos) console.error(`[público] torneos de ${evento.id}: ${eTorneos.message}`);
  res.json({ torneos: torneos || [] });
});

/* GET /eventos/publicos/slug/:slug/torneos/:torneoId — un torneo concreto. */
router.get('/slug/:slug/torneos/:torneoId', async (req, res) => {
  const evento = await eventoPublicado(req.params.slug, req.user?.id);
  if (!evento) return res.status(404).json({ error: 'Evento no disponible.' });
  const { data: torneo } = await supabase
    .from('torneos').select('id, nombre, formato, estado, disciplina, fase_actual, num_grupos, avanzan_por_grupo')
    .eq('id', req.params.torneoId).eq('evento_id', evento.id).maybeSingle();
  if (!torneo) return res.status(404).json({ error: 'Torneo no encontrado.' });
  res.json({ ...(await cargarTorneoPublico(torneo)), evento });
});

/* GET /eventos/publicos/slug/:slug/torneo — RETROCOMPAT: primer torneo,
   más la lista de todos para que la página pública ofrezca el selector. */
router.get('/slug/:slug/torneo', async (req, res) => {
  const evento = await eventoPublicado(req.params.slug, req.user?.id);
  if (!evento) return res.status(404).json({ error: 'Evento no disponible.' });

  const { data: torneos } = await supabase
    .from('torneos').select('id, nombre, formato, estado, disciplina, fase_actual, num_grupos, avanzan_por_grupo')
    .eq('evento_id', evento.id)
    .order('orden', { ascending: true }).order('created_at', { ascending: true });

  if (!torneos || !torneos.length) return res.json({ torneo: null, torneos: [] });
  const full = await cargarTorneoPublico(torneos[0]);
  res.json({ ...full, torneos, evento });
});

/* Campeón de un torneo ya terminado.

   Se calcula, no se guarda: no hay columna `ganador` y añadirla obligaría a
   mantenerla al día en cada edición de marcador. Dos formas según el formato:
     - eliminación (y grupos+eliminación): gana el que ganó el último partido
       jugado de la ronda más alta;
     - liga: el primero de la tabla por puntos y luego diferencia de goles,
       con el mismo criterio que ya usa la página pública del torneo.
   Devuelve null mientras quede algo por jugar: un campeón provisional es
   peor que ninguno. */
function campeonDe(torneo, equipos, partidos) {
  const jugados = partidos.filter(p => p.estado === 'jugado');
  if (!jugados.length || jugados.length !== partidos.length) return null;
  const porId = new Map(equipos.map(e => [e.id, e]));

  if (torneo.formato === 'liga') {
    const tabla = new Map(equipos.map(e => [e.id, { id: e.id, puntos: 0, gf: 0, gc: 0 }]));
    for (const p of jugados) {
      const a = tabla.get(p.equipo_a_id), b = tabla.get(p.equipo_b_id);
      if (!a || !b) continue;
      a.gf += p.marcador_a; a.gc += p.marcador_b;
      b.gf += p.marcador_b; b.gc += p.marcador_a;
      if (p.marcador_a > p.marcador_b) a.puntos += 3;
      else if (p.marcador_a < p.marcador_b) b.puntos += 3;
      else { a.puntos += 1; b.puntos += 1; }
    }
    const [primero] = [...tabla.values()]
      .sort((x, y) => y.puntos - x.puntos || (y.gf - y.gc) - (x.gf - x.gc));
    return primero ? porId.get(primero.id) || null : null;
  }

  const ultimaRonda = Math.max(...jugados.map(p => Number(p.ronda) || 0));
  const finales = jugados.filter(p => Number(p.ronda) === ultimaRonda);
  if (finales.length !== 1) return null;          // aún no hay una sola final
  const f = finales[0];
  if (f.marcador_a === f.marcador_b) return null; // empate sin desempatar
  return porId.get(f.marcador_a > f.marcador_b ? f.equipo_a_id : f.equipo_b_id) || null;
}

/* GET /eventos/publicos/slug/:slug/torneos-resumen
   Todos los torneos del evento con su campeón y sus participantes, sin el
   fixture entero. Es lo que se incrusta en la web del organizador: quien la
   visita quiere saber quién ganó y quién jugó, no navegar el bracket. */
router.get('/slug/:slug/torneos-resumen', async (req, res) => {
  const evento = await eventoPublicado(req.params.slug, req.user?.id);
  if (!evento) return res.status(404).json({ error: 'Evento no disponible.' });

  const { data: torneos } = await supabase
    .from('torneos').select('id, nombre, formato, estado, disciplina, fase_actual, orden, categoria_id')
    .eq('evento_id', evento.id)
    .order('orden', { ascending: true }).order('created_at', { ascending: true });

  const lista = [];
  for (const t of torneos || []) {
    const { equipos, partidos } = await cargarTorneoPublico(t);
    lista.push({
      ...t,
      equipos,
      campeon: campeonDe(t, equipos, partidos),
      partidos_jugados: partidos.filter(p => p.estado === 'jugado').length,
      partidos_total: partidos.length,
    });
  }

  /* El árbol de categorías (#48) viaja plano con la respuesta: la página lo
     arma sola y así navegar de "deportes" a "contacto" no cuesta una petición
     por nivel. Si la 0062 no está aplicada, se devuelve vacío y la vista cae
     a la lista de siempre. */
  let categorias = [];
  try {
    const { data } = await supabase
      .from('torneo_categorias').select('id, padre_id, nombre, orden')
      .eq('evento_id', evento.id)
      .order('orden', { ascending: true }).order('nombre', { ascending: true });
    categorias = data || [];
  } catch { categorias = []; }

  res.json({ evento, torneos: lista, categorias });
});

/* GET /eventos/publicos/slug/:slug/ranking
   Clasificación de expositores por puntos otorgados en sus stands.

   Sólo expositores, nunca asistentes: el ranking de personas se calcula sobre
   `ticket_interacciones` y publicarlo expondría quién fue al evento y cuánto
   se movió, que es dato de asistente y no información del evento. La versión
   interna de esa tabla vive en el panel y ahí se queda. */
router.get('/slug/:slug/ranking', async (req, res) => {
  const evento = await eventoPublicado(req.params.slug, req.user?.id);
  if (!evento) return res.status(404).json({ error: 'Evento no disponible.' });

  const { data, error } = await supabase.from('ticket_interacciones')
    .select('expositor_id, puntos')
    .eq('evento_id', evento.id).not('expositor_id', 'is', null);
  if (error) return errorInterno(res, error);

  const agg = {};
  for (const r of data || []) {
    const k = r.expositor_id;
    agg[k] = agg[k] || { expositor_id: k, puntos: 0, interacciones: 0 };
    agg[k].puntos += Number(r.puntos || 0);
    agg[k].interacciones += 1;
  }

  const ids = Object.keys(agg);
  let fichas = [];
  if (ids.length) {
    /* Sólo fichas publicadas: un expositor que aún no completó la suya no
       tiene por qué aparecer con su nombre interno en la web de nadie. */
    const { data: exps } = await supabase.from('networking_expositores')
      .select(COLS_TARJETA)
      .in('id', ids).eq('activo', true).eq('estado_ficha', 'completa');
    fichas = exps || [];
  }
  const porId = new Map(fichas.map(f => [f.id, f]));

  const ranking = ids
    .filter(id => porId.has(id))
    .map(id => ({ ...agg[id], ...porId.get(id) }))
    .sort((x, y) => y.puntos - x.puntos || y.interacciones - x.interacciones);

  res.json({ evento, ranking });
});

/* GET /eventos/publicos/cupo/:token
   ¿Sigue en pie la oferta de cupo que le llegó por correo?

   La página pública lo consulta antes de pintar nada, para poder decir "este
   cupo es tuyo hasta las 19:40" en vez de dejar que la persona rellene el
   formulario entero y se entere al final de que llegó tarde. No devuelve el
   correo ni el nombre de nadie: sólo si vale, para qué boleta y hasta cuándo. */
/* Por qué no vale, cuando no vale.
 *
 * Antes esto era un único `valida: false` y la página contestaba lo mismo a
 * tres personas muy distintas — entre ellas, a quien YA COMPRÓ con ese enlace:
 * se le decía «sigues en la fila, si se libera otro te avisamos», y esa
 * persona se queda esperando un correo que no va a llegar porque ya tiene su
 * boleta. Decirlo mal es peor que no decir nada.
 *
 * Se puede distinguir porque `consumirOferta` ya no borra el token: la fila
 * sigue ahí, con su estado. No se devuelve ni el correo ni el nombre — sólo el
 * motivo, que es lo que la pantalla necesita para escribir una frase cierta. */
async function porQueNoVale(token) {
  if (!token || typeof token !== 'string') return 'desconocido';
  const { data } = await supabase
    .from('event_waitlist')
    .select('estado, oferta_expira')
    .eq('oferta_token', token)
    .maybeSingle();
  if (!data) return 'desconocido';
  if (data.estado === 'purchased') return 'ya_usado';
  if (data.estado === 'contacted') return 'vencido';   // sigue siendo suya, pero pasó el plazo
  return 'paso_al_siguiente';                          // 'expired' / 'active': el barrido ya la movió
}

router.get('/cupo/:token', async (req, res) => {
  const oferta = await validarOferta(req.params.token);
  if (!oferta) return res.json({ valida: false, motivo: await porQueNoVale(req.params.token) });

  const { data: tipo } = await supabase
    .from('ticket_types').select('id, nombre').eq('id', oferta.ticket_type_id).maybeSingle();
  const { data: ev } = await supabase
    .from('eventos').select('slug, titulo').eq('id', oferta.evento_id).maybeSingle();

  res.json({
    valida: true,
    expira: oferta.oferta_expira,
    ticket_type_id: oferta.ticket_type_id,
    ticket_type_nombre: tipo?.nombre || null,
    evento_slug: ev?.slug || null,
    evento_titulo: ev?.titulo || null,
  });
});

/* GET /eventos/publicos/slug/:slug/agenda — agenda completa de solo
   lectura (todas las salas/tracks), sin necesidad de login ni boleta.
   Los favoritos personales se consultan aparte (requieren boleta), vía
   /eventos/:eventoId/agenda/mis-favoritos. */
router.get('/slug/:slug/agenda', recordarParaAnonimos(paginaPublica, (req) => `agenda|${req.params.slug}|${JSON.stringify(req.query)}`), async (req, res) => {
  const { slug } = req.params;

  const { data: evento } = await supabase
    .from('eventos').select('id, estado, owner_id, timezone').eq('slug', slug).is('deleted_at', null).maybeSingle();
  const puedePrevisualizar = Boolean(req.user?.id)
    && (req.user.id === evento?.owner_id || esSoporteDeEventos(req.user.id));
  if (!evento || (evento.estado !== 'publicado' && !puedePrevisualizar)) return res.status(404).json({ error: 'Evento no disponible.' });

  /* Los campos de inscripción viajan con la agenda desde la 0055/0059: la
     página pública necesita saber cuáles piden apuntarse, cuánto queda libre y
     qué se pregunta. Antes había que pedirlos aparte a /sesiones, y la agenda
     pública —que es donde la gente los ve— no los tenía. */
  const { data: sessions, error: eSes } = await supabase
    .from('agenda_sessions')
    .select(`id, titulo, descripcion, inicio, fin, track, ubicacion, tipo, torneo_id, expositor_id,
             requiere_inscripcion, cupo, inscritos, formulario_modo,
             speaker:speakers!speaker_id(id, nombre, foto_url, empresa),
             expositor:networking_expositores!expositor_id(id, nombre, logo_url)`)
    .eq('evento_id', evento.id)
    .neq('moderacion', 'pendiente').neq('moderacion', 'rechazado')
    .order('inicio', { ascending: true });

  /* Sin la 0055 esas columnas no existen y el select falla entero. Se
     reintenta sin ellas: la agenda se sigue viendo, sólo que sin inscripción. */
  if (eSes) {
    /* Es la agenda que ve el público. Vacía se lee como «este evento no tiene
       programa», y con eso alguien decide no venir. */
    const { data: basico, error: eBasico } = await supabase
      .from('agenda_sessions')
      .select(`id, titulo, descripcion, inicio, fin, track, ubicacion, tipo, torneo_id, expositor_id,
               speaker:speakers!speaker_id(id, nombre, foto_url, empresa),
               expositor:networking_expositores!expositor_id(id, nombre, logo_url)`)
      .eq('evento_id', evento.id)
      .neq('moderacion', 'pendiente').neq('moderacion', 'rechazado')
      .order('inicio', { ascending: true });
    if (eBasico) console.error(`[público] agenda de ${evento.id} (camino básico): ${eBasico.message}`);
    return res.json({ evento_id: evento.id, evento, sessions: basico || [], preguntas: {}, inscripcion_lista: false });
  }

  const lista = (sessions || []).map(s => ({
    ...s,
    libres: s.cupo == null ? null : Math.max(0, s.cupo - (s.inscritos || 0)),
    lleno : s.cupo != null && (s.inscritos || 0) >= s.cupo,
    pide_datos: (s.formulario_modo || 'ninguno') !== 'ninguno',
  }));

  /* Las preguntas de los sub-eventos con formulario propio, todas de una vez:
     una petición por sub-evento al abrir el formulario sería una cascada. Las
     del modo 'evento' no se mandan aquí — son el formulario de compra entero y
     ya viaja en la carga del evento. */
  const conPropio = lista.filter(s => s.formulario_modo === 'propio').map(s => s.id);
  const preguntas = {};
  if (conPropio.length) {
    /* Ésta va a buscar precisamente lo contrario que `camposDelEvento`: las
       preguntas DE las sesiones. `in('session_id', …)` ya excluye las del
       evento, así que no hay filtro que añadir. */
    const { data: campos } = await supabase
      .from('event_form_fields')
      .select('id, session_id, etiqueta, requerido, tipo, opciones, ayuda, orden')
      .in('session_id', conPropio)
      .order('orden', { ascending: true });
    for (const c of (campos || [])) {
      (preguntas[c.session_id] = preguntas[c.session_id] || []).push(c);
    }
  }

  res.json({ evento_id: evento.id, evento, sessions: lista, preguntas, inscripcion_lista: true });
});

/* GET /eventos/publicos/slug/:slug/rueda
 *
 * La rueda de negocios, para quien todavia no es nadie aqui.
 *
 * ── Que se ve, y por que es solo lectura ─────────────────────────────────
 *
 * Quien recibe, en que mesa, a que horas queda sitio, y un contacto si esa
 * persona quiso publicarlo. Nada mas.
 *
 * No se puede reservar desde aqui a proposito: los vendedores no se registran
 * solos. Los sienta el gestionador, o se ponen en contacto por fuera. Poner un
 * boton de «reservar» sin cuenta convertiria la rueda en una lista de nombres
 * que cualquiera puede llenar.
 *
 * ── Los datos de contacto ────────────────────────────────────────────────
 *
 * Aqui hay correos y telefonos de personas. Solo salen los de quien lo
 * autorizo —`contacto_publico`, que nace apagado— y esa comprobacion se hace
 * en el SERVIDOR: filtrarlos en la pantalla dejaria los datos viajando en la
 * respuesta, y una respuesta es un archivo de texto que cualquiera abre con la
 * consola del navegador.
 *
 * Las horas ocupadas se dicen como ocupadas, sin decir por quien. Que la mesa
 * este llena a las 10 es informacion util; quien esta sentado, no es de nadie.
 */
/* Sin `publica(...)` propio: este router entero ya lo declara arriba, en el
   `router.use` de la linea 57. Ponerlo aqui ademas era llamar a un
   identificador que en este archivo no existe — y eso no lo caza el compilador
   ni la prueba de contratos entre modulos, que solo mira los require
   desestructurados. El backend no tiene linter; esta es la clase de fallo que
   uno tendria. */
router.get('/slug/:slug/rueda', recordarParaAnonimos(paginaPublica, (req) => `rueda|${req.params.slug}`), async (req, res) => {
  const { data: evento } = await supabase
    .from('eventos')
    .select('id, titulo, slug, estado, deleted_at, fecha_inicio, timezone')
    .eq('slug', req.params.slug)
    .maybeSingle();

  if (!evento || evento.deleted_at || evento.estado !== 'publicado') {
    return res.status(404).json({ error: 'Este evento no existe o no está publicado.' });
  }

  const { data: mesas, error } = await supabase
    .from('networking_expositores')
    .select(`
      id, nombre, stand, logo_url, descripcion, categoria_negocio, sitio_web,
      contacto_publico, contacto_nombre, contacto_email, contacto_telefono,
      horarios:networking_horarios!expositor_id(id, inicio, fin)
    `)
    .eq('evento_id', evento.id)
    .eq('rol', 'comprador')
    .eq('activo', true)
    .order('orden', { ascending: true });

  /* Se MIRA el error. Sin `rol` —si la 0105 no esta corrida— PostgREST
     contesta con un error, no con una lista vacia, y sin mirarlo la rueda
     saldria vacia sin que nadie supiera por que. Ya ha pasado en esta base
     con `zonas.tipo`. */
  if (error) {
    console.error(`[rueda] la consulta fallo (¿falta la 0105?): ${error.message}`);
    return res.status(503).json({ error: 'La rueda de negocios no está disponible ahora mismo.' });
  }

  /* Que horas estan tomadas. Una sola consulta para todas las mesas: una por
     mesa serian veinte peticiones a la base para pintar una tabla. */
  const idsHorario = (mesas || []).flatMap(m => (m.horarios || []).map(h => h.id));
  let tomados = new Set();
  if (idsHorario.length) {
    const { data: citas } = await supabase
      .from('networking_citas')
      .select('horario_id')
      .in('horario_id', idsHorario)
      .neq('estado', 'cancelada');
    tomados = new Set((citas || []).map(c => c.horario_id));
  }

  const rueda = (mesas || []).map(m => ({
    id: m.id,
    nombre: m.nombre,
    mesa: m.stand || null,
    logo_url: m.logo_url,
    descripcion: m.descripcion,
    categoria: m.categoria_negocio,
    sitio_web: m.sitio_web,
    /* El contacto sale entero o no sale. Medio contacto —el nombre sin el
       correo— no sirve para nada y sigue siendo un dato personal. */
    contacto: m.contacto_publico
      ? { nombre: m.contacto_nombre, email: m.contacto_email, telefono: m.contacto_telefono }
      : null,
    horarios: (m.horarios || [])
      .sort((a, b) => new Date(a.inicio) - new Date(b.inicio))
      .map(h => ({ id: h.id, inicio: h.inicio, fin: h.fin, libre: !tomados.has(h.id) })),
  }));

  res.json({
    evento: { id: evento.id, titulo: evento.titulo, slug: evento.slug, fecha_inicio: evento.fecha_inicio },
    rueda,
    /* Para que la pantalla pueda decir «todavia no hay mesas» en vez de
       quedarse en blanco, que es lo que hace una lista vacia sin contexto. */
    total: rueda.length,
  });
});

/* GET /eventos/publicos/slug/:slug/invitaciones?inv=<token>
 *
 * La página «Tus invitaciones»: todos los eventos del MISMO organizador del
 * evento `:slug` donde el correo de ese enlace tiene una entrada privada, con
 * sus entradas. Un solo enlace por invitado, aunque esté invitado a varias
 * entradas o a varios eventos (1 de diciembre de 2026).
 *
 * El slug sólo dice DE QUÉ ORGANIZADOR es el enlace —para no poner su id en
 * la URL—; la lista sale de todos sus eventos publicados. */
router.get('/slug/:slug/invitaciones', authLimiter, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  const token = String(req.query.inv || '');
  const { data: base } = await supabase
    .from('eventos').select('owner_id').eq('slug', req.params.slug).is('deleted_at', null).maybeSingle();
  if (!base?.owner_id) return res.status(404).json({ error: 'Este enlace de invitación no es válido.' });

  const { data: eventos, error } = await supabase
    .from('eventos')
    .select('id, slug, titulo, cover_url, fecha_inicio, fecha_fin, timezone, location_nombre, estado, ticket_types(id, nombre, activo)')
    .eq('owner_id', base.owner_id)
    .eq('estado', 'publicado')
    .is('deleted_at', null);
  if (error) return res.status(500).json({ error: 'No se pudieron consultar las invitaciones.' });

  const tipos = (eventos || []).flatMap(e => (e.ticket_types || []).filter(t => t.activo));
  const listas = await listasDeEntrada(tipos.map(t => t.id));
  const r = resolverInvitaciones(listas, base.owner_id, token);
  if (!r) return res.status(404).json({ error: 'Este enlace de invitación no es válido o ya no está vigente.' });

  const invitaciones = (eventos || [])
    .map(e => ({
      slug: e.slug, titulo: e.titulo, cover_url: e.cover_url,
      fecha_inicio: e.fecha_inicio, fecha_fin: e.fecha_fin, timezone: e.timezone,
      location_nombre: e.location_nombre,
      entradas: (e.ticket_types || []).filter(t => t.activo && r.tipoIds.includes(t.id))
        .map(t => ({ id: t.id, nombre: t.nombre })),
    }))
    .filter(e => e.entradas.length)
    .sort((a, b) => String(a.fecha_inicio || '').localeCompare(String(b.fecha_inicio || '')));

  res.json({ email: r.email, invitaciones });
});

/* POST /eventos/publicos/invitacion-pendiente { email }
   Por POST y no por GET: el correo iba en la query string y quedaba escrito en
   los logs de acceso del servidor. Lleva `enumLimiter` porque contesta sobre
   datos de otra persona (si un correo está invitado) y se puede enumerar; no
   `authLimiter`, que no cuenta el `{invitado:false}` de un 200 (D-01). */
router.post('/invitacion-pendiente', enumLimiter, async (req, res) => {
  const email = (req.body?.email || '').toLowerCase().trim();
  if (!email || !email.includes('@')) return res.status(400).json({ error: 'Email inválido.' });

  const { data, error } = await supabase
    .from('event_members')
    .select(`
      id, rol, evento_id,
      evento:eventos!evento_id(id, titulo)
    `)
    .eq('email', email)
    .eq('status', 'invited')
    .order('invited_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) return errorInterno(res, error);
  if (!data) return res.json({ invitado: false });

  res.json({
    invitado: true,
    rol: data.rol,
    eventoId: data.evento_id,
    eventoTitulo: data.evento?.titulo || null,
  });
});

/* POST /eventos/publicos/slug/:slug/reservar */
router.post('/slug/:slug/reservar', async (req, res) => {
  const { slug } = req.params;
  const { ticket_type_id, email, nombre, telefono } = req.body;

  if (!ticket_type_id) return res.status(400).json({ error: 'Selecciona un tipo de boleta.' });
  /* Si viene un correo tiene que ser uno de verdad; si no viene ninguno, que
     sea obligatorio o no se decide más abajo, cuando ya se sabe qué evento es
     (el organizador lo configura en Comercial → Proceso de compra). */
  if (email && !email.includes('@')) return res.status(400).json({ error: 'Ese correo no es válido.' });

  const cap = await verifyTurnstile(req.body.captcha_token, clientIp(req));
  if (!cap.ok) return res.status(400).json({ error: 'Verificación anti-bot fallida. Recargá e intentá de nuevo.' });

  const { data: evento, error: e1 } = await supabase
    .from('eventos')
    .select('id, owner_id, titulo, cover_url, fecha_inicio, location_nombre, estado, deleted_at, aforo_total, aforo_vendido, pago_llave, pago_qr_url, pago_instrucciones, page_json')
    .eq('slug', slug).maybeSingle();
  if (e1) return errorInterno(res, e1);
  if (!evento || evento.deleted_at || evento.estado !== 'publicado')
    return res.status(404).json({ error: 'Evento no disponible.' });

  /* Nombre y correo son obligatorios por defecto: `undefined` cuenta como «sí
     exigido», así que ningún evento existente cambia de comportamiento a
     menos que el organizador apague el interruptor a propósito. */
  const checkoutCfg = evento.page_json?.checkout || {};
  if (checkoutCfg.requiere_email !== false && !email?.includes('@')) {
    return res.status(400).json({ error: 'Email válido requerido.' });
  }
  if (checkoutCfg.requiere_nombre !== false && !nombre?.trim()) {
    return res.status(400).json({ error: 'Tu nombre es requerido.' });
  }

  const MAX_POR_EMAIL = Number(process.env.MAX_TICKETS_POR_EMAIL || 5);
  if (email) {
    const { count: yaTiene } = await supabase
      .from('tickets')
      .select('id', { count: 'exact', head: true })
      .eq('evento_id', evento.id)
      .eq('guest_email', email.toLowerCase().trim());
    if ((yaTiene || 0) >= MAX_POR_EMAIL) {
      return res.status(429).json({ error: `Alcanzaste el máximo de ${MAX_POR_EMAIL} boletas con este email para este evento.` });
    }
  }

  const { data: tipo, error: e2 } = await supabase
    .from('ticket_types')
    .select('*')
    .eq('id', ticket_type_id)
    .eq('evento_id', evento.id)
    .maybeSingle();
  if (e2) return errorInterno(res, e2);
  if (!tipo) return res.status(404).json({ error: 'Tipo de boleta no encontrado.' });
  if (!tipo.activo) return res.status(400).json({ error: 'Este tipo de boleta no está disponible.' });

  /* Enlace personal de invitación: sustituye a la cuenta verificada, pero
     sólo para ESA entrada y ESE correo. El correo con el que se registra es
     el de la invitación —la página lo fija—, y si ya se usó no se vuelve a
     entregar la boleta: quien recibiera el enlace reenviado se llevaría el QR
     de otro. */
  let invitado = null;
  if (req.body.invitacion) {
    const listas = await listasDeEntrada([tipo.id]);
    const r = resolverInvitaciones(listas, evento.owner_id, String(req.body.invitacion));
    invitado = r && r.tipoIds.includes(tipo.id) ? r : null;
    if (!invitado) {
      return res.status(403).json({ error: 'Este enlace de invitación ya no es válido. Pídele uno nuevo a la organización.' });
    }
    if (String(email || '').trim().toLowerCase() !== invitado.email) {
      return res.status(403).json({ error: 'Esta invitación es para otro correo.' });
    }
    const { count: usada } = await supabase
      .from('tickets').select('id', { count: 'exact', head: true })
      .eq('evento_id', evento.id).eq('ticket_type_id', tipo.id).eq('guest_email', invitado.email)
      /* Lista y no la cadena `'(a,b)'` de PostgREST: la capa de MySQL
         (`core/db/postgrest.js`, `enLista`) sólo acepta listas y con la cadena
         lanzaba, y el registro con invitación daba 500. */
      .not('estado', 'in', ['invalido', 'cancelado', 'reembolsado']);
    if (usada) {
      return res.status(409).json({ error: 'Esta invitación ya se usó. La boleta se envió al correo invitado.', ya_usada: true });
    }
  } else if (!await puedeRegistrarEntrada(tipo.id, req.user, email)) {
    return res.status(403).json({ error: 'Usa una cuenta con correo verificado y autorizado para esta entrada.' });
  }

  if (tipo.venta_hasta && new Date(tipo.venta_hasta) < new Date()) {
    return res.status(400).json({ error: 'La venta de este tipo de boleta ya cerró.' });
  }

  /* Lista de espera: quien llega con el token del correo `cupo_liberado` viene
     a por un sitio que se le guardó a él. Los demás ven ese sitio como
     ocupado —`hayCupoLibre` descuenta las ofertas vivas—, que es lo que hace
     que estar el primero de la fila signifique algo. */
  const oferta = await validarOferta(req.body.waitlist_token);
  const ofertaMia = oferta
    && String(oferta.evento_id) === String(evento.id)
    && String(oferta.ticket_type_id) === String(tipo.id)
    ? oferta : null;
  if (req.body.waitlist_token && !ofertaMia) {
    return res.status(400).json({
      error: 'Ese enlace de cupo ya no vale: o se usó, o se pasó el plazo y le tocó al siguiente.',
    });
  }

  if (!(await hayCupoLibre({ evento, tipo, exceptoId: ofertaMia?.id }))) {
    const agotadoPorTipo = tipo.cupo != null && (tipo.vendidos || 0) >= tipo.cupo;
    return res.status(400).json({
      error: agotadoPorTipo ? 'Este tipo de boleta está agotado.' : 'El evento está al aforo máximo.',
      waitlistAvailable: true,
    });
  }

  /* La misma función que usan Mercado Pago y Wompi. Aquí importa por algo que
     antes no se podía hacer: un código del 100 % deja la boleta en cero, y una
     boleta en cero NO se manda a la pasarela —rechaza cobros de cero—, se
     reserva por aquí y sale ya pagada. Sin esto, un descuento total era un
     error en la cara de quien compra. */
  const cotiz = await precioDeCompra({
    eventoId: evento.id, tipo, codigo: req.body.promocion_codigo, cantidad: 1,
  });
  if (req.body.promocion_codigo && cotiz.motivo)
    return res.status(400).json({ error: cotiz.motivo });
  const precioEfectivo = cotiz.precio;
  const esGratis = precioEfectivo === 0;
  const tienePagoSimple = Boolean(evento.pago_llave || evento.pago_qr_url);

  if (!esGratis && !tienePagoSimple) {
    return res.status(400).json({ error: 'Este ticket requiere pago. Usá el flujo de checkout MP.' });
  }

  /* ¿Ya estaba registrada esta persona en esta misma boleta gratuita?
   *
   * Entonces no se emite otra: se le devuelve la que ya tiene. Antes salía una
   * segunda boleta idéntica y no se enteraba nadie — ni quien se registró, que
   * recibía dos correos, ni quien organiza, que contaba dos personas donde iba
   * a llegar una. En un evento real fueron 33 así, y la mitad de un solo día en
   * que el servidor devolvía un 500 DESPUÉS de haber insertado la boleta, de
   * modo que la gente volvía a darle a Enviar.
   *
   * Va aquí a propósito: antes de tocar la silla, antes de quemar la oferta de
   * cupo y antes de contar el aforo. Reconocer a alguien no puede costarle su
   * sitio ni su enlace.
   *
   * Por qué sólo las gratuitas, y por qué el nombre también tiene que
   * coincidir, está en `lib/yaEstabaRegistrado.js` — medido sobre datos
   * reales, no supuesto. */
  if (esGratis) {
    const yaTenia = await boletaQueYaTenia({
      eventoId: evento.id, tipoId: tipo.id, email, nombre,
    });
    if (yaTenia) {
      /* 200 y no 409: para quien se registra esto no es un error. Pero el
         código NO se devuelve a cualquiera que escriba el nombre y el correo
         de esa persona (D-04, lib/yaEstabaRegistrado.js): se le reenvía la
         boleta a su correo, y el código sólo vuelve aquí si la sesión abierta
         es de ese correo y está confirmado. */
      const sesionEsSuya = await sesionEsDelCorreo(req.user, yaTenia.guest_email);
      if (!sesionEsSuya && tocaReenviar(yaTenia.id)) {
        enviarEmailEvento({
          evento,
          tipo: 'ticket',
          to: yaTenia.guest_email,
          ctx: {
            nombre     : yaTenia.guest_nombre,
            tipo_boleta: tipo.nombre,
            codigo     : yaTenia.codigo,
            qr_token   : yaTenia.qr_token,
            enlace     : await enlaceBoleta(evento, yaTenia.codigo),
          },
        }).catch(e => console.error('[reservar] no se pudo reenviar la boleta:', e?.message));
      }
      return res.json(respuestaYaEstaba({ yaTenia, tipoNombre: tipo.nombre, sesionEsSuya }));
    }
  }

  /* Solo se validan los campos aplicables a ESTE tipo de boleta: los globales
     (ticket_type_id NULL) y los específicos de `tipo`. Un campo obligatorio de
     VIP no debe bloquear una compra de General.

     `COLUMNAS_CAMPO` y no una lista recortada a mano: sin `visible_si` aquí,
     `validarFormulario` no tiene forma de saber que un campo estaba OCULTO
     por su condición, y lo exige igual — el campo pide una respuesta que la
     persona nunca llegó a ver en el formulario. */
  const camposReq = await camposDelEvento(evento.id, { ordenar: false });
  const respuestas = req.body.respuestas && typeof req.body.respuestas === 'object' ? req.body.respuestas : {};

  /* validarFormulario ya salta los campos de otro tipo de boleta: un
     obligatorio de la ficha de stand no debe frenar una entrada general. */
  const falloForm = validarFormulario(camposReq, respuestas, tipo.id);
  if (falloForm) return res.status(400).json({ error: falloForm });
  const respuestasLimpias = normalizarRespuestas(camposReq, respuestas);

  /* La silla, si el evento vende por plano. La comprobación vive en
     `lib/sillaDeLaCompra.js` y no aquí: hay TRES caminos para emitir una
     boleta —éste, Mercado Pago y Wompi— y la primera versión sólo cubría
     éste. O sea que un concierto, que es de pago, habría emitido la boleta y
     dejado la silla retenida hasta caducar. */
  const silla = await sillaDeLaCompra.comprobarAntes({
    body: req.body, eventoId: evento.id, tipoId: tipo.id,
  });
  if (silla.error) return res.status(silla.estado).json({ error: silla.error });

  const codigo = generarCodigo();
  const estado = esGratis ? 'pagado' : 'emitido';

  /* El token se quema AQUÍ, justo antes de emitir, y no después: a quien trae
     el enlace del correo se le descuenta su propia oferta del aforo, así que
     éste es el único camino sin control de cupo. Si dos peticiones traen el
     mismo token —un doble toque en el móvil— sólo una se lleva el sitio.

     Tan tarde como se puede a propósito: todo lo que puede fallar y devolver
     un 400 ya pasó, de modo que nadie pierde su enlace por un campo mal
     rellenado. */
  if (ofertaMia && !(await consumirOferta(ofertaMia.id))) {
    return res.status(409).json({
      error: 'Ese enlace de cupo ya se usó. Si acabas de reservar, revisa tu correo: la boleta ya está emitida.',
    });
  }

  const { data: ticket, error: e3 } = await supabase
    .from('tickets')
    .insert({
      ticket_type_id: tipo.id,
      evento_id     : evento.id,
      guest_email   : email ? email.toLowerCase().trim() : null,
      guest_nombre  : nombre ? nombre.trim() : null,
      codigo,
      estado,
      promocion_id  : cotiz.promocion?.id || null,
      /* Por que boton entro. Se limpia en un solo sitio (lib/origenDeRegistro)
         para que «boton-home» y «Boton Home» no cuenten como dos canales. */
      origen        : limpiarOrigen(req.body.origen),
      precio_pagado : esGratis ? 0 : null,
      pagado_at     : esGratis ? new Date().toISOString() : null,
      respuestas    : Object.keys(respuestasLimpias).length ? respuestasLimpias : null,
    })
    .select()
    .single();

  if (e3) {
    /* La oferta ya se tomo y la boleta no salio: se devuelve, o esa
       persona se queda sin sitio Y sin boleta. */
    if (ofertaMia) await devolverOferta(ofertaMia.id);
    return errorInterno(res, e3);
  }

  /* La retención pasa a venta. Después de emitir porque hace falta el id de la
     boleta. Si caducó en el hueco —milisegundos, pero pasa— se deshace la
     boleta: una venta sin sitio se descubre en la puerta. */
  if (!(await sillaDeLaCompra.confirmarDespues({ ...silla, ticketId: ticket.id }))) {
    await supabase.from('tickets').delete().eq('id', ticket.id);
    if (ofertaMia) await devolverOferta(ofertaMia.id);
    return res.status(409).json({ error: sillaDeLaCompra.SE_PERDIO });
  }

  const qr_token = signTicketQR({ ticket_id: ticket.id, evento_id: evento.id, codigo: ticket.codigo });
  await supabase.from('tickets').update({ qr_token }).eq('id', ticket.id);
  ticket.qr_token = qr_token;

  /* Constancia de que aceptó los términos del evento (0069). Va después de
     emitir y sin bloquear: perder la anotación se rehace, perder la venta no. */
  anotarConstancia('tickets', ticket.id, evento.id, req.body.legal_aceptado);

  /* El camino de MÁS concurrencia que hay: es el botón de registro de la
     página pública, y en un festival se pulsa doscientas veces en una hora.
     Leyendo y escribiendo desde aquí se perdían ventas simultáneas. Ver 0138. */
  await contadores.sumarVendidosTipo(tipo.id, 1);

  if (esGratis) {
    /* Sale ya pagada, así que el uso del código se cuenta aquí: esta boleta no
       pasa por `confirmarTicketPagado`, que es donde se cuenta en las otras dos
       pasarelas. Si esto faltara, un código del 100 % con límite de usos sería
       infinito. */
    if (cotiz.promocion?.id) await consumirPromocion(cotiz.promocion.id);

    /* El aforo cuenta PERSONAS, no boletas. Una mesa de ringside es una boleta
       y cuatro personas; doce mesas vendidas dejaban `aforo_vendido: 12` con 48
       personas entrando. En un recinto con aforo legal eso es creer que quedan
       36 sitios que no existen. */
    /* `silla.espacioId` y no un `espacioId` suelto.
     *
     * Ahí estaba el fallo, y era mío: escribí `personasDeEspacio(espacioId)`
     * con una variable que NO existe en esta función. Leer una variable no
     * declarada lanza `ReferenceError`, así que esta rama —la de las boletas
     * GRATUITAS— moría con un 500 sin JSON, después de haber insertado ya la
     * boleta. Quien se registraba quedaba registrado y veía «Request failed
     * with status code 500», así que lo intentaba otra vez.
     *
     * No lo cazó nada: `npm test` no ejecuta esta ruta, el build de Node no
     * mira variables no declaradas, y la rama sólo corre en un registro
     * gratuito real. Lo cazó alguien intentando registrarse. */
    const personas = await personasDeEspacio(silla.espacioId);
    await contadores.sumarAforoVendido(evento.id, personas);

    /* Y sus puestos (0118), por lo mismo que el aforo: una mesa de cuatro tiene
       que llegar a la puerta con cuatro sitios que marcar. Este camino no pasa
       por `confirmarTicketPagado`, que es donde se crean en las boletas de
       pago, así que si faltara aquí las mesas gratuitas —cortesías, palcos de
       patrocinador— llegarían sin puestos y nadie se enteraría hasta esa noche.

       El modo se pide con `modoDelTipo` y no se añade al select del tipo: sin
       la 0118 aplicada, esa columna rompería el select ENTERO en mitad de una
       compra. Así, como mucho se pierde el modo. */
    if (personas > 1) {
      await emitirPuestos({
        ticket, eventoId: evento.id, personas,
        modo: await modoDelTipo(tipo.id),
        titular: { nombre: ticket.guest_nombre, email: ticket.guest_email },
      });
    }

    enviarEmailEvento({
      evento,
      tipo: 'ticket',
      to: ticket.guest_email,
      ctx: {
        nombre     : ticket.guest_nombre,
        tipo_boleta: tipo.nombre,
        codigo     : ticket.codigo,
        qr_token   : ticket.qr_token,
        enlace     : await enlaceBoleta(evento, ticket.codigo),
      },
    }).then(r => console.log('[reservar] email confirmación resultado:', r));

    /* Un stand puede ser una boleta gratuita (patrocinador, aliado): este camino
       también tiene que avisarle de su portal. */
    avisarExpositorSiAplica(ticket.id).catch(() => {});
  }

  notificar({
    userId  : evento.owner_id,
    tipo    : 'reserva',
    titulo  : esGratis ? 'Nueva reserva' : 'Nueva boleta emitida',
    cuerpo  : `${nombre?.trim() || 'Alguien'} reservó "${tipo.nombre}" en ${evento.titulo}.`,
    link    : `/eventos/${evento.id}`,
    eventoId: evento.id,
  });

  res.status(201).json({
    ticket: { id: ticket.id, codigo: ticket.codigo, estado: ticket.estado },
    requierePago: !esGratis,
  });
});

/* POST /eventos/publicos/slug/:slug/waitlist */
router.post('/slug/:slug/waitlist', async (req, res) => {
  const { slug } = req.params;
  const { ticket_type_id, email, nombre } = req.body;

  if (!ticket_type_id)       return res.status(400).json({ error: 'Selecciona un tipo de boleta.' });
  if (!email?.includes('@')) return res.status(400).json({ error: 'Email válido requerido.' });
  if (!nombre?.trim())       return res.status(400).json({ error: 'Tu nombre es requerido.' });

  const capWl = await verifyTurnstile(req.body.captcha_token, clientIp(req));
  if (!capWl.ok) return res.status(400).json({ error: 'Verificación anti-bot fallida. Recargá e intentá de nuevo.' });

  const { data: evento, error: e1 } = await supabase
    .from('eventos')
    .select('id, estado, deleted_at')
    .eq('slug', slug).maybeSingle();
  if (e1) return errorInterno(res, e1);
  if (!evento || evento.deleted_at || evento.estado !== 'publicado')
    return res.status(404).json({ error: 'Evento no disponible.' });

  const { data: tipo, error: e2 } = await supabase
    .from('ticket_types')
    .select('id, nombre, activo')
    .eq('id', ticket_type_id)
    .eq('evento_id', evento.id)
    .maybeSingle();
  if (e2) return errorInterno(res, e2);
  if (!tipo)        return res.status(404).json({ error: 'Tipo de boleta no encontrado.' });
  if (!tipo.activo) return res.status(400).json({ error: 'Este tipo de boleta no está disponible.' });
  if (!await puedeRegistrarEntrada(tipo.id, req.user, email)) {
    return res.status(403).json({ error: 'Usa una cuenta con correo verificado y autorizado para esta entrada.' });
  }

  const { data: maxRow } = await supabase
    .from('event_waitlist')
    .select('posicion')
    .eq('evento_id', evento.id)
    .eq('ticket_type_id', tipo.id)
    .order('posicion', { ascending: false })
    .limit(1)
    .maybeSingle();
  const posicion = (maxRow?.posicion || 0) + 1;

  const { data: entry, error: e3 } = await supabase
    .from('event_waitlist')
    .insert({
      evento_id     : evento.id,
      ticket_type_id: tipo.id,
      user_id       : req.user?.id || null,
      guest_email   : email.toLowerCase().trim(),
      guest_nombre  : nombre.trim(),
      posicion,
    })
    .select('id, posicion, estado, added_at')
    .single();

  if (e3) {
    if (e3.code === '23505') {
      return res.status(409).json({ error: 'Ya estás en la lista de espera para este tipo de boleta.' });
    }
    return errorInterno(res, e3);
  }

  res.status(201).json({ entry });
});

module.exports = router;
module.exports._paginaPublica = paginaPublica;
