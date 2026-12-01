-- =====================================================================
-- Pinehurst Maquinaria v1.2 — Uso en celular: área, máquina especial y escaneos
-- Ejecutar en Supabase (proyecto Maquinaria): SQL Editor → New query → pegar todo → Run.
-- Se puede ejecutar varias veces sin perder datos.
-- =====================================================================

-- ---------- 1. Columnas nuevas en máquinas ----------
alter table public.maquinas add column if not exists area               text;
alter table public.maquinas add column if not exists maquina_especial   boolean not null default false;
alter table public.maquinas add column if not exists especial_operacion text;
alter table public.maquinas add column if not exists especial_estilo    text;
alter table public.maquinas add column if not exists especial_linea     text;
alter table public.maquinas add column if not exists ultimo_escaneo_en  timestamptz;
alter table public.maquinas add column if not exists ultimo_escaneo_por text;

-- Validaciones del servidor (además de las de la app)
alter table public.maquinas drop constraint if exists maquinas_area_valida;
alter table public.maquinas add constraint maquinas_area_valida
  check (area is null or area in ('COSTURA','PLOTTER','SERIGRAFIA','BORDADO','CORTE','SUBLIMADO','STAGING')) not valid;
alter table public.maquinas drop constraint if exists maquinas_largos;
alter table public.maquinas add constraint maquinas_largos check (
  coalesce(char_length(serie), 0) <= 80 and coalesce(char_length(tipo), 0) <= 80 and coalesce(char_length(asset_id), 0) <= 120
  and coalesce(char_length(qr), 0) <= 120 and coalesce(char_length(linea), 0) <= 80 and coalesce(char_length(estacion), 0) <= 80
  and coalesce(char_length(especial_operacion), 0) <= 120 and coalesce(char_length(especial_estilo), 0) <= 80
  and coalesce(char_length(especial_linea), 0) <= 80 and coalesce(char_length(notas), 0) <= 1000) not valid;
alter table public.maquinas drop constraint if exists maquinas_especial_completa;
-- (Operación y línea de una máquina especial se exigen en la app; las importadas del Excel pueden venir incompletas.)

-- ---------- 2. Pasar Área, Máquina especial, Operación y Estilo del Excel (guardados en "extra") a columnas ----------
-- Sin registrar 1,484 cambios en el historial: es una reorganización, no un cambio de datos.
alter table public.maquinas disable trigger maquinas_registrar;
alter table public.maquinas disable trigger maquinas_sellar;
update public.maquinas set
  area = coalesce(area, case when upper(btrim(extra->>'Area')) in ('COSTURA','PLOTTER','SERIGRAFIA','BORDADO','CORTE','SUBLIMADO','STAGING')
                             then upper(btrim(extra->>'Area')) end),
  maquina_especial = maquina_especial or coalesce(nullif(btrim(extra->>'MAQUINA ESPECIAL'), '.'), '') <> '',
  especial_operacion = coalesce(especial_operacion, nullif(nullif(btrim(extra->>'OPERACION'), '.'), '')),
  especial_estilo = coalesce(especial_estilo, nullif(nullif(btrim(extra->>'ESTILO'), '.'), '')),
  extra = extra - 'Area' - 'MAQUINA ESPECIAL' - 'OPERACION' - 'ESTILO'
where extra ?| array['Area','MAQUINA ESPECIAL','OPERACION','ESTILO'];
alter table public.maquinas enable trigger maquinas_sellar;
alter table public.maquinas enable trigger maquinas_registrar;

-- ---------- 3. Escaneos (historial de escaneo y ubicación) ----------
create table if not exists public.maquinas_escaneos (
  id            uuid primary key,                   -- lo genera el celular: reenviar no duplica
  maquina_id    uuid not null references public.maquinas(id),
  escaneado_en  timestamptz not null,               -- hora del celular al escanear (puede ser sin internet)
  recibido_en   timestamptz not null default now(), -- hora en que llegó al servidor
  usuario       text not null default lower(auth.jwt() ->> 'email'),
  area          text check (area is null or area in ('COSTURA','PLOTTER','SERIGRAFIA','BORDADO','CORTE','SUBLIMADO','STAGING')),
  linea         text check (linea is null or char_length(linea) <= 80),
  estacion      text check (estacion is null or char_length(estacion) <= 80),
  codigo_leido  text check (codigo_leido is null or char_length(codigo_leido) <= 200),
  nota          text check (nota is null or char_length(nota) <= 500),
  check (escaneado_en > '2024-01-01' and escaneado_en < recibido_en + interval '1 day')
);
create index if not exists maquinas_escaneos_maquina_idx on public.maquinas_escaneos (maquina_id, escaneado_en desc);

