CREATE TABLE IF NOT EXISTS public.acceso_tipos_boleta (
  ticket_type_id uuid PRIMARY KEY REFERENCES public.ticket_types(id) ON DELETE CASCADE,
  correos jsonb CHECK (correos IS NULL OR jsonb_typeof(correos) = 'array')
);

ALTER TABLE public.acceso_tipos_boleta ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.acceso_tipos_boleta FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.acceso_tipos_boleta TO service_role;
