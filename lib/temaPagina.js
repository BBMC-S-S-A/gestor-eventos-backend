'use strict';

/* El TEMA de la página pública de un evento (esquema versionado).
 *
 * GESTEK aporta la INFORMACIÓN del evento; el DISEÑO lo decide quien organiza,
 * a mano en «Modo desarrollador» o con su IA por MCP. Esto es el contrato de
 * ese diseño: un JSON con claves cerradas, valores acotados y NADA de CSS/HTML
 * libre. El servidor lo valida (este archivo) y el frontend lo vuelve a
 * sanear al pintarlo: dos barreras, porque lo escribe también un agente.
 *
 * Una sola fuente: `ESQUEMA` describe cada campo (tipo, rango, defecto). De ahí
 * salen la validación, los valores por defecto —que reproducen el aspecto de
 * antes del tema— y la documentación que lee la IA (`documentarEsquema`).
 *
 * Reglas:
 *   · Se guarda DISPERSO: sólo lo que el organizador cambió. Lo demás cae al
 *     defecto al pintar, así que mejorar un defecto mejora los eventos que no
 *     lo tocaron.
 *   · `null` en un parche = «vuelve al defecto» (quita la clave).
 *   · Las listas se reemplazan enteras; los objetos se mezclan por clave.
 *   · Una clave que no existe se RECHAZA (no se ignora en silencio): un agente
 *     que escribe `colour` tiene que enterarse. */

const crypto = require('node:crypto');

const VERSION = 1;

/* ── Tipos de campo ─────────────────────────────────────────────────────── */

const bool = (def, doc) => ({ t: 'bool', def, doc });
const num = (def, min, max, doc, unidad) => ({ t: 'num', def, min, max, doc, unidad });
const str = (def, max, doc) => ({ t: 'str', def, max, doc });
const en = (def, v, doc) => ({ t: 'enum', def, v, doc });
const color = (def, doc) => ({ t: 'color', def, doc });
const url = (def, doc) => ({ t: 'url', def, doc });
const icono = (def, doc) => ({ t: 'icono', def, doc });
const obj = (k, doc) => ({ t: 'obj', k, doc });
const lista = (item, max, doc) => ({ t: 'list', item, max, doc, def: [] });
const orden = (v, doc) => ({ t: 'orden', v, def: v, doc });

/* Los iconos que existen en el frontend (`components/ui/Iconos.jsx`) más los
   propios de la barra. `ninguno` apaga el icono. */
const ICONOS = [
  'ninguno', 'flecha', 'panel', 'compartir', 'micro', 'taller', 'trofeo', 'show', 'stand', 'diana',
  'proyeccion', 'estrella', 'ceremonia', 'pin', 'calendario', 'empresa', 'aviso', 'hecho', 'entrada',
  'megafono', 'meta', 'documento', 'camara', 'manos',
];
const ANIMACIONES = ['ninguna', 'predeterminada', 'aparecer', 'subir', 'bajar', 'zoom', 'izq', 'der', 'rebote', 'girar', 'voltear', 'desenfoque'];
const FORMAS_BOTON = ['pildora', 'redondeado', 'cuadrado'];
const SECCIONES = ['networking', 'torneo', 'espacio', 'ranking', 'mapa'];

const seccionNav = (texto) => obj({
  modo: en('auto', ['auto', 'si', 'no'], '`auto` sale si la sección existe; `si` siempre; `no` nunca.'),
  texto: str(texto, 40, 'Texto del botón.'),
  icono: icono('por_defecto', 'Icono del botón. `por_defecto` = el de la sección; `ninguno` lo quita.'),
}, null);

