'use strict';

/**
 * scripts/probar-mysql.js — comprueba que la base está lista antes de confiar
 * en ella.
 *
 *   npm run probar:mysql
 *
 * Está pensado para correrse en el servidor, desde el Terminal de cPanel, justo
 * después de crear la base y antes de encender la auth propia. Comprueba, en
 * este orden, lo que de verdad se rompe:
 *
 *   1. Que la base contesta.
 *   2. Que está en utf8mb4 — si está en utf8mb3 los emojis se pierden, y eso se
 *      descubre semanas después con un nombre de evento partido por la mitad.
 *   3. Que un emoji entra y sale igual. La comprobación anterior lee la
 *      configuración; ésta lo prueba de verdad, que no es lo mismo.
 *   4. Que las tablas de la migración están.
 *   5. Que las claves ajenas funcionan (InnoDB, no MyISAM).
 *   6. Que las transacciones deshacen.
 *
 * No escribe nada permanente: la tabla de prueba se borra al final.
 */

require('dotenv').config();
const mysql = require('mysql2/promise');
const env = require('../config/env.js');

const TABLAS = ['usuarios', 'usuario_identidades', 'usuario_sesiones', 'usuario_tokens', 'acceso_intentos'];
const EMOJI = 'Fiesta 🎉 en Bogotá — ñandú';

let fallos = 0;
function ok(t)   { console.log(`  ✓ ${t}`); }
function mal(t)  { console.log(`  ✗ ${t}`); fallos++; }
function info(t) { console.log(`    ${t}`); }

async function main() {
  if (!env.DB_NAME || !env.DB_USER) {
    console.error('Falta DB_NAME o DB_USER en el entorno. Configurá el .env primero.');
    process.exit(1);
  }

  console.log(`\nProbando MySQL — base "${env.DB_NAME}" como "${env.DB_USER}"\n`);

  let con;
  try {
    con = await mysql.createConnection({
      ...(env.DB_SOCKET ? { socketPath: env.DB_SOCKET } : { host: env.DB_HOST, port: env.DB_PORT }),
      user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME, charset: 'utf8mb4',
    });
    ok('La base contesta');
  } catch (e) {
    mal(`No se pudo conectar: ${e.message}`);
    info(env.DB_SOCKET ? `socket: ${env.DB_SOCKET}` : `host: ${env.DB_HOST}:${env.DB_PORT}`);
    process.exit(1);
  }

  try {
    /* 1 · Versión y juego de caracteres */
    const [[cfg]] = await con.query(
      'select version() as v, @@character_set_database as cs, @@collation_database as col'
    );
    info(`MySQL ${cfg.v} · ${cfg.cs} / ${cfg.col}`);
    if (String(cfg.cs).startsWith('utf8mb4')) {
      ok('La base está en utf8mb4');
    } else {
      mal(`La base está en "${cfg.cs}", no en utf8mb4 — los emojis se van a perder`);
      info(`Arreglo: ALTER DATABASE \`${env.DB_NAME}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci;`);
    }

    /* 2 · Un emoji de ida y vuelta. Es la prueba que de verdad importa: la
       configuración puede decir utf8mb4 y una tabla heredar otra cosa. */
    await con.query('drop table if exists _prueba_gestek');
    await con.query(`create table _prueba_gestek (
      id int auto_increment primary key,
      texto varchar(255)
    ) engine=InnoDB default charset=utf8mb4 collate=utf8mb4_0900_ai_ci`);
    await con.execute('insert into _prueba_gestek (texto) values (?)', [EMOJI]);
    const [[fila]] = await con.query('select texto from _prueba_gestek limit 1');
    if (fila.texto === EMOJI) ok('Un emoji entra y sale igual');
    else { mal('El texto con emoji volvió cambiado'); info(`guardado: ${JSON.stringify(EMOJI)}`); info(`leído   : ${JSON.stringify(fila.texto)}`); }

    /* 3 · Transacciones */
    await con.beginTransaction();
    await con.execute('insert into _prueba_gestek (texto) values (?)', ['se deshace']);
    await con.rollback();
    const [[cuenta]] = await con.query('select count(*) as n from _prueba_gestek');
    if (Number(cuenta.n) === 1) ok('Las transacciones deshacen (InnoDB)');
    else mal('El rollback no deshizo — ¿la tabla es MyISAM?');

    await con.query('drop table if exists _prueba_gestek');

    /* 4 · Tablas de la migración */
    const [tablas] = await con.query(
      `select table_name, engine, table_collation
         from information_schema.tables
        where table_schema = ? and table_name in (?, ?, ?, ?, ?)`,
      [env.DB_NAME, ...TABLAS]
    );
    const encontradas = new Set(tablas.map(t => t.TABLE_NAME || t.table_name));
    const faltan = TABLAS.filter(t => !encontradas.has(t));

    if (!faltan.length) {
      ok(`Las ${TABLAS.length} tablas de identidad están creadas`);
      const malMotor = tablas.filter(t => (t.ENGINE || t.engine) !== 'InnoDB');
      if (malMotor.length) mal(`No son InnoDB: ${malMotor.map(t => t.TABLE_NAME || t.table_name).join(', ')}`);
      const malCharset = tablas.filter(t => !String(t.TABLE_COLLATION || t.table_collation || '').startsWith('utf8mb4'));
      if (malCharset.length) mal(`No están en utf8mb4: ${malCharset.map(t => t.TABLE_NAME || t.table_name).join(', ')}`);
    } else {
      mal(`Faltan tablas: ${faltan.join(', ')}`);
      info('Arreglo: npm run migrar');
    }

    /* 5 · Cuántas cuentas hay, si ya se migraron */
    if (encontradas.has('usuarios')) {
      const [[u]] = await con.query('select count(*) as n from usuarios');
      const [[p]] = await con.query("select count(*) as n from usuarios where password_hash is not null and password_hash <> ''");
      const [[i]] = await con.query(
        encontradas.has('usuario_identidades') ? 'select count(*) as n from usuario_identidades' : 'select 0 as n'
      );
      info(`Cuentas migradas: ${u.n} · con contraseña: ${p.n} · identidades: ${i.n}`);
      if (Number(u.n) === 0) info('Todavía ninguna. Siguiente paso: npm run migrar:usuarios');
    }

    /* 6 · Lo que hace falta para encender la auth propia */
    console.log('\nPara activar la identidad propia:');
    const pendientes = [];
    if (!env.AUTH_JWT_SECRET) pendientes.push('AUTH_JWT_SECRET (generar uno largo y aleatorio)');
    if (!env.AUTH_PROPIA_ACTIVA) pendientes.push('AUTH_PROPIA_ACTIVA=true');
    if (!env.GOOGLE_CLIENT_ID) pendientes.push('GOOGLE_CLIENT_ID (el MISMO que usa Supabase hoy)');
    if (!env.GOOGLE_CLIENT_SECRET) pendientes.push('GOOGLE_CLIENT_SECRET');
    if (!env.GOOGLE_LOGIN_REDIRECT) pendientes.push('GOOGLE_LOGIN_REDIRECT (…/auth/google/callback)');

    if (pendientes.length) pendientes.forEach(p => console.log(`  · falta ${p}`));
    else console.log('  Todo configurado.');

  } finally {
    await con.end().catch(() => {});
  }

  console.log(fallos === 0 ? '\nTodo en orden.\n' : `\n${fallos} problema(s). Revisar antes de seguir.\n`);
  process.exit(fallos === 0 ? 0 : 1);
}

main().catch(e => { console.error(`\nError inesperado: ${e.message}\n`); process.exit(1); });
