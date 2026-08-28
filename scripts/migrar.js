'use strict';

/**
 * scripts/migrar.js — aplica las migraciones de db/migraciones en orden.
 *
 *   npm run migrar          aplica lo que falte
 *   npm run migrar -- --ver  dice qué falta, sin tocar nada
 *
 * Lleva la cuenta en la tabla `_migraciones`, así que se puede correr las veces
 * que haga falta: lo ya aplicado se salta. Es lo que permite que el despliegue
 * en cPanel sea "subir y ejecutar" en vez de pegar SQL en phpMyAdmin y confiar
 * en acordarse de cuál iba.
 *
 * Cada archivo se aplica dentro de una transacción, pero conviene saber que
 * MySQL hace commit implícito en cada DDL (CREATE TABLE, ALTER…): si una
 * migración de esquema falla a mitad, lo anterior ya está hecho. Por eso cada
 * archivo debe ser pequeño y las tablas se crean con IF NOT EXISTS — para que
 * volver a lanzarlo sea inofensivo.
 */

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');
const env = require('../config/env.js');

const DIR = path.join(__dirname, '..', 'db', 'migraciones');
const soloVer = process.argv.includes('--ver');

/* Parte un archivo .sql en sentencias. Respeta las comillas y los comentarios
   de línea, que es donde se rompen los partidores ingenuos por ';'. */
function separarSentencias(sql) {
  const fuera = [];
  let actual = '';
  let comilla = null;
  let enComentario = false;

  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    const siguiente = sql[i + 1];

    if (enComentario) {
      if (c === '\n') { enComentario = false; actual += c; }
      continue;
    }
    if (!comilla && c === '-' && siguiente === '-') { enComentario = true; continue; }

    if (comilla) {
      actual += c;
      if (c === '\\') { actual += siguiente ?? ''; i++; continue; }
      if (c === comilla) comilla = null;
      continue;
    }
    if (c === "'" || c === '"' || c === '`') { comilla = c; actual += c; continue; }

    if (c === ';') {
      if (actual.trim()) fuera.push(actual.trim());
      actual = '';
      continue;
    }
    actual += c;
  }
  if (actual.trim()) fuera.push(actual.trim());
  return fuera;
}

async function main() {
  if (!env.DB_NAME || !env.DB_USER) {
    console.error('[migrar] Faltan DB_NAME o DB_USER. Configura el .env antes de migrar.');
    process.exit(1);
  }

  const conexion = await mysql.createConnection({
    ...(env.DB_SOCKET ? { socketPath: env.DB_SOCKET } : { host: env.DB_HOST, port: env.DB_PORT }),
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    charset: 'utf8mb4',
    multipleStatements: false,
  });

  try {
    /* Aviso temprano y no en el primer emoji perdido. */
    const [[cfg]] = await conexion.query(
      'select @@character_set_database as cs, @@collation_database as col, version() as v'
    );
    console.log(`[migrar] MySQL ${cfg.v} · base ${env.DB_NAME} · ${cfg.cs} / ${cfg.col}`);
    if (!String(cfg.cs).startsWith('utf8mb4')) {
      console.warn(`[migrar] AVISO: la base está en "${cfg.cs}", no en utf8mb4.`);
      console.warn('[migrar] Con eso los emojis se pierden. Ver INDEPENDENCIA.md §2.0.b:');
      console.warn(`[migrar]   ALTER DATABASE \`${env.DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`);
    }

    await conexion.query(`
      CREATE TABLE IF NOT EXISTS _migraciones (
        nombre      VARCHAR(255) NOT NULL,
        aplicada_en DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (nombre)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
    `);

    const [aplicadas] = await conexion.query('select nombre from _migraciones');
    const yaEstan = new Set(aplicadas.map(f => f.nombre));

    const archivos = fs.existsSync(DIR)
      ? fs.readdirSync(DIR).filter(f => f.endsWith('.sql')).sort()
      : [];

    const pendientes = archivos.filter(f => !yaEstan.has(f));
    if (!pendientes.length) {
      console.log(`[migrar] Nada pendiente. ${archivos.length} migraciones aplicadas.`);
      return;
    }

    console.log(`[migrar] Pendientes: ${pendientes.join(', ')}`);
    if (soloVer) { console.log('[migrar] --ver: no se aplica nada.'); return; }

    for (const archivo of pendientes) {
      const sql = fs.readFileSync(path.join(DIR, archivo), 'utf8');
      const sentencias = separarSentencias(sql);
      process.stdout.write(`[migrar] ${archivo} (${sentencias.length} sentencias) … `);
      try {
        for (const s of sentencias) await conexion.query(s);
        await conexion.query('insert into _migraciones (nombre) values (?)', [archivo]);
        console.log('ok');
      } catch (e) {
        console.log('FALLÓ');
        console.error(`[migrar] ${archivo}: ${e.message}`);
        console.error('[migrar] Las migraciones se detienen aquí. Revisa y vuelve a lanzar.');
        process.exit(1);
      }
    }
    console.log('[migrar] Listo.');
  } finally {
    await conexion.end();
  }
}

main().catch(e => { console.error('[migrar]', e.message); process.exit(1); });
