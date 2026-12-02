'use strict';

/* `/health` dice qué banderas está leyendo, y hace cuánto arrancó.
 *
 * ── Para qué ─────────────────────────────────────────────────────────────
 *
 * Las tres banderas se encienden poniendo una variable en el panel del cPanel
 * y reiniciando. Passenger las lee **al reiniciar, no al guardarlas**, y ahí
 * está la trampa: un reinicio que no ocurrió se ve exactamente igual que uno
 * que sí, porque la aplicación responde en los dos casos.
 *
 * La única señal que había era una línea en el log del arranque:
 *
 *     [datos] DATOS_PROPIOS encendido: las consultas van a MySQL
 *
 * Y en Application Manager —el Passenger nuevo, que es lo que trae este
 * cPanel— los logs no siempre están a mano. Así que quien encendía la bandera
 * se quedaba sin forma de confirmar que había surtido efecto, y la forma de
 * salir de dudas era probar una ruta y adivinar de dónde venían los datos.
 *
 * `uptime_s` responde «¿reinició?» y `banderas` responde «¿qué está leyendo?».
 *
 * ── Por qué es seguro que sea público ────────────────────────────────────
 *
 * Son dos booleanos y un número. No dicen nada de ninguna persona ni de
 * ninguna credencial, y la ruta ya era pública — trae el commit desplegado
 * desde antes. Lo que se gana es que la comprobación del corte se pueda hacer
 * desde un navegador, sin entrar al panel.
 *
 * Correr: npm test */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');

const FUENTE = fs.readFileSync('index.js', 'utf8');

test('/health informa de las tres banderas', () => {
  const codigo = FUENTE.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const b of ['AUTH_PROPIA', 'ARCHIVOS_PROPIOS', 'DATOS_PROPIOS']) {
    assert.match(codigo, new RegExp(`banderas[\\s\\S]{0,260}${b}`),
      `/health dejó de informar de ${b}`);
  }
});

test('/health dice hace cuánto arrancó', () => {
  /* Un número chiquito es la prueba de que el reinicio ocurrió. Sin esto no
     hay forma de distinguir «reinició y la variable no estaba» de «no
     reinició», y son dos arreglos distintos. */
  const codigo = FUENTE.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(codigo, /uptime_s\s*:\s*Math\.round\(process\.uptime\(\)\)/);
});

test('las banderas salen del config, no de process.env a mano', () => {
  /* `core/config` es quien decide qué cuenta como encendida —sólo `true` y
     `1`—. Si `/health` leyera `process.env` por su cuenta, podría decir que
     una bandera está encendida mientras la aplicación la ve apagada, que es
     justo la confusión que esto viene a quitar. */
  const bloque = FUENTE.slice(FUENTE.indexOf('banderas:'), FUENTE.indexOf('banderas:') + 300);
  assert.ok(!/process\.env/.test(bloque),
    '/health lee las banderas de process.env en vez de core/config');
  assert.match(bloque, /configPropia\./,
    'las banderas tienen que venir de core/config, que es quien las interpreta');
});

