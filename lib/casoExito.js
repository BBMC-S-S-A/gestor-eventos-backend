'use strict';

/* Casos de éxito: la vitrina pública de un evento ya terminado.
 *
 * Todo lo de aquí es AGREGADO y anónimo: cuentas, porcentajes y una hora. Las
 * funciones reciben arreglos y objetos planos (nada de base de datos) para
 * poder probarlas; las rutas sólo traen los datos y los pasan por aquí.
 * Nunca entra un nombre, correo, teléfono, código de boleta ni el dueño. */

const ZONA_POR_DEFECTO = 'America/Bogota';
const ESTADOS_NO_CUENTAN = new Set(['invalido', 'cancelado', 'reembolsado']);
const MAX_TEXTO = 2000;
const MAX_DESTACAR = 8;
const MAX_ORDEN = 999;
const MAX_DESTACADOS = 4;
const MAX_DESTACAR_LARGO = 120;

function esObjeto(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/* ¿Ya terminó? fecha_fin, si no fecha_inicio; o el estado lo dice. */
function eventoTerminado(evento, ahora = new Date()) {
  if (!evento) return false;
  if (evento.estado === 'finalizado') return true;
  const f = evento.fecha_fin || evento.fecha_inicio;
  if (!f) return false;
  const t = new Date(f).getTime();
  return Number.isFinite(t) && t < new Date(ahora).getTime();
}

function casoDe(evento) {
  const pj = esObjeto(evento?.page_json) ? evento.page_json : {};
  return esObjeto(pj.caso_exito) ? pj.caso_exito : {};
}

function estaPublicado(evento, ahora) {
  return casoDe(evento).publicado === true && eventoTerminado(evento, ahora);
}

function boletasValidas(tickets) {
  return (Array.isArray(tickets) ? tickets : []).filter(t => t && !ESTADOS_NO_CUENTAN.has(t.estado));
}

function entro(t) {
  return Boolean(t.checked_in_at || t.primer_ingreso_at || t.estado === 'usado');
}

function zonaValida(zona) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: zona }); return zona; } catch { return ZONA_POR_DEFECTO; }
}

/* La hora (en la zona del evento) con más ingresos: { hora: '18:00', ingresos }. */
function horaPico(tickets, zona) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: zonaValida(zona || ZONA_POR_DEFECTO), hour: '2-digit', hourCycle: 'h23',
  });
  const cuenta = new Map();
  for (const t of tickets) {
    const cuando = t.primer_ingreso_at || t.checked_in_at;
    if (!cuando) continue;
    const d = new Date(cuando);
    if (Number.isNaN(d.getTime())) continue;
    const h = fmt.format(d).slice(0, 2);
    cuenta.set(h, (cuenta.get(h) || 0) + 1);
  }
  let mejor = null;
  for (const [h, n] of [...cuenta.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!mejor || n > mejor.ingresos) mejor = { hora: `${h}:00`, ingresos: n };
  }
  return mejor;
}

/* Las cifras del evento. `conteos` trae lo que no sale de las boletas:
   { tipos_boleta, actividades, speakers, expositores, torneos, invitaciones,
     campos_formulario }. */
function agregarMetricas({ tickets, conteos = {}, zona, mostrarIngresos = false }) {
  const validas = boletasValidas(tickets);
  const asistentes = validas.filter(entro).length;
  const boletas = validas.length;
  const m = {
    boletas_emitidas: boletas,
    asistentes,
    tasa_asistencia: boletas > 0 ? Math.round((asistentes / boletas) * 1000) / 10 : 0,
    tipos_boleta: Number(conteos.tipos_boleta) || 0,
    actividades: Number(conteos.actividades) || 0,
    speakers: Number(conteos.speakers) || 0,
    expositores: Number(conteos.expositores) || 0,
    torneos: Number(conteos.torneos) || 0,
    pico: horaPico(validas, zona),
  };
  if (mostrarIngresos === true) {
    m.ingreso_total = validas.reduce((s, t) => s + (Number(t.precio_pagado) || 0), 0);
  }
  return m;
}

/* 2–3 números de portada para la tarjeta del listado. */
function cifrasDeTarjeta(m) {
  const c = [];
  if (m.asistentes > 0) c.push({ etiqueta: 'Asistentes', valor: m.asistentes });
  if (m.boletas_emitidas > 0) c.push({ etiqueta: 'Boletas', valor: m.boletas_emitidas });
  if (m.boletas_emitidas > 0 && m.asistentes > 0) {
    c.push({ etiqueta: 'Tasa de asistencia', valor: m.tasa_asistencia, formato: 'porcentaje' });
  }
  return c.slice(0, 3);
}

