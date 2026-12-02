-- 0142 · paginas_html: estados `pendiente` y `eliminada`
--
-- `pendiente`: lo que un agente (MCP) pidió publicar; NO está publicado hasta
-- que el dueño lo confirma en GESTEK. `eliminada`: las filas de una página
-- quitada de la landing, que se conservan para poder recuperarla (borrado
-- suave). Ver lib/paginaHtmlServicio.js.
--
-- La 0141 ya nace con la lista nueva; esto sólo corrige una base donde se
-- aplicó la 0141 anterior. Idempotente.

alter table public.paginas_html drop constraint if exists paginas_html_estado_check;
alter table public.paginas_html add constraint paginas_html_estado_check
  check (estado in ('borrador', 'pendiente', 'publicado', 'historial', 'eliminada'));
