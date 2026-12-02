'use strict';

/* El puente v2 de la página hecha por IA y la revisión del HTML.
 *
 * El puente se ejecuta de verdad, en un `vm` con un DOM mínimo: lo que importa
 * es qué mensajes salen hacia el host, y eso no se ve leyendo el código. */

const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const {
  puente, inyectarPuente, cabecerasPagina, revisarHtml, DESTINOS, ACCIONES, MAX_HTML, MAX_HTML_BYTES,
} = require('../lib/paginaHtml.js');

/* Un navegador de juguete: window con padre, document con un oyente de clic. */
function navegador({ evento = {}, contexto = {}, enIframe = true } = {}) {
  const enviados = [];
  const avisos = [];
  const oyentes = { click: [], message: [] };
  const raiz = { scrollHeight: 900, style: { props: {}, setProperty(k, v) { this.props[k] = v; } } };
  const elementos = { boletas: { getBoundingClientRect: () => ({ top: 300 }) } };
  const document = {
    documentElement: raiz, body: { scrollHeight: 900 },
    addEventListener: (t, fn) => (oyentes[t] = oyentes[t] || []).push(fn),
    getElementById: (id) => elementos[id] || null,
  };
  const parent = { postMessage: (m, destino) => enviados.push({ m: JSON.parse(JSON.stringify(m)), destino }) };
  const window = {
    document, scrollY: 50, open: (...a) => enviados.push({ abierto: [...a] }),
    addEventListener: (t, fn) => (oyentes[t] = oyentes[t] || []).push(fn),
    console: { warn: (x) => avisos.push(x), error: () => {} },
  };
  window.parent = enIframe ? parent : window;
  window.GESTEK = { version: 2, evento, contexto };
  const ctx = vm.createContext({ window, document, console: window.console, setTimeout: () => {}, Promise });
  vm.runInContext(`(${puente.toString()})()`, ctx);
  const clic = (el) => {
    let prevenido = false;
    const e = { target: { closest: (sel) => el(sel) }, preventDefault: () => { prevenido = true; } };
    for (const fn of oyentes.click) fn(e);
    return prevenido;
  };
  const deHost = (data, source = parent) => { for (const fn of oyentes.message) fn({ source, data }); };
  return { window, G: window.GESTEK, enviados, avisos, clic, deHost, raiz, parent };
}

const atributos = (attrs) => (sel) => (sel === '[data-gestek]' && attrs['data-gestek'] != null) || (sel === 'a[href]' && attrs.href != null)
  ? { getAttribute: (k) => (k in attrs ? attrs[k] : null) } : null;

test('el puente define la API v2 y avisa al host que está listo', () => {
  const n = navegador();
  for (const f of ['registrar', 'comprar', 'inscribir', 'abrir', 'irA', 'datos', 'on', 'off']) {
    assert.equal(typeof n.G[f], 'function', `falta GESTEK.${f}`);
  }
  assert.equal(n.G.comprar, n.G.registrar);
  assert.deepEqual(n.enviados[0].m, { gestek: true, v: 2, accion: 'lista' });
  assert.equal(n.enviados[0].destino, '*');
});

test('las llamadas JS salen con la forma del contrato', async () => {
  const n = navegador({ evento: { titulo: 'X', boletas: [{ id: 'b1' }] } });
  n.enviados.length = 0;
  n.G.registrar('b1', { cantidad: 2 });
  n.G.registrar();
  n.G.inscribir('s1');
  n.G.abrir('agenda');
  n.G.irA('boletas');
  const boletas = await n.G.datos('boletas');
  const msgs = n.enviados.map(x => x.m);
  assert.deepEqual(msgs[0], { gestek: true, v: 2, accion: 'registrar', boleta: 'b1', cantidad: 2 });
  assert.deepEqual(msgs[1], { gestek: true, v: 2, accion: 'registrar' });
  assert.deepEqual(msgs[2], { gestek: true, v: 2, accion: 'inscribir', sesion: 's1' });
  assert.deepEqual(msgs[3], { gestek: true, v: 2, accion: 'abrir', destino: 'agenda' });
  assert.deepEqual(msgs[4], { gestek: true, v: 2, accion: 'ir', y: 350 });
  assert.deepEqual(msgs[5], { gestek: true, v: 2, accion: 'datos', seccion: 'boletas' });
  assert.deepEqual(JSON.parse(JSON.stringify(boletas)), [{ id: 'b1' }]);
  for (const m of msgs) assert.ok(ACCIONES.includes(m.accion));
});

test('una página v1 (data-gestek + data-boleta, GESTEK.registrar) sigue funcionando', () => {
  const n = navegador();
  n.enviados.length = 0;
  assert.equal(n.clic(atributos({ 'data-gestek': 'registrar', 'data-boleta': 'b9' })), true);
  assert.equal(n.clic(atributos({ 'data-gestek': 'comprar', 'data-boleta': 'b9', 'data-cantidad': '3' })), true);
  n.clic(atributos({ 'data-gestek': 'agenda' }));
  n.clic(atributos({ 'data-gestek': 'inscribir', 'data-sesion': 's2' }));
  n.G.registrar('b9');
  const msgs = n.enviados.map(x => x.m);
  assert.equal(msgs[0].accion, 'registrar'); assert.equal(msgs[0].boleta, 'b9');
  assert.equal(msgs[1].cantidad, 3);
  assert.deepEqual(msgs[2], { gestek: true, v: 2, accion: 'abrir', destino: 'agenda' });
  assert.deepEqual(msgs[3], { gestek: true, v: 2, accion: 'inscribir', sesion: 's2' });
  assert.equal(msgs[4].boleta, 'b9');
});