const ESQUEMA = obj({
  version: { t: 'version', def: VERSION, doc: 'Versión del esquema. Siempre 1.' },

  navbar: obj({
    visible: bool(true, 'false oculta TODA la barra superior.'),
    fija: bool(true, 'true: se queda pegada arriba al hacer scroll.'),
    estilo: en('difuminada', ['difuminada', 'solida', 'transparente', 'linea'], 'Aspecto del fondo de la barra.'),
    distribucion: en('entre', ['entre', 'inicio', 'centro', 'fin'], 'Cómo se reparten los grupos: `entre` = extremos opuestos.'),
    forma_botones: en('pildora', FORMAS_BOTON, 'Forma de los botones de la barra.'),
    colores: obj({
      fondo: color(null, 'Color de fondo de la barra (null = el de la página).'),
      texto: color(null, 'Color del texto de los botones.'),
      borde: color(null, 'Color del borde de la barra y de los botones.'),
      activo: color(null, 'Color de fondo del botón de la página actual.'),
    }),
    orden: orden(['explorar', 'paginas', 'panel', 'enlaces', 'secciones', 'compartir'],
      'Orden de los grupos. Los que no nombres se añaden al final en su orden normal.'),
    explorar: obj({
      visible: bool(true, 'Botón «Explorar eventos» (no sale en modo embebido).'),
      texto: str('Explorar eventos', 40, 'Texto.'),
      icono: icono('flecha', 'Icono.'),
      url: url(null, 'Destino. null = la vitrina de GESTEK.'),
    }),
    panel: obj({
      visible: bool(true, 'Botón «Mi panel» (sólo lo ve quien tiene sesión).'),
      texto: str('Mi panel', 40, 'Texto.'),
      icono: icono('panel', 'Icono.'),
    }),
    compartir: obj({
      visible: bool(true, 'Botón «Compartir».'),
      texto: str('Compartir', 40, 'Texto.'),
      icono: icono('por_defecto', 'Icono. `por_defecto` = el de compartir.'),
    }),
    paginas: obj({
      visible: bool(true, 'Las pestañas de las páginas del evento (cuando hay más de una).'),
      estilo: en('pildoras', ['pildoras', 'texto', 'subrayado'], 'Cómo se marca la página actual.'),
    }),
    secciones: obj({
      visible: bool(true, 'false oculta TODOS los botones de secciones (torneo, mapa…).'),
      networking: seccionNav('Rueda de negocios'),
      torneo: seccionNav('Torneo'),
      espacio: seccionNav('Espacio del evento'),
      ranking: seccionNav('Ranking'),
      mapa: seccionNav('Mapa del evento'),
    }),
    enlaces: lista(obj({
      texto: str('', 40, 'Texto (obligatorio).'),
      url: url('', 'Destino (obligatorio): https, mailto, tel, #ancla o ruta.'),
      icono: icono('ninguno', 'Icono.'),
      nueva_pestana: bool(false, 'Abrir en pestaña nueva (sólo http/https).'),
    }), 8, 'Enlaces propios de la barra.'),
  }),

  aviso_entrada: obj({
    visible: bool(true, 'La línea «¿Ya te registraste? Ver mi entrada».'),
    texto: str('¿Ya te registraste?', 80, 'Texto antes del enlace.'),
    texto_enlace: str('Ver mi entrada', 40, 'Texto del enlace/botón.'),
    estilo: en('texto', ['texto', 'boton', 'tarjeta'], 'Cómo se pinta.'),
    alineacion: en('izquierda', ['izquierda', 'centro', 'derecha'], 'Alineación.'),
    formulario: obj({
      titulo: str('Escribe el código de tu entrada', 80, 'Título del campo.'),
      ayuda: str('Está en el correo de confirmación y en tu entrada.', 140, 'Ayuda bajo el título.'),
      boton: str('Buscar', 24, 'Botón de buscar.'),
    }),
    conocida: obj({
      titulo: str('Ya tienes tu boleta para este evento', 100, 'Título cuando ya la reconoció.'),
      boton_boleta: str('Ver mi boleta', 30, 'Botón a la boleta.'),
      boton_actividades: str('Ver actividades', 30, 'Botón a las actividades.'),
      mostrar_actividades: bool(true, 'Mostrar el botón de actividades.'),
    }),
  }),

  logo: obj({
    visible_en_barra: bool(true, 'Logo dentro de la barra.'),
    visible_en_encabezado: bool(true, 'Logo grande arriba cuando no hay portada.'),
    imagen_url: url(null, 'Imagen propia que sustituye al logo de la marca (https o ruta).'),
    tamano_barra: num(32, 16, 96, 'Lado del logo en la barra.', 'px'),
    tamano_encabezado: num(96, 48, 240, 'Lado del logo grande.', 'px'),
    forma_barra: en('circulo', ['circulo', 'redondeado', 'cuadrado', 'libre'], '`libre` = sin recorte.'),
    forma_encabezado: en('redondeado', ['circulo', 'redondeado', 'cuadrado', 'libre'], '`libre` = sin recorte.'),
  }),

  fondo: obj({
    tipo: en('marca', ['marca', 'color', 'degradado', 'imagen'], '`marca` = el color de fondo de la marca de siempre.'),
    color: color('#070C18', 'Color (tipo `color`, y base de patrones).'),
    degradado: obj({
      angulo: num(160, 0, 360, 'Ángulo.', 'grados'),
      colores: { t: 'colorlist', min: 2, max: 5, def: ['#070C18', '#1B1240'], doc: 'De 2 a 5 colores.' },
    }),
    imagen: obj({
      url: url(null, 'Imagen de fondo (https o ruta). Obligatoria con tipo `imagen`.'),
      ajuste: en('cubrir', ['cubrir', 'contener', 'mosaico'], 'Cómo ocupa la pantalla.'),
      posicion: en('centro', ['centro', 'arriba', 'abajo', 'izquierda', 'derecha'], 'Qué parte se ve.'),
      fija: bool(true, 'Se queda quieta al hacer scroll.'),
      oscurecer: num(0.45, 0, 0.9, 'Velo oscuro encima para que se lea el texto.', '0–0.9'),
    }),
    patron: obj({
      tipo: en('ninguno', ['ninguno', 'puntos', 'rejilla', 'lineas', 'diagonal'], 'Dibujo repetido encima del fondo.'),
      color: color('#FFFFFF', 'Color del dibujo.'),
      opacidad: num(0.08, 0, 0.5, 'Opacidad.', '0–0.5'),
      tamano: num(24, 8, 120, 'Separación.', 'px'),
    }),
  }),

  animaciones: obj({
    activas: bool(true, 'false apaga TODAS las animaciones de entrada.'),
    entrada: en('predeterminada', ANIMACIONES, 'Animación de cada sección. Una sección con `_anim` propio la conserva.'),
    duracion: num(0.4, 0.1, 3, 'Duración.', 's'),
    escalonado: num(0, 0, 0.6, 'Retraso extra acumulado entre secciones sucesivas.', 's'),
    al_scroll: bool(false, 'true: cada sección anima al entrar en pantalla en vez de al cargar.'),
    respetar_movimiento_reducido: bool(true, 'Apaga las animaciones a quien pidió menos movimiento. Déjalo en true.'),
  }),

  boletas: obj({
    encabezado: str('Boletas disponibles', 60, 'Título de la tarjeta de boletas.'),
    mostrar_encabezado: bool(true, 'Mostrar el título.'),
    estilo: en('predeterminada', ['predeterminada', 'plana', 'borde', 'elevada', 'cristal'], 'Aspecto de la tarjeta contenedora y de cada boleta.'),
    radio: en('xl', ['ninguno', 'sm', 'md', 'lg', 'xl'], 'Redondeo de las tarjetas.'),
    columnas: en('auto', ['auto', '1', '2'], 'Boletas por fila.'),
    mostrar_precio: bool(true, 'Mostrar el precio.'),
    boton: obj({
      texto: str('Comprar', 30, 'Texto del botón de boletas de pago.'),
      texto_gratis: str('Regístrate', 30, 'Texto en boletas gratuitas.'),
      estilo: en('predeterminado', ['predeterminado', 'marca', 'contorno', 'suave'], 'Aspecto.'),
      forma: en('pildora', FORMAS_BOTON, 'Forma.'),
      color: color(null, 'Color de fondo (null = el de la marca).'),
      color_texto: color(null, 'Color del texto del botón.'),
    }),
  }),

  pie: obj({
    visible: bool(true, 'Todo el pie de la página.'),
    mostrar_volver: bool(true, 'El enlace «Volver a explorar».'),
    texto_volver: str('Volver a explorar', 40, 'Texto del enlace.'),
    texto: str(null, 160, 'Línea propia encima de la firma.'),
    mostrar_firma: bool(true, '«Eventos gestionados con GESTEK». Aun con true, la marca blanca del evento la sigue ocultando.'),
    alineacion: en('centro', ['izquierda', 'centro', 'derecha'], 'Alineación.'),
  }),

  escarapelas: obj({
    mostrar_en_boletas: bool(true, 'Enseñar el diseño de la escarapela dentro de cada boleta.'),
    posicion: en('izquierda', ['izquierda', 'arriba'], 'Dónde va respecto a los datos.'),
    tamano: en('normal', ['sin', 'pequena', 'normal', 'grande'], 'Tamaño (`sin` la quita).'),
  }),
});

