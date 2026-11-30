'use strict';

/* Antes de encender `AUTH_PROPIA`: que no se quede nadie fuera.
 *
 * ══ POR QUÉ ═══════════════════════════════════════════════════════════════
 *
 * Medido en Supabase el 30 de noviembre de 2026, con la cuenta de verdad:
 *
 *     103 cuentas
 *      18 con contraseña
 *      85 SIN contraseña  ← entraron con Google; es su única puerta
 *
 * `modules/auth/google.js` exige TRES variables para dar la puerta por
 * disponible: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` y
 * `GOOGLE_AUTH_REDIRECT`. Si falta una, `configurado()` devuelve false y el
 * botón «entrar con Google» no aparece. No falla, no avisa: no está.
 *
 * Encender `AUTH_PROPIA` en ese estado deja fuera al 83% de la gente, y la
 * forma de enterarse sería que empiecen a escribir.
 *
 * Y `GOOGLE_AUTH_REDIRECT` es la que más fácil se queda sin poner, por dos
 * motivos a la vez: no estaba en `.env.example`, y existe otra variable con
 * nombre casi igual —`GOOGLE_REDIRECT_URI`, la del calendario— que invita a
 * creer que Google ya está configurado cuando el login sigue apagado.
 *
 * ══ QUÉ SE PRUEBA ═════════════════════════════════════════════════════════
 *
 * El comprobador previo ya miraba Google, pero de dos maneras flojas: sólo
 * dos de las tres variables, y siempre como «aviso» — al lado de otros avisos
 * que sí se pueden ignorar. Un aviso que significa «no entra nadie» y uno que
 * significa «mira esto cuando puedas» no pueden verse igual.
 *
 * Correr: npm test */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');

const limpio = (ruta) =>
  fs.readFileSync(ruta, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

test('el comprobador mira las TRES variables que Google necesita', () => {
  /* Antes miraba `GOOGLE_CLIENT_ID` y `GOOGLE_AUTH_REDIRECT`. Faltar el
     secreto pasaba la comprobación y rompía el login igual, porque
     `configurado()` los exige los tres. */
  const codigo = limpio('scripts/comprobar-base.js');
  for (const v of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_AUTH_REDIRECT']) {
    assert.match(codigo, new RegExp(v),
      `el comprobador no mira ${v}, y sin ella la puerta de Google se cierra`);
  }
});

test('las tres que mira el comprobador son las que exige google.js', () => {
  /* Las dos listas tienen que decir lo mismo. Si `google.js` pidiera una
     cuarta mañana, el comprobador seguiría dando el visto bueno. */
  /* Se busca la guarda por lo que HACE —el `Boolean(...)` con las variables
     dentro— y no por su nombre. La función se llama `configurado()`, pero un
     renombrado no debería romper esta prueba ni, peor, hacerla pasar en vacío
     por no encontrar nada. */
  const puerta = limpio('modules/auth/google.js');
  const guarda = puerta.match(/Boolean\(\s*config\.GOOGLE_[\s\S]{0,240}?\)/);
  assert.ok(guarda, 'no se encuentra la guarda que decide si Google está disponible');
  const exigidas = [...guarda[0].matchAll(/config\.(GOOGLE_[A-Z_]+)/g)].map(m => m[1]);
  assert.ok(exigidas.length >= 3,
    `la guarda exige ${exigidas.length} variables (${exigidas.join(', ')}); se esperaban 3`);

  const comprobador = limpio('scripts/comprobar-base.js');
  for (const v of new Set(exigidas)) {
    assert.match(comprobador, new RegExp(v),
      `google.js exige ${v} y el comprobador no la mira`);
  }
});

test('la gravedad depende de cuánta gente depende de Google', () => {
  /* El corazón del arreglo. Con cuentas que sólo pueden entrar por Google,
     que falte la configuración es un FALLO —el comprobador sale con error y
     no se debe encender—; sin ellas, es un aviso. */
  const codigo = limpio('scripts/comprobar-base.js');
  const i = codigo.indexOf('soloGoogle');
  assert.ok(i > 0, 'el comprobador ya no cuenta a quién deja fuera');

  const bloque = codigo.slice(i, i + 1400);
  assert.match(bloque, /password_hash IS NULL/,
    'no se busca a quien no tiene contraseña, que es quien depende de Google');
  assert.match(bloque, /proveedor\s*=\s*'google'/,
    'no se mira que la identidad sea de Google');
  assert.match(bloque, /\bmal\(/,
    'con gente dependiendo de Google, la falta de configuración sigue siendo un aviso');
  assert.match(bloque, /\baviso\(/,
    'sin nadie dependiendo de Google, debería bastar un aviso');
});

test('se dice CUÁNTA gente se queda fuera, no sólo que falta algo', () => {
  /* «Google sin configurar» no mueve a nadie a las once de la noche.
     «85 cuentas se quedan fuera», sí. */
  /* Se mira DENTRO de la rama del fallo, no en todo el bloque: `${dependen}`
     también aparece en el mensaje de «Google configurado», así que una
     comprobación ancha pasa aunque el fallo deje de decir el número. Lo cazó
     una mutación que borraba justo eso. */
  const codigo = limpio('scripts/comprobar-base.js');
  /* Desde el bloque de Google hacia adelante: hay otros `mal(\`falta…` antes
     —el de las tablas que faltan— y buscar el primero del archivo apuntaba
     ahí. */
  const desde = codigo.indexOf('soloGoogle');
  assert.ok(desde > 0, 'el comprobador ya no cuenta a quién deja fuera');
  const i = codigo.indexOf('mal(`falta', desde);
  assert.ok(i > 0, 'ya no hay una rama que falle cuando hay gente dependiendo de Google');
  const rama = codigo.slice(i, codigo.indexOf('} else {', i));
  assert.match(rama, /\$\{dependen\}/,
    'el mensaje del fallo no dice a cuántas cuentas afecta');
});

test('`GOOGLE_AUTH_REDIRECT` está documentada y no se confunde con la del calendario', () => {
  /* Las dos existen, comparten cliente y tienen rutas de vuelta distintas.
     Sin decirlo, quien ya configuró el calendario da por hecho que el login
     también quedó. */
  const ejemplo = fs.readFileSync('.env.example', 'utf8');
  assert.match(ejemplo, /^GOOGLE_AUTH_REDIRECT=/m,
    'GOOGLE_AUTH_REDIRECT no está en .env.example: nadie sabría que hay que ponerla');
  /* Sólo los comentarios pegados a la variable. Mirar un trozo ancho del
     archivo encuentra `GOOGLE_REDIRECT_URI` en su propia definición, unas
     líneas más arriba, y entonces la prueba pasa aunque la explicación se
     haya borrado. Lo cazó una mutación que quitaba justo esa línea. */
  const lineas = ejemplo.split('\n');
  const donde = lineas.findIndex(l => l.startsWith('GOOGLE_AUTH_REDIRECT='));
  const comentario = [];
  for (let k = donde - 1; k >= 0 && lineas[k].startsWith('#'); k--) comentario.unshift(lineas[k]);
  const texto = comentario.join('\n');
  assert.ok(texto.length > 0, 'GOOGLE_AUTH_REDIRECT está sin explicar');
  assert.match(texto, /auth\/google\/callback/,
    'no se dice cuál es la ruta de vuelta del login');
  assert.match(texto, /GOOGLE_REDIRECT_URI/,
    'no se avisa de que hay otra variable casi igual, la del calendario');
});
