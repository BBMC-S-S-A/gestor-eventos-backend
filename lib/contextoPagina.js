'use strict';

/* Los datos del evento con los que se arma el prompt de la página propia
   (lib/promptPagina.js). Un solo cargador para el panel y para el conector
   MCP: lo que ve la IA de uno es lo que ve la del otro. Sólo datos que ya son
   públicos en la landing. */

const supabase = require('./supabase.js');
const { listasDeEntrada } = require('./accesoEntrada.js');
const { baseFrontend } = require('./frontend.js');

async function contextoPagina(eventoId) {
  const { data: evento, error } = await supabase
    .from('eventos')
    .select(`id, slug, titulo, descripcion, cover_url, gallery, modalidad, fecha_inicio, fecha_fin,
             timezone, location_nombre, location_direccion, lat, lng, aforo_total, edad_minima,
             branding, owner_id,
             categoria:categorias(nombre),
             organizador:profiles!owner_id(nombre, empresa, empresa_logo_url)`)
    .eq('id', eventoId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!evento) throw new Error('Evento no encontrado.');

  /* Sólo las boletas que el público puede pedir: activas, visibles y sin lista
     de correos. Las privadas y las «solo por enlace» no van en la página. */
  const { data: tipos, error: eTipos } = await supabase
    .from('ticket_types')
    .select('id, nombre, descripcion, precio, currency, cupo, vendidos, early_bird_precio, early_bird_hasta, venta_hasta, orden, activo, visible_publico')
    .eq('evento_id', eventoId)
    .order('orden', { ascending: true });
  if (eTipos) throw new Error(eTipos.message);
  let listas = new Map();
  try { listas = await listasDeEntrada((tipos || []).map(t => t.id)); } catch { /* sin listas */ }
  const boletas = (tipos || []).filter(t => t.activo && t.visible_publico !== false && listas.get(t.id) == null);

  const { data: sesiones, error: eSes } = await supabase
    .from('agenda_sessions')
    .select('titulo, inicio, fin, ubicacion, speaker:speakers!speaker_id(nombre)')
    .eq('evento_id', eventoId)
    .order('inicio', { ascending: true });
  if (eSes) throw new Error(eSes.message);
  const { data: speakers, error: eSpk } = await supabase
    .from('speakers').select('*').eq('evento_id', eventoId);
  if (eSpk) throw new Error(eSpk.message);

  return {
    evento,
    boletas,
    sesiones: sesiones || [],
    speakers: (speakers || []).map(p => ({ nombre: p.nombre, cargo: p.cargo || p.rol || null, empresa: p.empresa || null, foto_url: p.foto_url || null })),
    urlPublica: `${baseFrontend()}/explorar/${evento.slug}`,
  };
}

module.exports = { contextoPagina };
