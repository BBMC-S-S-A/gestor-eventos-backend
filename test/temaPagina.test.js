'use strict';

/* El tema de la página pública: esquema, validación, parche, y el flujo
   borrador → pendiente → publicado (lib/temaPagina.js, lib/temaServicio.js). */

const test = require('node:test');
const assert = require('node:assert/strict');

const T = require('../lib/temaPagina.js');
const { crearServicio, sinBorradores, quitarClavesDeTema, ErrorTema } = require('../lib/temaServicio.js');

const ok = (t) => { const r = T.validarTema(t); assert.equal(r.errores, undefined, JSON.stringify(r.errores)); return r.tema; };
const mal = (t, re) => { const r = T.validarTema(t); assert.ok(r.errores, 'debía fallar'); assert.match(r.errores.join(' | '), re); };

test('el defecto completo es válido y reproduce el aspecto de siempre', () => {
  const d = structuredClone(T.TEMA_DEFECTO);
  ok(d);
  assert.equal(d.navbar.explorar.texto, 'Explorar eventos');
  assert.equal(d.navbar.panel.texto, 'Mi panel');
  assert.equal(d.aviso_entrada.texto_enlace, 'Ver mi entrada');
  assert.equal(d.boletas.encabezado, 'Boletas disponibles');
  assert.equal(d.boletas.boton.texto, 'Comprar');
  assert.equal(d.pie.texto_volver, 'Volver a explorar');
  assert.equal(d.animaciones.entrada, 'predeterminada');
  assert.equal(d.animaciones.respetar_movimiento_reducido, true);
});

test('un tema vacío o parcial vale; version se fija', () => {
  assert.equal(ok({}).version, 1);
  assert.deepEqual(ok({ navbar: { visible: false } }).navbar, { visible: false });
});

test('rechaza claves desconocidas con la lista de las válidas', () => {
  mal({ navbar: { colour: 'x' } }, /navbar\.colour: clave desconocida.*estilo/);
  mal({ fondo: { css: 'body{}' } }, /fondo\.css/);
  mal({ html: '<script>' }, /html: clave desconocida/);
});

test('valida tipos, enums y rangos', () => {
  mal({ navbar: { visible: 'si' } }, /true o false/);
  mal({ navbar: { estilo: 'neon' } }, /difuminada/);
  mal({ logo: { tamano_barra: 5 } }, /entre 16 y 96/);
  mal({ animaciones: { duracion: 30 } }, /entre 0.1 y 3/);
  mal({ navbar: { forma_botones: 'triangulo' } }, /pildora/);
  mal({ navbar: { explorar: { texto: 'x'.repeat(41) } } }, /máximo 40/);
});

test('los colores no admiten CSS libre', () => {
  for (const bueno of ['#fff', '#FFAA00', '#ffaa0080', 'rgba(255, 0, 0, .5)', 'hsl(120 50% 50%)', 'transparent', 'var(--brand-primary)']) {
    ok({ navbar: { colores: { texto: bueno } } });
  }
  for (const malo of ['red', 'red; background:url(//x)', 'url(javascript:1)', 'expression(1)', '#ggg', 'rgb(1,2,3); x', 'var(--otra)', 'calc(1px)']) {
    mal({ navbar: { colores: { texto: malo } } }, /color/);
  }
});

test('los enlaces pasan por enlaceSeguro', () => {
  ok({ navbar: { enlaces: [{ texto: 'Web', url: 'https://x.co/a' }, { texto: 'Mail', url: 'mailto:a@b.co' }, { texto: 'Ancla', url: '#agenda' }, { texto: 'Ruta', url: '/explorar/x' }] } });
  for (const malo of ['javascript:alert(1)', ' java\tscript:x', 'data:text/html,x', '//malo.co', '/\\malo.co', 'vbscript:x', 'file:///etc/passwd']) {
    mal({ navbar: { enlaces: [{ texto: 'x', url: malo }] } }, /enlace no permitido/);
  }
  mal({ navbar: { explorar: { url: 'javascript:1' } } }, /enlace no permitido/);
  mal({ navbar: { enlaces: [{ texto: '', url: '#a' }] } }, /texto: obligatorio/);
  mal({ navbar: { enlaces: Array.from({ length: 9 }, () => ({ texto: 'a', url: '#a' })) } }, /hasta 8/);
});