test('los enlaces: #ancla hace scroll en el host, https abre pestaña, el resto se ignora', () => {
  const n = navegador();
  n.enviados.length = 0;
  assert.equal(n.clic(atributos({ href: '#boletas' })), true);
  assert.deepEqual(n.enviados[0].m, { gestek: true, v: 2, accion: 'ir', y: 350 });
  assert.equal(n.clic(atributos({ href: 'https://ejemplo.com' })), true);
  assert.deepEqual(n.enviados[1].abierto, ['https://ejemplo.com', '_blank', 'noopener']);
  assert.equal(n.clic(atributos({ href: 'javascript:alert(1)' })), true);
  assert.equal(n.enviados.length, 2);
});

test('el host manda contexto, datos y registrado; sólo se escucha al padre', () => {
  const n = navegador({ evento: { titulo: 'Viejo' } });
  const vistos = [];
  const fn = (x) => vistos.push(['datos', x.titulo]);
  n.G.on('datos', fn);
  n.G.on('registrado', (x) => vistos.push(['registrado', x.boleta]));
  n.G.on('contexto', (x) => vistos.push(['contexto', x.alto_vista]));
  n.deHost({ gestek: 'datos', evento: { titulo: 'Intruso' } }, { otro: true });
  assert.equal(n.G.evento.titulo, 'Viejo', 'un mensaje que no viene del padre no cambia nada');
  n.deHost({ gestek: 'datos', evento: { titulo: 'Nuevo' } });
  n.deHost({ gestek: 'registrado', boleta: 'b1' });
  n.deHost({ gestek: 'contexto', contexto: { alto_vista: 640 } });
  assert.equal(n.G.evento.titulo, 'Nuevo');
  assert.equal(n.raiz.style.props['--gestek-vh'], '640px');
  n.G.off('datos', fn);
  n.deHost({ gestek: 'datos', evento: { titulo: 'Otra' } });
  assert.deepEqual(vistos, [['datos', 'Nuevo'], ['registrado', 'b1'], ['contexto', 640]]);
});

test('fuera de un iframe el puente no manda nada y lo dice en la consola', () => {
  const n = navegador({ enIframe: false });
  n.G.registrar('b1');
  assert.equal(n.enviados.length, 0);
  assert.ok(n.avisos.some(a => /GESTEK/.test(a)));
});

