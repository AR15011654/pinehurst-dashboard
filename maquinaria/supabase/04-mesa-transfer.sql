-- =====================================================================
-- Pinehurst Maquinaria v1.3 — Máquinas transfer: instalación en la mesa (Individual / Doble)
-- Ejecutar en Supabase (proyecto Maquinaria): SQL Editor → New query → pegar todo → Run.
-- Se puede ejecutar varias veces sin perder datos.
-- =====================================================================

-- ---------- 1. Columnas ----------
alter table public.maquinas add column if not exists mesa_montaje        text;         -- INDIVIDUAL | DOBLE | null (sin registrar)
alter table public.maquinas add column if not exists mesa_pareja         uuid;         -- la otra máquina de la mesa (solo DOBLE)
alter table public.maquinas add column if not exists mesa_registrada_en  timestamptz;  -- hora del celular al registrar
alter table public.maquinas add column if not exists mesa_registrada_por text;

alter table public.maquinas drop constraint if exists maquinas_mesa_pareja_fk;
alter table public.maquinas add constraint maquinas_mesa_pareja_fk
  foreign key (mesa_pareja) references public.maquinas(id) on delete set null;
alter table public.maquinas drop constraint if exists maquinas_mesa_valida;
alter table public.maquinas add constraint maquinas_mesa_valida check (
  (mesa_montaje is null and mesa_pareja is null)
  or (mesa_montaje = 'INDIVIDUAL' and mesa_pareja is null)
  or (mesa_montaje = 'DOBLE' and mesa_pareja is not null and mesa_pareja <> id));
-- Una máquina solo puede ser pareja de UNA máquina (no puede quedar en dos mesas).
alter table public.maquinas drop constraint if exists maquinas_mesa_pareja_unica;
drop index if exists public.maquinas_mesa_pareja_unica;
alter table public.maquinas add constraint maquinas_mesa_pareja_unica unique (mesa_pareja) deferrable initially deferred;

-- ---------- 2. Registro de cada operación (también evita aplicar dos veces el mismo envío) ----------
create table if not exists public.maquinas_mesas (
  id            uuid primary key,                       -- lo genera el celular (reintentos no duplican)
  maquina_id    uuid not null references public.maquinas(id) on delete cascade,
  montaje       text not null check (montaje in ('INDIVIDUAL', 'DOBLE')),
  pareja_id     uuid references public.maquinas(id) on delete set null,
  usuario       text,
  registrado_en timestamptz not null,
  recibido_en   timestamptz not null default now(),
  resultado     text,
  liberadas     uuid[]                                  -- máquinas que se quitaron de su mesa anterior
);
create index if not exists maquinas_mesas_maquina_idx on public.maquinas_mesas (maquina_id, registrado_en desc);
alter table public.maquinas_mesas enable row level security;
drop policy if exists "leer mesas" on public.maquinas_mesas;
create policy "leer mesas" on public.maquinas_mesas for select to authenticated using (public.nivel_modulo('inventario') >= 1);
revoke all on public.maquinas_mesas from anon;
revoke insert, update, delete on public.maquinas_mesas from authenticated;
grant select on public.maquinas_mesas to authenticated;

-- ---------- 3. Las columnas de mesa solo cambian con la función (siempre en pareja, nunca a medias) ----------
create or replace function public.maquinas_mesa_proteger() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('maquinaria.mesa', true), '') <> '1' and (
     new.mesa_montaje is distinct from old.mesa_montaje or new.mesa_pareja is distinct from old.mesa_pareja
     or new.mesa_registrada_en is distinct from old.mesa_registrada_en or new.mesa_registrada_por is distinct from old.mesa_registrada_por) then
    -- Se conservan los valores: un PATCH normal (editar, importar) nunca rompe una pareja.
    new.mesa_montaje := old.mesa_montaje; new.mesa_pareja := old.mesa_pareja;
    new.mesa_registrada_en := old.mesa_registrada_en; new.mesa_registrada_por := old.mesa_registrada_por;
  end if;
  return new;
end $$;
drop trigger if exists maquinas_mesa_proteger on public.maquinas;
create trigger maquinas_mesa_proteger before update on public.maquinas for each row execute function public.maquinas_mesa_proteger();

-- Al crear una máquina no se acepta mesa (se registra después con la función).
create or replace function public.maquinas_mesa_alta() returns trigger
language plpgsql as $$
begin
  if coalesce(current_setting('maquinaria.mesa', true), '') <> '1' then
    new.mesa_montaje := null; new.mesa_pareja := null; new.mesa_registrada_en := null; new.mesa_registrada_por := null;
  end if;
  return new;
end $$;
drop trigger if exists maquinas_mesa_alta on public.maquinas;
create trigger maquinas_mesa_alta before insert on public.maquinas for each row execute function public.maquinas_mesa_alta();

-- ---------- 4. Función: registrar Individual o Doble ----------
-- Devuelve { resultado, maquinas: [filas actualizadas], liberadas: [ids] }.
--   resultado: 'aplicado' | 'sin-cambios' | 'ya-recibido' | 'obsoleto' (llegó tarde un registro más viejo)
create or replace function public.registrar_mesa_transfer(
  p_id uuid, p_maquina uuid, p_montaje text, p_pareja uuid default null, p_registrado_en timestamptz default now())
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a public.maquinas; b public.maquinas; previo public.maquinas_mesas;
  usuario text := lower(auth.jwt() ->> 'email');
  montaje text := upper(btrim(coalesce(p_montaje, '')));
  liberadas uuid[] := '{}'; ids uuid[]; res text := 'aplicado';
