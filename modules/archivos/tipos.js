'use strict';

/**
 * modules/archivos/tipos.js — qué es de verdad el archivo que suben.
 *
 * ── Por qué no basta con la extensión ni con el content-type ──────────────
 *
 * Los dos los pone quien sube. Un `.jpg` puede ser un HTML con JavaScript
 * dentro, y si se sirve desde nuestro dominio, ese script corre con nuestro
 * origen: puede leer lo que la app guarde en el navegador. Es la razón por la
 * que aquí se miran los primeros bytes del archivo, que son los que no mienten.
 *
 * Hoy esta comprobación no existe en ninguna parte: el navegador sube directo a
 * Supabase y el bucket sólo mira el content-type declarado.
 *
 * ── Lo que se corrige de paso ─────────────────────────────────────────────
 *
 * El bucket `form-uploads` admite jpeg, png y webp de hasta 4 MB, mientras el
 * código manda PDF y DOCX de 8 MB: la subida de hojas de vida no ha funcionado
 * nunca — hay 16 objetos en ese bucket y ninguno es PDF. Aquí los límites y los
 * tipos se declaran en un solo sitio y el que valida es el mismo que el que
 * guarda, así que no pueden volver a contradecirse.
 */

/* Firmas por los primeros bytes. `offset` porque webp y los MP4 no empiezan por
   su marca: llevan la longitud delante. */
const FIRMAS = [
  { mime: 'image/jpeg', offset: 0, bytes: [0xFF, 0xD8, 0xFF] },
  { mime: 'image/png',  offset: 0, bytes: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A] },
  { mime: 'image/gif',  offset: 0, bytes: [0x47, 0x49, 0x46, 0x38] },
  { mime: 'image/webp', offset: 8, bytes: [0x57, 0x45, 0x42, 0x50], previo: { offset: 0, bytes: [0x52, 0x49, 0x46, 0x46] } },
  { mime: 'application/pdf', offset: 0, bytes: [0x25, 0x50, 0x44, 0x46] },
  /* Los .docx y .xlsx son ZIP por dentro. No se puede distinguir uno de otro
     sin abrirlo, así que se admite el ZIP y se afina con la extensión — que
     aquí sí vale, porque lo peligroso (que sea un ejecutable o un HTML) ya
     queda descartado. */
  { mime: 'application/zip', offset: 0, bytes: [0x50, 0x4B, 0x03, 0x04] },
  { mime: 'application/zip', offset: 0, bytes: [0x50, 0x4B, 0x05, 0x06] },
];

/* Lo que NO puede pasar nunca, se llame como se llame el archivo. */
const PROHIBIDOS = [
  { que: 'ejecutable de Windows', offset: 0, bytes: [0x4D, 0x5A] },              // MZ
  { que: 'ejecutable de Linux',   offset: 0, bytes: [0x7F, 0x45, 0x4C, 0x46] },  // ELF
  { que: 'script con shebang',    offset: 0, bytes: [0x23, 0x21] },              // #!
];

function empiezaPor(buffer, { offset, bytes }) {
  if (buffer.length < offset + bytes.length) return false;
  return bytes.every((b, i) => buffer[offset + i] === b);
}

/**
 * Mira los primeros bytes y devuelve el tipo real, o null si no lo reconoce.
 * Reconocer poco es correcto: lo que no está en la lista, no entra.
 */
function tipoReal(buffer) {
  for (const f of FIRMAS) {
    if (f.previo && !empiezaPor(buffer, f.previo)) continue;
    if (empiezaPor(buffer, f)) return f.mime;
  }
  return null;
}

/**
 * ¿El archivo ES un documento de marcado? Un HTML o un SVG servido desde
 * nuestro dominio corre con nuestro origen, y el SVG además es imagen y
 * documento con scripts a la vez: por eso no se admite aunque sea una imagen
 * legítima.
 *
 * Sólo se mira **cómo empieza**, no si contiene `<script` en alguna parte.
 * Buscar la cadena suelta rechazaba imágenes legítimas: un JPEG puede llevar
 * cualquier texto en sus metadatos EXIF, y eso no lo convierte en ejecutable.
 *
 * Lo que de verdad impide que un archivo mixto —válido como imagen y como
 * HTML a la vez— se ejecute no es el contenido, sino cómo se sirve: con el
 * `Content-Type` del tipo real detectado y `X-Content-Type-Options: nosniff`,
 * el navegador no lo reinterpreta. Eso lo hace almacen.js al servir.
 */
function pareceMarcado(buffer) {
  const cabeza = buffer.slice(0, 256).toString('latin1').trim().toLowerCase();
  return cabeza.startsWith('<!doctype')
    || cabeza.startsWith('<html')
    || cabeza.startsWith('<?xml')
    || cabeza.startsWith('<svg');
}

function prohibido(buffer) {
  for (const p of PROHIBIDOS) if (empiezaPor(buffer, p)) return p.que;
  if (pareceMarcado(buffer)) return 'documento con marcado (HTML/SVG)';
  return null;
}

/* Extensión que corresponde al tipo, para no fiarse de la que traiga el
   nombre. Nunca se conserva el nombre original: se construye uno. */
const EXTENSIONES = {
  'image/jpeg': 'jpg',
  'image/png' : 'png',
  'image/gif' : 'gif',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

function extensionDe(mime, nombreOriginal = '') {
  if (EXTENSIONES[mime]) return EXTENSIONES[mime];
  if (mime === 'application/zip') {
    const ext = String(nombreOriginal).toLowerCase().match(/\.(docx|xlsx|pptx)$/);
    return ext ? ext[1] : 'zip';
  }
  return 'bin';
}

/**
 * Valida un archivo contra las reglas de su destino.
 * Devuelve { ok, mime, extension } o { ok:false, error }.
 */
function validar(buffer, { permitidos, maxBytes, nombreOriginal }) {
  if (!buffer || !buffer.length) return { ok: false, error: 'El archivo está vacío.' };
  if (buffer.length > maxBytes) {
    return { ok: false, error: `El archivo pesa más de ${Math.round(maxBytes / 1024 / 1024)} MB.` };
  }

  const veto = prohibido(buffer);
  if (veto) return { ok: false, error: `No se admiten archivos de ese tipo (${veto}).` };

  const mime = tipoReal(buffer);
  if (!mime) return { ok: false, error: 'No se reconoce el tipo de archivo.' };

  if (!permitidos.includes(mime)) {
    return { ok: false, error: 'Ese tipo de archivo no se admite aquí.' };
  }

  return { ok: true, mime, extension: extensionDe(mime, nombreOriginal) };
}

module.exports = { validar, tipoReal, prohibido, extensionDe };
