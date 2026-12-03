'use strict';
/* Vuelca el esquema del tema (defectos y reglas) como módulo JS para el
   frontend, de modo que sus defectos y rangos salgan de la MISMA fuente que la
   validación del servidor.
   Uso: node scripts/generarEsquemaTema.js ../frontend/src/lib/temaEsquema.js */
const fs = require('node:fs');
const T = require('../lib/temaPagina.js');

const cuerpo = JSON.stringify({
  version: T.VERSION, defecto: T.TEMA_DEFECTO, reglas: T.esquemaPlano(), iconos: T.ICONOS, animaciones: T.ANIMACIONES,
}, null, 2);
const modulo = `/* GENERADO por gestor-eventos-backend/scripts/generarEsquemaTema.js: no se edita a mano. */\nexport default ${cuerpo};\n`;

const destino = process.argv[2];
if (destino) fs.writeFileSync(destino, modulo); else process.stdout.write(modulo);
