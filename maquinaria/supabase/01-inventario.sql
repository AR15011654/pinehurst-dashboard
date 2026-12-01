-- =====================================================================
-- Pinehurst Maquinaria — Módulo 2: Inventario de máquinas
-- Ejecutar en Supabase: SQL Editor → New query → pegar todo → Run.
-- Se puede ejecutar varias veces sin borrar datos.
-- No modifica las tablas de Medición Transfer. Usa la función public.es_admin() que ya existe.
-- =====================================================================

create extension if not exists pgcrypto;

-- ---------- Tabla de máquinas (todas, no solo Heat Transfer) ----------
create table if not exists public.maquinas (
  id              uuid primary key default gen_random_uuid(),
  asset_id        text,                 -- ASSET ID del inventario (código o enlace http://gkd.bz/…)
  qr              text,                 -- columna QR del inventario
  serie           text,
  tipo            text,                 -- TIPO DE MAQUINA
  grupo           text,
  fabricante      text,
  modelo          text,
  linea           text,                 -- HOME LOCATION
  estacion        text,                 -- STATION
  estado          text not null default 'ACTIVO',   -- ACTIVO, INACTIVO, REPARACION, BAJA …
  es_relevo       boolean not null default false,   -- máquina de relevo (PIT)
  notas           text,
  extra           jsonb not null default '{}'::jsonb,  -- otras columnas del Excel
  creado          timestamptz not null default now(),
  creado_por      text default lower(auth.jwt() ->> 'email'),
  modificado      timestamptz,
  modificado_por  text
);

create index if not exists maquinas_asset_idx on public.maquinas (upper(asset_id));
create index if not exists maquinas_qr_idx    on public.maquinas (upper(qr));
create index if not exists maquinas_serie_idx on public.maquinas (upper(serie));
create index if not exists maquinas_tipo_idx  on public.maquinas (tipo, estado);

-- ---------- Historial de cambios (lo llena la base de datos, nadie lo edita) ----------
create table if not exists public.maquinas_historial (
  id          bigserial primary key,
  maquina_id  uuid not null,
  fecha       timestamptz not null default now(),
  usuario     text,
  accion      text not null,           -- alta | cambio
  antes       jsonb,
  despues     jsonb
);
create index if not exists maquinas_historial_idx on public.maquinas_historial (maquina_id, fecha desc);

create or replace function public.maquinas_sellar() returns trigger
language plpgsql as $$
begin
  new.modificado := now();
  new.modificado_por := lower(auth.jwt() ->> 'email');
  new.creado := old.creado;            -- no se puede alterar quién/cuándo se creó
  new.creado_por := old.creado_por;
  return new;
end $$;

create or replace function public.maquinas_registrar() returns trigger
language plpgsql security definer set search_path = public as $$
declare a jsonb; d jsonb;
begin
  if tg_op = 'INSERT' then
    insert into public.maquinas_historial (maquina_id, usuario, accion, antes, despues)
    values (new.id, lower(auth.jwt() ->> 'email'), 'alta', null, to_jsonb(new));
  else
    -- solo guarda los campos que cambiaron
    select coalesce(jsonb_object_agg(o.key, o.value), '{}'::jsonb), coalesce(jsonb_object_agg(n.key, n.value), '{}'::jsonb)
      into a, d
      from jsonb_each(to_jsonb(old)) o join jsonb_each(to_jsonb(new)) n on n.key = o.key
     where o.value is distinct from n.value and o.key not in ('modificado', 'modificado_por');
    if d <> '{}'::jsonb then
      insert into public.maquinas_historial (maquina_id, usuario, accion, antes, despues)
      values (new.id, lower(auth.jwt() ->> 'email'), 'cambio', a, d);
    end if;
  end if;
  return new;
end $$;

drop trigger if exists maquinas_sellar on public.maquinas;
create trigger maquinas_sellar before update on public.maquinas
  for each row execute function public.maquinas_sellar();
drop trigger if exists maquinas_registrar on public.maquinas;
create trigger maquinas_registrar after insert or update on public.maquinas
  for each row execute function public.maquinas_registrar();

-- ---------- Seguridad (RLS) ----------
-- Todos los usuarios con sesión consultan. Solo administradores agregan o editan.
-- Nadie borra: para retirar una máquina se cambia su estado a BAJA (queda el historial).
alter table public.maquinas           enable row level security;
alter table public.maquinas_historial enable row level security;

drop policy if exists "leer autenticados"     on public.maquinas;
drop policy if exists "insertar admin"        on public.maquinas;
drop policy if exists "actualizar admin"      on public.maquinas;
create policy "leer autenticados" on public.maquinas for select to authenticated using (true);
create policy "insertar admin"    on public.maquinas for insert to authenticated with check (public.es_admin());
create policy "actualizar admin"  on public.maquinas for update to authenticated using (public.es_admin()) with check (public.es_admin());

drop policy if exists "leer autenticados" on public.maquinas_historial;
create policy "leer autenticados" on public.maquinas_historial for select to authenticated using (true);

revoke all on public.maquinas, public.maquinas_historial from anon;
revoke delete on public.maquinas from authenticated;
grant select, insert, update on public.maquinas to authenticated;
grant select on public.maquinas_historial to authenticated;
revoke all on sequence public.maquinas_historial_id_seq from anon, authenticated;
