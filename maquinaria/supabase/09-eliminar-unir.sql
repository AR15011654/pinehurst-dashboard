-- =====================================================================
-- Pinehurst Maquinaria v1.10 — Eliminar máquinas y unir duplicados (solo administrador)
-- Ejecutar en Supabase (proyecto Maquinaria): SQL Editor → New query → pegar todo → Run.
-- Se puede ejecutar varias veces sin perder datos. No borra nada al instalarse.
--
-- * eliminar_maquina(id, motivo): borra la máquina de verdad. Antes guarda en el historial una copia
--   completa de la máquina y de sus escaneos (acción 'eliminada'). Si estaba en una mesa doble,
--   la otra máquina queda "Sin registrar".
-- * unir_maquinas(conservar, eliminar): para duplicados. Pasa los escaneos y el historial de la
--   máquina repetida a la que se conserva, completa los datos vacíos de la que se conserva con los
--   de la repetida (nunca reemplaza un dato que ya tiene) y borra la repetida.
-- Nadie más puede borrar: la tabla sigue sin permiso DELETE; solo estas funciones lo hacen.
-- =====================================================================

-- ---------- 1. Eliminar ----------
create or replace function public.eliminar_maquina(p_maquina uuid, p_motivo text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  m public.maquinas;
  esc jsonb;
  n_esc int;
  quien text := lower(auth.jwt() ->> 'email');
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede eliminar máquinas.' using errcode = '42501';
  end if;
  select * into m from public.maquinas where id = p_maquina for update;
  if not found then raise exception 'La máquina ya no existe.' using errcode = 'P0002'; end if;

  select count(*), coalesce(jsonb_agg(to_jsonb(e) order by e.escaneado_en), '[]'::jsonb)
    into n_esc, esc from public.maquinas_escaneos e where e.maquina_id = m.id;

  -- Copia completa en el historial (el historial no depende de la tabla de máquinas)
  insert into public.maquinas_historial (maquina_id, usuario, accion, antes, despues)
  values (m.id, quien, 'eliminada', to_jsonb(m),
          jsonb_build_object('motivo', nullif(trim(coalesce(p_motivo, '')), ''), 'escaneos', n_esc, 'copia_escaneos', esc));

  -- Mesa: la otra máquina de la mesa queda sin registrar
  perform set_config('maquinaria.mesa', '1', true);
  update public.maquinas set mesa_montaje = null, mesa_pareja = null, mesa_registrada_en = null, mesa_registrada_por = null
   where mesa_pareja = m.id;
  perform set_config('maquinaria.mesa', '', true);

  delete from public.maquinas_escaneos where maquina_id = m.id;
  delete from public.maquinas where id = m.id;

  return jsonb_build_object('eliminada', m.id, 'escaneos', n_esc);
end $$;
revoke all on function public.eliminar_maquina(uuid, text) from public, anon;
grant execute on function public.eliminar_maquina(uuid, text) to authenticated;

-- ---------- 2. Unir duplicados ----------
create or replace function public.unir_maquinas(p_conservar uuid, p_eliminar uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c public.maquinas;
  e public.maquinas;
  cj jsonb; ej jsonb; k text; completar jsonb := '{}'::jsonb;
  n_esc int; n_hist int;
  quien text := lower(auth.jwt() ->> 'email');
  -- Campos que nunca se copian de la repetida
  fijos text[] := array['id', 'asset_id', 'creado', 'creado_por', 'modificado', 'modificado_por',
                        'mesa_montaje', 'mesa_pareja', 'mesa_registrada_en', 'mesa_registrada_por',
                        'ultimo_escaneo_en', 'ultimo_escaneo_por', 'extra'];
begin
  if not public.es_admin() then
    raise exception 'Solo el administrador puede unir máquinas.' using errcode = '42501';
  end if;
  if p_conservar is null or p_eliminar is null or p_conservar = p_eliminar then
    raise exception 'Elige dos máquinas distintas.' using errcode = '22023';
  end if;
  select * into c from public.maquinas where id = p_conservar for update;
  if not found then raise exception 'La máquina que se conserva ya no existe.' using errcode = 'P0002'; end if;
  select * into e from public.maquinas where id = p_eliminar for update;
  if not found then raise exception 'La máquina repetida ya no existe.' using errcode = 'P0002'; end if;

  -- Datos vacíos de la que se conserva se completan con los de la repetida
  cj := to_jsonb(c); ej := to_jsonb(e);
  for k in select jsonb_object_keys(ej) loop
    if k = any(fijos) then continue; end if;
    if (cj -> k is null or cj -> k = 'null'::jsonb or cj ->> k = '')
       and ej -> k is not null and ej -> k <> 'null'::jsonb and coalesce(ej ->> k, '') <> '' then
      completar := completar || jsonb_build_object(k, ej -> k);
    end if;
  end loop;
  -- extra (otras columnas del Excel): se agregan las claves que faltan
  completar := completar || jsonb_build_object('extra', coalesce(e.extra, '{}'::jsonb) || coalesce(c.extra, '{}'::jsonb));

  -- Escaneos e historial pasan a la que se conserva
  update public.maquinas_escaneos set maquina_id = c.id where maquina_id = e.id;
  get diagnostics n_esc = row_count;
  update public.maquinas_historial set maquina_id = c.id where maquina_id = e.id;
  get diagnostics n_hist = row_count;
  insert into public.maquinas_historial (maquina_id, usuario, accion, antes, despues)
  values (c.id, quien, 'unida', to_jsonb(e),
          jsonb_build_object('repetida', e.id, 'escaneos', n_esc, 'historial', n_hist, 'completado', completar - 'extra'));

  -- Mesa de la repetida: su pareja queda sin registrar
  perform set_config('maquinaria.mesa', '1', true);
  update public.maquinas set mesa_montaje = null, mesa_pareja = null, mesa_registrada_en = null, mesa_registrada_por = null
   where mesa_pareja = e.id;
  perform set_config('maquinaria.mesa', '', true);

  delete from public.maquinas where id = e.id;

  -- Completar la que se conserva con los datos que le faltaban (queda en su historial como un cambio)
  execute (select 'update public.maquinas m set ' || string_agg(format('%I = r.%I', col, col), ', ') ||
                  ' from jsonb_populate_record(null::public.maquinas, $1) r where m.id = $2'
             from jsonb_object_keys(completar) col)
    using completar, c.id;

  select * into c from public.maquinas where id = c.id;
  return jsonb_build_object('conservada', to_jsonb(c), 'eliminada', e.id, 'escaneos', n_esc, 'historial', n_hist);
end $$;
revoke all on function public.unir_maquinas(uuid, uuid) from public, anon;
grant execute on function public.unir_maquinas(uuid, uuid) to authenticated;

notify pgrst, 'reload schema';