/* ── Valores por defecto y resolución ───────────────────────────────────── */

function defectoDe(spec) {
  if (spec.t === 'obj') {
    const o = {};
    for (const [k, s] of Object.entries(spec.k)) o[k] = defectoDe(s);
    return o;
  }
  if (Array.isArray(spec.def)) return [...spec.def];
  return spec.def === undefined ? null : spec.def;
}

const TEMA_DEFECTO = Object.freeze(defectoDe(ESQUEMA));

const esObjeto = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function mezclar(base, extra) {
  if (!esObjeto(base) || !esObjeto(extra)) return extra === undefined ? base : extra;
  const out = { ...base };
  for (const [k, v] of Object.entries(extra)) out[k] = esObjeto(v) && esObjeto(base[k]) ? mezclar(base[k], v) : v;
  return out;
}

/* El tema efectivo: defectos + lo guardado. `navbarLegado` es el
   `eventos.navbar` de antes del tema (alineación, mostrar_explorar,
   mostrar_compartir, enlaces, secciones): sigue mandando donde el tema no dice
   nada, para que los eventos ya configurados no cambien de aspecto. */
function resolverTema(guardado, navbarLegado) {
  const base = structuredClone(TEMA_DEFECTO);
  const n = esObjeto(navbarLegado) ? navbarLegado : {};
  const nav = base.navbar;
  if (n.mostrar_explorar === false) nav.explorar.visible = false;
  if (n.mostrar_compartir === false) nav.compartir.visible = false;
  if (n.alineacion === 'left') nav.distribucion = 'inicio';
  if (n.alineacion === 'right') nav.distribucion = 'fin';
  if (Array.isArray(n.enlaces) && n.enlaces.length) {
    nav.enlaces = n.enlaces.filter(e => e && e.label).slice(0, 8)
      .map(e => ({ texto: String(e.label), url: String(e.url || ''), icono: 'ninguno', nueva_pestana: /^https?:/i.test(e.url || '') }));
  }
  if (esObjeto(n.secciones)) {
    for (const s of SECCIONES) if (['auto', 'si', 'no'].includes(n.secciones[s])) nav.secciones[s].modo = n.secciones[s];
  }
  return mezclar(base, esObjeto(guardado) ? guardado : {});
}

