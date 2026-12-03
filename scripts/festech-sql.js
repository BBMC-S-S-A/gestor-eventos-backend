'use strict';

/* Genera db/datos/festech.sql: el evento FESTECH (finalizado) y su caso de
 * éxito, para pegarlo a mano en phpMyAdmin (cPanel) sin credenciales ni script
 * en el servidor.
 *
 *   node scripts/festech-sql.js > db/datos/festech.sql
 *
 * Los datos salen de lib/casos/festech.js, la misma fuente que
 * scripts/sembrar-festech.js: no hay una segunda copia que se desfase.
 *
 * Sobre el dueño: `eventos.owner_id` es NOT NULL y tiene clave ajena a
 * `profiles`, así que no puede quedar vacío. FESTECH es una entidad pública y
 * el dueño no se muestra en ninguna página; aquí sólo es el ancla técnica de la
 * fila, y se toma la cuenta más antigua de `profiles`. Si algún día se quiere
 * otra, basta un UPDATE de owner_id a mano. */

const { EVENTO, CASO_EXITO, SLUG } = require('../lib/casos/festech.js');
const { sanearCaso } = require('../lib/casoExito.js');

/* Texto → literal SQL entre comillas simples. */
const sq = (v) => (v == null ? 'NULL' : `'${String(v).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`);
/* Fecha con zona → DATETIME en UTC, como guarda el resto de la base. */
const utc = (iso) => sq(new Date(iso).toISOString().replace('T', ' ').replace('Z', ''));

function generar() {
  const caso = JSON.stringify(sanearCaso(CASO_EXITO));
  const e = EVENTO;
  return `-- FESTECH (finalizado) y su caso de éxito. Generado por scripts/festech-sql.js.
-- Se puede correr varias veces: crea el evento si no existe y siempre deja el
-- caso al día. Cifras redondeadas («Más de X») de https://festech.co/.

SET @caso = ${sq(caso)};

INSERT INTO \`eventos\`
  (\`id\`, \`owner_id\`, \`slug\`, \`titulo\`, \`descripcion\`, \`estado\`, \`modalidad\`,
   \`fecha_inicio\`, \`fecha_fin\`, \`timezone\`, \`location_nombre\`, \`location_direccion\`, \`page_json\`)
SELECT UUID(), (SELECT \`id\` FROM \`profiles\` ORDER BY \`created_at\` LIMIT 1), ${sq(SLUG)}, ${sq(e.titulo)},
  ${sq(e.descripcion)}, ${sq(e.estado)}, ${sq(e.modalidad)}, ${utc(e.fecha_inicio)}, ${utc(e.fecha_fin)},
  ${sq(e.timezone)}, ${sq(e.location_nombre)}, ${sq(e.location_direccion)}, JSON_OBJECT()
FROM DUAL
WHERE NOT EXISTS (SELECT 1 FROM \`eventos\` WHERE \`slug\` = ${sq(SLUG)} AND \`deleted_at\` IS NULL);

UPDATE \`eventos\`
SET \`estado\` = ${sq(e.estado)},
    \`page_json\` = JSON_SET(COALESCE(\`page_json\`, JSON_OBJECT()), '$.caso_exito', CAST(@caso AS JSON))
WHERE \`slug\` = ${sq(SLUG)} AND \`deleted_at\` IS NULL;

-- Comprobación: debe devolver una fila con estado «finalizado» y publicado = true.
SELECT \`id\`, \`slug\`, \`estado\`, JSON_EXTRACT(\`page_json\`, '$.caso_exito.publicado') AS publicado
FROM \`eventos\` WHERE \`slug\` = ${sq(SLUG)};
`;
}

if (require.main === module) process.stdout.write(generar());
module.exports = { generar, sq };
