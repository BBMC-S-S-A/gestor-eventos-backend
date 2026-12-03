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
const MAX_CIFRAS = 6;
const MAX_AYUDA = 8;
const MAX_SECCIONES = 6;
const MAX_ITEMS = 14;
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

/* 2–3 números de portada para la tarjeta del listado.

   Si soporte curó cifras para el caso («Más de 5.000», ya redondeadas, de la
   fuente pública), la tarjeta usa ESAS y el valor viaja como texto. Las de las
   boletas de la plataforma sólo salen cuando no hay curadas: un evento con
   cuatro boletas de prueba no puede decir «4 asistentes» en la tarjeta y
   «Más de 5.000» en su propia página. */
function cifrasDeTarjeta(m, curadas) {
  const propias = (Array.isArray(curadas) ? curadas : [])
    .filter(x => x && typeof x.valor === 'string' && x.valor.trim() && typeof x.etiqueta === 'string' && x.etiqueta.trim())
    .map(x => ({ etiqueta: x.etiqueta.trim(), valor: x.valor.trim() }));
  if (propias.length) return propias.slice(0, 3);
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
    necesidad: textoCorto(b.necesidad),
    ayuda: listaCorta(b.ayuda, MAX_AYUDA, 200),
    cifras: cifrasCuradas(b.cifras),
    secciones: seccionesCuradas(b.secciones),
    orden: ordenValido(b.orden),
  };
}

function listaCorta(v, max, largo) {
  return (Array.isArray(v) ? v : [])
    .filter(x => typeof x === 'string')
    .map(x => x.trim().slice(0, largo))
    .filter(Boolean)
    .slice(0, max);
}

/* Cifras escritas por soporte, ya redondeadas («Más de 5.000»). Van como texto
   porque no salen de las boletas de la plataforma. */
function cifrasCuradas(v) {
  return (Array.isArray(v) ? v : [])
    .filter(esObjeto)
    .map(x => ({ valor: textoCorto(x.valor, 40), etiqueta: textoCorto(x.etiqueta, 120) }))
    .filter(x => x.valor && x.etiqueta)
    .slice(0, MAX_CIFRAS);
}

/* Bloques de lista con título: torneos, subeventos, charlas… */
function seccionesCuradas(v) {
  return (Array.isArray(v) ? v : [])
    .filter(esObjeto)
    .map(x => ({ titulo: textoCorto(x.titulo, 80), items: listaCorta(x.items, MAX_ITEMS, 160) }))
    .filter(x => x.titulo && x.items.length)
    .slice(0, MAX_SECCIONES);
}

/* Orden en la lista de casos: entero 0–999; lo demás vale 0. */
function ordenValido(v) {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(Math.max(n, 0), MAX_ORDEN) : 0;
}

/* La lista de casos de éxito es UNA: los eventos que soporte publicó. La
   misma alimenta la página /casos y las piezas del inicio. Se ordena por
   `orden` (menor primero) y, a igualdad, por fecha de inicio más reciente.
   `items`: { caso_exito, fecha_inicio }. */
function ordenarCasos(items) {
  return (Array.isArray(items) ? items : [])
    .map((it, i) => ({ it, i }))
    .sort((a, b) => ordenValido(a.it?.caso_exito?.orden) - ordenValido(b.it?.caso_exito?.orden)
      || (new Date(b.it?.fecha_inicio).getTime() || 0) - (new Date(a.it?.fecha_inicio).getTime() || 0)
      || a.i - b.i)
    .map(({ it }) => it);
}

/* Para cualquier escritura que NO sea la de soporte: `caso_exito` no pasa.
   Sin esto, el organizador (o una copia del evento) podría publicarse solo en
   Casos de éxito y en el inicio. */
function sinCasoExito(pageJson) {
  if (!esObjeto(pageJson)) return pageJson;
  const { caso_exito: _c, ...resto } = pageJson;
  return resto;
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
  ordenValido, ordenarCasos, sinCasoExito,
};
