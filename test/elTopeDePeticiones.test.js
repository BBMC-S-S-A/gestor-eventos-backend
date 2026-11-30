'use strict';

/* El tope de peticiones del API, y por qué está donde está.
 *
 * ── El fallo ─────────────────────────────────────────────────────────────
 *
 * Medido el 30 de noviembre de 2026: a quien estaba moviendo horarios de la
 * rueda de negocios le salió, en mitad del trabajo:
 *
 *     Demasiadas solicitudes. Esperá antes de intentar de nuevo.
 *
 * No era un ataque ni un error de la pantalla: era nuestro propio limitador
 * haciendo lo que le dijimos. El detalle que lo convierte en un problema es
 * que `apiLimiter` se monta en `applySecurity(app)`, ANTES de que ninguna ruta
 * haya mirado el token — así que cuenta por IP, porque ahí todavía no se sabe
 * quién está pidiendo.
 *
 * Y una oficina entera sale a internet por una sola IP. 300 cada 15 minutos
 * son 20 por minuto repartidos entre todos los que estén en ese wifi.
 *
 * ── Qué se prueba ────────────────────────────────────────────────────────
 *
 * No el número en sí —ése es un juicio, y está argumentado en `config/env.js`—
 * sino las tres cosas que lo pueden romper sin que nadie se entere.
 *
 * Correr: npm test */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');

const limpio = (ruta) =>
  fs.readFileSync(ruta, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

test('el tope del API aguanta una oficina entera, no una persona', () => {
  /* El número sale de una medición: cada acción de la parrilla son 3
     peticiones, y el día de montaje hay varias personas en el mismo wifi.
     Si alguien lo baja de 1000, vuelve el fallo del 30-nov y vuelve sin
     avisar: se ve como «la plataforma está lenta», no como un tope. */
  delete require.cache[require.resolve('../config/env.js')];
  const env = require('../config/env.js');
  assert.ok(env.RATE_LIMIT_API_MAX >= 1000,
    `el tope del API quedó en ${env.RATE_LIMIT_API_MAX}; por debajo de 1000 una ` +
    'oficina con tres personas lo agota organizando el evento');
});

test('el tope se puede subir desde el panel sin desplegar', () => {
  /* Es lo que deja destrabar a alguien en cinco minutos: poner la variable en
     el Application Manager y reiniciar. Si el número quedara escrito a mano en
     `security.js`, la única salida sería esperar un despliegue. */
  const antes = process.env.RATE_LIMIT_API_MAX;
  process.env.RATE_LIMIT_API_MAX = '4321';
  delete require.cache[require.resolve('../config/env.js')];
  const env = require('../config/env.js');
  assert.equal(env.RATE_LIMIT_API_MAX, 4321,
    'la variable del entorno no manda sobre el valor por defecto');

  if (antes === undefined) delete process.env.RATE_LIMIT_API_MAX;
  else process.env.RATE_LIMIT_API_MAX = antes;
  delete require.cache[require.resolve('../config/env.js')];
});

test('subir el tope del API no afloja el de pagos', () => {
  /* `authLimiter` guarda compras y envíos masivos. Son dos topes distintos a
     propósito, y el día que alguien «suba el límite» de un solo sitio hay que
     notar que estaría abriendo también esa puerta. */
  delete require.cache[require.resolve('../config/env.js')];
  const env = require('../config/env.js');
  assert.ok(env.RATE_LIMIT_AUTH_MAX <= 50,
    `el tope de las rutas sensibles quedó en ${env.RATE_LIMIT_AUTH_MAX}`);
  assert.ok(env.RATE_LIMIT_API_MAX > env.RATE_LIMIT_AUTH_MAX * 10,
    'los dos topes se movieron juntos; el de pagos tiene que seguir siendo estrecho');
});

test('el limitador global sigue contando por IP — y eso está dicho', () => {
  /* Esto es lo que hace que el tope tenga que ser alto. Si alguien lo cambiara
     a contar por usuario (moviéndolo detrás del middleware de sesión), el
     número correcto sería MUCHO más bajo, y este aviso es lo que une las dos
     decisiones. */
  const seguridad = limpio('config/security.js');
  const inicio = seguridad.indexOf('const apiLimiter');
  const bloque = seguridad.slice(inicio, inicio + 500);
  assert.ok(!/keyGenerator/.test(bloque),
    'apiLimiter ya cuenta por otra cosa: revisá el tope en config/env.js, ' +
    'que está calculado para una IP compartida');

  const fuente = fs.readFileSync('config/env.js', 'utf8');
  assert.match(fuente, /POR IP, no por usuario/,
    'se borró la explicación de por qué el tope es tan alto');
});
