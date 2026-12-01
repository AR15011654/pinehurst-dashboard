-- =====================================================================
-- Ejecutar en el proyecto de Supabase **mantenimiento-pinehurst** (no en el de Maquinaria).
-- SQL Editor → New query → pegar todo → Run. Se puede ejecutar varias veces.
--
-- Consulta de solo lectura para la app Pinehurst Maquinaria: devuelve la fecha del último
-- mantenimiento finalizado (y el próximo programado) de las máquinas pedidas.
-- No cambia ninguna tabla. Solo la puede ejecutar la clave secreta (service_role) del proyecto,
-- que guarda la función Edge "mantenimiento" del proyecto Maquinaria; el navegador nunca la ve.
-- =====================================================================

-- Código comparable: sin espacios, mayúsculas y sin el enlace http://gkd.bz/
create or replace function public.codigo_maquinaria(t text) returns text
language sql immutable parallel safe set search_path = public, pg_temp as $$
  select nullif(regexp_replace(upper(regexp_replace(coalesce(t, ''), '\s+', '', 'g')), '^.*GKD\.BZ/', ''), '')
$$;

-- p_maquinas: [{"id": "<id en Maquinaria>", "asset": "...", "qr": "...", "serie": "..."}, ...]  (máximo 2000)
-- Empareja por Asset ID, luego QR y por último serie (solo series de 4 o más caracteres).
create or replace function public.ultimos_mantenimientos_maquinaria(p_maquinas jsonb)
returns table (id text, maquina_mantenimiento uuid, coincide_por text,
               ultimo_mantenimiento_en timestamptz, proximo_mantenimiento date, frecuencia text)
language sql stable security definer set search_path = public, pg_temp as $$
  with e as (
    select x->>'id' as id,
           public.codigo_maquinaria(x->>'asset') as a,
           public.codigo_maquinaria(x->>'qr') as q,
           case when char_length(public.codigo_maquinaria(x->>'serie')) >= 4 then public.codigo_maquinaria(x->>'serie') end as s
      from jsonb_array_elements(case when jsonb_typeof(p_maquinas) = 'array' then p_maquinas else '[]'::jsonb end) with ordinality as t(x, n)
     where n <= 2000
  ), m as (
    select mq.id, mq.activo, mq.ultimo_mantenimiento_en, mq.proximo_mantenimiento, mq.frecuencia,
           public.codigo_maquinaria(mq.asset_id) as na, public.codigo_maquinaria(mq.qr) as nq, public.codigo_maquinaria(mq.serie) as ns
      from public.maquinas mq
  )
  select e.id, z.id, z.por, z.ultimo_mantenimiento_en, z.proximo_mantenimiento, z.frecuencia
    from e
    cross join lateral (
      select m.*, case when e.a is not null and (m.na = e.a or m.nq = e.a) then 'asset'
                       when e.q is not null and (m.nq = e.q or m.na = e.q) then 'qr' else 'serie' end as por
        from m
       where (e.a is not null and (m.na = e.a or m.nq = e.a))
          or (e.q is not null and (m.nq = e.q or m.na = e.q))
          or (e.s is not null and m.ns = e.s)
       order by (e.a is not null and (m.na = e.a or m.nq = e.a)) desc,
                (e.q is not null and (m.nq = e.q or m.na = e.q)) desc,
                m.activo desc, m.ultimo_mantenimiento_en desc nulls last
       limit 1
    ) z
$$;

revoke all on function public.ultimos_mantenimientos_maquinaria(jsonb) from public, anon, authenticated;
grant execute on function public.ultimos_mantenimientos_maquinaria(jsonb) to service_role;