test('las imágenes: https o ruta, sin comillas, paréntesis ni espacios', () => {
  ok({ logo: { imagen_url: 'https://cdn.x.co/a.png' } });
  ok({ fondo: { tipo: 'imagen', imagen: { url: '/img/fondo.jpg' } } });
  for (const malo of ['javascript:1', 'https://x.co/a"onload=1', 'https://x.co/a b.png', "https://x.co/a'.png", 'https://x.co/a(1).png', 'mailto:a@b.co', '#x', 'data:image/png;base64,AAA']) {
    mal({ logo: { imagen_url: malo } }, /logo\.imagen_url/);
  }
  mal({ fondo: { tipo: 'imagen' } }, /falta la imagen/);
});

test('el parche mezcla objetos, reemplaza listas y null vuelve al defecto', () => {
  const base = ok({ navbar: { estilo: 'solida', enlaces: [{ texto: 'A', url: '#a' }, { texto: 'B', url: '#b' }] }, logo: { tamano_barra: 40 } });
  const p1 = T.aplicarParche(base, { navbar: { fija: false, enlaces: [{ texto: 'C', url: '#c' }] } });
  assert.equal(p1.navbar.estilo, 'solida');
  assert.equal(p1.navbar.fija, false);
  assert.deepEqual(p1.navbar.enlaces, [{ texto: 'C', url: '#c' }]);
  const p2 = ok(T.aplicarParche(p1, { navbar: { estilo: null }, logo: null }));
  assert.equal(p2.navbar.estilo, undefined);
  assert.equal(p2.logo, undefined);
  assert.equal(base.navbar.enlaces.length, 2, 'no muta el original');
});

test('resolverTema: defectos, lo guardado y el navbar de antes del tema', () => {
  const r = T.resolverTema({ navbar: { panel: { texto: 'Cuenta' } } }, { mostrar_explorar: false, alineacion: 'right', enlaces: [{ label: 'Blog', url: 'https://b.co' }], secciones: { torneo: 'no' } });
  assert.equal(r.navbar.panel.texto, 'Cuenta');
  assert.equal(r.navbar.panel.visible, true);
  assert.equal(r.navbar.explorar.visible, false);
  assert.equal(r.navbar.distribucion, 'fin');
  assert.equal(r.navbar.secciones.torneo.modo, 'no');
  assert.equal(r.navbar.enlaces[0].texto, 'Blog');
  const r2 = T.resolverTema({ navbar: { explorar: { visible: true } } }, { mostrar_explorar: false });
  assert.equal(r2.navbar.explorar.visible, true, 'el tema manda sobre el legado');
  assert.equal(T.resolverTema(null, null).navbar.estilo, 'difuminada');
});

test('el hash no depende del orden de las claves', () => {
  assert.equal(T.hashTema({ a: 1, b: { c: 2, d: 3 } }), T.hashTema({ b: { d: 3, c: 2 }, a: 1 }));
  assert.notEqual(T.hashTema({ a: 1 }), T.hashTema({ a: 2 }));
  assert.equal(T.hashTema({}).length, 64);
});

test('el esquema se documenta entero y el ejemplo es válido', () => {
  const filas = T.documentarEsquema();
  for (const r of ['navbar.estilo', 'aviso_entrada.texto_enlace', 'logo.tamano_barra', 'fondo.degradado.colores', 'animaciones.al_scroll', 'boletas.boton.texto', 'pie.texto', 'escarapelas.tamano', 'navbar.enlaces[].url']) {
    assert.ok(filas.some(f => f.ruta === r), r);
  }
  ok(T.EJEMPLO);
});

/* ── El servicio, con una base falsa ────────────────────────────────────── */

function baseFalsa(fila) {
  const f = { id: 'e1', slug: 'legends', navbar: null, page_json: {}, ...fila };
  const q = {
    select() { return q; }, eq() { return q; }, is() { return q; },
    maybeSingle: async () => ({ data: f, error: null }),
    update(v) { return { eq: async () => { Object.assign(f, v); return { error: null }; } }; },
  };
  return { from: () => q, _fila: f };
}

