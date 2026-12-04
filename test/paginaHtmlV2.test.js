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
  documentoVistaPrevia, inyectar, jsonSeguro, codigoEnScript,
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

test('los enlaces: #ancla hace scroll en el host, https lo abre el HOST (externo), el resto se ignora', () => {
  const n = navegador();
  n.enviados.length = 0;
  assert.equal(n.clic(atributos({ href: '#boletas' })), true);
  assert.deepEqual(n.enviados[0].m, { gestek: true, v: 2, accion: 'ir', y: 350 });
  assert.equal(n.clic(atributos({ href: 'https://ejemplo.com/x?y=1' })), true);
  assert.deepEqual(n.enviados[1].m, { gestek: true, v: 2, accion: 'externo', url: 'https://ejemplo.com/x?y=1' });
  assert.ok(!n.enviados.some(x => x.abierto), 'la página ya no abre ventanas ella misma');
  assert.equal(n.clic(atributos({ href: 'javascript:alert(1)' })), true);
  assert.equal(n.enviados.length, 2);
});

test('GESTEK.externo: sólo http(s) de hasta 2048 caracteres', () => {
  const n = navegador();
  n.enviados.length = 0;
  n.G.externo('http://a.co');
  n.G.externo('javascript:alert(1)');
  n.G.externo('data:text/html,hola');
  n.G.externo(`https://a.co/${'x'.repeat(2048)}`);
  n.G.externo('https://a.co/con espacio');
  assert.deepEqual(n.enviados.map(x => x.m), [{ gestek: true, v: 2, accion: 'externo', url: 'http://a.co' }]);
  assert.ok(ACCIONES.includes('externo'));
  assert.ok(n.avisos.some(a => /externo/.test(a)));
});

/* Un DOM para medir la altura: el body con hijos que dicen dónde acaban. */
function navegadorConAltura() {
  const enviados = [];
  const avisos = [];
  const oyentes = {};
  const hijos = [{ fondo: 600 }, { fondo: 1200 }];
  const comoEl = (h) => ({ getBoundingClientRect: () => ({ top: 0, bottom: h.fondo }) });
  const body = {
    get children() { return hijos.map(comoEl); },
    scrollHeight: 99999,
    getBoundingClientRect: () => ({ top: 0, bottom: 99999 }),
  };
  const document = {
    documentElement: { scrollHeight: 99999, style: { setProperty() {} } }, body,
    addEventListener: () => {}, getElementById: () => null,
  };
  const parent = { postMessage: (m) => enviados.push(JSON.parse(JSON.stringify(m))) };
  const window = {
    document, scrollY: 0, parent,
    addEventListener: (t, fn) => (oyentes[t] = oyentes[t] || []).push(fn),
    console: { warn: (x) => avisos.push(x), error: () => {} },
  };
  window.GESTEK = { version: 2, evento: {}, contexto: {} };
  vm.runInContext(`(${puente.toString()})()`, vm.createContext({ window, document, console: window.console, setTimeout: () => {}, Promise }));
  const medir = () => { for (const fn of oyentes.load || []) fn(); };
  const tocar = () => { for (const fn of oyentes.pointerdown || []) fn({}); };
  const alturas = () => enviados.filter(m => m.accion === 'altura').map(m => m.alto);
  return { hijos, medir, tocar, alturas, avisos };
}

test('la altura mide el contenido (no el viewport) y vuelve a encoger', () => {
  const n = navegadorConAltura();
  n.medir();
  assert.deepEqual(n.alturas(), [1200], 'el borde inferior del último hijo, no scrollHeight (99999)');
  n.hijos[1].fondo = 1800; n.medir();          // se abre un <details>
  n.hijos[1].fondo = 1200; n.medir();          // y se cierra
  assert.deepEqual(n.alturas(), [1200, 1800, 1200]);
});

