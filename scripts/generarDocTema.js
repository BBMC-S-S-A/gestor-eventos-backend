'use strict';
/* Regenera la tabla «Campos» de docs/TEMA-PAGINA.md desde el esquema
   (lib/temaPagina.js), para que la documentación no pueda separarse de lo que
   valida el servidor.  Uso: node scripts/generarDocTema.js */
const fs = require('node:fs');
const path = require('node:path');
const T = require('../lib/temaPagina.js');

const DOC = path.join(__dirname, '..', 'docs', 'TEMA-PAGINA.md');
const fmt = (v) => (v === null || v === undefined ? '—' : `\`${Array.isArray(v) ? JSON.stringify(v) : String(v)}\``);

let tabla = '| Campo | Tipo | Defecto | Qué hace |\n|---|---|---|---|\n';
for (const f of T.documentarEsquema()) {
  tabla += `| \`${f.ruta}\` | ${f.tipo.replace(/ \| /g, ' / ')} | ${f.defecto === undefined ? '' : fmt(f.defecto)} | ${f.descripcion || ''} |\n`;
}

const ini = '## Campos\n\n';
const fin = '\n## Lo que el tema NO controla';
const doc = fs.readFileSync(DOC, 'utf8').split('\r\n').join('\n');
const a = doc.indexOf(ini) + ini.length;
const b = doc.indexOf(fin);
if (a < ini.length || b < 0) throw new Error('No encuentro las marcas «## Campos» / «## Lo que el tema NO controla» en el documento.');
fs.writeFileSync(DOC, doc.slice(0, a) + tabla + doc.slice(b));
console.log(`Tabla regenerada: ${tabla.split('\n').length - 3} campos.`);
