-- =====================================================================
-- Pinehurst Maquinaria v1.11.0 — Máquina neumática (cabezal de costura + caparazón neumático, un solo QR).
-- Es UNA sola máquina: el cabezal usa Serie / Fabricante / Modelo de siempre y el caparazón
-- tiene sus propios campos. Comparten QR, Asset ID, ubicación y estado.
-- Ejecutar en Supabase (proyecto Maquinaria): SQL Editor → New query → pegar todo → Run.
-- Se puede ejecutar varias veces. No cambia ningún dato existente (todas quedan como no neumáticas).
-- Los cambios quedan en maquinas_historial (trigger existente) y respetan los permisos (solo Inventario "Usar").
-- =====================================================================
alter table public.maquinas add column if not exists neumatica boolean not null default false;
alter table public.maquinas add column if not exists caparazon_serie text;
alter table public.maquinas add column if not exists caparazon_fabricante text;
alter table public.maquinas add column if not exists caparazon_modelo text;

alter table public.maquinas drop constraint if exists maquinas_caparazon_largo;
alter table public.maquinas add constraint maquinas_caparazon_largo check (
  coalesce(length(caparazon_serie), 0) <= 80 and coalesce(length(caparazon_fabricante), 0) <= 80 and coalesce(length(caparazon_modelo), 0) <= 80);

create index if not exists maquinas_caparazon_serie_idx on public.maquinas (upper(caparazon_serie));

notify pgrst, 'reload schema';

-- Comprobación
select count(*) as maquinas, count(*) filter (where neumatica) as neumaticas from public.maquinas;
