'use strict';

/**
 * scripts/migrar-usuarios.js — trae las cuentas de Supabase Auth a MySQL.
 *
 *   npm run migrar:usuarios -- --ver     cuenta qué hay, sin escribir nada
 *   npm run migrar:usuarios              escribe
 *
 * Necesita dos cosas en el entorno:
 *   SUPABASE_DB_URL   cadena de conexión de Postgres (Settings → Database)
 *   DB_*              la base MySQL de destino, la misma que usa el backend
 *
 * ── Por qué no vale el API de administración ──────────────────────────────
 *
 * `supabase.auth.admin.listUsers()` devuelve los usuarios pero NO el hash de
 * la contraseña: es justo lo que no quiere entregar. Y el hash es lo que
 * permite que nadie tenga que restablecer nada. Por eso esto se conecta a
 * Postgres directamente y lee `auth.users`.
 *
 * ── Lo que respeta, y no es negociable ────────────────────────────────────
 *
 * · **Los UUID se copian tal cual.** Están referenciados por claves ajenas en
 *   todo el esquema y por profiles.id. Generar ids nuevos rompería el evento.
 * · **Los hashes se copian sin tocarlos.** Son bcrypt $2a$, que bcryptjs
 *   verifica igual. Ver INDEPENDENCIA.md §5.3.
 * · **Se puede correr las veces que haga falta.** Todo va con
 *   ON DUPLICATE KEY UPDATE, así que repetirlo actualiza en vez de duplicar —
 *   que es lo que se necesita para ensayar y para la pasada final del corte.
 *
 * Nada de esto se imprime: los hashes no aparecen en la salida ni en los logs.
 */

require('dotenv').config();
const { Client } = require('pg');
const mysql = require('mysql2/promise');
const env = require('../config/env.js');

const soloVer = process.argv.includes('--ver');

function salir(mensaje) {
  console.error(`[migrar-usuarios] ${mensaje}`);
  process.exit(1);
}

async function main() {
  const urlPg = process.env.SUPABASE_DB_URL;
  if (!urlPg) salir('Falta SUPABASE_DB_URL (Supabase → Settings → Database → Connection string).');
  if (!env.DB_NAME || !env.DB_USER) salir('Falta la configuración de MySQL (DB_NAME, DB_USER).');

  const pg = new Client({
    connectionString: urlPg,
    /* Supabase exige TLS. `rejectUnauthorized:false` porque el certificado es
       de su CA y no la traemos; el canal va cifrado igual. */
    ssl: { rejectUnauthorized: false },
  });

  const my = await mysql.createConnection({
    ...(env.DB_SOCKET ? { socketPath: env.DB_SOCKET } : { host: env.DB_HOST, port: env.DB_PORT }),
    user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME, charset: 'utf8mb4',
  });

  try {
    await pg.connect();

    /* ── Lectura ───────────────────────────────────────────────────────── */
    const { rows: usuarios } = await pg.query(`
      select id::text                as id,
             lower(email)            as email,
             encrypted_password      as password_hash,
             email_confirmed_at,
             coalesce(raw_user_meta_data, '{}'::jsonb) as metadata,
             last_sign_in_at
        from auth.users
       where deleted_at is null
       order by created_at
    `);

    const { rows: identidades } = await pg.query(`
      select user_id::text                        as usuario_id,
             provider                             as proveedor,
             coalesce(identity_data->>'sub', provider_id) as proveedor_uid,
             lower(identity_data->>'email')       as email
        from auth.identities
       where provider <> 'email'
    `);

    const conPassword = usuarios.filter(u => u.password_hash).length;
    const sinConfirmar = usuarios.filter(u => !u.email_confirmed_at).length;

    console.log(`[migrar-usuarios] Origen: ${usuarios.length} cuentas · ${conPassword} con contraseña · ${identidades.length} identidades externas`);
    if (sinConfirmar) console.log(`[migrar-usuarios] ${sinConfirmar} sin el correo confirmado (entrarán, pero se les pedirá confirmar).`);

    /* El descuadre que ya estaba anotado: 10 con contraseña y 9 identidades de
       tipo email. Se avisa porque una cuenta sin contraseña y sin identidad
       externa no puede entrar por ningún sitio. */
    const uidsConIdentidad = new Set(identidades.map(i => i.usuario_id));
    const huerfanos = usuarios.filter(u => !u.password_hash && !uidsConIdentidad.has(u.id));
    if (huerfanos.length) {
      console.log(`[migrar-usuarios] AVISO: ${huerfanos.length} cuenta(s) sin contraseña y sin identidad externa:`);
      /* Sólo el correo, que es lo que hace falta para localizarlas. */
      huerfanos.forEach(u => console.log(`[migrar-usuarios]   · ${u.email}`));
      console.log('[migrar-usuarios] Esas cuentas no podrán entrar hasta que se les mande recuperación.');
    }

    if (soloVer) {
      console.log('[migrar-usuarios] --ver: no se escribió nada.');
      return;
    }

    /* ── Escritura ─────────────────────────────────────────────────────── */
    let nuevos = 0, actualizados = 0;
    for (const u of usuarios) {
      const [r] = await my.execute(
        `insert into usuarios (id, email, password_hash, email_confirmado_en, metadata)
         values (?, ?, ?, ?, cast(? as json))
         on duplicate key update
           email               = values(email),
           password_hash       = values(password_hash),
           email_confirmado_en = values(email_confirmado_en),
           metadata            = values(metadata)`,
        [
          u.id,
          u.email,
          u.password_hash || null,
          u.email_confirmed_at ? new Date(u.email_confirmed_at) : null,
          JSON.stringify(u.metadata || {}),
        ]
      );
      /* mysql2 devuelve 1 al insertar y 2 al actualizar una fila que cambia. */
      if (r.affectedRows === 1) nuevos++; else actualizados++;
    }

    let identidadesEscritas = 0;
    for (const i of identidades) {
      if (!i.proveedor_uid) continue;
      await my.execute(
        `insert into usuario_identidades (usuario_id, proveedor, proveedor_uid, email)
         values (?, ?, ?, ?)
         on duplicate key update usuario_id = values(usuario_id), email = values(email)`,
        [i.usuario_id, i.proveedor, i.proveedor_uid, i.email || null]
      );
      identidadesEscritas++;
    }

    /* ── Comprobación ──────────────────────────────────────────────────── */
    const [[destino]] = await my.query('select count(*) as n from usuarios');
    const [[destinoPass]] = await my.query("select count(*) as n from usuarios where password_hash is not null and password_hash <> ''");
    const [[destinoIdent]] = await my.query('select count(*) as n from usuario_identidades');

    console.log(`[migrar-usuarios] Escritos: ${nuevos} nuevos, ${actualizados} actualizados, ${identidadesEscritas} identidades.`);
    console.log(`[migrar-usuarios] Destino : ${destino.n} cuentas · ${destinoPass.n} con contraseña · ${destinoIdent.n} identidades`);

    const cuadra = Number(destino.n) === usuarios.length
      && Number(destinoPass.n) === conPassword
      && Number(destinoIdent.n) === identidades.filter(i => i.proveedor_uid).length;

    if (cuadra) {
      console.log('[migrar-usuarios] Los conteos cuadran con el origen.');
    } else {
      console.log('[migrar-usuarios] LOS CONTEOS NO CUADRAN. Revisar antes de activar la auth propia.');
      process.exitCode = 1;
    }
  } finally {
    await pg.end().catch(() => {});
    await my.end().catch(() => {});
  }
}

main().catch(e => salir(e.message));