/* Módulos que tuvieron datos, en palabras de la persona. */
function funcionesUsadas({ metricas, conteos = {}, page_json }) {
  const f = [];
  if (metricas.boletas_emitidas > 0) f.push('Boletería');
  if (metricas.asistentes > 0) f.push('Check-in con QR');
  if (metricas.actividades > 0) f.push('Agenda');
  if (esObjeto(page_json?.wallet) && Object.keys(page_json.wallet).length > 0) f.push('Acreditación y escarapelas');
  if ((Number(conteos.rueda) || 0) > 0) f.push('Rueda de negocios');
  if (metricas.torneos > 0) f.push('Torneos');
  if (metricas.expositores > 0) f.push('Stands');
  if ((Number(conteos.invitaciones) || 0) > 0) f.push('Invitaciones privadas');
  if ((Number(conteos.campos_formulario) || 0) > 0) f.push('Formulario de registro');
  return f;
}

/* Redes: el bloque `redes` de cualquier página, sin los ocultos. */
function redesDe(paginas) {
  const salida = [];
  const vistas = new Set();
  for (const p of Array.isArray(paginas) ? paginas : []) {
    for (const b of Array.isArray(p?.blocks) ? p.blocks : []) {
      if (b?.type !== 'redes' || b.data?.oculto) continue;
      for (const it of Array.isArray(b.data?.items) ? b.data.items : []) {
        const url = typeof it?.url === 'string' ? it.url.trim() : '';
        if (!/^https?:\/\//i.test(url) || vistas.has(url)) continue;
        vistas.add(url);
        salida.push({ tipo: String(it.tipo || '').slice(0, 40), url });
      }
    }
  }
  return salida;
}

function textoCorto(v, max = MAX_TEXTO) {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

/* Lo que el panel puede guardar en page_json.caso_exito. */
function sanearCaso(body) {
  const b = esObjeto(body) ? body : {};
  const destacar = (Array.isArray(b.destacar) ? b.destacar : [])
    .filter(x => typeof x === 'string')
    .map(x => x.trim().slice(0, MAX_DESTACAR_LARGO))
    .filter(Boolean)
    .slice(0, MAX_DESTACAR);
  return {
    publicado: b.publicado === true,
    titulo: textoCorto(b.titulo),
    resumen: textoCorto(b.resumen),
    testimonio: textoCorto(b.testimonio),
    testimonio_autor: textoCorto(b.testimonio_autor),
    ciudad: textoCorto(b.ciudad, 120),
    mostrar_ingresos: b.mostrar_ingresos === true,
    destacar,
    destacado: b.destacado === true,
    orden: ordenValido(b.orden),
  };
}

/* Orden en la franja del inicio: entero 0–999; lo demás vale 0. */
function ordenValido(v) {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), MAX_ORDEN) : 0;
}

/* Sólo los destacados, por `orden` (empate: el orden en que llegaron), máx. 4.
   `items` son objetos con `caso_exito`. */
function elegirDestacados(items, max = MAX_DESTACADOS) {
  return (Array.isArray(items) ? items : [])
    .map((it, i) => ({ it, i }))
    .filter(({ it }) => esObjeto(it?.caso_exito) && it.caso_exito.destacado === true)
    .sort((a, b) => ordenValido(a.it.caso_exito.orden) - ordenValido(b.it.caso_exito.orden) || a.i - b.i)
    .slice(0, max)
    .map(({ it }) => it);
}

/* Ciudad: la que se escribió en el caso; si no, el último tramo de la dirección. */
function ciudadDe(evento) {
  const c = casoDe(evento).ciudad;
  if (typeof c === 'string' && c.trim()) return c.trim();
  const partes = String(evento?.location_direccion || '').split(',').map(s => s.trim()).filter(Boolean);
  return partes.length > 1 ? partes[partes.length - 1] : null;
}

module.exports = {
  ZONA_POR_DEFECTO, eventoTerminado, estaPublicado, casoDe, boletasValidas, horaPico,
  agregarMetricas, cifrasDeTarjeta, funcionesUsadas, redesDe, sanearCaso, ciudadDe,
  ordenValido, elegirDestacados,
};