/* ── Validación ─────────────────────────────────────────────────────────── */

const RE_HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RE_FUNC = /^(?:rgb|rgba|hsl|hsla)\(\s*[0-9.%\s,/-]{3,40}\)$/i;
const RE_VAR = /^var\(--brand-(?:primary|accent|boton)\)$/;

function colorValido(v) {
  if (typeof v !== 'string') return false;
  const s = v.trim();
  return RE_HEX.test(s) || RE_FUNC.test(s) || RE_VAR.test(s) || s === 'transparent';
}

/* Mismo criterio que `enlaceSeguro` del frontend (src/lib/enlaceSeguro.js). */
function enlaceSeguro(valor) {
  if (typeof valor !== 'string') return null;
  const s = valor.trim();
  if (!s || s.length > 2048) return null;
  if (/[\u0000-\u001F\u007F]/.test(s)) return null;
  if (s.includes('\\')) return null;
  if (s.startsWith('#')) return s;
  if (s.startsWith('//')) return null;
  const esq = /^([a-z][a-z0-9+.-]*):/i.exec(s);
  if (esq) {
    const proto = `${esq[1].toLowerCase()}:`;
    if (!['https:', 'http:', 'mailto:', 'tel:'].includes(proto)) return null;
    if (proto === 'http:' || proto === 'https:') {
      try { if (!new URL(s).hostname) return null; } catch { return null; }
    }
    return s;
  }
  if (s.split(/[/?#]/, 1)[0].includes(':')) return null;
  return s;
}

/* Una imagen: https o ruta propia, y sin los caracteres que romperían un
   `url("…")` de CSS. */
function imagenSegura(v) {
  const s = enlaceSeguro(v);
  if (!s) return null;
  if (/^(mailto|tel):/i.test(s) || s.startsWith('#')) return null;
  if (/["'()\s<>]/.test(s)) return null;
  return s;
}

function validarValor(spec, v, ruta, errores) {
  switch (spec.t) {
    case 'version':
      if (v !== VERSION) errores.push(`${ruta}: la versión del esquema es ${VERSION}.`);
      return v;
    case 'bool':
      if (typeof v !== 'boolean') { errores.push(`${ruta}: tiene que ser true o false.`); return undefined; }
      return v;
    case 'num':
      if (typeof v !== 'number' || !Number.isFinite(v) || v < spec.min || v > spec.max) {
        errores.push(`${ruta}: número entre ${spec.min} y ${spec.max}${spec.unidad ? ` (${spec.unidad})` : ''}.`); return undefined;
      }
      return v;
    case 'str':
      if (typeof v !== 'string') { errores.push(`${ruta}: tiene que ser texto.`); return undefined; }
      if (v.length > spec.max) { errores.push(`${ruta}: máximo ${spec.max} caracteres.`); return undefined; }
      if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(v)) { errores.push(`${ruta}: caracteres de control no permitidos.`); return undefined; }
      return v;
    case 'enum':
      if (!spec.v.includes(v)) { errores.push(`${ruta}: uno de ${spec.v.join(' | ')}.`); return undefined; }
      return v;
    case 'icono':
      if (v !== 'por_defecto' && !ICONOS.includes(v)) { errores.push(`${ruta}: icono desconocido. Usa uno de ${ICONOS.join(', ')}.`); return undefined; }
      return v;
    case 'color':
      if (!colorValido(v)) { errores.push(`${ruta}: color #hex, rgb()/hsl(), transparent o var(--brand-primary|accent|boton). Nada de CSS libre.`); return undefined; }
      return v.trim();
    case 'colorlist': {
      if (!Array.isArray(v) || v.length < spec.min || v.length > spec.max || !v.every(colorValido)) {
        errores.push(`${ruta}: lista de ${spec.min} a ${spec.max} colores válidos.`); return undefined;
      }
      return v.map(c => c.trim());
    }
    case 'url': {
      if (typeof v !== 'string') { errores.push(`${ruta}: tiene que ser texto.`); return undefined; }
      if (v === '') return '';
      const esImagen = /imagen|url$/.test(ruta) && /logo|fondo/.test(ruta);
      const ok = esImagen ? imagenSegura(v) : enlaceSeguro(v);
      if (!ok) { errores.push(`${ruta}: enlace no permitido (https, mailto, tel, #ancla o ruta propia${esImagen ? '; sin espacios ni comillas ni paréntesis' : ''}).`); return undefined; }
      return ok;
    }
    case 'orden':
      if (!Array.isArray(v) || !v.every(x => spec.v.includes(x)) || new Set(v).size !== v.length) {
        errores.push(`${ruta}: lista sin repetir con elementos de ${spec.v.join(', ')}.`); return undefined;
      }
      return v;
    case 'list': {
      if (!Array.isArray(v) || v.length > spec.max) { errores.push(`${ruta}: lista de hasta ${spec.max}.`); return undefined; }
      const out = v.map((it, i) => validarValor(spec.item, it, `${ruta}[${i}]`, errores));
      v.forEach((it, i) => {
        if (esObjeto(it) && spec.item.k.texto && !(typeof it.texto === 'string' && it.texto.trim())) errores.push(`${ruta}[${i}].texto: obligatorio.`);
        if (esObjeto(it) && spec.item.k.url && !(typeof it.url === 'string' && it.url.trim())) errores.push(`${ruta}[${i}].url: obligatorio.`);
      });
      return out;
    }
    case 'obj': {
      if (!esObjeto(v)) { errores.push(`${ruta}: tiene que ser un objeto.`); return undefined; }
      const out = {};
      for (const [k, val] of Object.entries(v)) {
        if (!Object.prototype.hasOwnProperty.call(spec.k, k)) {
          errores.push(`${ruta}.${k}: clave desconocida. Claves válidas: ${Object.keys(spec.k).join(', ')}.`);
          continue;
        }
        const r = validarValor(spec.k[k], val, ruta ? `${ruta}.${k}` : k, errores);
        if (r !== undefined) out[k] = r;
      }
      return out;
    }
    default:
      errores.push(`${ruta}: tipo interno desconocido.`); return undefined;
  }
}

/* Quita los `null` (= volver al defecto) de un tema ya mezclado. */
function sinNulos(v) {
  if (Array.isArray(v)) return v;
  if (!esObjeto(v)) return v;
  const out = {};
  for (const [k, x] of Object.entries(v)) {
    if (x === null) continue;
    const y = sinNulos(x);
    if (esObjeto(y) && !Object.keys(y).length) continue;
    out[k] = y;
  }
  return out;
}

/* Mezcla un parche sobre el tema guardado: objetos por clave, listas enteras,
   `null` borra. */
function aplicarParche(actual, parche) {
  if (!esObjeto(parche)) return parche;
  const base = esObjeto(actual) ? { ...actual } : {};
  for (const [k, v] of Object.entries(parche)) {
    if (v === null) delete base[k];
    else if (esObjeto(v)) base[k] = aplicarParche(base[k], v);
    else base[k] = v;
  }
  return base;
}

const MAX_BYTES = 24 * 1024;

/* Valida un tema (completo o disperso). `{ tema }` o `{ errores }`. */
function validarTema(entrada) {
  if (!esObjeto(entrada)) return { errores: ['El tema tiene que ser un objeto JSON.'] };
  const errores = [];
  const limpio = validarValor(ESQUEMA, sinNulos(entrada), '', errores);
  if (errores.length) return { errores: errores.map(e => e.replace(/^\.|^: /, '')) };
  const tema = { ...limpio, version: VERSION };
  if (Buffer.byteLength(JSON.stringify(tema)) > MAX_BYTES) return { errores: [`El tema pesa más de ${MAX_BYTES / 1024} KB.`] };
  // Reglas entre campos.
  const f = tema.fondo;
  if (f?.tipo === 'imagen' && !f.imagen?.url) return { errores: ['fondo.imagen.url: falta la imagen con fondo.tipo = "imagen".'] };
  return { tema };
}

/* El hash de un tema: lo que el dueño aprueba y lo que publica el agente. */
function canonico(v) {
  if (Array.isArray(v)) return v.map(canonico);
  if (esObjeto(v)) return Object.fromEntries(Object.keys(v).sort().map(k => [k, canonico(v[k])]));
  return v;
}
function hashTema(tema) {
  return crypto.createHash('sha256').update(JSON.stringify(canonico(tema || {}))).digest('hex');
}

/* ── Documentación para la IA ───────────────────────────────────────────── */

function documentarEsquema(spec = ESQUEMA, ruta = '', filas = []) {
  for (const [k, s] of Object.entries(spec.k)) {
    const r = ruta ? `${ruta}.${k}` : k;
    if (s.t === 'obj') {
      if (s.doc) filas.push({ ruta: r, tipo: 'objeto', descripcion: s.doc });
      documentarEsquema(s, r, filas);
    } else if (s.t === 'list') {
      filas.push({ ruta: r, tipo: `lista (máx ${s.max}) de objetos`, descripcion: s.doc });
      for (const [kk, ss] of Object.entries(s.item.k)) {
        filas.push({ ruta: `${r}[].${kk}`, tipo: describirTipo(ss), defecto: ss.def, descripcion: ss.doc });
      }
    } else {
      filas.push({ ruta: r, tipo: describirTipo(s), defecto: s.def, descripcion: s.doc });
    }
  }
  return filas;
}
function describirTipo(s) {
  switch (s.t) {
    case 'bool': return 'bool';
    case 'num': return `número ${s.min}–${s.max}${s.unidad ? ` ${s.unidad}` : ''}`;
    case 'str': return `texto ≤${s.max}`;
    case 'enum': return s.v.join(' | ');
    case 'icono': return 'icono (ver iconos)';
    case 'color': return 'color (#hex, rgb(), hsl(), transparent, var(--brand-primary))';
    case 'colorlist': return `lista de ${s.min}–${s.max} colores`;
    case 'url': return 'enlace seguro / imagen';
    case 'orden': return `orden de ${s.v.join(', ')}`;
    default: return s.t;
  }
}

/* El esquema aplanado `ruta → regla`, para quien lo consume sin este archivo:
   el frontend lo guarda en `src/lib/temaEsquema.js` (se regenera con
   `node scripts/generarEsquemaTema.js <destino>`) y así sus defectos y sus
   rangos salen de la MISMA fuente que la validación. */
function esquemaPlano(spec = ESQUEMA, ruta = '', out = {}) {
  for (const [k, s] of Object.entries(spec.k)) {
    const r = ruta ? `${ruta}.${k}` : k;
    if (s.t === 'obj') esquemaPlano(s, r, out);
    else if (s.t === 'list') {
      out[r] = { t: 'list', max: s.max };
      esquemaPlano(s.item, `${r}[]`, out);
    } else {
      const { doc: _d, ...regla } = s;
      out[r] = regla;
    }
  }
  return out;
}

const EJEMPLO = {
  version: 1,
  navbar: {
    estilo: 'transparente', forma_botones: 'cuadrado', fija: false,
    explorar: { texto: 'Inicio', icono: 'ninguno' },
    panel: { visible: false },
    compartir: { texto: 'Compartir 999' },
    colores: { texto: '#F5F5F5', borde: 'rgba(255,255,255,.25)' },
    enlaces: [{ texto: 'Música', url: 'https://example.com/musica', icono: 'show', nueva_pestana: true }],
  },
  fondo: { tipo: 'degradado', degradado: { angulo: 160, colores: ['#05010F', '#2A0B4D'] }, patron: { tipo: 'puntos', opacidad: 0.1 } },
  logo: { tamano_barra: 40, forma_barra: 'redondeado' },
  animaciones: { entrada: 'subir', duracion: 0.7, escalonado: 0.08, al_scroll: true },
  boletas: { encabezado: 'Tu entrada', boton: { texto: 'Quiero ir', estilo: 'contorno' } },
  pie: { texto: 'Hecho con amor por la comunidad' },
};

module.exports = {
  VERSION, ESQUEMA, TEMA_DEFECTO, ICONOS, ANIMACIONES, EJEMPLO,
  esquemaPlano, validarTema, aplicarParche, resolverTema, hashTema, documentarEsquema, enlaceSeguro, imagenSegura, colorValido, sinNulos,
};