-- El usuario siempre es quien inicia sesión (no se puede escribir otro).
create or replace function public.escaneos_antes() returns trigger
language plpgsql as $$
begin
  new.usuario := lower(coalesce(auth.jwt() ->> 'email', new.usuario));
  new.recibido_en := now();
  new.linea := nullif(upper(btrim(new.linea)), '');
  new.estacion := nullif(upper(btrim(new.estacion)), '');
  return new;
end $$;
drop trigger if exists escaneos_antes on public.maquinas_escaneos;
create trigger escaneos_antes before insert on public.maquinas_escaneos for each row execute function public.escaneos_antes();

-- Al guardar un escaneo: se actualiza el último escaneo de la máquina y, si quien escanea puede
-- editar el inventario, también su ubicación actual. Un escaneo antiguo (sincronizado tarde) no
-- reemplaza una ubicación más reciente.
create or replace function public.escaneos_despues() returns trigger
language plpgsql security definer set search_path = public as $$
declare ult timestamptz;
begin
  select ultimo_escaneo_en into ult from public.maquinas where id = new.maquina_id;
  if ult is null or new.escaneado_en >= ult then
    if public.nivel_modulo('inventario') >= 2 and (new.area is not null or new.linea is not null or new.estacion is not null) then
      update public.maquinas set ultimo_escaneo_en = new.escaneado_en, ultimo_escaneo_por = new.usuario,
             area = coalesce(new.area, area), linea = coalesce(new.linea, linea), estacion = coalesce(new.estacion, estacion)
       where id = new.maquina_id;
    else
      -- Solo el sello del escaneo (sin cambiar la ubicación ni registrar un cambio en el historial)
      update public.maquinas set ultimo_escaneo_en = new.escaneado_en, ultimo_escaneo_por = new.usuario where id = new.maquina_id;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists escaneos_despues on public.maquinas_escaneos;
create trigger escaneos_despues after insert on public.maquinas_escaneos for each row execute function public.escaneos_despues();

-- El historial de cambios ignora el sello de último escaneo (no es un cambio de la máquina).
create or replace function public.maquinas_registrar() returns trigger
language plpgsql security definer set search_path = public as $$
declare a jsonb; d jsonb;
begin
  if tg_op = 'INSERT' then
    insert into public.maquinas_historial (maquina_id, usuario, accion, antes, despues)
    values (new.id, lower(auth.jwt() ->> 'email'), 'alta', null, to_jsonb(new));
  else
    select coalesce(jsonb_object_agg(o.key, o.value), '{}'::jsonb), coalesce(jsonb_object_agg(n.key, n.value), '{}'::jsonb)
      into a, d
      from jsonb_each(to_jsonb(old)) o join jsonb_each(to_jsonb(new)) n on n.key = o.key
     where o.value is distinct from n.value
       and o.key not in ('modificado', 'modificado_por', 'ultimo_escaneo_en', 'ultimo_escaneo_por');
    if d <> '{}'::jsonb then
      insert into public.maquinas_historial (maquina_id, usuario, accion, antes, despues)
      values (new.id, lower(auth.jwt() ->> 'email'), 'cambio', a, d);
    end if;
  end if;
  return new;
end $$;

-- El sello de "modificado" no cambia solo por un escaneo.
create or replace function public.maquinas_sellar() returns trigger
language plpgsql as $$
begin
  if (to_jsonb(new) - 'ultimo_escaneo_en' - 'ultimo_escaneo_por') is distinct from (to_jsonb(old) - 'ultimo_escaneo_en' - 'ultimo_escaneo_por') then
    new.modificado := now();
    new.modificado_por := lower(auth.jwt() ->> 'email');
  end if;
  new.creado := old.creado;
  new.creado_por := old.creado_por;
  return new;
end $$;

-- ---------- 4. Seguridad de escaneos ----------
alter table public.maquinas_escaneos enable row level security;
drop policy if exists "leer escaneos" on public.maquinas_escaneos;
drop policy if exists "registrar escaneos" on public.maquinas_escaneos;
create policy "leer escaneos" on public.maquinas_escaneos for select to authenticated using (public.nivel_modulo('inventario') >= 1);
create policy "registrar escaneos" on public.maquinas_escaneos for insert to authenticated with check (public.nivel_modulo('inventario') >= 1);
revoke all on public.maquinas_escaneos from anon;
revoke update, delete on public.maquinas_escaneos from authenticated;
grant select, insert on public.maquinas_escaneos to authenticated;
