-- =====================================================================
-- Pinehurst Maquinaria v1.6.2 — Overlock: puntada de seguridad (Con / Sin). Opcional.
-- Ejecutar en Supabase (proyecto Maquinaria): SQL Editor → New query → pegar todo → Run.
-- Requiere 06-alimentacion.sql. Se puede ejecutar varias veces. No cambia ningún dato existente.
-- =====================================================================

-- ---------- 1. Columna en la máquina y en el escaneo ----------
alter table public.maquinas add column if not exists puntada_seguridad text;
alter table public.maquinas drop constraint if exists maquinas_puntada_seguridad_valida;
alter table public.maquinas add constraint maquinas_puntada_seguridad_valida
  check (puntada_seguridad is null or puntada_seguridad in ('SI', 'NO'));
alter table public.maquinas_escaneos add column if not exists puntada_seguridad text;
alter table public.maquinas_escaneos drop constraint if exists maquinas_escaneos_puntada_seguridad_valida;
alter table public.maquinas_escaneos add constraint maquinas_escaneos_puntada_seguridad_valida
  check (puntada_seguridad is null or puntada_seguridad in ('SI', 'NO'));

-- ---------- 2. El escaneo aplica ubicación, alimentación (lockstitch) y puntada de seguridad (overlock) ----------
-- (solo si quien escanea puede editar el inventario y el escaneo es el más reciente)
create or replace function public.escaneos_despues() returns trigger
language plpgsql security definer set search_path = public as $$
declare ult timestamptz;
begin
  select ultimo_escaneo_en into ult from public.maquinas where id = new.maquina_id;
  if ult is null or new.escaneado_en >= ult then
    if public.nivel_modulo('inventario') >= 2
       and (new.area is not null or new.linea is not null or new.estacion is not null or new.alimentacion is not null or new.puntada_seguridad is not null) then
      update public.maquinas set ultimo_escaneo_en = new.escaneado_en, ultimo_escaneo_por = new.usuario,
             area = coalesce(new.area, area), linea = coalesce(new.linea, linea), estacion = coalesce(new.estacion, estacion),
             alimentacion = coalesce(new.alimentacion, alimentacion),
             puntada_seguridad = coalesce(new.puntada_seguridad, puntada_seguridad)
       where id = new.maquina_id;
    else
      -- Solo el sello del escaneo (sin cambiar la máquina ni registrar un cambio en el historial)
      update public.maquinas set ultimo_escaneo_en = new.escaneado_en, ultimo_escaneo_por = new.usuario where id = new.maquina_id;
    end if;
  end if;
  return new;
end $$;

notify pgrst, 'reload schema';

-- Comprobación
select count(*) as maquinas,
       count(*) filter (where tipo ilike '%OVERLOCK%') as overlock,
       count(puntada_seguridad) as con_puntada
  from public.maquinas;
