/* GESTEK — Las respuestas del formulario tal como salen por `/ticket/:codigo`
 * (D-08).
 *
 * El código de la boleta circula en URLs (`/mi-ticket/CODE`, `/p/CODE`), en
 * logs de acceso y en capturas. Quien lo tenga ve la boleta, y eso es lo que
 * tiene que ser. Lo que no tiene que llevarse con ella son los datos que
 * identifican a la persona fuera del evento:
 *
 *   · el número de documento (preguntas de tipo `documento`): sale tapado,
 *     con los tres últimos caracteres para que la persona reconozca el suyo;
 *   · los archivos privados (campos `sensible`, o una referencia privada en
 *     el valor): sale sólo que existen, nunca su ruta.
 *
 * Lo demás sale igual: la página de la boleta lo enseña, el PDF lo imprime y
 * «¿qué contesté?» es una pregunta legítima de quien tiene su boleta.
 *
 * El formulario de `/ticket/:codigo/formulario` sólo escribe cuando la boleta
 * NO tiene respuestas, así que un valor tapado nunca puede volver a la base. */

'use strict';

const { esPrivado } = require('./archivoDeFormulario.js');

const TAPADO_ARCHIVO = 'Archivo adjunto (privado)';

function taparDocumento(valor) {
  const s = String(valor ?? '').trim();
  if (!s) return s;
  const visibles = s.length > 4 ? 3 : 0;
  return '•'.repeat(Math.max(4, s.length - visibles)) + (visibles ? s.slice(-visibles) : '');
}

function esSensible(campo) {
  return campo?.tipo === 'documento' || Boolean(campo?.sensible);
}

function respuestasPublicas(respuestas, campos) {
  if (!respuestas || typeof respuestas !== 'object' || Array.isArray(respuestas)) return respuestas ?? null;
  const porId = new Map((Array.isArray(campos) ? campos : []).map(c => [String(c.id), c]));
  const salida = {};
  for (const [id, valor] of Object.entries(respuestas)) {
    const campo = porId.get(String(id));
    if (esPrivado(valor) || (campo?.tipo === 'archivo' && campo?.sensible)) {
      salida[id] = valor ? TAPADO_ARCHIVO : valor;
    } else if (esSensible(campo)) {
      salida[id] = Array.isArray(valor) ? valor.map(taparDocumento) : taparDocumento(valor);
    } else {
      salida[id] = valor;
    }
  }
  return salida;
}

module.exports = { respuestasPublicas, taparDocumento, TAPADO_ARCHIVO };
