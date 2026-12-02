'use strict';

/* Lo común a las pruebas de rutas de la página hecha por IA: una base en
 * memoria en lugar de `lib/supabase.js` y una app de Express con los routers
 * de verdad, escuchando en un puerto libre. */

process.env.SUPABASE_URL = process.env.SUPABASE_URL || 'https://ficticio.supabase.co';
process.env.SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_KEY || 'falsa';
process.env.PAGINA_VISTA_SECRET = 'secreto-de-prueba';
process.env.FRONTEND_URL = 'https://gestek.co';

const http = require('node:http');
const { crearSupabaseFalso, instalarSupabaseFalso } = require('./_repoFalso.js');

const base = instalarSupabaseFalso(crearSupabaseFalso());

const BORRADOR = 'TEXTO-DEL-BORRADOR-SECRETO';
const HISTORIAL = 'TEXTO-DEL-HISTORIAL-VIEJO';
const PUBLICADO = 'TEXTO-PUBLICADO';
const html = (t) => `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body><h1>${t}</h1><button data-gestek="registrar" data-boleta="b1">Ir</button></body></html>`;

/* Un evento con su página html: publicado v2, historial v1 y un borrador. */
function sembrar({ estado = 'publicado' } = {}) {
  base._vaciar();
  /* Lo que vive en memoria entre pruebas: la caché de `GESTEK.evento` y los
     cupos por cuenta del MCP. */
  require('../lib/datosPagina.js').invalidarDatosPagina();
  const mcp = require.resolve('../routes/mcp.js');
  if (require.cache[mcp]) require.cache[mcp].exports._test.reiniciarCupos?.();
  const paginas = [{ id: 'p_html', nombre: 'Mi página', modo: 'html', version: 2 }];
  const evento = {
    id: 'e1', slug: 'feria', titulo: 'Feria', estado, deleted_at: null, owner_id: 'u1',
    fecha_inicio: '2027-03-12T14:00:00Z', paginas,
    /* Lo que deja el disparador trg_puente_page_json: las páginas también aquí. */
    page_json: { pages: paginas },
  };
  base._poner({
    eventos: [evento],
    ticket_types: [{ id: 'b1', evento_id: 'e1', nombre: 'General', precio: 0, currency: 'COP', activo: true, orden: 1, cupo: 10, vendidos: 2 }],
    paginas_html: [
      { id: 'f1', evento_id: 'e1', pagina_id: 'p_html', estado: 'historial', version: 1, html: html(HISTORIAL), hash: 'h1', caracteres: 10, creado_en: '2027-01-01' },
      { id: 'f2', evento_id: 'e1', pagina_id: 'p_html', estado: 'publicado', version: 2, html: html(PUBLICADO), hash: 'h2', caracteres: 10, creado_en: '2027-01-02' },
    ],
    tickets: [{
      id: 't1', codigo: 'ABCD1234', estado: 'pagado', evento_id: 'e1', ticket_type_id: 'b1',
      tipo: { nombre: 'General', precio: 0, currency: 'COP' }, evento: { ...evento },
    }],
  });
  return evento;
}

/* El borrador se guarda por el servicio de verdad, como lo haría el agente. */
async function guardarBorrador(texto = BORRADOR) {
  const servicio = require('../lib/paginaHtmlServicio.js');
  return servicio.guardarBorrador('e1', 'p_html', html(texto), { via: 'prueba', userId: 'u1' });
}

async function levantar(montar) {
  const express = require('express');
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  montar(app);
  const servidor = await new Promise((ok) => { const s = app.listen(0, '127.0.0.1', () => ok(s)); });
  const puerto = servidor.address().port;
  const pedir = (ruta, { metodo = 'GET', cabeceras = {}, cuerpo } = {}) => new Promise((ok, ko) => {
    const datos = cuerpo === undefined ? null : Buffer.from(JSON.stringify(cuerpo));
    const req = http.request({
      host: '127.0.0.1', port: puerto, path: ruta, method: metodo,
      headers: { ...(datos ? { 'content-type': 'application/json', 'content-length': datos.length } : {}), ...cabeceras },
    }, (res) => {
      const trozos = [];
      res.on('data', (c) => trozos.push(c));
      res.on('end', () => {
        const texto = Buffer.concat(trozos).toString('utf8');
        let json = null;
        try { json = JSON.parse(texto); } catch { /* html */ }
        ok({ status: res.statusCode, headers: res.headers, texto, json });
      });
    });
    req.on('error', ko);
    if (datos) req.write(datos);
    req.end();
  });
  return { pedir, cerrar: () => new Promise((ok) => servidor.close(ok)) };
}

module.exports = { base, sembrar, guardarBorrador, levantar, html, BORRADOR, HISTORIAL, PUBLICADO };
