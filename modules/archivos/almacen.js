'use strict';

/**
 * modules/archivos/almacen.js — los bytes en disco. El único sitio que toca el
 * sistema de archivos.
 *
 * ── La estructura se conserva ─────────────────────────────────────────────
 *
 * Las rutas son exactamente las de hoy en Supabase Storage:
 *
 *   avatars/<uid>/avatar-<ts>.jpg
 *   event-media/<uid>/docs/<eventoId>/<ts>-<rand>.pdf
 *   form-uploads/<eventoId>/<campoId>-<ts>.jpg
 *
 * No es nostalgia: si la estructura se mantiene, reescribir las URL guardadas
 * en las filas es cambiar un prefijo y nada más. Cualquier otro esquema
 * convertiría esa reescritura en una migración de datos de verdad, con 57 filas
 * repartidas en 13 columnas de las que cinco son JSON.
 *
 * ── Dónde vive ────────────────────────────────────────────────────────────
 *
 * Fuera del código, en `ARCHIVOS_DIR` (por ejemplo /home/gestek/archivos). Si
 * viviera dentro de la carpeta de la aplicación, un despliegue se llevaría por
 * delante los 80 MB de portadas y documentos.
 */

const fs = require('fs/promises');
const fssync = require('fs');
const path = require('path');
const crypto = require('crypto');
const env = require('../../config/env.js');

const BUCKETS = ['avatars', 'event-media', 'form-uploads'];

function raiz() {
  if (!env.ARCHIVOS_DIR) throw new Error('ARCHIVOS_DIR no está configurado.');
  return env.ARCHIVOS_DIR;
}

function configurado() {
  return Boolean(env.ARCHIVOS_DIR);
}

/**
 * Convierte una ruta lógica (`bucket/carpeta/archivo`) en una ruta de disco,
 * comprobando que no se sale del almacén.
 *
 * Esta comprobación es la que impide el ataque más viejo del oficio: pedir
 * `event-media/../../../../etc/passwd` y que el servidor lo sirva. No basta con
 * buscar «..» en el texto —hay muchas formas de escribirlo— así que se resuelve
 * la ruta y se comprueba que el resultado sigue dentro. Eso no se puede
 * esquivar.
 */
function rutaFisica(rutaLogica) {
  const limpia = String(rutaLogica || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const [bucket, ...resto] = limpia.split('/');

  if (!BUCKETS.includes(bucket)) throw new Error(`Bucket desconocido: ${bucket}`);
  if (!resto.length) throw new Error('Ruta incompleta.');

  /* Un byte nulo trunca la cadena en algunas llamadas del sistema. */
  if (limpia.includes('\0')) throw new Error('Ruta inválida.');

  /* La comprobación es contra la carpeta DEL BUCKET, no contra la raíz del
     almacén. Comprobar sólo la raíz dejaba pasar `event-media/../form-uploads/x`
     y `event-media/../suelto.txt`: rutas que no se escapan del almacén pero sí
     del bucket, y con ellas se saltarían los límites de tipo y tamaño de cada
     uno — que es justo lo que distingue un avatar de 3 MB de un documento de 15.

     Se resuelve la ruta y se mira dónde cae de verdad. Filtrar «..» en el texto
     no sirve: hay demasiadas formas de escribirlo, y en Windows la contrabarra
     es separador además. */
  const carpetaBucket = path.resolve(raiz(), bucket);
  const destino = path.resolve(carpetaBucket, ...resto);

  if (!destino.startsWith(carpetaBucket + path.sep)) {
    throw new Error('Ruta fuera del bucket.');
  }

  return destino;
}

/* Nombre de archivo seguro: se construye, no se acepta el que venga.
   El original puede traer barras, unicode de control o 300 caracteres. */
function nombreSeguro(prefijo, extension) {
  const ts = Date.now();
  const azar = crypto.randomBytes(4).toString('hex');
  const limpio = String(prefijo || 'archivo').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'archivo';
  return `${limpio}-${ts}-${azar}.${extension}`;
}

async function guardar(rutaLogica, buffer) {
  const destino = rutaFisica(rutaLogica);
  await fs.mkdir(path.dirname(destino), { recursive: true });
  /* Se escribe con nombre temporal y se renombra: si el proceso muere a mitad
     —y bajo Passenger eso pasa— no queda un archivo a medias que la aplicación
     dé por bueno. El renombrado dentro del mismo sistema de archivos es
     atómico. */
  const temporal = `${destino}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  await fs.writeFile(temporal, buffer);
  await fs.rename(temporal, destino);
  return rutaLogica;
}

async function borrar(rutaLogica) {
  try {
    await fs.unlink(rutaFisica(rutaLogica));
    return true;
  } catch (e) {
    /* Que ya no esté no es un error: borrar es idempotente. */
    if (e.code === 'ENOENT') return false;
    throw e;
  }
}

async function existe(rutaLogica) {
  try { await fs.access(rutaFisica(rutaLogica)); return true; }
  catch { return false; }
}

async function tamano(rutaLogica) {
  try { return (await fs.stat(rutaFisica(rutaLogica))).size; }
  catch { return null; }
}

/* Cuánto ocupa una carpeta de usuario. Es lo que permite poner una cuota y no
   enterarse del problema por el aviso de disco lleno. */
async function pesoDe(rutaLogicaCarpeta) {
  let total = 0;
  const base = rutaFisica(rutaLogicaCarpeta);
  async function recorrer(dir) {
    let entradas;
    try { entradas = await fs.readdir(dir, { withFileTypes: true }); }
    catch { return; }
    for (const e of entradas) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) await recorrer(p);
      else {
        try { total += (await fs.stat(p)).size; } catch { /* desapareció */ }
      }
    }
  }
  await recorrer(base);
  return total;
}

/* Stream para servir. Devuelve null si no está, para que quien llama conteste
   404 en vez de reventar. */
function abrir(rutaLogica) {
  const destino = rutaFisica(rutaLogica);
  if (!fssync.existsSync(destino)) return null;
  return { stream: fssync.createReadStream(destino), tamano: fssync.statSync(destino).size };
}

/* Recorre todo el almacén. Lo usa el script de copia para comparar con el
   inventario de Supabase y saber que no falta nada. */
async function listarTodo() {
  const salida = [];
  for (const bucket of BUCKETS) {
    const base = path.join(raiz(), bucket);
    async function recorrer(dir) {
      let entradas;
      try { entradas = await fs.readdir(dir, { withFileTypes: true }); }
      catch { return; }
      for (const e of entradas) {
        const p = path.join(dir, e.name);
        if (e.isDirectory()) await recorrer(p);
        else if (!e.name.endsWith('.tmp')) {
          const rel = path.relative(raiz(), p).split(path.sep).join('/');
          salida.push({ ruta: rel, tamano: (await fs.stat(p)).size });
        }
      }
    }
    await recorrer(base);
  }
  return salida;
}

module.exports = {
  BUCKETS, configurado, raiz, rutaFisica, nombreSeguro,
  guardar, borrar, existe, tamano, pesoDe, abrir, listarTodo,
};
