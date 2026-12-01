-- =====================================================================
-- Pinehurst Maquinaria v1.4 — Asset ID automático (PH-00001, PH-00002, …)
-- Ejecutar en Supabase (proyecto Maquinaria): SQL Editor → New query → pegar todo → Run.
-- Se puede ejecutar varias veces. No cambia el Asset ID de las máquinas que ya lo tienen.
-- =====================================================================

-- ---------- 1. Consecutivo ----------
create sequence if not exists public.maquinas_asset_seq;
-- Continúa después del PH- más alto que ya exista (nunca retrocede).
do $$
declare n bigint; s bigint; usado boolean;
begin
  select max((substring(asset_id from '^PH-(\d+)$'))::bigint) into n from public.maquinas;
  select last_value, is_called into s, usado from public.maquinas_asset_seq;
  if n is not null and (not usado or n > s) then perform setval('public.maquinas_asset_seq', n, true); end if;
end $$;

create or replace function public.siguiente_asset_id() returns text
language sql security definer set search_path = public as $$
  select 'PH-' || lpad(nextval('public.maquinas_asset_seq')::text, 5, '0');
$$;
revoke all on function public.siguiente_asset_id() from public, anon, authenticated;

-- ---------- 2. Toda máquina nueva sin Asset ID recibe el siguiente consecutivo ----------
-- (app: + Nueva nunca manda Asset ID; importar Excel: las filas sin Asset ID también lo reciben)
create or replace function public.maquinas_asset_alta() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- Reintento de un alta que ya llegó (la app reenvía con el mismo id): no gastar un número.
  if exists (select 1 from public.maquinas where id = new.id) then return new; end if;
  if nullif(btrim(coalesce(new.asset_id, '')), '') is null then
    new.asset_id := public.siguiente_asset_id();
  end if;
  return new;
end $$;
drop trigger if exists maquinas_asset_alta on public.maquinas;
create trigger maquinas_asset_alta before insert on public.maquinas for each row execute function public.maquinas_asset_alta();

-- ---------- 3. Asignar un Asset ID nuevo a una máquina existente (sin Asset ID o con Asset ID repetido) ----------
create or replace function public.asignar_asset_id(p_maquina uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare m public.maquinas;
begin
  if public.nivel_modulo('inventario') < 2 then
    raise exception 'Tu usuario no puede cambiar el Asset ID.' using errcode = '42501';
  end if;
  update public.maquinas set asset_id = public.siguiente_asset_id() where id = p_maquina returning * into m;
  if not found then raise exception 'La máquina no existe.' using errcode = 'P0002'; end if;
  return to_jsonb(m);
end $$;
revoke all on function public.asignar_asset_id(uuid) from public, anon;
grant execute on function public.asignar_asset_id(uuid) to authenticated;

notify pgrst, 'reload schema';