test('/health dice si MySQL contesta, antes de encender nada', () => {
  /* Encender `DATOS_PROPIOS` manda todas las consultas a MySQL de golpe. Un
     error de dedo en una de las cinco variables no se nota al guardarla ni al
     reiniciar: se nota en la primera petición de un usuario, y para entonces
     el sitio está caído. Esto deja comprobarlo con la bandera apagada. */
  const codigo = FUENTE.replace(/\/\*[\s\S]*?\*\//g, '');
  assert.match(codigo, /cuerpo\.mysql\s*=/, '/health dejó de informar de MySQL');
  assert.match(codigo, /configurada\s*:/);
  assert.match(codigo, /responde\s*:/);
});

test('que MySQL no conteste no tumba /health', () => {
  /* Mientras `DATOS_PROPIOS` esté apagada, que MySQL no conteste no es un
     fallo de nada. Si esto cambiara el `status` o lanzara, los vigilantes
     externos darían alarma por una base que todavía no se usa — y una alarma
     que suena sin motivo deja de leerse. */
  const inicio = FUENTE.indexOf("cuerpo.mysql");
  const bloque = FUENTE.slice(FUENTE.lastIndexOf('try {', inicio), FUENTE.indexOf('res.json(cuerpo)', inicio));
  assert.match(bloque, /catch/, 'el sondeo de MySQL no está dentro de un try/catch');
  assert.ok(!/status/.test(bloque.replace(/\/\*[\s\S]*?\*\//g, '')),
    'el sondeo de MySQL toca el status, y no debe');
});

test('no se cuela nada secreto en la respuesta', () => {
  /* `/health` es público. Añadir aquí un dato de configuración es fácil y se
     publica sin que nadie lo revise. */
  const inicio = FUENTE.indexOf("app.get('/health'");
  const bloque = FUENTE.slice(inicio, FUENTE.indexOf('res.json(cuerpo)', inicio));
  const prohibidas = /SECRET|PASSWORD|_KEY|TOKEN|SERVICE_KEY|MYSQL_USER|MYSQL_HOST|SUPABASE_URL/;
  const sinComentarios = bloque.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  assert.ok(!prohibidas.test(sinComentarios),
    'se está publicando algo que parece una credencial en una ruta pública');
});

/* ── Entrar con Google (hallazgo L4) ───────────────────────────────────────
 *
 * Con la identidad propia encendida, si falta una variable de Google el botón
 * contesta 503 y casi nadie entra; si `GOOGLE_AUTH_REDIRECT` sigue apuntando a
 * Supabase, Google enseña «ir a ….supabase.co». Las dos cosas se ven ahora en
 * `/health`, sin probar el login a ciegas. */

const http = require('node:http');

function pedirHealth(app) {
  return new Promise((resolve, reject) => {
    const srv = app.listen(0, () => {
      http.get(`http://127.0.0.1:${srv.address().port}/health`, (res) => {
        let datos = '';
        res.on('data', (c) => { datos += c; });
        res.on('end', () => { srv.close(); resolve({ status: res.statusCode, cuerpo: JSON.parse(datos) }); });
      }).on('error', (e) => { srv.close(); reject(e); });
    });
  });
}

test('/health dice si Google está configurado y sólo el host de su redirect', async () => {
  const config = require('../core/config');
  const antes = {
    GOOGLE_CLIENT_ID    : config.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: config.GOOGLE_CLIENT_SECRET,
    GOOGLE_AUTH_REDIRECT: config.GOOGLE_AUTH_REDIRECT,
  };
  process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://ficticio.supabase.co';
  process.env.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || 'falsa';
  const app = require('../index.js');

  try {
    config.GOOGLE_CLIENT_ID = 'id-de-prueba.apps.googleusercontent.com';
    config.GOOGLE_CLIENT_SECRET = 'secreto-que-no-debe-salir';
    config.GOOGLE_AUTH_REDIRECT = 'https://api.ejemplo.test/auth/google/callback?x=1';

    let r = await pedirHealth(app);
    assert.equal(r.status, 200);
    assert.equal(r.cuerpo.google_login, true);
    assert.equal(r.cuerpo.google_redirect_host, 'api.ejemplo.test');

    const crudo = JSON.stringify(r.cuerpo);
    assert.ok(!crudo.includes('secreto-que-no-debe-salir'), 'se publicó el secreto de Google');
    assert.ok(!crudo.includes('id-de-prueba'), 'se publicó el client_id de Google');
    assert.ok(!crudo.includes('/auth/google/callback'), 'se publicó la URL completa y no sólo el host');

    /* Falta una variable: el botón daría 503, y /health tiene que decirlo. */
    config.GOOGLE_CLIENT_SECRET = null;
    r = await pedirHealth(app);
    assert.equal(r.cuerpo.google_login, false);
    assert.equal(r.cuerpo.google_redirect_host, 'api.ejemplo.test');

    /* Sin redirect, o con basura, sale null en vez de tumbar la ruta. */
    config.GOOGLE_AUTH_REDIRECT = 'esto no es una url';
    r = await pedirHealth(app);
    assert.equal(r.status, 200);
    assert.equal(r.cuerpo.google_redirect_host, null);

    config.GOOGLE_AUTH_REDIRECT = null;
    r = await pedirHealth(app);
    assert.equal(r.cuerpo.google_login, false);
    assert.equal(r.cuerpo.google_redirect_host, null);
  } finally {
    Object.assign(config, antes);
  }
});