begin
  if public.nivel_modulo('inventario') < 2 then
    raise exception 'Tu usuario no puede cambiar la instalación de las máquinas.' using errcode = '42501';
  end if;
  if p_id is null or p_maquina is null then raise exception 'Faltan datos.' using errcode = '22023'; end if;
  if montaje not in ('INDIVIDUAL', 'DOBLE') then raise exception 'Elige Individual o Doble.' using errcode = '22023'; end if;
  if montaje = 'DOBLE' and p_pareja is null then raise exception 'Escanea la segunda máquina de la mesa.' using errcode = '22023'; end if;
  if montaje = 'INDIVIDUAL' then p_pareja := null; end if;
  if p_pareja = p_maquina then raise exception 'La segunda máquina no puede ser la misma máquina.' using errcode = '22023'; end if;
  if p_registrado_en > now() + interval '1 day' then p_registrado_en := now(); end if;

  -- Mismo envío repetido (respuesta perdida): no se aplica otra vez.
  select * into previo from public.maquinas_mesas where id = p_id;
  if found then
    ids := array_remove(array[previo.maquina_id, previo.pareja_id] || coalesce(previo.liberadas, '{}'), null);
    return jsonb_build_object('resultado', 'ya-recibido', 'liberadas', to_jsonb(coalesce(previo.liberadas, '{}')),
      'maquinas', coalesce((select jsonb_agg(to_jsonb(m)) from public.maquinas m where m.id = any(ids)), '[]'::jsonb));
  end if;

  -- Bloqueo en orden fijo para que dos celulares no se crucen.
  perform 1 from public.maquinas where id in (p_maquina, p_pareja) order by id for update;
  select * into a from public.maquinas where id = p_maquina;
  if not found then raise exception 'La máquina no existe.' using errcode = 'P0002'; end if;
  if upper(coalesce(a.tipo, '')) not like '%TRANSFER%' then raise exception 'La máquina % no es transfer.', coalesce(a.serie, a.qr, a.asset_id) using errcode = '22023'; end if;
  if p_pareja is not null then
    select * into b from public.maquinas where id = p_pareja;
    if not found then raise exception 'La segunda máquina no existe.' using errcode = 'P0002'; end if;
    if upper(coalesce(b.tipo, '')) not like '%TRANSFER%' then raise exception 'La máquina % no es transfer.', coalesce(b.serie, b.qr, b.asset_id) using errcode = '22023'; end if;
  end if;

  -- Un registro viejo (guardado sin internet y enviado tarde) no reemplaza uno más nuevo.
  if (a.mesa_registrada_en is not null and a.mesa_registrada_en > p_registrado_en)
     or (p_pareja is not null and b.mesa_registrada_en is not null and b.mesa_registrada_en > p_registrado_en) then
    res := 'obsoleto';
  elsif a.mesa_montaje is not distinct from montaje and a.mesa_pareja is not distinct from p_pareja
     and (p_pareja is null or (b.mesa_montaje = 'DOBLE' and b.mesa_pareja = p_maquina)) then
    res := 'sin-cambios';
  end if;

  if res = 'aplicado' then
    perform set_config('maquinaria.mesa', '1', true);
    -- Quitar de su mesa anterior a las parejas que ya no corresponden.
    if a.mesa_pareja is not null and a.mesa_pareja is distinct from p_pareja then liberadas := liberadas || a.mesa_pareja; end if;
    if p_pareja is not null and b.mesa_pareja is not null and b.mesa_pareja <> p_maquina then liberadas := liberadas || b.mesa_pareja; end if;
    if array_length(liberadas, 1) > 0 then
      update public.maquinas set mesa_montaje = null, mesa_pareja = null, mesa_registrada_en = p_registrado_en, mesa_registrada_por = usuario
       where id = any(liberadas) and id not in (p_maquina, coalesce(p_pareja, p_maquina));
    end if;
    update public.maquinas set mesa_montaje = montaje, mesa_pareja = p_pareja, mesa_registrada_en = p_registrado_en, mesa_registrada_por = usuario
     where id = p_maquina;
    if p_pareja is not null then
      update public.maquinas set mesa_montaje = 'DOBLE', mesa_pareja = p_maquina, mesa_registrada_en = p_registrado_en, mesa_registrada_por = usuario
       where id = p_pareja;
    end if;
    perform set_config('maquinaria.mesa', '', true);
  end if;

  insert into public.maquinas_mesas (id, maquina_id, montaje, pareja_id, usuario, registrado_en, resultado, liberadas)
  values (p_id, p_maquina, montaje, p_pareja, usuario, p_registrado_en, res, liberadas);

  ids := array_remove(array[p_maquina, p_pareja] || liberadas, null);
  return jsonb_build_object('resultado', res, 'liberadas', to_jsonb(liberadas),
    'maquinas', coalesce((select jsonb_agg(to_jsonb(m)) from public.maquinas m where m.id = any(ids)), '[]'::jsonb));
end $$;

revoke all on function public.registrar_mesa_transfer(uuid, uuid, text, uuid, timestamptz) from public, anon;
grant execute on function public.registrar_mesa_transfer(uuid, uuid, text, uuid, timestamptz) to authenticated;

-- ---------- 5. Historial: los cambios de mesa quedan registrados (sin la hora interna de registro). ----------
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
       and o.key not in ('modificado', 'modificado_por', 'ultimo_escaneo_en', 'ultimo_escaneo_por', 'mesa_registrada_en', 'mesa_registrada_por');
    if d <> '{}'::jsonb then
      insert into public.maquinas_historial (maquina_id, usuario, accion, antes, despues)
      values (new.id, lower(auth.jwt() ->> 'email'), 'cambio', a, d);
    end if;
  end if;
  return new;
end $$;
notify pgrst, 'reload schema';
