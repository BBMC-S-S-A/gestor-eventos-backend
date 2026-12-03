-- 0141 · La página hecha por IA guarda su HTML aparte (paginas_html)
--
-- Hasta aquí el HTML de una página propia vivía dentro de `eventos.paginas`, y
-- el disparador `trg_puente_page_json` lo copiaba a `page_json`, que algunas
-- rutas públicas devuelven crudo (la boleta por código, por ejemplo). Un
-- BORRADOR guardado ahí se habría visto antes de publicarlo.
--
-- Ahora el HTML vive en esta tabla, fuera de `paginas` y de `page_json`; en
-- `paginas` sólo queda `{id, nombre, modo:'html', version}`. Por cada
-- (evento, página): como mucho un `borrador`, el publicado vigente es la fila
-- `publicado` con la `version` mayor, y hasta 5 filas `historial`. Esas reglas
-- las mantiene lib/paginaHtmlServicio.js (MySQL no tiene índices parciales).
-- `pendiente`: lo que un agente pidió publicar y el dueño aún no confirmó
-- (como mucho una por página). `eliminada`: filas de una página que se quitó
-- de la landing; se conservan para poder recuperarla (borrado suave).
--
-- Sólo la lee el service role: RLS activado y sin políticas para anon ni
-- authenticated. No se añade a ningún disparador.
--
-- Después de aplicarla: `npm run migrar:paginas-html` (idempotente).

create table if not exists public.paginas_html (
  id          uuid primary key default gen_random_uuid(),
  evento_id   uuid not null references public.eventos(id) on delete cascade,
  pagina_id   text not null,
  estado      text not null check (estado in ('borrador', 'pendiente', 'publicado', 'historial', 'eliminada')),
  version     int null,
  html        text not null,
  hash        char(64) not null,
  caracteres  int not null default 0,
  nota        text null,
  via         text null,
  creado_por  uuid null,
  creado_en   timestamptz not null default now()
);

create index if not exists paginas_html_evento_pagina_estado_idx
  on public.paginas_html (evento_id, pagina_id, estado);

alter table public.paginas_html enable row level security;
revoke all on public.paginas_html from public, anon, authenticated;
grant select, insert, update, delete on public.paginas_html to service_role;
