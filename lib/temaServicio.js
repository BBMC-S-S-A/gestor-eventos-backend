'use strict';

/* El tema de la página pública: guardar, borrador, publicación pendiente.
 *
 * Mismo flujo que la página hecha por IA (lib/paginaHtmlServicio.js):
 *
 *   editar/guardar  → BORRADOR (sólo lo ve el dueño, con `?vista_tema=borrador`)
 *   solicitar       → PENDIENTE: un agente NO publica; deja lo que el usuario
 *                     aprobó (por hash) y el dueño lo confirma en GESTEK
 *   confirmar       → PUBLICADO (`page_json.tema`), lo que ve el público
 *   rechazar        → se descarta la pendiente
 *
 * Dónde vive: tres claves de `eventos.page_json` (`tema`, `tema_borrador`,
 * `tema_pendiente`). Sin migración: es un JSON que ya existe. La ruta de
 * lectura pública quita las dos últimas (`sinBorradores`) y el PATCH del
 * editor no puede escribirlas (`quitarClavesDeTema`): sólo se cambian por aquí,
 * así una copia vieja del evento en el navegador no pisa un borrador.
 *
 * `supabase` se inyecta para poder probar sin base. */

const temaPagina = require('./temaPagina.js');

const CLAVES = ['tema', 'tema_borrador', 'tema_pendiente'];

class ErrorTema extends Error {
  constructor(status, mensaje, detalle) { super(mensaje); this.status = status; this.detalle = detalle; }
}

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/* Para la lectura pública: el borrador y la pendiente no salen. */
function sinBorradores(pageJson) {
  if (!esObjeto(pageJson)) return pageJson;
  const { tema_borrador: _b, tema_pendiente: _p, ...resto } = pageJson;
  return resto;
}

/* Para el PATCH genérico del editor: el tema se cambia por sus rutas. */
function quitarClavesDeTema(pageJson) {
  if (!esObjeto(pageJson)) return pageJson;
  const out = { ...pageJson };
  for (const c of CLAVES) delete out[c];
  return out;
}

