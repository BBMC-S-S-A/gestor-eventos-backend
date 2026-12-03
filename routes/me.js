const express = require('express');
const supabase = require('../lib/supabase.js');
const { enlaceBoleta } = require('../lib/enlacePublico.js');
const { verifySupabaseJWT } = require('../middleware/auth.js');
const { otorgarBadge } = require('../lib/gamificacion.js');
const { esUrlImagenSegura, esUrlWebSegura } = require('../lib/urls.js');
const { signTicketQR } = require('../lib/qr.js');
const { enviarEmailEvento } = require('../lib/emailPlantillas.js');
const { COLS_TARJETA } = require('../lib/expositores.js');
const router = express.Router();
router.use(verifySupabaseJWT);

/* Todo lo de aquí es la ficha de quien pregunta: la comprobación no es «qué
   permisos tiene en este evento» sino «esto es suyo», y la hace cada handler
   filtrando por `req.user.id`. */
router.use(require('../core/permisos').sesion('El perfil y los datos de la propia cuenta: cada handler filtra por req.user.id.'));

/* GET /me — perfil del usuario logueado */
router.get('/', async (req, res) => {
  const { data, error } = await supabase
    .from('profiles')
    .select('*')
    .eq('id', req.user.id)
    .single();
  if (error) return res.status(500).json({ error: error.message });
  if (data && !data.avatar_url) {
    const md = req.user.user_metadata || {};
    const foto = md.foto || md.avatar_url || md.picture || null;
    if (foto && esUrlImagenSegura(foto)) {
      data.avatar_url = foto;
      supabase.from('profiles').update({ avatar_url: foto })
        .eq('id', req.user.id).then(() => {}, () => {});
    }
  }
  if (req.user.email) {
    supabase
      .from('event_members')
      .update({
        user_id: req.user.id,
        status: 'active',
        accepted_at: new Date().toISOString(),
      })
      .eq('email', req.user.email.toLowerCase())
      .eq('status', 'invited')
      .is('user_id', null)
      .then(() => {}, () => {});
  }
  res.json({ profile: data });
});

/* La marca de la cuenta (`profiles.branding`) se pinta tal cual en las páginas
   públicas del organizador: los colores van a variables CSS y el resto a
   texto o a enlaces. Por eso no se guarda cualquier objeto: sólo estas claves,
   cada una con su forma. Una clave desconocida se rechaza en vez de ignorarse,
   para que un error del panel salte aquí y no se pierda en silencio.

   Cada validador recibe el valor ya recortado y devuelve el valor que se
   guarda (normalizado) o `undefined` si no vale. */
const COLOR_HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUENTES = ['sans', 'display', 'serif', 'mono'];
const RADIOS = ['none', 'sm', 'md', 'lg', 'xl'];
const textoCorto = max => v => (typeof v === 'string' && v.length <= max ? v : undefined);
const color = v => (typeof v === 'string' && COLOR_HEX.test(v) ? v : undefined);
const deLista = lista => v => (lista.includes(v) ? v : undefined);

/* Toda clave cuyo valor acaba en un `href` o un `src` de la página pública
   pasa por aquí: sólo http(s). Así un `javascript:` o un `data:` no llegan
   nunca al navegador del visitante. */
const urlSegura = v => (esUrlWebSegura(v) && v.length <= 500 ? v : undefined);

/* Instagram: el panel muestra `https://instagram.com/tu`, pero la gente
   escribe también `@usuario` o `usuario`. Se aceptan las tres formas y se
   guarda siempre la URL `https://instagram.com/usuario`, que es lo que la
   página pública pone en el enlace. Una URL de otro dominio, o con un
   esquema que no sea http(s), se rechaza. */