test('borrador → pendiente → confirmar: el público sólo ve lo confirmado', async () => {
  const db = baseFalsa();
  const s = crearServicio({ supabase: db });

  const b = await s.guardarBorrador('e1', { parche: { navbar: { visible: false } } });
  assert.equal(b.hash.length, 64);
  assert.equal(db._fila.page_json.tema, undefined, 'guardar no publica');
  assert.equal(sinBorradores(db._fila.page_json).tema_borrador, undefined);

  await assert.rejects(s.solicitarPublicacion('e1', { hash: 'x'.repeat(64) }), (e) => e instanceof ErrorTema && e.status === 409);
  await assert.rejects(s.solicitarPublicacion('e1', { hash: 'corto' }), (e) => e.status === 400);

  await s.solicitarPublicacion('e1', { hash: b.hash, nota: 'oculta la barra' });
  assert.equal(db._fila.page_json.tema, undefined, 'pedir publicar tampoco publica');

  await assert.rejects(s.confirmarPendiente('e1', { hash: 'otro' }), (e) => e.status === 409);
  await s.confirmarPendiente('e1', { hash: b.hash });
  assert.deepEqual(db._fila.page_json.tema, { version: 1, navbar: { visible: false } });
  assert.equal(db._fila.page_json.tema_pendiente, undefined);
  assert.equal(db._fila.page_json.tema_borrador, undefined);
});

test('editar el borrador después de pedir publicar anula la pendiente', async () => {
  const db = baseFalsa();
  const s = crearServicio({ supabase: db });
  const b = await s.guardarBorrador('e1', { parche: { logo: { tamano_barra: 40 } } });
  await s.solicitarPublicacion('e1', { hash: b.hash });
  const b2 = await s.guardarBorrador('e1', { parche: { logo: { tamano_barra: 48 } } });
  assert.equal(b2.pendiente_descartada, true);
  await assert.rejects(s.confirmarPendiente('e1', { hash: b.hash }), (e) => e.status === 409);
});

test('un tema inválido no guarda nada y explica por qué', async () => {
  const db = baseFalsa();
  const s = crearServicio({ supabase: db });
  await assert.rejects(s.guardarBorrador('e1', { parche: { navbar: { colores: { texto: 'red; x' } } } }),
    (e) => e.status === 422 && /color/.test(e.message) && e.detalle.errores.length === 1);
  assert.deepEqual(db._fila.page_json, {});
});

test('el parche parte del borrador y, si no hay, de lo publicado', async () => {
  const db = baseFalsa({ page_json: { tema: { version: 1, fondo: { tipo: 'color', color: '#000000' } } } });
  const s = crearServicio({ supabase: db });
  const r = await s.guardarBorrador('e1', { parche: { logo: { tamano_barra: 40 } } });
  assert.equal(r.tema.fondo.color, '#000000');
  assert.equal(r.tema.logo.tamano_barra, 40);
});

test('ver() devuelve publicado, borrador, pendiente y efectivo (con el navbar legado)', async () => {
  const db = baseFalsa({ navbar: { mostrar_compartir: false } });
  const s = crearServicio({ supabase: db });
  const v = await s.ver('e1');
  assert.equal(v.publicado, null);
  assert.equal(v.efectivo_publicado.navbar.compartir.visible, false);
});

test('el PATCH genérico no puede escribir el tema y la lectura pública no enseña borradores', () => {
  const pj = { seo: 1, tema: { a: 1 }, tema_borrador: { a: 2 }, tema_pendiente: { a: 3 } };
  assert.deepEqual(quitarClavesDeTema(pj), { seo: 1 });
  assert.deepEqual(sinBorradores(pj), { seo: 1, tema: { a: 1 } });
});

test('las herramientas MCP del tema existen y cada una cae en su alcance', () => {
  const agente = require('../lib/agente.js');
  const alcance = require('../lib/alcanceMcp.js');
  const nombres = agente.TOOLS.map(t => t.name);
  for (const n of ['ver_tema_pagina', 'editar_tema_pagina', 'publicar_tema_pagina', 'descartar_borrador_tema']) assert.ok(nombres.includes(n), n);
  assert.equal(alcance.grupoDe('ver_tema_pagina'), 'leer');
  assert.equal(alcance.grupoDe('editar_tema_pagina'), 'pagina');
  assert.equal(alcance.grupoDe('publicar_tema_pagina'), 'publicar');
});

test('la lista blanca de la página pública deja pasar el tema publicado y no el borrador ni la pendiente', () => {
  const { pageJsonPublico } = require('../lib/pageJsonPublico.js');
  const pj = { tema: { version: 1, navbar: { visible: false } }, tema_borrador: { tema: {} }, tema_pendiente: { tema: {} }, documentos: [1], caso_exito: {} };
  assert.deepEqual(pageJsonPublico(pj), { tema: { version: 1, navbar: { visible: false } } });
});