function crearServicio({ supabase: db } = {}) {
  const sb = () => db || require('./supabase.js');

  async function leerFila(eventoId) {
    const { data, error } = await sb().from('eventos').select('id, slug, page_json, navbar').eq('id', eventoId).is('deleted_at', null).maybeSingle();
    if (error) throw new ErrorTema(500, error.message);
    if (!data) throw new ErrorTema(404, 'Evento no encontrado.');
    return data;
  }

  /* Se lee y se escribe sólo lo propio, sobre lo último que haya en la base. */
  async function escribir(eventoId, cambios) {
    const fila = await leerFila(eventoId);
    const pj = esObjeto(fila.page_json) ? { ...fila.page_json } : {};
    for (const [k, v] of Object.entries(cambios)) {
      if (v === undefined) delete pj[k]; else pj[k] = v;
    }
    const { error } = await sb().from('eventos').update({ page_json: pj }).eq('id', eventoId);
    if (error) throw new ErrorTema(500, error.message);
    return pj;
  }

  function resumen(fila, pj) {
    const publicado = esObjeto(pj.tema) ? pj.tema : null;
    const borrador = esObjeto(pj.tema_borrador?.tema) ? pj.tema_borrador : null;
    const pendiente = esObjeto(pj.tema_pendiente?.tema) ? pj.tema_pendiente : null;
    return {
      version_esquema: temaPagina.VERSION,
      publicado,
      hash_publicado: publicado ? temaPagina.hashTema(publicado) : null,
      borrador: borrador && { tema: borrador.tema, hash: borrador.hash, actualizado: borrador.actualizado },
      pendiente: pendiente && { tema: pendiente.tema, hash: pendiente.hash, solicitado: pendiente.solicitado, via: pendiente.via, nota: pendiente.nota },
      /* Lo que se está editando: el borrador si hay, si no lo publicado. */
      base_de_edicion: (borrador?.tema) || publicado || {},
      efectivo_publicado: temaPagina.resolverTema(publicado, fila.navbar),
      efectivo_borrador: borrador ? temaPagina.resolverTema(borrador.tema, fila.navbar) : null,
    };
  }

  async function ver(eventoId) {
    const fila = await leerFila(eventoId);
    const pj = esObjeto(fila.page_json) ? fila.page_json : {};
    return { slug: fila.slug, ...resumen(fila, pj) };
  }

  /* `parche` mezcla sobre el borrador (o el publicado); `reemplazo` lo sustituye. */
  async function guardarBorrador(eventoId, { parche, tema, via = 'panel' } = {}) {
    const fila = await leerFila(eventoId);
    const pj = esObjeto(fila.page_json) ? fila.page_json : {};
    const base = (pj.tema_borrador?.tema) || pj.tema || {};
    let candidato;
    if (tema !== undefined) candidato = tema;
    else if (parche !== undefined) {
      if (!esObjeto(parche)) throw new ErrorTema(422, '`parche` tiene que ser un objeto JSON.');
      candidato = temaPagina.aplicarParche(base, parche);
    } else throw new ErrorTema(422, 'Falta `parche` (cambios parciales) o `tema` (el tema entero).');

    const r = temaPagina.validarTema(candidato);
    if (r.errores) throw new ErrorTema(422, `El tema no es válido, no se guardó nada: ${r.errores.slice(0, 8).join(' ')}`, { errores: r.errores });

    const hash = temaPagina.hashTema(r.tema);
    const borrador = { tema: r.tema, hash, actualizado: new Date().toISOString(), via };
    /* Un cambio al borrador invalida lo que estaba pendiente de otro hash. */
    const cambios = { tema_borrador: borrador };
    if (pj.tema_pendiente && pj.tema_pendiente.hash !== hash) cambios.tema_pendiente = undefined;
    const pjNuevo = await escribir(eventoId, cambios);
    return { slug: fila.slug, hash, tema: r.tema, efectivo: temaPagina.resolverTema(r.tema, fila.navbar), pendiente_descartada: Boolean(pj.tema_pendiente && !pjNuevo.tema_pendiente) };
  }

  async function descartarBorrador(eventoId) {
    const fila = await leerFila(eventoId);
    const pj = esObjeto(fila.page_json) ? fila.page_json : {};
    const habia = Boolean(pj.tema_borrador);
    await escribir(eventoId, { tema_borrador: undefined });
    return { descartado: habia };
  }

  /* El agente (o el panel) pide publicar: no publica, deja la pendiente. */
  async function solicitarPublicacion(eventoId, { hash, nota, via = 'agente' } = {}) {
    if (typeof hash !== 'string' || hash.length !== 64) throw new ErrorTema(400, 'Falta `hash`: el hash COMPLETO (64 caracteres) del borrador que aprobó el usuario.');
    const fila = await leerFila(eventoId);
    const pj = esObjeto(fila.page_json) ? fila.page_json : {};
    const b = pj.tema_borrador;
    if (!b?.tema) throw new ErrorTema(409, 'No hay borrador del tema. Guárdalo primero con editar_tema_pagina.');
    if (b.hash !== hash) throw new ErrorTema(409, 'El borrador cambió desde que lo aprobó el usuario. Vuelve a enseñárselo y usa el hash nuevo.');
    const pendiente = { tema: b.tema, hash: b.hash, solicitado: new Date().toISOString(), via, nota: typeof nota === 'string' ? nota.slice(0, 280) : undefined };
    await escribir(eventoId, { tema_pendiente: pendiente });
    return { pendiente: true, hash: b.hash, slug: fila.slug };
  }

  async function confirmarPendiente(eventoId, { hash } = {}) {
    const fila = await leerFila(eventoId);
    const pj = esObjeto(fila.page_json) ? fila.page_json : {};
    const p = pj.tema_pendiente;
    if (!p?.tema) throw new ErrorTema(409, 'No hay publicación pendiente del tema.');
    if (typeof hash !== 'string' || hash !== p.hash) throw new ErrorTema(409, 'La pendiente cambió. Recarga y vuelve a revisarla.');
    /* Se valida otra vez: lo guardado pudo escribirlo una versión anterior. */
    const r = temaPagina.validarTema(p.tema);
    if (r.errores) throw new ErrorTema(422, `El tema ya no es válido: ${r.errores.slice(0, 5).join(' ')}`);
    const b = pj.tema_borrador;
    await escribir(eventoId, {
      tema: r.tema,
      tema_pendiente: undefined,
      /* Si el borrador es exactamente lo publicado, deja de ser borrador. */
      tema_borrador: b && b.hash === p.hash ? undefined : b,
    });
    return { publicado: true, hash: p.hash, slug: fila.slug };
  }

  async function rechazarPendiente(eventoId) {
    await escribir(eventoId, { tema_pendiente: undefined });
    return { rechazada: true };
  }

  /* El dueño publica directo desde el panel (con `publicar_evento`). */
  async function publicarDirecto(eventoId, { hash } = {}) {
    const fila = await leerFila(eventoId);
    const pj = esObjeto(fila.page_json) ? fila.page_json : {};
    const b = pj.tema_borrador;
    if (!b?.tema) throw new ErrorTema(409, 'No hay borrador del tema.');
    if (hash !== b.hash) throw new ErrorTema(409, 'El borrador cambió. Recarga y vuelve a revisarlo.');
    await escribir(eventoId, { tema: b.tema, tema_borrador: undefined, tema_pendiente: undefined });
    return { publicado: true, hash: b.hash, slug: fila.slug };
  }

  return { ver, guardarBorrador, descartarBorrador, solicitarPublicacion, confirmarPendiente, rechazarPendiente, publicarDirecto };
}

let porDefecto;
const servicio = () => (porDefecto ||= crearServicio());

module.exports = { crearServicio, servicio, ErrorTema, sinBorradores, quitarClavesDeTema, CLAVES };