const USUARIO_IG = /^[a-z0-9._]{1,30}$/i;
function instagram(v) {
  if (typeof v !== 'string' || v.length > 200) return undefined;
  let usuario = null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(v)) {
    if (!esUrlWebSegura(v)) return undefined;
    const u = new URL(v);
    if (!/^(www\.)?instagram\.com$/i.test(u.hostname) || u.username || u.password || u.port) return undefined;
    const partes = u.pathname.split('/').filter(Boolean);
    if (partes.length !== 1) return undefined;
    usuario = partes[0];
  } else if (/^(www\.)?instagram\.com\//i.test(v)) {
    const partes = v.split('/').slice(1).filter(Boolean);
    if (partes.length !== 1) return undefined;
    usuario = partes[0];
  } else {
    usuario = v.replace(/^@/, '');
  }
  if (!USUARIO_IG.test(usuario)) return undefined;
  return `https://instagram.com/${usuario}`;
}

/* WhatsApp: la página arma `https://wa.me/<dígitos>`; aquí sólo se admite
   algo con forma de teléfono. */
const whatsapp = v => (typeof v === 'string' && v.length <= 40 && /^\+?[0-9 ()-]{5,}$/.test(v) ? v : undefined);

const CLAVES_BRANDING = {
  primary   : color,
  accent    : color,
  bg        : color,
  font      : deLista(FUENTES),
  radius    : deLista(RADIOS),
  plataforma: textoCorto(80),
  tagline   : textoCorto(200),
  web       : urlSegura,
  instagram,
  whatsapp,
  footer    : textoCorto(500),
};

/* Devuelve { valor } con la marca limpia, o { error } con el motivo.

   La marca que llega se MEZCLA con la guardada (ver `mezclarBranding`): sólo
   cambian las claves que vienen. Para borrar una clave se manda con valor
   `null` (o cadena vacía): queda como `null` aquí y la mezcla la quita.
   `branding: null` entero es «quitar toda la marca» y se guarda `{}`, porque
   la columna no admite NULL. */
function validarBranding(branding) {
  if (branding === null) return { valor: {}, reemplazar: true };
  if (typeof branding !== 'object' || Array.isArray(branding)) {
    return { error: 'La marca debe ser un objeto.' };
  }
  const limpio = {};
  for (const [k, v] of Object.entries(branding)) {
    const valida = Object.prototype.hasOwnProperty.call(CLAVES_BRANDING, k) ? CLAVES_BRANDING[k] : null;
    if (!valida) return { error: `La marca no admite el campo «${k}».` };
    if (v === null || v === undefined || v === '') { limpio[k] = null; continue; }
    const valor = valida(typeof v === 'string' ? v.trim() : v);
    if (valor === undefined) return { error: `El valor de «${k}» en la marca no es válido.` };
    limpio[k] = valor;
  }
  return { valor: limpio };
}

/* La marca guardada más los cambios: una clave con `null` se borra. La
   guardada puede llegar como texto JSON (MariaDB) o ser basura antigua; en
   ese caso se parte de `{}`. */
function mezclarBranding(guardada, cambios) {
  let base = guardada;
  if (typeof base === 'string') { try { base = JSON.parse(base); } catch { base = null; } }
  if (!base || typeof base !== 'object' || Array.isArray(base)) base = {};
  const mezcla = { ...base };
  for (const [k, v] of Object.entries(cambios)) {
    if (v === null) delete mezcla[k];
    else mezcla[k] = v;
  }
  return mezcla;
}

/* Campos de texto del perfil: tipo y longitud. `handle` y `nombre` se ven en
   las páginas públicas, así que no vale un objeto ni un texto sin fin.
   `nombre` no admite vacío (la columna es NOT NULL); el resto, vacío o
   `null` se guarda como `null`. */
const HANDLE = /^[a-z0-9_.-]{0,40}$/;
const CAMPOS_TEXTO = {
  nombre   : { max: 120, obligatorio: true },
  handle   : { max: 40 },
  telefono : { max: 40 },
  ciudad   : { max: 120 },
  empresa  : { max: 160 },
  ocupacion: { max: 120 },
  bio      : { max: 1000 },
};

