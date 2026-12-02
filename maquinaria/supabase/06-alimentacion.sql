-- =====================================================================
-- Pinehurst Maquinaria v1.6 — Lockstitch: tipo de alimentación (Alimentación combinada / IA)
-- Ejecutar en Supabase (proyecto Maquinaria): SQL Editor → New query → pegar todo → Run.
-- Se puede ejecutar varias veces. No cambia ningún dato existente (todas quedan "Sin registrar").
-- =====================================================================

-- ---------- 1. Columna en la máquina ----------
alter table public.maquinas add column if not exists alimentacion text;
alter table public.maquinas drop constraint if exists maquinas_alimentacion_valida;
alter table public.maquinas add constraint maquinas_alimentacion_valida
  check (alimentacion is null or alimentacion in ('COMBINADA', 'IA'));

-- ---------- 2. El escaneo también la registra (misma dinámica que la mesa de las transfer) ----------
alter table public.maquinas_escaneos add column if not exists alimentacion text;
alter table public.maquinas_escaneos drop constraint if exists maquinas_escaneos_alimentacion_valida;
alter table public.maquinas_escaneos add constraint maquinas_escaneos_alimentacion_valida
  check (alimentacion is null or alimentacion in ('COMBINADA', 'IA'));

-- Al guardar un escaneo: último escaneo de la máquina y, si quien escanea puede editar el inventario,
-- también su ubicación y su tipo de alimentación. Un escaneo antiguo (sincronizado tarde) no
-- reemplaza datos más recientes.
create or replace function public.escaneos_despues() returns trigger
language plpgsql security definer set search_path = public as $$
declare ult timestamptz;
begin
  select ultimo_escaneo_en into ult from public.maquinas where id = new.maquina_id;
  if ult is null or new.escaneado_en >= ult then
    if public.nivel_modulo('inventario') >= 2
       and (new.area is not null or new.linea is not null or new.estacion is not null or new.alimentacion is not null) then
      update public.maquinas set ultimo_escaneo_en = new.escaneado_en, ultimo_escaneo_por = new.usuario,
             area = coalesce(new.area, area), linea = coalesce(new.linea, linea), estacion = coalesce(new.estacion, estacion),
             alimentacion = coalesce(new.alimentacion, alimentacion)
       where id = new.maquina_id;
    else
      -- Solo el sello del escaneo (sin cambiar la máquina ni registrar un cambio en el historial)
      update public.maquinas set ultimo_escaneo_en = new.escaneado_en, ultimo_escaneo_por = new.usuario where id = new.maquina_id;
    end if;
  end if;
  return new;
end $$;

-- Recargar el esquema de la API para que vea las columnas nuevas.
notify pgrst, 'reload schema';

-- Comprobación
select count(*) as maquinas,
       count(*) filter (where tipo ilike '%LOCKSTITCH%') as lockstitch,
       count(alimentacion) as con_alimentacion
  from public.maquinas;
