-- LonDuo POS · migración 0023 · mensajes de Administración a las cajas
-- Qué cambia (solo reglas de qué operaciones viajan y quién puede escribirlas; no toca datos):
--  · `mensaje.enviado` (Administración → cajas): lo escribe un supervisor o el asistente y se reparte a las cajas; una caja NO puede escribirlo.
--  · `mensaje.recibido` y `mensaje.leido` los escribe cada caja (qué caja lo recibió y qué cajera lo leyó); Administración los lee.
--  · El asistente también lee `mensaje.%` y puede escribir `mensaje.enviado`.
-- Es idempotente. PENDIENTE de aplicar a producción.

create or replace function pos.tipo_para_cajas(t text) returns boolean
language sql immutable as
$$ select t in ('item.created', 'item.item_no_assigned', 'item.codigo_corregido', 'item.editado', 'doc.perdida_resuelta', 'config.tipo_cambio', 'config.sesion', 'config.negocio',
                'permiso.asignado', 'depto.alta', 'depto.editado', 'alm.entrega', 'alm.faltante', 'promo.guardada', 'recompensa.guardada', 'supervisor.guardado', 'cajero.guardado',
                'cajero.ubicacion', 'caja.fondo_autorizado', 'caja.limite_efectivo', 'cash.ajuste_admin', 'empleadas.config', 'empleada.credito', 'empleada.movimiento', 'venta.consulta',
                'vip.guardado', 'vip.excepciones', 'metas.config', 'mensaje.enviado')
          or t like 'giftcard.%' or t like 'deposito.%' $$;

create or replace function pos.tipo_solo_admin(t text) returns boolean
language sql immutable as
$$ select t in ('item.editado', 'item.codigo_corregido', 'doc.perdida_resuelta', 'alm.entrega', 'alm.faltante', 'admin.guardado', 'supervisor.guardado', 'cajero.guardado', 'promo.guardada', 'recompensa.guardada',
                'permiso.asignado', 'depto.alta', 'depto.editado', 'config.sesion', 'config.negocio', 'trabajadora.expediente', 'caja.fondo_autorizado', 'caja.limite_efectivo', 'cash.ajuste_admin',
                'empleadas.config', 'empleada.credito', 'empleada.movimiento', 'venta.consulta', 'vip.guardado', 'vip.excepciones', 'metas.config', 'mensaje.enviado')
          or (t like 'config.%' and t <> 'config.tipo_cambio') $$;

-- Lo que baja un asistente: lo de antes (0022) y los mensajes.
create or replace function pos.ops_para_asistente(p_desde bigint, p_limite integer) returns setof pos.ops
language sql stable security definer set search_path = pos, public as $$
  with credito as (
    select o.payload ->> 'sale_id' as sale_id
    from pos.ops o
    where o.tipo = 'sale.confirmed' and o.payload -> 'pagos' @> '[{"metodo": "credito_empleada"}]'::jsonb
  )
  select o.seq, o.op_id, o.tipo, o.tienda, o.caja, o.origen, o.ocurrio_en, o.recibido_en,
         case when o.tipo in ('cajero.guardado', 'supervisor.guardado')
              then jsonb_strip_nulls(jsonb_build_object('id', o.payload -> 'id', 'nombre', o.payload -> 'nombre', 'activo', o.payload -> 'activo', 'eliminado', o.payload -> 'eliminado', 'tienda', o.payload -> 'tienda'))
              else o.payload end
  from pos.ops o
  where pos.es_asistente() and o.seq > p_desde
    and (pos.tipo_de_almacen(o.tipo)
         or o.tipo in ('empleada.credito', 'empleada.movimiento', 'empleadas.config', 'cajero.ubicacion', 'cajero.guardado', 'supervisor.guardado')
         or o.tipo like 'mensaje.%'
         or (o.tipo = 'sale.confirmed' and o.payload -> 'pagos' @> '[{"metodo": "credito_empleada"}]'::jsonb)
         or (o.tipo in ('sale.cancelled', 'return.registered') and o.payload ->> 'sale_id' in (select sale_id from credito)))
  order by o.seq
  limit least(greatest(p_limite, 1), 5000)
$$;
grant execute on function pos.ops_para_asistente(bigint, integer) to authenticated;
revoke execute on function pos.ops_para_asistente(bigint, integer) from public, anon;

-- subir_ops: el asistente, además de lo de almacén y los abonos de nómina, puede enviar mensajes a las cajas.
create or replace function pos.subir_ops(p_ops jsonb) returns jsonb
language plpgsql security definer set search_path = pos, public as $$
declare
  nuevas integer := 0;
  ultimo bigint;
  o jsonb;
  caja boolean := pos.es_caja();
  origen text;
begin
  if not (pos.es_admin() or caja) then raise exception 'sin permiso' using errcode = '42501'; end if;
  if caja then origen := 'caja:' || pos.mi_tienda() || '/' || pos.mi_caja(); else origen := 'admin:' || auth.uid()::text; end if;
  for o in select * from jsonb_array_elements(p_ops) loop
    if caja then
      if pos.tipo_solo_admin(o ->> 'tipo') then raise exception 'tipo de operación no permitido para una caja: %', o ->> 'tipo' using errcode = '42501'; end if;
      if (o ->> 'tienda') is not null and (o ->> 'tienda') <> pos.mi_tienda() and (o ->> 'tienda') <> 'LIMBO' then
        raise exception 'una caja solo sube operaciones de su tienda' using errcode = '42501';
      end if;
    elsif not pos.es_supervisor()
          and not pos.tipo_de_almacen(o ->> 'tipo')
          and not (pos.es_asistente() and (o ->> 'tipo') = 'empleada.movimiento' and (o -> 'payload' ->> 'tipo') = 'abono')
          and not (pos.es_asistente() and (o ->> 'tipo') = 'mensaje.enviado') then
      raise exception 'tipo de operación no permitido para este rol: %', o ->> 'tipo' using errcode = '42501';
    end if;
    insert into pos.ops (op_id, tipo, tienda, caja, origen, ocurrio_en, payload)
    values (o ->> 'op_id', o ->> 'tipo', o ->> 'tienda', nullif(o ->> 'caja', '')::integer, origen, (o ->> 'ocurrio_en')::timestamptz, o -> 'payload')
    on conflict (op_id) do nothing;
    if found then nuevas := nuevas + 1; end if;
  end loop;
  select coalesce(max(seq), 0) into ultimo from pos.ops;
  return jsonb_build_object('nuevas', nuevas, 'ultimo_seq', ultimo);
end $$;
