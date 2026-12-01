-- =====================================================================
-- Pinehurst Maquinaria — Usuarios y permisos por módulo (v1.1)
-- Ejecutar en Supabase: SQL Editor → New query → pegar todo → Run.
-- Se puede ejecutar varias veces sin perder datos.
--
-- Cada usuario tiene un perfil con su nivel en cada módulo:
--   sin acceso (no aparece) · "ver" (consulta) · "usar" (consulta y guarda / edita)
-- Módulos: transfer, inventario, pit, ajustes.  Administrador = todo + gestionar usuarios.
-- irivera@pinehurstmfg.com es administrador siempre (no se puede quitar desde la app).
-- =====================================================================

-- ---------- Perfiles ----------
create table if not exists public.perfiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  usuario     text not null unique check (usuario ~ '^[a-z0-9][a-z0-9._-]{2,39}$'),
  email       text not null unique,
  nombre      text,
  es_admin    boolean not null default false,
  activo      boolean not null default true,
  modulos     jsonb not null default '{}'::jsonb,   -- {"transfer":"usar","inventario":"ver",...}
  creado      timestamptz not null default now(),
  modificado  timestamptz,
  modificado_por text
);

create or replace function public.perfiles_sellar() returns trigger
language plpgsql as $$
begin
  new.modificado := now();
  new.modificado_por := lower(auth.jwt() ->> 'email');
  new.id := old.id; new.email := old.email; new.usuario := old.usuario; new.creado := old.creado;  -- no cambian
  return new;
end $$;
drop trigger if exists perfiles_sellar on public.perfiles;
create trigger perfiles_sellar before update on public.perfiles for each row execute function public.perfiles_sellar();

-- ---------- Funciones de permiso ----------
-- Administrador: lista fija (no se puede perder) o perfil marcado como administrador y activo.
create or replace function public.es_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select lower(coalesce(auth.jwt() ->> 'email', '')) = any (array['irivera@pinehurstmfg.com'])
      or exists (select 1 from public.perfiles p where p.id = auth.uid() and p.es_admin and p.activo)
$$;

-- Nivel del usuario actual en un módulo: 0 sin acceso · 1 ver · 2 usar.
create or replace function public.nivel_modulo(m text) returns int
language sql stable security definer set search_path = public as $$
  select case
    when public.es_admin() then 2
    else coalesce((select case p.modulos ->> m when 'usar' then 2 when 'ver' then 1 else 0 end
                     from public.perfiles p where p.id = auth.uid() and p.activo), 0)
  end
$$;

revoke all on function public.nivel_modulo(text) from anon;
grant execute on function public.nivel_modulo(text) to authenticated;
grant execute on function public.es_admin() to authenticated;

-- ---------- Perfiles de los usuarios que ya existen ----------
insert into public.perfiles (id, usuario, email, es_admin, modulos)
select u.id,
       lower(regexp_replace(split_part(u.email, '@', 1), '[^a-zA-Z0-9._-]', '', 'g')),
       lower(u.email),
       lower(u.email) = 'irivera@pinehurstmfg.com',
       case when lower(u.email) = 'irivera@pinehurstmfg.com'
            then '{"transfer":"usar","inventario":"usar","pit":"usar","ajustes":"usar"}'::jsonb
            else '{"transfer":"usar","inventario":"ver"}'::jsonb end
  from auth.users u
 where u.email is not null
   and not exists (select 1 from public.perfiles p where p.id = u.id)
on conflict do nothing;

-- ---------- Seguridad de perfiles ----------
alter table public.perfiles enable row level security;
drop policy if exists "perfil propio o admin" on public.perfiles;
drop policy if exists "perfiles cambiar admin" on public.perfiles;
create policy "perfil propio o admin" on public.perfiles for select to authenticated using (id = auth.uid() or public.es_admin());
create policy "perfiles cambiar admin" on public.perfiles for update to authenticated using (public.es_admin()) with check (public.es_admin());
-- Las altas las hace la función "usuarios" (crea la cuenta y el perfil juntos). Nadie borra: se desactiva.
revoke all on public.perfiles from anon;
revoke insert, delete on public.perfiles from authenticated;
grant select, update on public.perfiles to authenticated;

-- ---------- Módulo 1: Transfer (tablas de registros) ----------
do $$
declare t text;
begin
  foreach t in array array['calculo_presion','validacion_presion','registro_pruebas'] loop
    execute format('drop policy if exists "leer autenticados" on public.%I', t);
    execute format('drop policy if exists "insertar autenticados" on public.%I', t);
    execute format('create policy "leer autenticados" on public.%I for select to authenticated using (public.nivel_modulo(''transfer'') >= 1)', t);
    execute format('create policy "insertar autenticados" on public.%I for insert to authenticated with check (public.nivel_modulo(''transfer'') >= 2)', t);
  end loop;
end $$;

-- ---------- Módulo 2: Inventario ----------
drop policy if exists "leer autenticados" on public.maquinas;
drop policy if exists "insertar admin"    on public.maquinas;
drop policy if exists "actualizar admin"  on public.maquinas;
create policy "leer autenticados" on public.maquinas for select to authenticated using (public.nivel_modulo('inventario') >= 1);
create policy "insertar admin"    on public.maquinas for insert to authenticated with check (public.nivel_modulo('inventario') >= 2);
create policy "actualizar admin"  on public.maquinas for update to authenticated using (public.nivel_modulo('inventario') >= 2) with check (public.nivel_modulo('inventario') >= 2);
drop policy if exists "leer autenticados" on public.maquinas_historial;
create policy "leer autenticados" on public.maquinas_historial for select to authenticated using (public.nivel_modulo('inventario') >= 1);
