-- =====================================================================
-- Pinehurst Maquinaria v1.8.0 — Condición en piso: "Fuera de servicio" (sí/no).
-- "Máquina PIT" usa la columna que ya existe (es_relevo).
-- Ejecutar en Supabase (proyecto Maquinaria): SQL Editor → New query → pegar todo → Run.
-- Se puede ejecutar varias veces. No cambia ningún dato existente (todas quedan en "no").
-- Los cambios quedan en maquinas_historial (trigger existente) y respetan los permisos (solo Inventario "Usar").
-- =====================================================================
alter table public.maquinas add column if not exists fuera_servicio boolean not null default false;

notify pgrst, 'reload schema';

-- Comprobación
select count(*) as maquinas,
       count(*) filter (where fuera_servicio) as fuera_de_servicio,
       count(*) filter (where es_relevo) as pit
  from public.maquinas;
