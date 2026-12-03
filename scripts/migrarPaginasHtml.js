#!/usr/bin/env node
'use strict';

/* scripts/migrarPaginasHtml.js — saca el HTML de `eventos.paginas` a `paginas_html`.
 *
 * Hasta la 0141 la página propia guardaba su HTML dentro de `eventos.paginas`,
 * y el disparador `trg_puente_page_json` lo copiaba a `page_json`, que algunas
 * rutas públicas devuelven crudo. Desde la 0141 vive en `paginas_html` y en
 * `paginas` sólo queda `{id, nombre, modo:'html', version}`.
 *
 * Por cada evento con una página `modo:'html'` que todavía traiga `html`:
 *   1. inserta la fila `publicado` con `version = pag.version || 1` (si no la
 *      tiene ya: así se puede correr dos veces sin duplicar nada),
 *   2. quita `html`, `html_borrador` e `historial` de la entrada.
 *
 * Idempotente. Se corre al desplegar, después de aplicar la migración:
 *
 *   npm run migrar:paginas-html            # aplica
 *   npm run migrar:paginas-html -- --ver   # sólo cuenta, no escribe
 *
 * Mientras no se corra, nada se rompe: el servicio lee el HTML heredado como
 * publicado v1 (lib/paginaHtmlServicio.js, «lectura de respaldo»).
 */

const crypto = require('crypto');

async function migrar(db, { aplicar = true, log = () => {} } = {}) {
  const { data: eventos, error } = await db.from('eventos').select('id, paginas');
  if (error) throw new Error(error.message);
  const informe = { eventos: 0, paginas: 0, insertadas: 0 };

  for (const ev of eventos || []) {
    const paginas = Array.isArray(ev.paginas) ? ev.paginas : null;
    if (!paginas) continue;
    const conHtml = paginas.filter(p => p && p.modo === 'html'
      && (p.html !== undefined || p.html_borrador !== undefined || p.historial !== undefined));
    if (!conHtml.length) continue;
    informe.eventos += 1;

    for (const p of conHtml) {
      informe.paginas += 1;
      if (typeof p.html !== 'string' || !p.html.trim()) continue;
      const { data: ya, error: e2 } = await db.from('paginas_html').select('id')
        .eq('evento_id', ev.id).eq('pagina_id', p.id).eq('estado', 'publicado');
      if (e2) throw new Error(e2.message);
      if (ya && ya.length) continue;
      informe.insertadas += 1;
      if (!aplicar) continue;
      const { error: e3 } = await db.from('paginas_html').insert({
        id: crypto.randomUUID(), evento_id: ev.id, pagina_id: p.id, estado: 'publicado',
        version: Number(p.version) || 1, html: p.html,
        hash: crypto.createHash('sha256').update(p.html, 'utf8').digest('hex'),
        caracteres: p.html.length, nota: 'Migrada desde eventos.paginas', via: 'migracion',
        creado_por: null, creado_en: new Date().toISOString(),
      });
      if (e3) throw new Error(e3.message);
    }

    if (!aplicar) continue;
    const limpias = paginas.map((p) => {
      if (!p || p.modo !== 'html') return p;
      const resto = { ...p };
      const html = resto.html;
      delete resto.html; delete resto.html_borrador; delete resto.historial;
      const version = Number(p.version) || (typeof html === 'string' && html.trim() ? 1 : 0);
      return { ...resto, id: p.id, nombre: p.nombre || 'Página', modo: 'html', version };
    });
    const { error: e4 } = await db.from('eventos').update({ paginas: limpias }).eq('id', ev.id);
    if (e4) throw new Error(e4.message);
    log(`· ${ev.id}: ${conHtml.length} página(s) migrada(s)`);
  }
  return informe;
}

module.exports = { migrar };

if (require.main === module) {
  require('dotenv').config();
  const aplicar = !process.argv.includes('--ver');
  migrar(require('../lib/supabase.js'), { aplicar, log: (m) => console.log(m) })
    .then((r) => {
      console.log(`[migrarPaginasHtml] ${aplicar ? 'aplicado' : 'sólo lectura'}: ${r.eventos} evento(s), ${r.paginas} página(s), ${r.insertadas} fila(s) publicado ${aplicar ? 'insertadas' : 'por insertar'}.`);
      process.exit(0);
    })
    .catch((e) => { console.error('[migrarPaginasHtml] falló:', e.message); process.exit(1); });
}