test('la inyección lleva version 2, evento y contexto con valores por defecto', () => {
  const doc = inyectarPuente('<html><head></head><body></body></html>', { titulo: 'T' }, { vista_previa: true });
  const m = /window\.GESTEK=(\{.*?\});\(function puente/.exec(doc);
  assert.ok(m, 'no se encontró window.GESTEK');
  const g = JSON.parse(m[1]);
  assert.equal(g.version, 2);
  assert.equal(g.evento.titulo, 'T');
  assert.deepEqual(g.contexto, { vista_previa: true, tema: 'oscuro', idioma: 'es', invitado: false, hash: '', alto_vista: 800 });
});

test('CSP: sandbox sin same-origin ni top-navigation, y form-action none', () => {
  const h = {};
  cabecerasPagina({ removeHeader: () => {}, setHeader: (k, v) => { h[k] = v; } }, ['https://gestek.co']);
  const csp = h['Content-Security-Policy'];
  assert.match(csp, /^sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox;/);
  assert.doesNotMatch(csp, /allow-same-origin/);
  assert.doesNotMatch(csp, /allow-top-navigation/);
  assert.match(csp, /form-action 'none'/);
  assert.match(csp, /frame-ancestors 'self' https:\/\/gestek\.co$/);
});

test('DEV_ORIGINS sólo fuera de producción (CORS y frame-ancestors salen de ahí)', () => {
  const { buildAllowedOrigins, DEV_ORIGINS } = require('../config/security.js');
  assert.ok(DEV_ORIGINS.every(o => buildAllowedOrigins({ produccion: false }).includes(o)));
  assert.ok(DEV_ORIGINS.every(o => !buildAllowedOrigins({ produccion: true }).includes(o)));
});

/* ── revisarHtml ─────────────────────────────────────────────────────────── */

const DATOS = {
  fecha_inicio: '2027-03-12T14:00:00Z',
  portada: 'https://cdn.gestek.co/portada.jpg',
  boletas: [
    { id: 'b1', nombre: 'General', estado: 'disponible' },
    { id: 'b2', nombre: 'VIP', estado: 'disponible' },
    { id: 'b3', nombre: 'Agotada', estado: 'agotada' },
  ],
  agenda: [{ id: 's1' }],
};
const BASE = (cuerpo, head = '<meta name="viewport" content="width=device-width">') =>
  `<!doctype html><html><head>${head}</head><body>${cuerpo}</body></html>`;

test('revisarHtml: errores que impiden guardar', () => {
  const casos = [
    ['', /vacío/],
    [BASE(`<img src="data:image/png;base64,${'A'.repeat(21 * 1024)}">`), /base64/],
    [BASE('<input type="password" name="p">'), /contraseñas/],
    [BASE('<input name="cvv">'), /tarjeta/],
    [BASE('<input autocomplete="cc-number">'), /tarjeta/],
    [BASE('<form action="https://malo.com/x"><button>ok</button></form>'), /URL externa/],
    [BASE('', '<meta http-equiv="refresh" content="0;url=https://x">'), /refresh/],
    [BASE('<script>top.location = "https://x"</script>'), /top\.location/],
    [BASE('<script>window.top.postMessage(1)</script>'), /window\.top/],
    [BASE('<script>parent.location.href="x"</script>'), /parent\.location/],
  ];
  for (const [html, re] of casos) {
    const r = revisarHtml(html, DATOS);
    assert.equal(r.ok, false, `debía fallar: ${html.slice(0, 80)}`);
    assert.ok(r.errores.some(e => re.test(e)), `${re} en ${JSON.stringify(r.errores)}`);
  }
});

test('revisarHtml: más de 400 KB con menos de 300.000 caracteres también se rechaza', () => {
  const html = BASE('ñ'.repeat(210000) + '<button data-gestek="registrar">x</button>');
  assert.ok(html.length < MAX_HTML);
  const r = revisarHtml(html, DATOS);
  assert.equal(r.ok, false);
  assert.ok(r.resumen.bytes > MAX_HTML_BYTES);
  assert.ok(r.errores.some(e => /KB/.test(e)));
});

test('revisarHtml: avisos que no impiden guardar', () => {
  const r = revisarHtml(BASE(`
    <div style="min-height:100vh">hola</div>
    <button data-gestek="registrar" data-boleta="inexistente">x</button>
    <a data-gestek="tienda">x</a>
    <button data-gestek="inscribir" data-sesion="nope">x</button>
    <script>localStorage.setItem('a','b'); fetch('https://api.gestek.co/eventos/publicos/x')</script>
    <img src="https://otro-sitio.com/foto.jpg">`, ''), DATOS);
  assert.equal(r.ok, true, JSON.stringify(r.errores));
  const todos = r.avisos.join('\n');
  assert.match(todos, /inexistente/);
  assert.match(todos, /«tienda» no existe/);
  assert.match(todos, /sesión «nope»/);
  assert.match(todos, /100vh/);
  assert.match(todos, /viewport/);
  assert.match(todos, /GESTEK\.datos/);
  assert.match(todos, /localStorage/);
  assert.match(todos, /otro-sitio\.com/);
  const sinGestek = revisarHtml(BASE('<h1>Hola</h1>'), DATOS);
  assert.ok(sinGestek.avisos.some(a => /nadie podría registrarse/.test(a)));
});

test('revisarHtml: resumen con botones resueltos, boletas sin botón y checklist', () => {
  const r = revisarHtml(BASE(`
    <section id="boletas"><button data-gestek="registrar" data-boleta="b1">General</button></section>
    <a data-gestek="agenda">Agenda</a>
    <img src="https://cdn.gestek.co/portada.jpg">
    <script src="https://cdn.tailwindcss.com"></script>`), DATOS);
  assert.equal(r.ok, true);
  assert.deepEqual(r.resumen.boletas_sin_boton, ['b2'], 'la agotada no cuenta; la VIP no tiene botón');
  assert.deepEqual(r.resumen.botones[0], { tipo: 'registrar', boleta: 'b1', resuelto: true });
  assert.deepEqual(r.resumen.destinos_usados, ['agenda']);
  assert.ok(r.resumen.anclas.includes('boletas'));
  assert.deepEqual(r.resumen.scripts_externos, ['https://cdn.tailwindcss.com']);
  assert.ok(!r.avisos.some(a => /otros dominios/.test(a)), 'la portada del evento no es de terceros');
  assert.ok(r.resumen.checklist.includes('Hay botón de registro'));
  assert.ok(r.resumen.checklist.includes('La boleta VIP no tiene botón'));
  assert.ok(r.resumen.checklist.includes('No aparece la fecha del evento'));
  assert.ok(r.resumen.checklist.includes('Hay ancla #boletas'));
  assert.ok(DESTINOS.includes('agenda'));
});

test('revisarHtml: una página que pinta las boletas desde GESTEK.evento no tiene boletas sin botón', () => {
  const { PLANTILLA } = require('../lib/contratoPagina.js');
  const r = revisarHtml(PLANTILLA, DATOS);
  assert.equal(r.ok, true, JSON.stringify(r.errores));
  assert.deepEqual(r.resumen.boletas_sin_boton, []);
  assert.ok(!r.avisos.some(a => /100vh|viewport|nadie podría/.test(a)), JSON.stringify(r.avisos));
});
