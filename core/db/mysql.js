'use strict';

/**
 * core/db/mysql.js — la única conexión a MySQL de todo el backend.
 *
 * Regla de la arquitectura (ver INDEPENDENCIA.md §4.2): esto lo importan los
 * `repositorio.js` de cada módulo, y NADIE más. Ninguna ruta escribe SQL. Es lo
 * que hace que un cambio de motor toque un archivo por módulo y no ciento.
 *
 * El pool se crea la primera vez que alguien pide una conexión, no al cargar el
 * archivo. Así el backend arranca aunque MySQL todavía no esté configurado —
 * durante la migración conviven Supabase y MySQL, y lo que aún no se ha migrado
 * tiene que seguir funcionando sin la base nueva.
 */

const mysql = require('mysql2/promise');
const env = require('../../config/env.js');

let pool = null;

function configurado() {
  return Boolean(env.DB_NAME && env.DB_USER);
}

function obtenerPool() {
  if (pool) return pool;
  if (!configurado()) {
    throw new Error('MySQL no está configurado: faltan DB_NAME o DB_USER en el entorno.');
  }

  pool = mysql.createPool({
    ...(env.DB_SOCKET
      ? { socketPath: env.DB_SOCKET }
      : { host: env.DB_HOST, port: env.DB_PORT }),
    user    : env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,

    waitForConnections: true,
    connectionLimit   : env.DB_POOL,
    queueLimit        : 0,

    /* utf8mb4 explícito. El servidor de cPanel viene en utf8mb3, que no
       almacena emojis: los corta o los guarda mal, y aquí hay nombres de
       eventos y mensajes de chat con emoji. Ver INDEPENDENCIA.md §2.0.b. */
    charset: 'utf8mb4',

    /* Las fechas vuelven como string en vez de Date del huso del servidor.
       Con el servidor en un huso y el evento en otro, dejar que el driver
       interprete es la vía rápida a que una boleta caduque el día antes. */
    dateStrings: true,

    /* Un DECIMAL que vuelve como float pierde céntimos, y aquí hay dinero. */
    decimalNumbers: false,
  });

  return pool;
}

/* Consulta normal. Devuelve sólo las filas, que es lo que quiere quien llama. */
async function consultar(sql, valores = []) {
  const [filas] = await obtenerPool().execute(sql, valores);
  return filas;
}

/* Una sola fila, o null. Evita el `[0]` repetido por todas partes. */
async function unaFila(sql, valores = []) {
  const filas = await consultar(sql, valores);
  return filas.length ? filas[0] : null;
}

/* Ejecuta y devuelve el resultado crudo (affectedRows, insertId...). */
async function ejecutar(sql, valores = []) {
  const [resultado] = await obtenerPool().execute(sql, valores);
  return resultado;
}

/**
 * Transacción. El callback recibe un objeto con la misma forma que este módulo,
 * de modo que un repositorio no cambia de código según esté dentro o fuera de
 * una transacción.
 *
 *   await enTransaccion(async (tx) => {
 *     await tx.ejecutar('insert ...');
 *     await tx.ejecutar('update ...');
 *   });
 *
 * Si el callback lanza, se deshace todo. Es lo que hace falta para cosas como
 * "crear el usuario y su identidad": a medias no vale.
 */
async function enTransaccion(callback) {
  const conexion = await obtenerPool().getConnection();
  try {
    await conexion.beginTransaction();
    const tx = {
      async consultar(sql, valores = []) {
        const [filas] = await conexion.execute(sql, valores);
        return filas;
      },
      async unaFila(sql, valores = []) {
        const [filas] = await conexion.execute(sql, valores);
        return filas.length ? filas[0] : null;
      },
      async ejecutar(sql, valores = []) {
        const [resultado] = await conexion.execute(sql, valores);
        return resultado;
      },
    };
    const salida = await callback(tx);
    await conexion.commit();
    return salida;
  } catch (e) {
    try { await conexion.rollback(); } catch { /* la conexión ya no sirve */ }
    throw e;
  } finally {
    conexion.release();
  }
}

/* Comprueba que la base contesta y con qué versión y juego de caracteres.
   Lo usa `scripts/probar-mysql.js` y el arranque cuando la auth propia está
   activa: es mejor enterarse aquí que en el primer login. */
async function diagnostico() {
  const fila = await unaFila(
    `select version() as version,
            @@character_set_database as charset_base,
            @@collation_database     as collation_base,
            database()               as base`
  );
  return fila;
}

async function cerrar() {
  if (pool) { await pool.end(); pool = null; }
}

module.exports = { consultar, unaFila, ejecutar, enTransaccion, diagnostico, configurado, cerrar, obtenerPool };
