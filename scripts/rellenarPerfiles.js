#!/usr/bin/env node
'use strict';

/* scripts/rellenarPerfiles.js — crea la fila de `profiles` que les falta a las
 * cuentas que ya existen.
 *
 * ── Por qué hace falta (FL-05 / L1) ──────────────────────────────────────
 *
 * Con la identidad propia (`AUTH_PROPIA`), el registro y la primera entrada
 * con Google sólo escribían `usuarios` en la base `auth`. La fila de
 * `profiles` en la base `datos` no la creaba nadie, y `eventos.owner_id`
 * tiene clave ajena hacia ella: esas cuentas no pueden crear su primer
 * evento. Desde el lote L0-D el registro ya la crea, y `POST /eventos` tiene
 * una red de seguridad; este script repara de una vez las cuentas viejas.
 *
 * ── Lo que hace, y lo que no ─────────────────────────────────────────────
 *
 *   · Sólo INSERTA filas que faltan (`INSERT IGNORE`): id, email, nombre y
 *     avatar_url sacados de `usuarios`. No actualiza ni borra nada.
 *   · Es idempotente: la segunda ejecución no encuentra nada que hacer.
 *   · Si el correo de la cuenta ya lo tiene OTRO perfil (otro id), no lo
 *     toca: lo lista como conflicto. Eso hay que mirarlo a mano, porque
 *     `profiles_email_key` es único y decidir cuál vale no se hace a ciegas.
 *
 * ── Cómo se usa (en la terminal de cPanel, dentro de la app Node) ────────
 *
 *   node scripts/rellenarPerfiles.js --simular   # sólo cuenta y lista, no escribe
 *   node scripts/rellenarPerfiles.js             # crea las filas que faltan
 *
 * Lee las mismas variables `MYSQL_*` / `MYSQL_DATOS_*` que la aplicación.
 * Las dos bases pueden ser distintas: el cruce se hace aquí, en Node, y no
 * con un JOIN entre bases.
 */

require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const { filaDePerfil } = require('../modules/perfiles');

function leerJson(v) {
  if (v == null) return {};
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch { return {}; }
}

/* El trabajo, separado de la conexión para poder probarlo sin MySQL.
   `auth` y `datos` son objetos con `.consultar(sql, params)`. */
async function rellenar({ auth, datos, simular = false, log = () => {} }) {
  const usuarios = await auth.consultar('SELECT `id`, `email`, `metadata` FROM `usuarios`');
  const perfiles = await datos.consultar('SELECT `id`, `email` FROM `profiles`');

  const ids = new Set(perfiles.map(p => p.id));
  const dueñoDelCorreo = new Map(perfiles.map(p => [String(p.email || '').toLowerCase(), p.id]));

  const resultado = { usuarios: usuarios.length, faltaban: 0, creados: 0, conflictos: [], simulado: simular };

  for (const u of usuarios) {
    if (ids.has(u.id)) continue;
    resultado.faltaban++;
    const fila = filaDePerfil({ id: u.id, email: u.email, metadata: leerJson(u.metadata) });

    const otro = dueñoDelCorreo.get(fila.email);
    if (otro && otro !== u.id) {
      resultado.conflictos.push({ id: u.id, email: fila.email, perfilConEseCorreo: otro });
      log(`   CONFLICTO  ${u.id}  ${fila.email}  (ese correo ya es del perfil ${otro})`);
      continue;
    }

    if (simular) {
      log(`   crearía    ${u.id}  ${fila.email}  «${fila.nombre}»`);
      continue;
    }

    const r = await datos.consultar(
      'INSERT IGNORE INTO `profiles` (`id`, `email`, `nombre`, `avatar_url`) VALUES (?, ?, ?, ?)',
      [fila.id, fila.email, fila.nombre, fila.avatar_url]);
    if (!r || r.affectedRows !== 0) {
      resultado.creados++;
      ids.add(fila.id);
      dueñoDelCorreo.set(fila.email, fila.id);
      log(`   creado     ${u.id}  ${fila.email}  «${fila.nombre}»`);
    } else {
      log(`   omitido    ${u.id}  ${fila.email}  (la base no lo insertó)`);
    }
  }
  return resultado;
}

async function main() {
  const simular = process.argv.includes('--simular');
  const mysql = require('../core/db/mysql.js');
  const config = require('../core/config');

  if (!config.DATOS_PROPIOS) {
    console.warn('\n[aviso] DATOS_PROPIOS no está encendida en este entorno: la aplicación ' +
      'todavía lee `profiles` de Supabase. El script escribe en la base MySQL `datos` igualmente.');
  }

  console.log(`\n── Perfiles que faltan${simular ? ' (SIMULACIÓN: no se escribe nada)' : ''} ──`);
  const r = await rellenar({
    auth : mysql.bd('auth'),
    datos: mysql.bd('datos'),
    simular,
    log  : (m) => console.log(m),
  });

  console.log('\n── Resumen ─────────────────────────────────────────────');
  console.log(`   cuentas en usuarios        ${r.usuarios}`);
  console.log(`   sin fila en profiles       ${r.faltaban}`);
  console.log(`   ${simular ? 'se crearían' : 'creadas'}                ${simular ? r.faltaban - r.conflictos.length : r.creados}`);
  console.log(`   conflictos de correo       ${r.conflictos.length}${r.conflictos.length ? '  (revisar a mano)' : ''}`);
  if (simular && r.faltaban) console.log('\n   Para aplicarlo: node scripts/rellenarPerfiles.js');
  if (r.conflictos.length) process.exitCode = 2;
  return mysql;
}

if (require.main === module) {
  let mysql = null;
  main()
    .then((m) => { mysql = m; })
    .catch((e) => { console.error('\n✗', e.message, '\n'); process.exitCode = 1; })
    .finally(() => (mysql || require('../core/db/mysql.js')).cerrar().catch(() => {}));
}

module.exports = { rellenar };