function validarTexto(k, v) {
  const regla = CAMPOS_TEXTO[k];
  if (v === null || v === undefined) {
    return regla.obligatorio ? { error: `«${k}» no puede quedar vacío.` } : { valor: null };
  }
  if (typeof v !== 'string') return { error: `«${k}» debe ser texto.` };
  let valor = v.trim();
  if (k === 'handle') valor = valor.toLowerCase();
  if (valor.length > regla.max) return { error: `«${k}» admite como mucho ${regla.max} caracteres.` };
  if (k === 'handle' && !HANDLE.test(valor)) {
    return { error: 'El handle sólo admite minúsculas, números, punto, guion y guion bajo.' };
  }
  if (!valor) {
    return regla.obligatorio ? { error: `«${k}» no puede quedar vacío.` } : { valor: null };
  }
  return { valor };
}

/* Campos de `profiles` que la propia persona puede cambiar. `empresa_logo_url`
   y `branding` llegaron con FL-03: antes el panel los escribía directo en
   Supabase desde el navegador, y con la autenticación propia eso no llega a
   MariaDB. */
const CAMPOS_EDITABLES = [
  'nombre', 'handle', 'avatar_url', 'telefono', 'ciudad', 'empresa', 'ocupacion', 'bio',
  'empresa_logo_url', 'branding',
];

/* Valida y normaliza el cuerpo de PATCH /me. Devuelve { updates } o { error }.
   Si trae `branding`, `brandingParcial` dice si hay que mezclarlo con el
   guardado (lo normal) o reemplazarlo (`branding: null`). */
function prepararCambiosPerfil(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { error: 'Sin campos válidos para actualizar.' };
  }
  const updates = {};
  for (const k of CAMPOS_EDITABLES) {
    if (Object.prototype.hasOwnProperty.call(body, k)) updates[k] = body[k];
  }
  if (Object.keys(updates).length === 0) {
    return { error: 'Sin campos válidos para actualizar.' };
  }
  for (const k of Object.keys(CAMPOS_TEXTO)) {
    if (!(k in updates)) continue;
    const r = validarTexto(k, updates[k]);
    if (r.error) return { error: r.error };
    updates[k] = r.valor;
  }
  if ('avatar_url' in updates && !esUrlImagenSegura(updates.avatar_url)) {
    return { error: 'La URL de avatar no es válida.' };
  }
  if ('avatar_url' in updates) {
    updates.avatar_url = updates.avatar_url ? updates.avatar_url.trim() : null;
  }
  if ('empresa_logo_url' in updates) {
    if (!esUrlImagenSegura(updates.empresa_logo_url)) {
      return { error: 'La URL del logo no es válida.' };
    }
    updates.empresa_logo_url = updates.empresa_logo_url ? updates.empresa_logo_url.trim() : null;
  }
  let brandingParcial = false;
  if ('branding' in updates) {
    const r = validarBranding(updates.branding);
    if (r.error) return { error: r.error };
    updates.branding = r.valor;
    brandingParcial = !r.reemplazar;
  }
  return { updates, brandingParcial };
}

/* PATCH /me — actualizar campos editables del perfil */
router.patch('/', async (req, res) => {
  const { updates, brandingParcial, error: invalido } = prepararCambiosPerfil(req.body);
  if (invalido) return res.status(400).json({ error: invalido });
  if (brandingParcial) {
    /* La marca llega por partes: se mezcla con la guardada para no borrar
       las claves que esta petición no trae. */
    const { data: actual, error: eLeer } = await supabase
      .from('profiles').select('branding').eq('id', req.user.id).maybeSingle();
    if (eLeer) {
      console.error('[PATCH /me] no se pudo leer la marca:', eLeer.message);
      return res.status(500).json({ error: 'No pudimos guardar tu perfil. Reintenta en un momento.' });
    }
    updates.branding = mezclarBranding(actual?.branding, updates.branding);
  }
  const { data, error } = await supabase
    .from('profiles')
    .update(updates)
    .eq('id', req.user.id)
    .select()
    .single();
  if (error) {
    console.error('[PATCH /me] no se pudo guardar el perfil:', error.message);
    return res.status(500).json({ error: 'No pudimos guardar tu perfil. Reintenta en un momento.' });
  }
  if (data.nombre && data.telefono && data.ciudad) {
    otorgarBadge(req.user.id, 'perfil_completo');
  }
  res.json({ profile: data });
});

