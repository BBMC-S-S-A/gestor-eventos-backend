'use strict';
/* Gestbot decía «mucha demanda» fallara lo que fallara (hallazgo del tester,
   30 de noviembre de 2026). Ahora sólo lo dice cuando es un límite de uso. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mensajeSiFallanTodos } = require('../lib/agente.js');

test('límite de uso: «mucha demanda», que sí se arregla esperando', () => {
  assert.match(mensajeSiFallanTodos(['groq 429: rate limit', 'Gemini 429: quota']), /mucha demanda/);
});

test('llave rechazada: lo dice, no manda a esperar', () => {
  const m = mensajeSiFallanTodos(['groq 401: invalid api key', 'Gemini 403: permission denied']);
  assert.match(m, /llave/);
  assert.doesNotMatch(m, /demanda/);
});

test('fallos mezclados o desconocidos: mensaje general, sin culpar a la demanda', () => {
  assert.doesNotMatch(mensajeSiFallanTodos(['groq 429: rate limit', 'Gemini 404: model not found']), /demanda/);
  assert.doesNotMatch(mensajeSiFallanTodos([]), /demanda/);
});