test('crecimiento desbocado (100vh): tras 5 saltos de más de 500 px sin tocar nada se congela y avisa', () => {
  const n = navegadorConAltura();
  n.medir();
  for (let i = 1; i <= 8; i++) { n.hijos[1].fondo += 2000; n.medir(); }
  assert.deepEqual(n.alturas(), [1200, 3200, 5200, 7200, 9200], 'el quinto salto ya no se manda');
  assert.ok(n.avisos.some(a => /crece sin parar/.test(a)), JSON.stringify(n.avisos));
  n.hijos[1].fondo = 1500;
  n.tocar();                                   // el visitante interactúa: se reactiva
  assert.equal(n.alturas().at(-1), 1500);
  /* Crecimientos normales (imágenes que cargan) no la congelan. */
  for (let i = 0; i < 10; i++) { n.hijos[1].fondo += 120; n.medir(); }
  assert.equal(n.alturas().at(-1), 2700);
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

test('la inyección va tras <head …>, no tras <header>; sin head, tras <html>; sin nada, al principio', () => {
  const marca = (doc) => doc.indexOf('<script>window.GESTEK=');
  const a = inyectarPuente('<!doctype html><html><head lang="es"><title>x</title></head><body></body></html>', {});
  assert.ok(marca(a) === a.indexOf('<head lang="es">') + '<head lang="es">'.length);
  const b = inyectarPuente('<html lang="es"><body><header>arriba</header></body></html>', {});
  assert.ok(marca(b) === b.indexOf('<html lang="es">') + '<html lang="es">'.length, 'no se mete en <header>');
  const c = inyectarPuente('<p>suelto</p><header>x</header>', {});
  assert.equal(marca(c), 0);
  const d = inyectarPuente('<html><header></header><head></head></html>', {});
  assert.ok(marca(d) > d.indexOf('<head>'), 'la primera <head> de verdad, no <header>');
});

test('la inyección lleva version 2, evento y contexto con valores por defecto', () => {
  const doc = inyectarPuente('<html><head></head><body></body></html>', { titulo: 'T' }, { vista_previa: true });
  const m = /window\.GESTEK=(\{.*?\});\(function puente/.exec(doc);
  assert.ok(m, 'no se encontró window.GESTEK');
  const g = JSON.parse(m[1]);
  assert.equal(g.version, 2);
  assert.equal(g.evento.titulo, 'T');
  /* NR2: aunque se pida, `vista_previa` no llega a la página. */
  assert.deepEqual(g.contexto, { tema: 'oscuro', idioma: 'es', invitado: false, hash: '', alto_vista: 800, desde_explorador: false, pantalla_completa: false });
});

test('CSP: sandbox sólo con allow-scripts (sin popups, same-origin ni top-navigation), y form-action none', () => {
  const h = {};
  cabecerasPagina({ removeHeader: () => {}, setHeader: (k, v) => { h[k] = v; } }, ['https://gestek.co']);
  const csp = h['Content-Security-Policy'];
  assert.match(csp, /^sandbox allow-scripts;/);
  assert.doesNotMatch(csp, /allow-forms|allow-popups|escape-sandbox/);
  assert.match(csp, /connect-src 'none'/);
  assert.match(csp, /default-src 'none'/);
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
/* ── La vista previa del editor ─────────────────────────────────────────── */

/* El documento servido, ejecutado: el script de la vista previa corre en un
   `vm` (lo que haría el navegador), recibe un `pintar` y lo que escribe con
   document.write tiene que ser un HTML cuyo único script en línea del puente
   también se pueda ejecutar. */
test('vista previa: el único </script del documento es el de cierre y el script corre', () => {
  const doc = documentoVistaPrevia(['https://gestek.co']);
  const cierres = [...doc.matchAll(/<\/script/gi)];
  assert.equal(cierres.length, 1, 'un </script dentro del código cerraba el script a la mitad');
  assert.equal(cierres[0].index, doc.lastIndexOf('</script></body></html>'));
  assert.doesNotMatch(doc, /<!--/);
  const codigo = doc.slice(doc.indexOf('<script>') + '<script>'.length, cierres[0].index);

  let oyente = null;
  const escrito = [];
  const mensajes = [];
  const window = {
    addEventListener: (t, fn) => { if (t === 'message') oyente = fn; },
    parent: { postMessage: (m) => mensajes.push(m) },
  };
  const document = { open() {}, write: (x) => escrito.push(x), close() {} };
  vm.runInContext(codigo, vm.createContext({ window, document }));
  assert.deepEqual(JSON.parse(JSON.stringify(mensajes[0])), { gestek: true, v: 2, accion: 'lista' });

  const html = '<!doctype html><html><head><title>a </script> b</title></head><body><p>hola</p></body></html>';
  oyente({ origin: 'https://malo.co', data: { gestek: 'pintar', html, datos: {} } });
  assert.equal(escrito.length, 0, 'de otro origen no se pinta');
  oyente({ origin: 'https://gestek.co', data: { gestek: 'pintar', html, contexto: { vista_previa: true, tema: 'claro' }, datos: { titulo: '</script><script>alert(1)</script>' } } });
  assert.equal(escrito.length, 1);
  const pintado = escrito[0];
  const ini = pintado.indexOf('<script>window.GESTEK=');
  assert.ok(ini > pintado.indexOf('<head>'));
  const fin = pintado.indexOf('</script>', ini);
  const inyectado = pintado.slice(ini + '<script>'.length, fin);
  assert.ok(inyectado.includes('function puente'), 'el puente entero va antes del primer </script>');
  assert.doesNotMatch(inyectado, /<\//);
  new vm.Script(inyectado);   // y es JavaScript válido
  const g = /window\.GESTEK=(\{.*?\});\(function puente/.exec(inyectado);
  const global = JSON.parse(g[1]);
  /* NR2: la vista previa no se delata; el resto del contexto sí pasa. */
  assert.deepEqual(global.contexto, { tema: 'claro', alto_vista: 800 });
  assert.equal(global.evento.titulo, '</script><script>alert(1)</script>');
});

test('codigoEnScript no cambia el código que se incrusta (no lleva </ ni <!--)', () => {
  for (const f of [puente, inyectar, jsonSeguro, codigoEnScript]) {
    assert.equal(codigoEnScript(f.toString()), f.toString(), `${f.name} lleva </ o <!--: se rompería al incrustarlo`);
  }
  assert.equal(codigoEnScript("x='</script>'"), "x='<\\/script>'");
});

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
    <div style="max-height:100vh">hola</div>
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

test('revisarHtml: 100vh en height/min-height o h-screen es ERROR; var(--gestek-vh) no', () => {
  const malos = [
    '<style>body{min-height:100vh}</style>',
    '<style>main { height: 100vh; }</style>',
    '<div style="min-height: calc(100vh - 80px)">x</div>',
    '<div style="height:100dvh">x</div>',
    '<main class="min-h-screen flex">x</main>',
    '<div class="h-screen">x</div>',
    '<script>document.body.style.minHeight = "100vh"</script>',
  ];
  for (const m of malos) {
    const r = revisarHtml(BASE(`${m}<button data-gestek="registrar">x</button>`), DATOS);
    assert.equal(r.ok, false, m);
    assert.ok(r.errores.some(e => /100vh/.test(e) && /--gestek-vh/.test(e)), `${m}: ${JSON.stringify(r.errores)}`);
  }
  const buenos = [
    '<style>.hero{min-height:var(--gestek-vh)}</style>',
    '<style>.hero{min-height:calc(var(--gestek-vh) * .8)}</style>',
    '<style>.hero{min-height:60vh}</style>',
    '<div class="max-h-screen">x</div>',
  ];
  for (const b of buenos) assert.equal(revisarHtml(BASE(`${b}<button data-gestek="registrar">x</button>`), DATOS).ok, true, b);
});

test('revisarHtml: data-sesion dentro de una cadena JS no es un botón (sin «(sin id)»)', () => {
  const r = revisarHtml(BASE(`<div id="agenda"></div><script>
    document.getElementById('agenda').innerHTML = ses.map(function (s) {
      return '<button data-gestek="inscribir" data-sesion="' + esc(s.id) + '">Inscribirme</button>';
    }).join('');
    GESTEK.registrar('b1');
  </script>`), DATOS);
  assert.ok(!r.avisos.some(a => /sin id/.test(a)), JSON.stringify(r.avisos));
  assert.ok(!r.resumen.botones.some(b => b.tipo === 'inscribir'));
  const { PLANTILLA } = require('../lib/contratoPagina.js');
  const p = revisarHtml(PLANTILLA, DATOS);
  assert.deepEqual(p.avisos, [], 'la plantilla oficial no da avisos');
});

test('revisarHtml: avisa de innerHTML con descripcion/bio sin escapar', () => {
  const crudo = revisarHtml(BASE(`<div id="x"></div><script>
    document.getElementById('x').innerHTML = GESTEK.evento.expositores.map(function (e) { return '<p>' + e.descripcion + '</p>'; }).join('');
    GESTEK.registrar('b1');
  </script>`), DATOS);
  assert.ok(crudo.avisos.some(a => /innerHTML sin escapar/.test(a) && /descripcion/.test(a)), JSON.stringify(crudo.avisos));
  const bio = revisarHtml(BASE('<script>el.insertAdjacentHTML("beforeend", "<p>" + p.bio_corta + "</p>"); GESTEK.registrar("b1")</script>'), DATOS);
  assert.ok(bio.avisos.some(a => /bio_corta/.test(a)));
  const escapado = revisarHtml(BASE(`<script>
    el.innerHTML = lista.map(function (e) { return '<p>' + esc(e.descripcion || '') + '</p>'; }).join('');
    otro.textContent = e.bio_corta; GESTEK.registrar('b1');
  </script>`), DATOS);
  assert.ok(!escapado.avisos.some(a => /innerHTML/.test(a)), JSON.stringify(escapado.avisos));
});

test('revisarHtml: scripts de CDN fuera de la lista blanca avisan; los permitidos no', () => {
  const r = revisarHtml(BASE('<script src="https://cdn.tailwindcss.com"></script><script src="https://unpkg.com/alpinejs@3"></script><script src="https://evil.example/x.js"></script><button data-gestek="registrar">x</button>'), DATOS);
  assert.ok(r.avisos.some(a => /no permitidos/.test(a) && /evil\.example/.test(a)), JSON.stringify(r.avisos));
  assert.ok(!r.avisos.some(a => /unpkg/.test(a) && /no permitidos \(unpkg/.test(a)));
});

/* ── H1: tiempo lineal ── */
test('revisarHtml es lineal: 300.000 caracteres de «<meta » en menos de 500 ms', () => {
  const html = '<meta '.repeat(MAX_HTML / 6);
  assert.equal(html.length, MAX_HTML);
  const t = process.hrtime.bigint();
  const r = revisarHtml(html, DATOS);
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.ok(ms < 500, `tardó ${ms.toFixed(0)} ms`);
  assert.equal(typeof r.ok, 'boolean');
});

test('revisarHtml es lineal también con otros patrones patológicos', () => {
  const patrones = ['<a data-gestek="', '<div style="', 'url(http://', 'height:', '.innerHTML=', 'GESTEK.registrar("',
    '<script', '</script ', 'data:image/png;base64,', 'fetch', '<a b="x c="', '<aaaaaaaa', '<a-a-a-a-', '<input name="'];
  for (const p of patrones) {
    const html = p.repeat(Math.floor(MAX_HTML / p.length));
    const t = process.hrtime.bigint();
    revisarHtml(html, DATOS);
    const ms = Number(process.hrtime.bigint() - t) / 1e6;
    assert.ok(ms < 500, `«${p}» tardó ${ms.toFixed(0)} ms`);
  }
});

test('revisarHtml corta por tamaño ANTES de analizar (5 MB en unos ms)', () => {
  const html = '<meta '.repeat(1000000);
  const t = process.hrtime.bigint();
  const r = revisarHtml(html, DATOS);
  const ms = Number(process.hrtime.bigint() - t) / 1e6;
  assert.equal(r.ok, false);
  assert.ok(r.errores.some(e => /caracteres/.test(e)));
  assert.deepEqual(r.resumen.botones, []);
  assert.ok(ms < 200, `tardó ${ms.toFixed(0)} ms`);
});

/* A pantalla completa la página avisa cuándo llega al final (la marca de agua
   de GESTEK aparece sólo entonces y se va al volver a subir). */
test('pantalla completa: el puente manda «final» al llegar abajo y al dejar de estarlo, sin repetir', () => {
  const enviados = [];
  const oyentes = {};
  const documentElement = { scrollHeight: 3000, style: { setProperty() {} } };
  const document = { documentElement, body: { children: [], scrollHeight: 3000, getBoundingClientRect: () => ({ top: 0, bottom: 3000 }) }, addEventListener: () => {}, getElementById: () => null };
  const window = {
    document, scrollY: 0, innerHeight: 800,
    parent: { postMessage: (m) => enviados.push(JSON.parse(JSON.stringify(m))) },
    addEventListener: (t, fn) => (oyentes[t] = oyentes[t] || []).push(fn),
    console: { warn() {}, error() {} },
  };
  window.GESTEK = { version: 2, evento: {}, contexto: { pantalla_completa: true } };
  vm.runInContext(`(${puente.toString()})()`, vm.createContext({ window, document, console: window.console, setTimeout: () => {}, Promise }));
  const desplazar = (y) => { window.scrollY = y; for (const fn of oyentes.scroll || []) fn(); };
  const finales = () => enviados.filter(m => m.accion === 'final').map(m => m.al_final);
  desplazar(100); desplazar(500);
  desplazar(2200); desplazar(2200);
  desplazar(1000);
  assert.deepEqual(finales(), [false, true, false]);
  assert.ok(ACCIONES.includes('final'));
});