/* GET /me/boletas — boletas compradas por el usuario logueado */
router.get('/boletas', async (req, res) => {
  const { data, error } = await supabase
    .from('tickets')
    .select(`
      id, codigo, qr_token, estado, precio_pagado, created_at, checked_in_at,
      tipo:ticket_types!ticket_type_id(nombre, descripcion, currency),
      evento:eventos!evento_id(id, slug, titulo, fecha_inicio, fecha_fin, location_nombre, cover_url, estado)
    `)
    .eq('user_id', req.user.id)
    .order('created_at', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  const { data: porEmail, error: e2 } = await supabase
    .from('tickets')
    .select(`
      id, codigo, qr_token, estado, precio_pagado, created_at, checked_in_at,
      tipo:ticket_types!ticket_type_id(nombre, descripcion, currency),
      evento:eventos!evento_id(id, slug, titulo, fecha_inicio, fecha_fin, location_nombre, cover_url, estado)
    `)
    .eq('guest_email', req.user.email.toLowerCase())
    .is('user_id', null)
    .order('created_at', { ascending: false });
  if (e2) return res.status(500).json({ error: e2.message });
  const todas = [...(data || []), ...(porEmail || [])];
  const unicas = Object.values(Object.fromEntries(todas.map(t => [t.id, t])));
  unicas.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  res.json({ boletas: unicas, total: unicas.length });
});

/* POST /me/boletas/:id/transferir — transfiere una boleta propia a otro correo.
   Body: { email, nombre? }
   Reglas: solo boletas en estado 'pagado' (no usadas, no reembolsadas/inválidas),
   y que le pertenezcan al usuario logueado (por user_id o por guest_email).
   Las respuestas del formulario personalizado se limpian (quedan en null),
   para que la nueva persona tenga que completarlo con sus propios datos. */
router.post('/boletas/:id/transferir', async (req, res) => {
  const { id } = req.params;
  const { email, nombre } = req.body || {};

  if (!email || !email.includes('@')) {
    return res.status(400).json({ error: 'Ingresa un email válido.' });
  }
  const nuevoEmail = email.toLowerCase().trim();
  if (nuevoEmail === (req.user.email || '').toLowerCase()) {
    return res.status(400).json({ error: 'No puedes transferirte la boleta a ti mismo.' });
  }

  try {
    /* Verificar que la boleta le pertenece al usuario logueado */
    const { data: ticket, error: eT } = await supabase
      .from('tickets')
      .select(`
        id, codigo, estado, evento_id, ticket_type_id, user_id, guest_email, guest_nombre, precio_pagado,
        tipo:ticket_types!ticket_type_id(nombre),
        evento:eventos!evento_id(titulo, cover_url, fecha_inicio, location_nombre, slug)
      `)
      .eq('id', id)
      .maybeSingle();

    if (eT) return res.status(500).json({ error: eT.message });
    if (!ticket) return res.status(404).json({ error: 'Boleta no encontrada.' });

    const esMia = ticket.user_id === req.user.id
      || (!ticket.user_id && ticket.guest_email?.toLowerCase() === (req.user.email || '').toLowerCase());
    if (!esMia) return res.status(403).json({ error: 'Esta boleta no te pertenece.' });

    if (ticket.estado !== 'pagado') {
      return res.status(400).json({ error: 'Solo se pueden transferir boletas confirmadas (pagadas) que aún no se hayan usado.' });
    }

    /* Generar un código y QR nuevos — invalida el anterior por seguridad,
       así la persona original ya no puede usar el QR viejo. */
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let nuevoCodigo = '';
    for (let i = 0; i < 8; i++) nuevoCodigo += chars[Math.floor(Math.random() * chars.length)];

    const { data: actualizado, error: eU } = await supabase
      .from('tickets')
      .update({
        user_id: null,
        guest_email: nuevoEmail,
        guest_nombre: nombre?.trim() || null,
        codigo: nuevoCodigo,
        /* Se limpian las respuestas del formulario personalizado: la nueva
           persona debe llenar sus propios datos (cédula, edad, etc.), no
           heredar los del dueño anterior. */
        respuestas: null,
      })
      .eq('id', id)
      .select('id, codigo')
      .single();
    if (eU) return res.status(500).json({ error: eU.message });

    const qr_token = signTicketQR({ ticket_id: actualizado.id, evento_id: ticket.evento_id, codigo: actualizado.codigo });
    await supabase.from('tickets').update({ qr_token }).eq('id', actualizado.id);

    /* Si el nuevo correo ya tiene una cuenta en GESTEK, vinculamos la boleta
       directo a esa cuenta para que le aparezca en "Mis boletas". */
    const { data: perfilExistente } = await supabase
      .from('profiles').select('id').ilike('email', nuevoEmail).maybeSingle();
    if (perfilExistente?.id) {
      await supabase.from('tickets').update({ user_id: perfilExistente.id }).eq('id', actualizado.id);
    }

    /* Aviso por correo a la nueva persona, con su QR ya listo */
    const enlaceNuevo = await enlaceBoleta(ticket.evento_id, nuevoCodigo);
    const resultadoEmail = await enviarEmailEvento({
      evento: ticket.evento_id,
      tipo: 'ticket',
      to: nuevoEmail,
      ctx: {
        nombre     : nombre?.trim() || null,
        tipo_boleta: ticket.tipo?.nombre,
        codigo     : nuevoCodigo,
        qr_token,
        enlace     : enlaceNuevo,
      },
    });

    res.json({ ok: true, nuevo_codigo: nuevoCodigo, email_enviado: resultadoEmail.ok });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

/* GET /me/expositor — fichas de expositor del usuario (los stands que le
   pertenecen vía sus boletas-Stand). Le permite gestionar su stand desde
   Mi Espacio sin tener que meter el código. La credencial del panel sigue
   siendo el código de la boleta. */
router.get('/expositor', async (req, res) => {
  try {
    const email = (req.user.email || '').toLowerCase();
    const filtro = email ? `user_id.eq.${req.user.id},guest_email.eq.${email}` : `user_id.eq.${req.user.id}`;
    const { data: tks } = await supabase.from('tickets').select('id, codigo').or(filtro);
    const ids = (tks || []).map(t => t.id);
    if (!ids.length) return res.json({ expositores: [] });
    const codigoPorTicket = Object.fromEntries((tks || []).map(t => [t.id, t.codigo]));
    const { data: exps, error } = await supabase.from('networking_expositores')
      .select(`${COLS_TARJETA}, estado_ficha, activo, evento_id, ticket_id, evento:eventos!evento_id(titulo, slug)`)
      .in('ticket_id', ids);
    if (error) return res.status(500).json({ error: error.message });
    /* El mapper enumera campo a campo, así que una columna nueva en el select
       no llega sola: hay que nombrarla aquí también. Es el segundo filtro que
       hizo falta ampliar para `zona_id` (0088). */
    const expositores = (exps || []).map(e => ({
      id: e.id, nombre: e.nombre, logo_url: e.logo_url, stand: e.stand,
      zona_id: e.zona_id,
      estado_ficha: e.estado_ficha, activo: e.activo, evento_id: e.evento_id,
      evento: e.evento, codigo: codigoPorTicket[e.ticket_id] || null,
    }));
    res.json({ expositores });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

router._test = { prepararCambiosPerfil, validarBranding, mezclarBranding };

module.exports = router;
